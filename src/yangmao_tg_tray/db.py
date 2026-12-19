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
CREATE TABLE IF NOT EXISTS candidates(
    chat_id    INTEGER PRIMARY KEY,
    title      TEXT,
    username   TEXT,
    members    INTEGER,
    first_seen TEXT,
    status     TEXT NOT NULL DEFAULT 'pending'
);
CREATE INDEX IF NOT EXISTS idx_msgs_account_ts ON msgs(account, ts);
"""

# v0.3 objects: DESC ts index, FTS5 trigram mirror + sync triggers.
# Owned by _migrate_v03 (marker-guarded) so pre-existing databases with the
# legacy ascending idx_msgs_ts get it dropped and rebuilt exactly once.
V03_SCHEMA = """
CREATE INDEX IF NOT EXISTS idx_msgs_ts ON msgs(ts DESC);
CREATE TRIGGER IF NOT EXISTS msgs_fts_ins AFTER INSERT ON msgs BEGIN
    INSERT INTO msgs_fts(rowid, text) VALUES (new.id, new.text);
END;
CREATE TRIGGER IF NOT EXISTS msgs_fts_del AFTER DELETE ON msgs BEGIN
    INSERT INTO msgs_fts(msgs_fts, rowid, text) VALUES ('delete', old.id, old.text);
END;
CREATE TRIGGER IF NOT EXISTS msgs_fts_upd AFTER UPDATE ON msgs BEGIN
    INSERT INTO msgs_fts(msgs_fts, rowid, text) VALUES ('delete', old.id, old.text);
    INSERT INTO msgs_fts(rowid, text) VALUES (new.id, new.text);
END;
"""

INSERT_MSG_SQL = (
    "INSERT OR IGNORE INTO msgs(account,chat_id,chat_title,msg_id,sender,ts,text,alert,media_type,media_path)"
    " VALUES(?,?,?,?,?,?,?,?,?,?)"
)

MSG_COLS = "id, account, chat_id, chat_title, msg_id, sender, ts, text, alert, media_type, media_path"


class Database:
    def __init__(self, path: str):
        os.makedirs(os.path.dirname(os.path.abspath(path)) or ".", exist_ok=True)
        self._lock = threading.RLock()
        self.con = sqlite3.connect(path, check_same_thread=False)
        self.con.row_factory = sqlite3.Row
        self.fts_ok = False
        with self._lock:
            self.con.execute("PRAGMA journal_mode=WAL")
            self.con.execute("PRAGMA synchronous=NORMAL")
            self.con.executescript(SCHEMA)
            self.con.commit()
            self._migrate_tz_to_cst()
            self._migrate_media_columns()
            self._migrate_v03()

    def _migrate_media_columns(self) -> None:
        """msgs gains media_type / media_path for the photo-capture pipeline.

        Idempotent ALTER on live databases — CREATE TABLE only covers fresh
        files, and a column that already exists in either form must never
        raise. Values stay NULL on pre-existing rows: media capture starts
        at insert time, there is nothing to backfill.
        """
        cols = {r[1] for r in self.con.execute("PRAGMA table_info(msgs)").fetchall()}
        for col in ("media_type", "media_path"):
            if col not in cols:
                self.con.execute(f"ALTER TABLE msgs ADD COLUMN {col} TEXT")
        self.con.commit()

    def _migrate_v03(self) -> None:
        """One-shot: DESC ts index + FTS5 trigram mirror with sync triggers.

        The trigram tokenizer (sqlite >= 3.34) is what makes Chinese substring
        search work — unicode61 does not tokenize CJK at all. If trigram is
        unavailable the FTS layer is skipped entirely and search degrades to
        an instr() scan rather than silently matching nothing.
        """
        if self.get_setting("v03_migrated") == "1":
            self.fts_ok = True
            return
        with self._lock:
            # legacy v0.2.x index with the same name is ascending — drop it
            self.con.execute("DROP INDEX IF EXISTS idx_msgs_ts")
            try:
                self.con.execute(
                    "CREATE VIRTUAL TABLE IF NOT EXISTS msgs_fts USING fts5("
                    "text, content=msgs, content_rowid=id, tokenize='trigram')"
                )
                self.fts_ok = True
            except sqlite3.OperationalError as e:
                import logging

                logging.getLogger(__name__).warning("fts5 trigram unavailable, search falls back to scan: %s", e)
                self.fts_ok = False
            self.con.executescript(V03_SCHEMA)
            if self.fts_ok:
                # backfill pre-existing rows into the mirror exactly once
                self.con.execute("INSERT INTO msgs_fts(msgs_fts) VALUES('rebuild')")
            self.set_setting("v03_migrated", "1")
            self.con.commit()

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
        media_type: str | None = None,
        media_path: str | None = None,
    ) -> bool:
        """Insert one message. Returns True if it was new."""
        with self._lock:
            cur = self.con.execute(
                INSERT_MSG_SQL,
                (account, chat_id, chat_title, msg_id, sender, ts, text, alert,
                 media_type or "", media_path or ""),
            )
            self.con.commit()
            return cur.rowcount > 0

    def insert_msgs_batch(self, rows: list[tuple]) -> list[bool]:
        """Insert many rows inside ONE transaction — single commit at the end.

        rows: 8- or 10-tuples (account, chat_id, chat_title, msg_id, sender,
        ts, text, alert[, media_type, media_path]) — 8-tuples stay valid so
        callers built before the media columns do not break. Returns per-row
        inserted flags (False = dedup-hit, row existed).
        FTS sync happens inside the same transaction via the msgs_fts triggers.
        """
        flags: list[bool] = []
        with self._lock:
            try:
                for r in rows:
                    if len(r) == 8:
                        r = (*r, "", "")
                    cur = self.con.execute(INSERT_MSG_SQL, r)
                    flags.append(cur.rowcount > 0)
                self.con.commit()
            except Exception:
                self.con.rollback()
                raise
        return flags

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

    # ---- group autodiscovery candidates ----
    def upsert_candidates(self, rows: list[tuple]) -> int:
        """Insert freshly-discovered chats; refresh title/username/members of
        rows already known. rows: (chat_id, title, username, members) tuples.
        status and first_seen are never rewritten — an ignored or watching
        chat stays out of the pending list on later sightings. Returns the
        number of rows written (inserts + refreshes)."""
        if not rows:
            return 0
        now = cn_now().isoformat(timespec="seconds")
        n = 0
        with self._lock:
            try:
                for chat_id, title, username, members in rows:
                    cur = self.con.execute(
                        """INSERT INTO candidates(chat_id,title,username,members,first_seen,status)
                           VALUES(?,?,?,?,?,'pending')
                           ON CONFLICT(chat_id) DO UPDATE SET
                               title=excluded.title,
                               username=excluded.username,
                               members=excluded.members""",
                        (chat_id, title, username, members, now),
                    )
                    n += cur.rowcount
                self.con.commit()
            except Exception:
                self.con.rollback()
                raise
        return n

    def list_candidates(self, status: str | None = "pending") -> list[dict]:
        sql = "SELECT chat_id,title,username,members,first_seen,status FROM candidates"
        params: tuple = ()
        if status:
            sql += " WHERE status=?"
            params = (status,)
        sql += " ORDER BY first_seen DESC, chat_id DESC"
        with self._lock:
            rows = self.con.execute(sql, params).fetchall()
        return [dict(r) for r in rows]

    def get_candidate(self, chat_id: int) -> dict | None:
        with self._lock:
            r = self.con.execute(
                "SELECT chat_id,title,username,members,first_seen,status FROM candidates WHERE chat_id=?",
                (chat_id,),
            ).fetchone()
        return dict(r) if r else None

    def set_candidate_status(self, chat_id: int, status: str) -> None:
        with self._lock:
            self.con.execute(
                "UPDATE candidates SET status=? WHERE chat_id=?", (status, chat_id)
            )
            self.con.commit()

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

    def messages_recent(self, hours: int = 6, limit: int = 200, since_id: int = 0) -> list[dict]:
        """Message feed for the UI stream tab.

        since_id=0  → newest-first windowed history (initial load).
        since_id>0  → rows with id > since_id, oldest-first (incremental pull);
                      the hours window does not apply — insertion order is the
                      watermark, so catch-up rows with old ts still arrive.
        """
        with self._lock:
            if since_id:
                rows = self.con.execute(
                    f"SELECT {MSG_COLS} FROM msgs WHERE id > ? ORDER BY id ASC LIMIT ?",
                    (since_id, limit),
                ).fetchall()
            else:
                cutoff = (cn_now() - timedelta(hours=hours)).isoformat()
                rows = self.con.execute(
                    f"SELECT {MSG_COLS} FROM msgs "
                    "WHERE ts >= ? ORDER BY ts DESC, id DESC LIMIT ?",
                    (cutoff, limit),
                ).fetchall()
        return [dict(r) for r in rows]

    def max_msg_id(self) -> int:
        """Largest rowid in msgs — the incremental watermark. O(1) on AUTOINCREMENT."""
        with self._lock:
            r = self.con.execute("SELECT MAX(id) FROM msgs").fetchone()
        return int(r[0]) if r and r[0] is not None else 0

    def msg_count_since(self, account: str, cutoff_iso: str) -> int:
        with self._lock:
            r = self.con.execute(
                "SELECT COUNT(*) FROM msgs WHERE account=? AND ts>=?",
                (account, cutoff_iso),
            ).fetchone()
        return int(r[0]) if r else 0

    def messages_search(
        self,
        query: str,
        chat_filter=None,
        hours: int = 24,
        limit: int = 200,
    ) -> list[dict]:
        """Full-text search over msgs.text, newest-first.

        FTS5 trigram path for len(query) >= 3 (trigrams cannot match shorter
        terms); shorter queries degrade to instr() substring scan, which is
        also the fallback when the trigram tokenizer is unavailable.
        chat_filter: None, one title, or a list of titles (exact match).
        """
        query = (query or "").strip()
        if not query:
            return []
        cutoff = (cn_now() - timedelta(hours=hours)).isoformat()

        titles: list[str] = []
        if isinstance(chat_filter, str) and chat_filter:
            titles = [chat_filter]
        elif isinstance(chat_filter, (list, tuple)):
            titles = [str(t) for t in chat_filter if t]
        chat_sql = ""
        params: list = []
        if titles:
            chat_sql = " AND m.chat_title IN (" + ",".join("?" * len(titles)) + ")"
            params.extend(titles)

        with self._lock:
            if self.fts_ok and len(query) >= 3:
                # phrase-quoting gives substring semantics under trigram;
                # embedded quotes are doubled per FTS5 escaping rules
                phrase = '"' + query.replace('"', '""') + '"'
                rows = self.con.execute(
                    f"SELECT {self._cols('m')} FROM msgs m JOIN msgs_fts f ON f.rowid = m.id "
                    "WHERE msgs_fts MATCH ? AND m.ts >= ?" + chat_sql +
                    " ORDER BY m.ts DESC, m.id DESC LIMIT ?",
                    [phrase, cutoff, *params, limit],
                ).fetchall()
            else:
                rows = self.con.execute(
                    f"SELECT {self._cols('m')} FROM msgs m "
                    "WHERE instr(m.text, ?) > 0 AND m.ts >= ?" + chat_sql +
                    " ORDER BY m.ts DESC, m.id DESC LIMIT ?",
                    [query, cutoff, *params, limit],
                ).fetchall()
        return [dict(r) for r in rows]

    @staticmethod
    def _cols(prefix: str) -> str:
        return ", ".join(f"{prefix}.{c}" for c in MSG_COLS.split(", "))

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

    def chat_msg_rows_since(self, cutoff_iso: str, chats: list[str] | None = None,
                            limit: int = 1000) -> list[dict]:
        """Chronological rows for the AI export pipeline, grouped upstream.

        chats: optional exact-title whitelist. limit caps total rows so the
        export stays paste-able into an LLM context window.
        """
        sql = f"SELECT {MSG_COLS} FROM msgs WHERE ts >= ?"
        params: list = [cutoff_iso]
        if chats:
            sql += " AND chat_title IN (" + ",".join("?" * len(chats)) + ")"
            params.extend(chats)
        # newest-first cap, then flipped chronological by the caller — a cap
        # must drop the OLDEST context, not the newest
        sql += " ORDER BY ts DESC, id DESC LIMIT ?"
        params.append(limit)
        with self._lock:
            rows = self.con.execute(sql, params).fetchall()
        return [dict(r) for r in rows]

    def close(self) -> None:
        with self._lock:
            self.con.close()
