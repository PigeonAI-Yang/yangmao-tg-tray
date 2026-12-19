"""Realtime update listeners: one persistent telethon client per account.

TG's MTProto is push-based — the server delivers NewMessage updates over the
long connection the instant they arrive. We keep one light client per account
alive for exactly that, and treat periodic sweeps as the catch-up safety net
(missed updates while disconnected, edits, deletions).

A live event does not insert into the db directly: it triggers a throttled
catch-up sweep of that chat through the existing sweep pipeline, so filters,
dedup and state all stay in one place.
"""

from __future__ import annotations

import asyncio
import logging
import os
import shutil
import tempfile
from dataclasses import dataclass, field

from .config import CN_TZ, cn_now
from .watcher import SweepEngine, media_kind, new_client

log = logging.getLogger(__name__)


@dataclass
class ListenerState:
    account_key: str
    status: str = "connecting"  # connecting | live | reconnecting | stopped | error
    last_event_ts: str = ""
    events: int = 0
    error: str = ""
    chat_ids: set[int] = field(default_factory=set)
    chat_titles: dict[int, str] = field(default_factory=dict)


class ListenerManager:
    """Owns realtime listeners for all accounts, inside the engine's asyncio loop."""

    def __init__(self, db, cfg, paths, on_catchup, on_event=None):
        self.db = db
        self.cfg = cfg
        self.paths = paths
        self.on_catchup = on_catchup  # async fn(account_key) -> None
        self.on_event = on_event or (lambda kind, data: None)
        self.states: dict[str, ListenerState] = {}
        self._tasks: dict[str, asyncio.Task] = {}
        self._clients: dict[str, object] = {}
        self._stop = False
        # throttle: minimum seconds between catch-up sweeps per account
        self.cooldown_s = 30
        self._last_catchup: dict[str, float] = {}

    def status_report(self) -> list[dict]:
        return [
            {
                "account": s.account_key,
                "status": s.status,
                "events": s.events,
                "last_event_ts": s.last_event_ts,
                "error": s.error,
                "chats": len(s.chat_ids),
            }
            for s in self.states.values()
        ]

    async def start(self) -> None:
        for acc in self.db.list_accounts():
            key = self._key(acc)
            self._ensure_task(key, acc)

    async def restart_account(self, acc) -> None:
        key = self._key(acc)
        await self.stop_account(key)
        self._ensure_task(key, acc)

    async def stop_account(self, account_key: str) -> None:
        task = self._tasks.pop(account_key, None)
        if task:
            task.cancel()
        client = self._clients.pop(account_key, None)
        if client:
            try:
                await client.disconnect()
            except Exception:
                pass
        if account_key in self.states:
            self.states[account_key].status = "stopped"

    async def stop_all(self) -> None:
        self._stop = True
        for key in list(self._tasks):
            await self.stop_account(key)

    def _key(self, acc) -> str:
        return SweepEngine.account_key(acc)

    def _ensure_task(self, key: str, acc) -> None:
        if key in self._tasks and not self._tasks[key].done():
            return
        self.states[key] = ListenerState(account_key=key)
        self._tasks[key] = asyncio.create_task(self._run_listener(key, acc))

    async def _run_listener(self, key: str, acc) -> None:
        """One listener lifecycle with auto-reconnect. Runs until cancelled."""
        st = self.states[key]
        backoff = 5
        while not self._stop:
            client = None
            try:
                acfg = self.cfg.account_cfg(key)
                if not acfg.watch:
                    st.status = "stopped"
                    st.error = "no watch list"
                    return
                session_path = self._session_copy(acc["session_path"], key)
                client = new_client(session_path, proxy=acfg.proxy)
                self._clients[key] = client
                st.status = "connecting"
                await client.connect()

                # resolve watch targets to numeric chat ids once per connection
                from .watcher import dialog_index

                dialogs = await client.get_dialogs(limit=acfg.dialog_limit)
                idx = dialog_index(dialogs)
                ids: set[int] = set()
                titles: dict[int, str] = {}
                for target in acfg.watch:
                    ent = idx.get(target)
                    if ent is not None:
                        cid = getattr(ent, "id", 0)
                        ids.add(cid)
                        titles[cid] = getattr(ent, "title", None) or target
                st.chat_ids = ids
                st.chat_titles = titles

                from telethon import events

                async def _handler(event, _key=key, _ids=ids, _titles=titles):
                    msg = event.message
                    chat_id = getattr(msg, "chat_id", None) or getattr(
                        getattr(msg, "peer_id", None), "channel_id", None
                    )
                    if chat_id not in _ids:
                        return
                    s = self.states[_key]
                    s.events += 1

                    s.last_event_ts = cn_now().isoformat(timespec="seconds")
                    sender_obj = getattr(msg, "sender", None)
                    sender = ""
                    if sender_obj is not None:
                        sender = getattr(sender_obj, "username", None) or getattr(sender_obj, "first_name", None) or ""
                    self.on_event("live_message", {
                        "account": _key,
                        "chat_id": chat_id,
                        "chat_title": _titles.get(chat_id, ""),
                        "msg_id": getattr(msg, "id", 0),
                        "sender": sender,
                        "ts": msg.date.astimezone(CN_TZ).isoformat() if getattr(msg, "date", None) else "",
                        "text": (getattr(msg, "message", "") or "")[:300],
                        "media_type": media_kind(msg),
                    })
                    await self._throttled_catchup(_key)

                client.add_event_handler(_handler, events.NewMessage())
                st.status = "live"
                st.error = ""
                backoff = 5
                log.info("listener live for %s (%d chats)", key, len(ids))
                await client.run_until_disconnected()
                if not self._stop:
                    st.status = "reconnecting"
            except asyncio.CancelledError:
                raise
            except Exception as e:  # reconnect with backoff, never die
                st.status = "error"
                st.error = str(e)[:200]
                log.warning("listener %s error: %s", key, e)
            finally:
                if client:
                    try:
                        await client.disconnect()
                    except Exception:
                        pass
                self._clients.pop(key, None)
            if self._stop:
                break
            st.status = "reconnecting"
            await asyncio.sleep(backoff)
            backoff = min(backoff * 2, 300)

    def _session_copy(self, session_path: str, key: str) -> str:
        """Copy the .session (+journal) to a temp dir so the persistent
        listener never fights the sweep clients for the sqlite lock.
        Auth-key updates during the listener's life are not written back —
        sessions rotate only on re-login, which recreates the file anyway.
        """
        tmpdir = tempfile.mkdtemp(prefix=f"ymt-listener-{key[:12]}-")
        dst = os.path.join(tmpdir, os.path.basename(session_path))
        try:
            shutil.copy2(session_path, dst)
            for suffix in ("-journal", "-wal", "-shm"):
                src_extra = session_path + suffix
                if os.path.exists(src_extra):
                    shutil.copy2(src_extra, dst + suffix)
        except OSError as e:
            log.warning("session copy failed for %s: %s", key, e)
        return dst

    async def _throttled_catchup(self, key: str) -> None:
        import time

        now = time.monotonic()
        last = self._last_catchup.get(key, 0)
        if now - last < self.cooldown_s:
            return
        self._last_catchup[key] = now
        try:
            await self.on_catchup(key)
        except Exception:
            log.exception("catchup sweep failed for %s", key)
