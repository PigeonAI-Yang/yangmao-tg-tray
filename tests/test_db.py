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


def test_media_columns_upgrade_from_legacy_db(tmp_path):
    """Legacy v0.3 db (msgs without media columns) must gain them on open.

    Seeds the schema exactly as the pre-media SCHEMA produced it — same
    table shape, minus media_type/media_path — then reopens through
    Database() and asserts the ALTER path ran.
    """
    import sqlite3

    from yangmao_tg_tray.db import SCHEMA, Database

    dbfile = str(tmp_path / "legacy.db")
    legacy_schema = SCHEMA  # pre-media shape has no media columns
    assert "media_type" not in legacy_schema
    con = sqlite3.connect(dbfile)
    con.executescript(legacy_schema)
    con.execute(
        "INSERT INTO msgs(account,chat_id,chat_title,msg_id,sender,ts,text,alert)"
        " VALUES('a',1,'g',1,'s','2026-01-01T00:00:00+08:00','legacy row',0)"
    )
    con.commit()
    con.close()

    d = Database(dbfile)
    cols = {r[1] for r in d.con.execute("PRAGMA table_info(msgs)").fetchall()}
    assert "media_type" in cols
    assert "media_path" in cols
    # pre-existing rows survive with empty media fields, not NULL crashes
    rows = d.messages_recent(hours=24 * 365 * 10, limit=10)
    assert len(rows) == 1
    assert rows[0]["text"] == "legacy row"
    assert rows[0]["media_type"] in (None, "")
    assert rows[0]["media_path"] in (None, "")
    # inserts after upgrade populate the new columns
    assert d.insert_msg("a", 1, "g", 2, "s", "2026-01-02T00:00:00+08:00", "new row", 0,
                        media_type="photo", media_path="/x/1.jpg")
    rows2 = d.messages_recent(hours=24 * 365 * 10, limit=10)
    newest = [r for r in rows2 if r["msg_id"] == 2][0]
    assert newest["media_type"] == "photo"
    assert newest["media_path"] == "/x/1.jpg"
    d.close()


def test_media_migration_idempotent(tmp_path):
    """Reopening an already-migrated db must not raise duplicate-column."""
    from yangmao_tg_tray.db import Database

    dbfile = str(tmp_path / "twice.db")
    d1 = Database(dbfile)
    d1.close()
    d2 = Database(dbfile)
    cols = [r[1] for r in d2.con.execute("PRAGMA table_info(msgs)").fetchall()]
    assert cols.count("media_type") == 1
    assert cols.count("media_path") == 1
    d2.close()


def test_batch_insert_media_and_legacy_tuples(db):
    """10-tuples carry media; pre-media 8-tuples still insert."""
    rows = [
        ("a", 1, "g", 1, "s", "2026-01-01T00:00:00+08:00", "photo msg text", 0, "photo", "/m/1/1.jpg"),
        ("a", 1, "g", 2, "s", "2026-01-01T00:01:00+08:00", "plain msg text", 0),
    ]
    flags = db.insert_msgs_batch(rows)
    assert flags == [True, True]
    got = db.messages_recent(hours=24 * 365, limit=10)
    by_id = {r["msg_id"]: r for r in got}
    assert by_id[1]["media_type"] == "photo"
    assert by_id[1]["media_path"] == "/m/1/1.jpg"
    assert by_id[2]["media_type"] == ""
    assert by_id[2]["media_path"] == ""


def test_media_cols_in_search_results(db):
    db.insert_msg("a", 1, "g", 1, "s", "2026-01-01T00:00:00+08:00",
                  "临期席位开放中", 1, media_type="video")
    rows = db.messages_search("临期席位", hours=24 * 365)
    assert rows
    assert rows[0]["media_type"] == "video"
    assert "media_path" in rows[0]


# ---------- group autodiscovery candidates ----------

def test_candidate_upsert_refreshes_metadata(db):
    db.upsert_candidates([(1, "群甲", "jiagroup", 100)])
    row = db.get_candidate(1)
    assert row["title"] == "群甲" and row["username"] == "jiagroup"
    assert row["members"] == 100 and row["status"] == "pending"
    first_seen = row["first_seen"]
    # re-sighting refreshes title/members but keeps first_seen and status
    db.upsert_candidates([(1, "群甲(新名)", "jiagroup", 120)])
    row2 = db.get_candidate(1)
    assert row2["title"] == "群甲(新名)" and row2["members"] == 120
    assert row2["first_seen"] == first_seen
    assert row2["status"] == "pending"


def test_candidate_status_filter(db):
    db.upsert_candidates([(1, "a", None, 50), (2, "b", None, 60), (3, "c", None, 70)])
    db.set_candidate_status(2, "ignored")
    db.set_candidate_status(3, "watching")
    pending = db.list_candidates("pending")
    assert [r["chat_id"] for r in pending] == [1]
    everything = db.list_candidates(None)
    assert len(everything) == 3
