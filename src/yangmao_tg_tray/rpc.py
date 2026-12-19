"""JSON-RPC over stdio — the python sidecar for the Tauri shell.

One JSON object per line in both directions:
  request:      {"id": 1, "method": "accounts_list", "params": {...}}
  response:     {"id": 1, "ok": true, "result": ...} | {"id": 1, "ok": false, "error": "..."}
  notification: {"event": "qr_login_state", "data": {...}}   (no id)

Run with python -u (unbuffered). The Tauri host spawns
`python -u -m yangmao_tg_tray.rpc` or the frozen yangmao-tg-rpc.exe.
"""

from __future__ import annotations

import asyncio
import json
import logging
import queue
import sys
import threading

from .accounts import register_login
from .config import Paths, cn_now, load_config
from .db import Database
from .digest import write_report
from .filters import classify, compile_filters
from .listener import ListenerManager
from .login_qr import LoginCancelled, LoginState, qr_login
from .watcher import SweepEngine, discover_account, new_client, sweep_account

# zh-CN Windows console defaults to GBK; without reconfigure the first CJK
# character in a JSON payload raises UnicodeEncodeError and kills the whole
# sidecar response path (report button hangs). stdin needs the same treatment
# when the host echoes CJK in watch group names.
for _stream in (sys.stdin, sys.stdout):
    try:
        _stream.reconfigure(encoding="utf-8", errors="replace")
    except Exception:
        pass

log = logging.getLogger("yangmao-tg-tray.rpc")


def _emit(obj: dict) -> None:
    sys.stdout.write(json.dumps(obj, ensure_ascii=False) + "\n")
    sys.stdout.flush()


class RpcServer:
    def __init__(self, home: str | None = None):
        import os

        if home:
            os.environ["YANGMAO_TG_TRAY_HOME"] = os.path.abspath(home)
        self.paths = Paths()
        self.paths.ensure()
        self.cfg = load_config(self.paths)
        self.db = Database(self.paths.db_path)
        self._wake: asyncio.Event | None = None
        self._sweeping = False
        self._stop = False
        self._digested: set[str] = set()
        self._sweep_task: asyncio.Task | None = None
        self._logins: dict[str, dict] = {}
        self._login_seq = 0
        self._listeners: ListenerManager | None = None
        self._recent_msgs: dict[str, float] = {}  # dedup live vs catchup emits

    # ---------- notifications ----------
    def notify(self, event: str, data) -> None:
        _emit({"event": event, "data": data})

    # ---------- proxy helpers ----------
    def proxy_spec(self) -> tuple | None:
        raw = self.db.get_setting("proxy")
        if raw:
            try:
                spec = json.loads(raw)
                if spec and spec[0] != "none":
                    kind = 2 if spec[0].lower() == "socks5" else 3  # SOCKS5 / HTTP
                    return (kind, spec[1], int(spec[2]))
            except Exception:
                pass
            return None
        return self.cfg.proxy()

    def account_cfg(self, key: str | None):
        acfg = self.cfg.account_cfg(key)
        db_proxy = self.proxy_spec()
        if db_proxy is not None or self.db.get_setting("proxy"):
            acfg.proxy = db_proxy
        return acfg

    # ---------- methods ----------
    async def accounts_list(self, _params):
        rows = self.db.list_accounts()
        for r in rows:
            r["ident"] = (
                f"@{r['username']}" if r.get("username")
                else f"+{r['phone']}" if r.get("phone") else str(r["user_id"])
            )
            r["display_name"] = r.get("first_name") or r.get("username") or r.get("phone") or str(r["user_id"])
        return {"accounts": rows}

    async def qr_login_start(self, params):
        self._login_seq += 1
        login_id = f"login-{self._login_seq}"
        import secrets

        session_path = f"{self.paths.accounts_dir}/pending-{secrets.token_hex(4)}.session"
        task = asyncio.create_task(self._run_login(login_id, session_path))
        self._logins[login_id] = {"task": task, "session_path": session_path, "state": None}
        # give the login task a beat so the first qr state is usually ready
        # before the response — the frontend can then render immediately
        # instead of racing the async notification.
        await asyncio.sleep(0)
        for _ in range(40):
            st = self._logins[login_id].get("state")
            if st and st.get("url"):
                return {"login_id": login_id, "state": st}
            await asyncio.sleep(0.25)
        return {"login_id": login_id, "state": self._logins[login_id].get("state")}

    async def _run_login(self, login_id: str, session_path: str):
        def on_state(st: LoginState):
            rec = self._logins.get(login_id)
            payload = {"login_id": login_id, "phase": st.phase, "url": st.url, "message": st.message}
            if rec is not None:
                rec["state"] = payload
            self.notify("qr_login_state", payload)

        try:
            info = await qr_login(session_path, proxy=self.proxy_spec(), password_provider=None, on_state=on_state)
        except Exception as e:
            name = type(e).__name__
            if name == "PasswordNeeded":
                self.notify("qr_login_state", {
                    "login_id": login_id, "phase": "password", "message": "需要两步验证密码"})
                return  # wait for qr_login_password
            if not isinstance(e, LoginCancelled):
                self.notify("qr_login_state", {"login_id": login_id, "phase": "error", "message": f"{name}: {e}"})
            return
        # login succeeded on first pass (no 2FA)
        import os
        import shutil

        final = f"{self.paths.accounts_dir}/{info['user_id']}.session"
        try:
            if os.path.exists(final):
                os.remove(final)
            shutil.move(session_path, final)
        except OSError:
            final = session_path
        register_login(self.db, self.paths.accounts_dir, info)
        self.notify("qr_login_state", {
                "login_id": login_id, "phase": "done", "message": "登录成功", "account": info})

    async def qr_login_password(self, params):
        login_id = params.get("login_id", "")
        pw = params.get("password", "")
        rec = self._logins.get(login_id)
        if not rec:
            return {"error": "no such login session"}
        if not pw:
            return {"error": "empty password"}

        async def finish():
            def on_state(st: LoginState):
                self.notify(
                    "qr_login_state",
                    {"login_id": login_id, "phase": st.phase, "url": st.url, "message": st.message},
                )
            try:
                info = await qr_login(rec["session_path"], proxy=self.proxy_spec(),
                                      password_provider=lambda: pw, on_state=on_state)
            except Exception as e:
                self.notify("qr_login_state", {"login_id": login_id, "phase": "error",
                                               "message": f"{type(e).__name__}: {e}"})
                return
            import os
            import shutil

            final = f"{self.paths.accounts_dir}/{info['user_id']}.session"
            try:
                if os.path.exists(final):
                    os.remove(final)
                shutil.move(rec["session_path"], final)
            except OSError:
                final = rec["session_path"]
            register_login(self.db, self.paths.accounts_dir, info)
            self.notify("qr_login_state", {
                "login_id": login_id, "phase": "done", "message": "登录成功", "account": info})

        rec["task"] = asyncio.create_task(finish())
        return {"ok": True}

    async def sweep_now(self, _params):
        if self._sweeping:
            return {"busy": True}
        self._sweep_task = asyncio.create_task(self._run_sweep())
        return {"started": True}

    async def sweep_status(self, _params):
        return {"sweeping": self._sweeping, "interval_min": self.interval_min()}

    async def sweep_interval_set(self, params):
        minutes = int(params["minutes"])
        minutes = max(5, min(60, minutes))
        self.db.set_setting("sweep_interval_min", str(minutes))
        if self._wake:
            self._wake.set()
        return {"interval_min": minutes}

    def interval_min(self) -> int:
        return int(self.db.get_setting("sweep_interval_min", str(self.cfg.sweep_interval_min)))

    async def report_generate(self, _params):
        path = write_report(self.db, self.paths.reports_dir, hours=self.cfg.report_hours)
        with open(path, encoding="utf-8") as f:
            body = f.read()
        return {"path": path, "markdown": body}

    async def report_times_get(self, _params):
        raw = self.db.get_setting("report_times")
        times = [t.strip() for t in raw.split(",") if t.strip()] if raw else self.cfg.report_times
        return {"times": times}

    async def report_times_set(self, params):
        times = [t for t in params.get("times", []) if ":" in t][:4]
        self.db.set_setting("report_times", ",".join(times))
        self._digested.clear()
        return {"times": times}

    async def proxy_get(self, _params):
        raw = self.db.get_setting("proxy")
        if raw:
            try:
                spec = json.loads(raw)
                return {"type": spec[0], "host": spec[1], "port": spec[2]}
            except Exception:
                pass
        cfg = self.cfg.raw.get("proxy")
        if cfg:
            return {"type": cfg[0], "host": cfg[1], "port": cfg[2]}
        return {"type": "none", "host": "", "port": 0}

    async def proxy_set(self, params):
        ptype = params.get("type", "none")
        if ptype == "none":
            self.db.set_setting("proxy", json.dumps(None))
        else:
            spec = [ptype, params.get("host", ""), int(params.get("port", 0))]
            self.db.set_setting("proxy", json.dumps(spec))
        return {"ok": True}

    async def proxy_test(self, _params):
        """Connectivity probe: connect an in-memory client and roundtrip the API."""
        import time

        from telethon.sessions import MemorySession

        spec = self.proxy_spec()
        client = new_client(MemorySession(), proxy=spec)
        t0 = time.monotonic()
        try:
            await asyncio.wait_for(client.connect(), timeout=15)
            ms = int((time.monotonic() - t0) * 1000)
            dc = getattr(getattr(client, "session", None), "dc_id", None)
            return {"ok": True, "ms": ms, "dc": dc}
        except Exception as e:
            return {"ok": False, "error": f"{type(e).__name__}: {e}"}
        finally:
            try:
                await client.disconnect()
            except Exception:
                pass

    async def watch_get(self, params):
        key = params.get("account")
        acfg = self.cfg.account_cfg(key)
        return {"watch": acfg.watch}

    def _persist_config(self) -> str | None:
        """Write the in-memory config back to the home watch.json. Returns an
        error string on failure. Note: only the home copy is written — the
        three-replica sync is owned elsewhere."""
        try:
            with open(self.paths.config_path, "w", encoding="utf-8") as f:
                json.dump(dict(self.cfg.raw), f, ensure_ascii=False, indent=2)
        except OSError as e:
            return str(e)
        return None

    async def watch_set(self, params):
        key = params.get("account")
        groups = params.get("groups", [])
        if key:
            self.cfg.raw.setdefault("accounts", {}).setdefault(key, {})["watch"] = groups
        else:
            self.cfg.raw["watch"] = groups
        err = self._persist_config()
        if err:
            return {"error": err}
        return {"watch": groups}

    # ---------- group autodiscovery candidates ----------
    async def candidates_list(self, params):
        status = params.get("status", "pending")
        return {"candidates": self.db.list_candidates(status)}

    async def candidates_approve(self, params):
        """Approve a discovered chat: its title joins the global watch list in
        watch.json and the candidate leaves the pending queue."""
        chat_id = int(params.get("chat_id", 0))
        row = self.db.get_candidate(chat_id)
        if row is None:
            return {"error": "unknown candidate"}
        name = row.get("title") or ("@" + row["username"] if row.get("username") else None)
        if not name:
            return {"error": "candidate has no title or username to watch"}
        watch = list(self.cfg.raw.get("watch") or [])
        if name not in watch:
            watch.append(name)
        self.cfg.raw["watch"] = watch
        err = self._persist_config()
        if err:
            return {"error": err}
        self.db.set_candidate_status(chat_id, "watching")
        return {"ok": True, "watch": watch, "chat_id": chat_id}

    async def candidates_ignore(self, params):
        chat_id = int(params.get("chat_id", 0))
        if self.db.get_candidate(chat_id) is None:
            return {"error": "unknown candidate"}
        self.db.set_candidate_status(chat_id, "ignored")
        return {"ok": True, "chat_id": chat_id}

    async def reports_list(self, _params):
        """List generated digest files, newest first."""
        import glob
        import os

        out = []
        for p in glob.glob(os.path.join(self.paths.reports_dir, "digest-*.md")):
            out.append({
                "name": os.path.basename(p),
                "path": p,
                "mtime": os.path.getmtime(p),
            })
        out.sort(key=lambda r: r["mtime"], reverse=True)
        latest = os.path.join(self.paths.reports_dir, "latest.md")
        if os.path.exists(latest):
            out.insert(0, {"name": "latest.md", "path": latest, "mtime": os.path.getmtime(latest)})
        return {"reports": out}

    async def report_read(self, params):
        """Read one report file by basename — traversal-proof."""
        import os

        name = os.path.basename(str(params.get("name", "")))
        if not name.endswith(".md"):
            return {"error": "not a markdown report"}
        path = os.path.join(self.paths.reports_dir, name)
        if not os.path.exists(path):
            return {"error": "not found"}
        with open(path, encoding="utf-8") as f:
            return {"name": name, "markdown": f.read()}

    async def messages_recent(self, params):
        hours = int(params.get("hours", 6))
        limit = int(params.get("limit", self.feed_retention()))
        limit = max(20, min(1000, limit))
        since_id = int(params.get("since_id", 0) or 0)
        rows = self.db.messages_recent(hours=hours, limit=limit, since_id=since_id)
        titles = self.db.chat_titles()
        # max_id is the watermark the client polls with next — advancing past
        # rows filtered out client-side is intentional, they never need resend
        return {"messages": rows, "chat_titles": titles, "max_id": self.db.max_msg_id()}

    async def messages_search(self, params):
        query = str(params.get("query", ""))
        hours = max(1, min(24 * 30, int(params.get("hours", 24))))
        limit = max(10, min(500, int(params.get("limit", 100))))
        rows = self.db.messages_search(
            query, chat_filter=params.get("chat_filter"), hours=hours, limit=limit,
        )
        return {"messages": rows, "query": query, "fts": self.db.fts_ok}

    async def account_stats(self, _params):
        """Per-account matrix: watch count, last-hour traffic, connection light.

        green  = listener live (push connection up)
        yellow = polling only (listener connecting/reconnecting/absent — sweep
                 cadence carries the feed)
        red    = listener error state
        """
        from datetime import timedelta as _td

        from .config import cn_now as _now

        cutoff = (_now() - _td(hours=1)).isoformat()
        listener_states = {}
        if self._listeners is not None:
            listener_states = {s["account"]: s for s in self._listeners.status_report()}
        out = []
        for acc in self.db.list_accounts():
            key = str(acc.get("username") or acc.get("phone") or acc.get("user_id"))
            watch = self.account_cfg(key).watch
            st = listener_states.get(key)
            status = st["status"] if st else "idle"
            if status == "live":
                light = "green"
            elif status == "error":
                light = "red"
            else:
                light = "yellow"
            out.append({
                "user_id": acc["user_id"],
                "account": key,
                "watch_count": len(watch),
                "msgs_1h": self.db.msg_count_since(key, cutoff),
                "light": light,
                "listener_status": status,
                "listener_error": (st or {}).get("error", ""),
                "last_event_ts": (st or {}).get("last_event_ts", ""),
            })
        return {"stats": out}

    async def join_chats(self, params):
        """Batch-join chat links across selected accounts. Sequential per
        account with a 1.5s gap — Telegram flood-waits aggressive join loops.
        """
        links = [s.strip() for s in params.get("links", []) if str(s).strip()]
        user_ids = [int(u) for u in params.get("user_ids", [])]
        if not links or not user_ids:
            return {"error": "need links and user_ids"}

        def parse_link(link: str):
            """Return ('join', target) or ('invite', hash)."""
            s = link.strip().rstrip("/")
            for prefix in ("https://", "http://"):
                if s.startswith(prefix):
                    s = s[len(prefix):]
            for host in ("t.me/", "telegram.me/", "telegram.dog/"):
                if s.startswith(host):
                    s = s[len(host):]
                    break
            if s.startswith("+"):
                return ("invite", s[1:])
            if s.startswith("joinchat/"):
                return ("invite", s[len("joinchat/"):])
            if s.startswith("@"):
                return ("join", s[1:])
            return ("join", s)

        results: dict[str, dict] = {}
        accounts = {a["user_id"]: a for a in self.db.list_accounts()}
        from telethon.errors import FloodWaitError
        from telethon.tl.functions.channels import JoinChannelRequest
        from telethon.tl.functions.messages import ImportChatInviteRequest

        for uid in user_ids:
            acc = accounts.get(uid)
            if acc is None:
                results[str(uid)] = {"error": "unknown account"}
                continue
            key = str(acc.get("username") or acc.get("phone") or acc.get("user_id"))
            acfg = self.account_cfg(key)
            per: dict[str, str] = {}
            client = new_client(acc["session_path"], proxy=acfg.proxy)
            try:
                await client.connect()
                if not await client.is_user_authorized():
                    results[key] = {"error": "session not authorized"}
                    continue
                for link in links:
                    kind, target = parse_link(link)
                    try:
                        if kind == "invite":
                            await asyncio.wait_for(client(ImportChatInviteRequest(target)), timeout=30)
                        else:
                            entity = await asyncio.wait_for(client.get_entity(target), timeout=20)
                            await asyncio.wait_for(client(JoinChannelRequest(entity)), timeout=30)
                        per[link] = "joined"
                    except FloodWaitError as e:
                        per[link] = f"flood wait {e.seconds}s — 稍后在 Telegram 侧手动重试"
                    except Exception as e:
                        msg = str(e)
                        if "USER_ALREADY_PARTICIPANT" in msg:
                            per[link] = "already in"
                        else:
                            per[link] = f"{type(e).__name__}: {msg[:120]}"
                    await asyncio.sleep(1.5)  # flood pacing
            except Exception as e:
                results[key] = {"error": f"{type(e).__name__}: {e}"}
                continue
            finally:
                try:
                    await client.disconnect()
                except Exception:
                    pass
            results[key] = per
        return {"results": results}

    async def export_digest_input(self, params):
        """Structured markdown export for external AI analysis — written to
        exports/, full body returned so the frontend can copy it in one click.
        """
        from .digest import write_digest_input

        hours = max(1, min(24 * 30, int(params.get("hours", 24))))
        chats = params.get("chats")
        if chats is not None and not isinstance(chats, list):
            chats = [str(chats)]
        path, body = write_digest_input(self.db, self.paths.exports_dir, hours=hours, chats=chats)
        return {"path": path, "markdown": body, "chars": len(body)}

    def feed_retention(self) -> int:
        try:
            return int(self.db.get_setting("feed_retention", "200"))
        except ValueError:
            return 200

    async def feed_retention_set(self, params):
        n = max(20, min(1000, int(params.get("count", 200))))
        self.db.set_setting("feed_retention", str(n))
        return {"feed_retention": n}

    async def config_get(self, _params):
        return {
            "data_dir": self.paths.root,
            "interval_min": self.interval_min(),
            "report_times": (await self.report_times_get({}))["times"],
            "proxy": await self.proxy_get({}),
            "sweeping": self._sweeping,
            "feed_retention": self.feed_retention(),
        }

    async def shutdown(self, _params):
        self._stop = True
        if self._wake:
            self._wake.set()
        asyncio.get_running_loop().call_later(0.3, asyncio.get_running_loop().stop)
        return {"ok": True}

    # ---------- live feed ----------
    def _emit_dedup(self, payload: dict) -> None:
        """Emit new_message once per (account,chat,msg) within a window —
        the live push and the throttled catch-up sweep both see the same
        message and would otherwise double-post to the feed."""
        import time

        key = f"{payload.get('account')}:{payload.get('chat_id')}:{payload.get('msg_id')}"
        now = time.monotonic()
        last = self._recent_msgs.get(key, 0)
        if now - last < 300:
            return
        self._recent_msgs[key] = now
        if len(self._recent_msgs) > 5000:
            cutoff = now - 600
            self._recent_msgs = {k: v for k, v in self._recent_msgs.items() if v > cutoff}
        payload["alert"] = int(payload.get("alert") or 0)
        self.notify("new_message", payload)

    def _on_listener_event(self, kind: str, data) -> None:
        if kind != "live_message":
            return
        # classify alert with the account's own regexes
        account_key = data.get("account")
        try:
            acfg = self.account_cfg(account_key)
            alert_re, spam_re = compile_filters(acfg.alert_regex, acfg.spam_regex)
            flag = classify(data.get("text") or "", alert_re, spam_re, acfg.min_len)
            data["alert"] = flag if flag is not None else 0
        except Exception:
            data["alert"] = 0
        self._emit_dedup(data)

    async def _catchup_account(self, account_key: str) -> None:
        """Post-live-event catch-up for one account — same insert path as
        the periodic sweep so filters/dedup/state stay single-sourced."""
        if self._sweeping:
            return
        self._sweeping = True
        try:
            acc = next(
                (a for a in self.db.list_accounts() if SweepEngine.account_key(a) == account_key),
                None,
            )
            if acc is None:
                return
            acfg = self.account_cfg(account_key)
            if not acfg.watch:
                return
            collected: list[dict] = []
            client = new_client(acc["session_path"], proxy=acfg.proxy)
            try:
                await client.connect()
                if await client.is_user_authorized():
                    await sweep_account(
                        client, account_key, acfg, self.db,
                        user_id=acc["user_id"], on_msg=collected.append,
                        media_root=self.paths.media_dir,
                    )
            finally:
                try:
                    await client.disconnect()
                except Exception:
                    pass
            for m in collected:
                self._emit_dedup(m)
        except Exception:
            log.exception("listener catchup failed for %s", account_key)
        finally:
            self._sweeping = False

    # ---------- sweep loop ----------
    async def _run_sweep(self):
        if self._sweeping:
            return  # listener catch-up or another sweep already owns the flag
        self._sweeping = True
        self.notify("sweep_state", {"sweeping": True})
        try:
            results = []
            collected: list[dict] = []
            # debounce: first sweep (or any big backlog) emits one batch
            # summary, not hundreds of webview events; small increments
            # stream per-message.
            PER_MSG_LIMIT = 20
            for acc in self.db.list_accounts():
                key = str(acc.get("username") or acc.get("phone") or acc.get("user_id"))
                acfg = self.account_cfg(key)
                client = new_client(acc["session_path"], proxy=acfg.proxy)
                try:
                    await client.connect()
                    if not await client.is_user_authorized():
                        results.append({"account": key, "error": "session not authorized"})
                        continue
                    if not acfg.watch:
                        # no watch list yet — still run the discovery pass so
                        # new groups surface as candidates immediately
                        try:
                            n = await discover_account(client, self.db, acfg)
                            results.append({"account": key, "discovered": n, "errors": []})
                        except Exception as e:
                            results.append({"account": key, "error": f"discover: {e}"})
                        continue
                    r = await sweep_account(
                        client, key, acfg, self.db, user_id=acc["user_id"],
                        on_msg=collected.append, media_root=self.paths.media_dir,
                    )
                    results.append({"account": key, "scanned": r.scanned, "new": r.new,
                                    "alerts": r.alerts, "discovered": r.discovered,
                                    "errors": r.errors})
                except Exception as e:
                    results.append({"account": key, "error": str(e)})
                finally:
                    try:
                        await client.disconnect()
                    except Exception:
                        pass
            self.db.reset_new_today_if_new_day()
            if collected:
                if len(collected) <= PER_MSG_LIMIT:
                    for m in collected:
                        self.notify("new_message", m)
                else:
                    per_account: dict[str, int] = {}
                    for m in collected:
                        per_account[m["account"]] = per_account.get(m["account"], 0) + 1
                    self.notify("sweep_batch", {
                        "total": len(collected),
                        "alerts": sum(1 for m in collected if m.get("alert")),
                        "per_account": per_account,
                    })
            self.notify("sweep_done", {"results": results})
        finally:
            self._sweeping = False
            self.notify("sweep_state", {"sweeping": False})

    async def _loop(self):
        self._wake = asyncio.Event()
        # persistent realtime listeners — one telethon client per account,
        # push updates trigger throttled catch-up sweeps
        self._listeners = ListenerManager(
            self.db, self.cfg, self.paths,
            on_catchup=self._catchup_account,
            on_event=self._on_listener_event,
        )
        try:
            await self._listeners.start()
        except Exception:
            log.exception("listener start failed")
        while not self._stop:
            if not self._sweeping:
                try:
                    await self._run_sweep()
                except Exception:
                    log.exception("sweep round failed")
            now = cn_now()
            for t in (await self.report_times_get({}))["times"]:
                try:
                    hh, mm = (int(x) for x in t.split(":"))
                except ValueError:
                    continue
                if now.hour > hh or (now.hour == hh and now.minute >= mm):
                    tag = f"{now:%Y-%m-%d} {t}"
                    if tag not in self._digested:
                        self._digested.add(tag)
                        path = write_report(self.db, self.paths.reports_dir, hours=self.cfg.report_hours)
                        self.notify("report_ready", {"path": path})
            self._wake.clear()
            try:
                await asyncio.wait_for(self._wake.wait(), timeout=self.interval_min() * 60)
            except TimeoutError:
                pass

    # ---------- dispatch ----------
    METHODS = {
        "accounts_list", "qr_login_start", "qr_login_password",
        "sweep_now", "sweep_status", "sweep_interval_set",
        "report_generate", "report_times_get", "report_times_set",
        "proxy_get", "proxy_set", "proxy_test",
        "watch_get", "watch_set", "config_get", "shutdown",
        "candidates_list", "candidates_approve", "candidates_ignore",
        "messages_recent", "feed_retention_set",
        "reports_list", "report_read",
        "messages_search", "account_stats", "join_chats", "export_digest_input",
    }

    async def handle(self, line: str) -> None:
        try:
            req = json.loads(line)
            method = req.get("method", "")
            rid = req.get("id")
            params = req.get("params") or {}
        except json.JSONDecodeError:
            _emit({"id": None, "ok": False, "error": "bad json"})
            return
        fn = getattr(self, method, None)
        if method not in self.METHODS or fn is None:
            _emit({"id": rid, "ok": False, "error": f"unknown method: {method}"})
            return
        try:
            result = await fn(params)
            _emit({"id": rid, "ok": True, "result": result})
        except Exception as e:
            log.exception("rpc method %s", method)
            _emit({"id": rid, "ok": False, "error": f"{type(e).__name__}: {e}"})


def _stdin_thread(lines: queue.Queue[str | None]) -> None:
    """Blocking stdin reader — daemon thread, EOF pushes None."""
    try:
        for raw in sys.stdin:
            lines.put(raw.strip())
    except Exception:
        pass
    lines.put(None)


async def amain(home: str | None = None) -> None:
    logging.basicConfig(level=logging.WARNING, stream=sys.stderr,
                        format="%(asctime)s %(levelname)s %(name)s: %(message)s")
    server = RpcServer(home)
    _emit({"event": "sidecar_ready", "data": {"version": "0.3.0", "data_dir": server.paths.root}})

    lines: queue.Queue[str | None] = queue.Queue()
    threading.Thread(target=_stdin_thread, args=(lines,), daemon=True).start()

    sweep_loop = asyncio.create_task(server._loop())  # noqa: SLF001
    try:
        while True:
            line = await asyncio.get_running_loop().run_in_executor(None, lines.get)
            if line is None:  # EOF — host closed stdin
                break
            if line:
                asyncio.create_task(server.handle(line))
    finally:
        server._stop = True
        if server._wake:
            server._wake.set()
        if server._listeners is not None:
            try:
                await server._listeners.stop_all()
            except Exception:
                pass
        sweep_loop.cancel()


def main() -> None:
    home = None
    if len(sys.argv) > 1 and sys.argv[1] == "--home":
        home = sys.argv[2] if len(sys.argv) > 2 else None
    try:
        asyncio.run(amain(home))
    except KeyboardInterrupt:
        pass


if __name__ == "__main__":
    main()
