"""SQLite storage. Single guarded connection, WAL mode, thread-safe."""

from __future__ import annotations

import os
import sqlite3
import threading
from datetime import datetime, timedelta

from .config import CN_TZ, cn_now

SCHEMA = """
CREATE TABLE IF NOT EXISTS accounts(
    user_id      INTEGER PRIMARY KEY,
    session_path TEXT NOT NULL,
    phone        TEXT,
    username     TEXT,
    first_name   TEXT,
    login_at     TEXT,
    last_msg_at  TEXT,
    new_today    INTEGER DEFAULT 0
);
CREATE TABLE IF NOT EXISTS msgs(
    id       INTEGER PRIMARY KEY AUTOINCREMENT,
    account  TEXT NOT NULL,
    chat_id  INTEGER,
    chat_title TEXT,
    msg_id   INTEGER,
    sender   TEXT,
    ts       TEXT,
    text     TEXT,
    alert    INTEGER DEFAULT 0,
    UNIQUE(account, chat_id, msg_id)
);
CREATE TABLE IF NOT EXISTS state(
    account  TEXT NOT NULL,
    chat_id  INTEGER NOT NULL,
    last_msg_id INTEGER,
    PRIMARY KEY(account, chat_id)
);
CREATE TABLE IF NOT EXISTS settings(
    key    TEXT PRIMARY KEY,
    value  TEXT
);
CREATE INDEX IF NOT EXISTS idx_msgs_ts ON msgs(ts);
CREATE INDEX IF NOT EXISTS idx_msgs_account_ts ON msgs(account, ts);
"""


class Database:
    def __init__(self, path: str):
        os.makedirs(os.path.dirname(os.path.abspath(path)) or ".", exist_ok=True)
        self._lock = threading.RLock()
        self.con = sqlite3.connect(path, check_same_thread=False)
        self.con.row_factory = sqlite3.Row
        with self._lock:
            self.con.execute("PRAGMA journal_mode=WAL")
            self.con.execute("PRAGMA synchronous=NORMAL")
            self.con.executescript(SCHEMA)
            self.con.commit()
            self._migrate_tz_to_cst()

    def _migrate_tz_to_cst(self) -> None:
        """One-shot: rewrite UTC-stamped msgs.ts (+00:00) to UTC+8 (+08:00).

        Pre-0.2.4 rows were written from telethon's UTC-aware datetime;
        everything now stores Beijing time. Marker lives in settings so
        this runs exactly once per database file.
        """
        if self.get_setting("tz_migrated") == "1":
            return
        with self._lock:
            rows = self.con.execute("SELECT id, ts FROM msgs WHERE ts IS NOT NULL AND ts != ''").fetchall()
            n = 0
            for rid, ts in rows:
                try:
                    dt = datetime.fromisoformat(ts)
                except ValueError:
                    continue
                if dt.tzinfo is None:
                    dt = dt.replace(tzinfo=CN_TZ)  # already local — leave as-is
                    continue
                new_ts = dt.astimezone(CN_TZ).isoformat()
                if new_ts != ts:
                    self.con.execute("UPDATE msgs SET ts=? WHERE id=?", (new_ts, rid))
                    n += 1
            # accounts.last_msg_at mirrors msgs.ts — shift it too
            accs = self.con.execute(
                "SELECT user_id, last_msg_at FROM accounts WHERE last_msg_at IS NOT NULL AND last_msg_at != ''"
            ).fetchall()
            for uid, ts in accs:
                try:
                    dt = datetime.fromisoformat(ts)
                    if dt.tzinfo is not None:
                        self.con.execute(
                            "UPDATE accounts SET last_msg_at=? WHERE user_id=?",
                            (dt.astimezone(CN_TZ).isoformat(), uid),
                        )
                except ValueError:
                    pass
            self.set_setting("tz_migrated", "1")
            self.con.commit()
        if n:
            import logging

            logging.getLogger(__name__).info("tz migration: rewrote %d msgs.ts rows to UTC+8", n)

    # ---- accounts ----
    def upsert_account(
        self,
        user_id: int,
        session_path: str,
        phone: str | None,
        username: str | None,
        first_name: str | None,
    ) -> None:
        with self._lock:
            self.con.execute(
                """INSERT INTO accounts(user_id, session_path, phone, username, first_name, login_at)
                   VALUES(?,?,?,?,?,?)
                   ON CONFLICT(user_id) DO UPDATE SET
                       session_path=excluded.session_path,
                       phone=excluded.phone,
                       username=excluded.username,
                       first_name=excluded.first_name""",
                (user_id, session_path, phone, username, first_name, cn_now().isoformat()),
            )
            self.con.commit()

    def list_accounts(self) -> list[dict]:
        with self._lock:
            rows = self.con.execute(
                "SELECT * FROM accounts ORDER BY login_at"
            ).fetchall()
        return [dict(r) for r in rows]

    def get_account(self, user_id: int) -> dict | None:
        with self._lock:
            r = self.con.execute(
                "SELECT * FROM accounts WHERE user_id=?", (user_id,)
            ).fetchone()
        return dict(r) if r else None

    def delete_account(self, user_id: int) -> None:
        with self._lock:
            self.con.execute("DELETE FROM accounts WHERE user_id=?", (user_id,))
            self.con.commit()

    def touch_account_activity(self, user_id: int, ts: str, new_count: int) -> None:
        with self._lock:
            self.con.execute(
                """UPDATE accounts SET last_msg_at=?, new_today=COALESCE(new_today,0)+?
                   WHERE user_id=?""",
                (ts, new_count, user_id),
            )
            self.con.commit()

    def reset_new_today(self) -> None:
        with self._lock:
            self.con.execute("UPDATE accounts SET new_today=0")
            self.con.commit()

    def reset_new_today_if_new_day(self) -> None:
        """Zero the today counter when the calendar day rolled over."""
        today = cn_now().strftime("%Y-%m-%d")
        if self.get_setting("new_today_date") != today:
            self.reset_new_today()
            self.set_setting("new_today_date", today)

    # ---- messages ----
    def insert_msg(
        self,
        account: str,
        chat_id: int,
        chat_title: str,
        msg_id: int,
        sender: str,
        ts: str,
        text: str,
        alert: int,
    ) -> bool:
        """Insert one message. Returns True if it was new."""
        with self._lock:
            before = self.con.total_changes
            self.con.execute(
                """INSERT OR IGNORE INTO msgs(account,chat_id,chat_title,msg_id,sender,ts,text,alert)
                   VALUES(?,?,?,?,?,?,?,?)""",
                (account, chat_id, chat_title, msg_id, sender, ts, text, alert),
            )
            self.con.commit()
            return self.con.total_changes > before

    def last_ts(self, account: str) -> str | None:
        with self._lock:
            r = self.con.execute(
                "SELECT MAX(ts) FROM msgs WHERE account=?", (account,)
            ).fetchone()
        return r[0] if r and r[0] else None

    # ---- incremental state ----
    def last_msg_id(self, account: str, chat_id: int) -> int:
        with self._lock:
            r = self.con.execute(
                "SELECT last_msg_id FROM state WHERE account=? AND chat_id=?",
                (account, chat_id),
            ).fetchone()
        return int(r[0]) if r and r[0] is not None else 0

    def advance_state(self, account: str, chat_id: int, msg_id: int) -> None:
        with self._lock:
            self.con.execute(
                """INSERT INTO state(account,chat_id,last_msg_id) VALUES(?,?,?)
                   ON CONFLICT(account,chat_id) DO UPDATE SET
                       last_msg_id=MAX(last_msg_id, excluded.last_msg_id)""",
                (account, chat_id, msg_id),
            )
            self.con.commit()

    # ---- settings ----
    def get_setting(self, key: str, default: str | None = None) -> str | None:
        with self._lock:
            r = self.con.execute(
                "SELECT value FROM settings WHERE key=?", (key,)
            ).fetchone()
        return r[0] if r else default

    def set_setting(self, key: str, value: str) -> None:
        with self._lock:
            self.con.execute(
                "INSERT OR REPLACE INTO settings(key,value) VALUES(?,?)", (key, value)
            )
            self.con.commit()

    # ---- digest queries ----
    def chat_counts_since(self, cutoff_iso: str) -> list[tuple[str, str, int]]:
        with self._lock:
            return [
                (r[0], r[1], r[2])
                for r in self.con.execute(
                    "SELECT account, chat_title, COUNT(*) FROM msgs WHERE ts>=? "
                    "GROUP BY account, chat_title ORDER BY account, chat_title",
                    (cutoff_iso,),
                ).fetchall()
            ]

    def alert_rows_since(self, cutoff_iso: str) -> list[tuple]:
        with self._lock:
            return [
                tuple(r)
                for r in self.con.execute(
                    "SELECT account, chat_title, sender, ts, text FROM msgs "
                    "WHERE alert=1 AND ts>=? ORDER BY ts DESC",
                    (cutoff_iso,),
                ).fetchall()
            ]

    def messages_recent(self, hours: int = 6, limit: int = 200) -> list[dict]:
        """Newest-first message feed for the UI stream tab."""
        cutoff = (cn_now() - timedelta(hours=hours)).isoformat()
        with self._lock:
            rows = self.con.execute(
                "SELECT account, chat_title, sender, ts, text, alert FROM msgs "
                "WHERE ts >= ? ORDER BY ts DESC, id DESC LIMIT ?",
                (cutoff, limit),
            ).fetchall()
        return [dict(r) for r in rows]

    def chat_titles(self) -> list[str]:
        with self._lock:
            return [r[0] for r in self.con.execute(
                "SELECT DISTINCT chat_title FROM msgs WHERE chat_title IS NOT NULL ORDER BY chat_title"
            ).fetchall()]

    def manual_rows_since(self, cutoff_iso: str, min_len: int, limit: int) -> list[tuple]:
        with self._lock:
            return [
                tuple(r)
                for r in self.con.execute(
                    "SELECT account, chat_title, sender, ts, text FROM msgs "
                    "WHERE alert=0 AND ts>=? AND LENGTH(text)>=? "
                    "ORDER BY ts DESC LIMIT ?",
                    (cutoff_iso, min_len, limit),
                ).fetchall()
            ]

    def close(self) -> None:
        with self._lock:
            self.con.close()
