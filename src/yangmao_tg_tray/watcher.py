"""Background sweep engine: asyncio loop in a daemon thread.

Telethon clients are lazy — connect at sweep start, disconnect at sweep end.
Nothing stays resident between rounds.
"""

from __future__ import annotations

import asyncio
import logging
import os
import threading
from dataclasses import dataclass, field

from .config import API_HASH, API_ID, CN_TZ, Config, cn_now
from .db import Database
from .filters import classify, compile_filters

log = logging.getLogger(__name__)

INTERVAL_OPTIONS_MIN = (5, 15, 30, 60)


def new_client(session_path: str, proxy: tuple | None = None):
    """Lazy telethon import so headless/tests do not need it."""
    from telethon import TelegramClient

    return TelegramClient(session_path, api_id=API_ID, api_hash=API_HASH, proxy=proxy)


def media_kind(msg) -> str:
    """One-word media class for the msgs.media_type column.

    Class-name matching instead of telethon type imports — keeps watcher.py
    importable without telethon installed, same rule as new_client(). Photos
    are the only kind that downloads; video/document/sticker/audio only get
    the type recorded so the report can say what was lost. geo/poll/contact
    carry no visual payload and stay empty.
    """
    media = getattr(msg, "media", None)
    if media is None:
        return ""
    cls = type(media).__name__
    if cls == "MessageMediaPhoto":
        return "photo"
    if cls != "MessageMediaDocument":
        return ""
    attrs = getattr(getattr(media, "document", None), "attributes", None) or []
    names = {type(a).__name__ for a in attrs}
    if "DocumentAttributeSticker" in names:
        return "sticker"
    if "DocumentAttributeVideo" in names:
        return "video"
    if "DocumentAttributeAudio" in names:
        return "audio"
    return "document"


async def capture_photo(msg, media_root: str | None, chat_id: int) -> str:
    """Download a MessageMediaPhoto to <media_root>/<chat_id>/<msg_id>.jpg.

    Returns the absolute path on success, "" on any failure — a single bad
    download must never interrupt the sweep round, the row still lands with
    media_type set and an empty path. An existing file is reused verbatim:
    Telegram photos are immutable per msg_id, so re-downloading bytes we
    already hold is pure cost.
    """
    if not media_root:
        return ""
    chat_dir = os.path.join(media_root, str(chat_id))
    os.makedirs(chat_dir, exist_ok=True)
    target = os.path.abspath(os.path.join(chat_dir, f"{msg.id}.jpg"))
    if os.path.exists(target):
        return target
    try:
        out = await msg.download_media(file=target)
    except Exception as e:
        log.warning("photo download failed chat=%s msg=%s: %s", chat_id, msg.id, e)
        return ""
    if not out or not os.path.exists(out):
        return ""
    return os.path.abspath(out)


def dialog_index(dialogs) -> dict[str, object]:
    """Map a dialog list to {name|username: entity} for watch-target resolution."""
    idx: dict[str, object] = {}
    for d in dialogs:
        ent = d.entity
        for key in (getattr(d, "name", None), getattr(ent, "username", None), getattr(d, "title", None)):
            if key and key not in idx:
                idx[key] = ent
    return idx


@dataclass
class SweepResult:
    account: str
    scanned: int = 0
    new: int = 0
    alerts: int = 0
    discovered: int = 0
    errors: list[str] = field(default_factory=list)


# first sweep of a freshly-approved chat backfills at most this many
# messages — a hot group otherwise dumps thousands of rows into the db
# (and the feed) in one round
FIRST_SWEEP_BACKFILL = 50


def is_group_or_channel(ent) -> bool:
    """Telethon entity type gate for autodiscovery: megagroups, gigagroups,
    broadcast channels and basic-group Chats count; users/bots and
    deactivated chats do not."""
    if getattr(ent, "megagroup", None) or getattr(ent, "gigagroup", None) or getattr(ent, "broadcast", None):
        return True
    if type(ent).__name__ == "Chat" and not getattr(ent, "deactivated", False):
        return True
    return False


def discover_candidates(dialogs, db: Database, watch: list[str], min_members: int = 20) -> int:
    """Diff the account's full dialog list against what we already track.

    A dialog becomes a candidate unless it is already on the effective watch
    list (by title or username), already has a candidates row of ANY status
    (the db upsert handles the refresh), or is a tiny group below
    min_members — sub-20-member groups are almost all ad-pump shells.
    """
    watched = {str(w).strip().lower() for w in watch}
    rows: list[tuple] = []
    for d in dialogs:
        ent = getattr(d, "entity", None)
        if ent is None or not is_group_or_channel(ent):
            continue
        chat_id = getattr(ent, "id", 0)
        if not chat_id:
            continue
        title = getattr(ent, "title", None)
        username = getattr(ent, "username", None)
        keys = {str(x).strip().lower() for x in (title, username, getattr(d, "name", None)) if x}
        if keys & watched:
            continue
        members = getattr(ent, "participants_count", None)
        # unknown member count passes — excluding blind would hide every
        # broadcast channel, and discovery costs one row per chat
        if isinstance(members, int) and members < min_members:
            continue
        rows.append((chat_id, title or "", username or "", members))
    return db.upsert_candidates(rows)


async def discover_account(client, db: Database, cfg) -> int:
    """Autodiscovery pass over one account's dialogs. Runs even when the
    account has no watch list yet — candidates must surface BEFORE anyone
    configures watch entries, or there is nothing to approve."""
    dialogs = await client.get_dialogs(limit=cfg.dialog_limit)
    min_members = int(getattr(cfg, "candidate_min_members", 20))
    return discover_candidates(dialogs, db, cfg.watch, min_members)


# insert batching: rows buffer in memory and flush inside ONE transaction
# every BATCH_SIZE inserts and once at sweep end — WAL fsync cost drops from
# per-row to per-batch, which is what makes a 5000-row backfill cheap
BATCH_SIZE = 100


async def sweep_account(client, account_key: str, cfg, db: Database, user_id: int | None = None,
                         on_msg=None, media_root: str | None = None) -> SweepResult:
    """One incremental sweep of a single account. Client must be connected.

    on_msg(msg_dict) is called for every newly-inserted message — the rpc
    layer uses it to stream live events without touching telethon types.
    """
    res = SweepResult(account=account_key)
    alert_re, spam_re = compile_filters(cfg.alert_regex, cfg.spam_regex)
    dialogs = await client.get_dialogs(limit=cfg.dialog_limit)
    idx = dialog_index(dialogs)

    # autodiscovery: every group/channel the account sits in that is neither
    # watched nor previously recorded lands in the candidates table
    try:
        min_members = int(getattr(cfg, "candidate_min_members", 20))
        res.discovered = discover_candidates(dialogs, db, cfg.watch, min_members)
    except Exception as e:  # discovery failure must not kill the round
        res.errors.append(f"discover: {e}")

    # insert buffer — flush() commits once per batch, per-row inserted flags
    # drive alert counting and the live-event stream after the fact
    pending_rows: list[tuple] = []
    pending_meta: list[dict] = []

    def flush() -> None:
        if not pending_rows:
            return
        flags = db.insert_msgs_batch(pending_rows)
        for meta, inserted in zip(pending_meta, flags, strict=True):
            if not inserted:
                continue
            res.new += 1
            if meta["alert"]:
                res.alerts += 1
            if on_msg is not None:
                on_msg(meta["event"])
        pending_rows.clear()
        pending_meta.clear()

    for target in cfg.watch:
        entity = idx.get(target)
        if entity is None:
            res.errors.append(f"not found: {target}")
            continue
        chat_id = getattr(entity, "id", 0)
        title = getattr(entity, "title", None) or getattr(entity, "first_name", None) or target
        min_id = db.last_msg_id(account_key, chat_id)
        # a chat never swept before (freshly approved candidate) backfills
        # only a shallow window instead of the full max_per_chat
        per_chat_limit = min(cfg.max_per_chat, FIRST_SWEEP_BACKFILL) if min_id == 0 else cfg.max_per_chat
        top_id = min_id
        try:
            async for m in client.iter_messages(entity, limit=per_chat_limit, min_id=min_id):
                flag = 0
                if getattr(m, "message", None):
                    c = classify(m.message, alert_re, spam_re, cfg.min_len)
                    if c is None:
                        continue
                    flag = c
                sender = ""
                s = getattr(m, "sender", None)
                if s:
                    sender = getattr(s, "username", None) or getattr(s, "first_name", None) or ""
                ts = m.date.astimezone(CN_TZ).isoformat() if getattr(m, "date", None) else ""
                mtype = media_kind(m)
                mpath = ""
                if mtype == "photo":
                    # awaited inline per message — slower than pipelining but
                    # the download is network-bound and the sweep is not hot;
                    # per-message failure isolation is worth more than speed
                    mpath = await capture_photo(m, media_root, chat_id)
                pending_rows.append((
                    account_key, chat_id, title, m.id, sender, ts, (m.message or "")[:2000], flag,
                    mtype, mpath,
                ))
                pending_meta.append({
                    "alert": flag,
                    "event": {
                        "account": account_key,
                        "chat_id": chat_id,
                        "chat_title": title,
                        "msg_id": m.id,
                        "sender": sender,
                        "ts": ts,
                        "text": (m.message or "")[:300],
                        "alert": flag,
                        "media_type": mtype,
                        "media_path": mpath,
                    },
                })
                if len(pending_rows) >= BATCH_SIZE:
                    flush()
                if m.id > top_id:
                    top_id = m.id
                res.scanned += 1
            flush()  # end-of-chat: state advance must not outrun its inserts
            if top_id > min_id:
                db.advance_state(account_key, chat_id, top_id)
        except Exception as e:  # per-chat failure must not kill the round
            res.errors.append(f"{target}: {e}")

    flush()  # sweep-end flush — nothing stays buffered past the round

    if user_id is not None:
        ts = db.last_ts(account_key) or cn_now().isoformat()
        db.touch_account_activity(user_id, ts, res.new)
    return res


class AsyncRunner:
    """Owns a dedicated asyncio loop in a daemon thread."""

    def __init__(self, name: str = "tg-loop"):
        self.loop = asyncio.new_event_loop()
        self._thread = threading.Thread(target=self._run, name=name, daemon=True)
        self._thread.start()

    def _run(self) -> None:
        asyncio.set_event_loop(self.loop)
        self.loop.run_forever()

    def submit(self, coro) -> asyncio.Future:
        return asyncio.run_coroutine_threadsafe(coro, self.loop)

    def call(self, fn, *args):
        self.loop.call_soon_threadsafe(fn, *args)

    def stop(self) -> None:
        self.loop.call_soon_threadsafe(self.loop.stop)
        self._thread.join(timeout=5)


class SweepEngine:
    """Schedules periodic sweeps + digest generation inside the runner loop."""

    def __init__(self, db: Database, cfg: Config, paths, on_event=None):
        self.db = db
        self.cfg = cfg
        self.paths = paths
        self.on_event = on_event or (lambda kind, data: None)
        self._wake: asyncio.Event | None = None
        self._sweeping = False
        self._stop = False
        self._digested: set[str] = set()  # "YYYY-MM-DD HH:MM" already generated

    # ---- public, thread-safe ----
    def interval_min(self) -> int:
        return int(self.db.get_setting("sweep_interval_min", str(self.cfg.sweep_interval_min)))

    def set_interval_min(self, minutes: int) -> None:
        self.db.set_setting("sweep_interval_min", str(minutes))
        self.wake()

    def report_times(self) -> list[str]:
        raw = self.db.get_setting("report_times")
        if raw:
            return [t.strip() for t in raw.split(",") if t.strip()]
        return self.cfg.report_times

    def set_report_times(self, times: list[str]) -> None:
        self.db.set_setting("report_times", ",".join(times))
        self._digested.clear()
        self.wake()

    def wake(self) -> None:
        if self._wake is not None and self._wake._loop is not None:  # noqa: SLF001
            self._wake._loop.call_soon_threadsafe(self._wake.set)  # noqa: SLF001

    def submit_sweep_now(self, runner: AsyncRunner) -> None:
        runner.submit(self._run_sweep())

    def stop(self) -> None:
        self._stop = True
        self.wake()

    # ---- internal, runs on the engine loop ----
    async def run(self) -> None:
        self._wake = asyncio.Event()
        while not self._stop:
            try:
                await self._run_sweep()
            except Exception:
                log.exception("sweep failed")
            try:
                await self._maybe_report()
            except Exception:
                log.exception("digest failed")
            timeout = self.interval_min() * 60
            self._wake.clear()
            try:
                await asyncio.wait_for(self._wake.wait(), timeout=timeout)
            except TimeoutError:
                pass

    async def _run_sweep(self) -> list[SweepResult]:
        if self._sweeping:
            return []
        self._sweeping = True
        results: list[SweepResult] = []
        try:
            accounts = self.db.list_accounts()
            for acc in accounts:
                key = self.account_key(acc)
                acfg = self.cfg.account_cfg(key)
                if not acfg.watch:
                    continue
                client = new_client(acc["session_path"], proxy=acfg.proxy)
                try:
                    await client.connect()
                    if not await client.is_user_authorized():
                        results.append(SweepResult(account=key, errors=["session not authorized"]))
                        continue
                    r = await sweep_account(
                        client, key, acfg, self.db, user_id=acc["user_id"],
                        media_root=self.paths.media_dir,
                    )
                    results.append(r)
                except Exception as e:
                    log.exception("sweep %s", key)
                    results.append(SweepResult(account=key, errors=[str(e)]))
                finally:
                    try:
                        await client.disconnect()
                    except Exception:
                        pass
            self.db.reset_new_today_if_new_day()
            self.on_event("sweep_done", results)
            return results
        finally:
            self._sweeping = False

    async def _maybe_report(self) -> str | None:
        now = cn_now()
        for t in self.report_times():
            try:
                hh, mm = (int(x) for x in t.split(":"))
            except ValueError:
                continue
            if now.hour < hh or (now.hour == hh and now.minute < mm):
                continue
            tag = f"{now:%Y-%m-%d} {t}"
            if tag in self._digested:
                continue
            self._digested.add(tag)
            from .digest import write_report

            path = write_report(self.db, self.paths.reports_dir, hours=self.cfg.report_hours)
            self.on_event("report", path)
            return path
        return None

    @staticmethod
    def account_key(acc: dict) -> str:
        return str(acc.get("username") or acc.get("phone") or acc.get("user_id"))
