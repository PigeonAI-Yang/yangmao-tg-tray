def test_wal_mode(db):
    mode = db.con.execute("PRAGMA journal_mode").fetchone()[0]
    assert mode.lower() == "wal"


def test_account_upsert_and_list(db):
    db.upsert_account(1, "/a/1.session", "123", "alice", "Alice")
    db.upsert_account(1, "/a/1.session", "123", "alice2", "Alice2")
    db.upsert_account(2, "/a/2.session", None, "bob", "Bob")
    rows = db.list_accounts()
    assert len(rows) == 2
    assert rows[0]["username"] == "alice2"
    assert rows[0]["login_at"]


def test_msg_dedup(db):
    assert db.insert_msg("a", 5, "chat", 1, "s", "2026-01-01T00:00", "hello world", 0)
    assert not db.insert_msg("a", 5, "chat", 1, "s", "2026-01-01T00:00", "hello world", 0)
    # different account → separate namespace
    assert db.insert_msg("b", 5, "chat", 1, "s", "2026-01-01T00:00", "hello world", 0)


def test_state_monotonic(db):
    assert db.last_msg_id("a", 7) == 0
    db.advance_state("a", 7, 10)
    db.advance_state("a", 7, 5)   # regression guarded
    assert db.last_msg_id("a", 7) == 10
    assert db.last_msg_id("b", 7) == 0


def test_touch_and_reset(db):
    db.upsert_account(9, "p", None, "u", "N")
    db.touch_account_activity(9, "2026-01-01T01:00", 3)
    db.touch_account_activity(9, "2026-01-01T02:00", 4)
    acc = db.get_account(9)
    assert acc["new_today"] == 7
    assert acc["last_msg_at"] == "2026-01-01T02:00"
    db.reset_new_today()
    assert db.get_account(9)["new_today"] == 0


def test_messages_recent_beijing(db):
    """msgs.ts stores Beijing time (+08:00); cutoff must compare in the same frame."""
    from datetime import timedelta

    from yangmao_tg_tray.config import cn_now

    now_cn = cn_now()
    recent = (now_cn - timedelta(hours=1)).isoformat()
    old = (now_cn - timedelta(hours=20)).isoformat()
    db.insert_msg("a", 1, "g", 1, "s", recent, "fresh message here", 0)
    db.insert_msg("a", 1, "g", 2, "s", old, "stale message here", 0)
    rows = db.messages_recent(hours=6, limit=10)
    assert len(rows) == 1
    assert rows[0]["text"] == "fresh message here"
    assert rows[0]["ts"].endswith("+08:00")
    titles = db.chat_titles()
    assert titles == ["g"]


def test_tz_migration_utc_to_cst(tmp_path):
    """Pre-0.2.4 rows stored UTC (+00:00) get rewritten to +08:00 once."""
    from yangmao_tg_tray.db import Database

    dbfile = str(tmp_path / "mig.db")
    # seed a db, inject a UTC-stamped row, clear the marker, reopen → migrate
    d = Database(dbfile)
    d.insert_msg("a", 1, "g", 1, "s", "2026-12-17T06:00:00+00:00", "utc row", 0)
    d.set_setting("tz_migrated", "")  # force re-run path is skipped; instead delete marker
    d.con.execute("DELETE FROM settings WHERE key='tz_migrated'")
    d.con.commit()
    d.close()
    d2 = Database(dbfile)  # __init__ runs migration
    row = d2.con.execute("SELECT ts FROM msgs WHERE msg_id=1").fetchone()
    assert row["ts"] == "2026-12-17T14:00:00+08:00"
    assert d2.get_setting("tz_migrated") == "1"
    d2.close()


def test_settings_roundtrip(db):
    assert db.get_setting("k") is None
    db.set_setting("k", "v")
    assert db.get_setting("k") == "v"
    db.set_setting("k", "v2")
    assert db.get_setting("k") == "v2"
