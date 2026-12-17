"""v0.3 perf/search/matrix/export features."""

import asyncio
from datetime import timedelta

import pytest

from yangmao_tg_tray.config import cn_now
from yangmao_tg_tray.db import Database
from yangmao_tg_tray.digest import generate_digest_input
from yangmao_tg_tray.rpc import RpcServer


def _mk(db, n, base_ts=None, chat="群A", account="a", start=900000):
    """Insert n rows via the batch path, newest at base_ts stepping 10s back.
    `start` shifts the msg_id range so successive batches do not dedup-collide."""
    base_ts = base_ts or cn_now()
    rows = []
    for i in range(n):
        ts = (base_ts - timedelta(seconds=10 * i)).isoformat()
        rows.append((account, 1, chat, start - i, f"user{i % 7}", ts,
                     f"消息 {i} 关键词羊毛 内容", 1 if i % 11 == 0 else 0))
    return db.insert_msgs_batch(rows)


def test_desc_index_exists(db):
    cols = db.con.execute("PRAGMA index_xinfo('idx_msgs_ts')").fetchall()
    assert cols, "idx_msgs_ts missing"
    # v0.3 index is DESC on ts — desc flag is column 3 of index_xinfo
    assert any(r[3] == 1 for r in cols), f"expected DESC column, got {[tuple(r) for r in cols]}"


def test_synchronous_normal(db):
    assert db.con.execute("PRAGMA synchronous").fetchone()[0] == 1  # NORMAL


def test_batch_insert_transactional(db):
    flags = _mk(db, 250)
    assert all(flags)
    assert db.max_msg_id() == 250
    # dedup rows report False and do not duplicate
    rows = [("a", 1, "群A", 900000, "u", cn_now().isoformat(), "重复", 0)]
    assert db.insert_msgs_batch(rows) == [False]
    assert db.max_msg_id() == 250


def test_fts_mirror_synced(db):
    _mk(db, 20)
    n_msgs = db.con.execute("SELECT COUNT(*) FROM msgs").fetchone()[0]
    n_fts = db.con.execute("SELECT COUNT(*) FROM msgs_fts").fetchone()[0]
    assert n_msgs == n_fts == 20


def test_since_id_incremental(db):
    _mk(db, 30)
    first = db.messages_recent(hours=6, limit=10)
    assert len(first) == 10
    assert all("id" in r for r in first)
    watermark = db.max_msg_id()
    _mk(db, 5, start=899000)
    incr = db.messages_recent(hours=6, limit=100, since_id=watermark)
    assert len(incr) == 5
    # incremental comes oldest-first so the client can append in order
    assert [r["id"] for r in incr] == sorted(r["id"] for r in incr)
    assert all(r["id"] > watermark for r in incr)
    assert db.max_msg_id() == watermark + 5


def test_since_id_ignores_hours_window(db):
    """Catch-up rows carry old telegram ts but must still arrive incrementally."""
    _mk(db, 5)
    watermark = db.max_msg_id()
    old = (cn_now() - timedelta(hours=72)).isoformat()
    db.insert_msgs_batch([("a", 1, "群A", 42, "u", old, "三天的旧消息补录", 0)])
    incr = db.messages_recent(hours=1, limit=100, since_id=watermark)
    assert len(incr) == 1
    # …while the windowed initial load correctly excludes it
    assert len(db.messages_recent(hours=1, limit=100)) == 5


@pytest.mark.skipif(not Database(":memory:").fts_ok, reason="trigram unavailable")
def test_search_trigram_chinese(db):
    rows = []
    for i in range(10):
        ts = cn_now().isoformat()
        rows.append(("a", 1, "羊毛群", i + 1, "u", ts, f"今晚八点{'' if i % 2 else '临期'}车位发车", 0))
    db.insert_msgs_batch(rows)
    hits = db.messages_search("临期车位")
    assert len(hits) == 5
    assert all("临期" in h["text"] for h in hits)
    # substring, not token: trigram matches across natural word boundaries
    hits2 = db.messages_search("八点临")
    assert len(hits2) == 5


@pytest.mark.skipif(not Database(":memory:").fts_ok, reason="trigram unavailable")
def test_search_filters(db):
    ts = cn_now().isoformat()
    old = (cn_now() - timedelta(hours=100)).isoformat()
    db.insert_msgs_batch([
        ("a", 1, "羊毛群", 1, "u", ts, "母号共享车位", 0),
        ("a", 2, "技术群", 2, "u", ts, "母号技术讨论", 0),
        ("a", 1, "羊毛群", 3, "u", old, "母号过期消息", 0),
    ])
    assert len(db.messages_search("母号", hours=24)) == 2
    assert len(db.messages_search("母号", chat_filter="羊毛群", hours=24)) == 1
    assert len(db.messages_search("母号", chat_filter=["羊毛群", "技术群"], hours=200)) == 3
    # quote-in-query does not blow up FTS escaping
    assert db.messages_search('母号"共享', hours=24) == []


@pytest.mark.skipif(not Database(":memory:").fts_ok, reason="trigram unavailable")
def test_search_short_query_falls_back_to_scan(db):
    db.insert_msgs_batch([("a", 1, "g", 1, "u", cn_now().isoformat(), "车位", 0)])
    hits = db.messages_search("车")  # 1 char — below the trigram minimum
    assert len(hits) == 1


def test_msg_count_since(db):
    _mk(db, 12)
    cutoff = (cn_now() - timedelta(hours=1)).isoformat()
    assert db.msg_count_since("a", cutoff) == 12
    assert db.msg_count_since("nobody", cutoff) == 0


def test_digest_input_structure(db):
    rows = [
        ("a", 1, "羊毛群", 1, "张三", cn_now().isoformat(), "普通消息一条", 0),
        ("a", 1, "羊毛群", 2, "李四", cn_now().isoformat(), "临期车位告警内容", 1),
        ("b", 2, "技术群", 3, "王五", cn_now().isoformat(), "技术讨论内容", 0),
    ]
    db.insert_msgs_batch(rows)
    md = generate_digest_input(db, hours=6)
    assert "## 告警置顶" in md
    assert "临期车位告警内容" in md.split("## 群")[0]  # pinned above the groups
    assert "## 群：羊毛群（2 条）" in md
    assert "## 群：技术群（1 条）" in md
    assert "[a] 张三" in md and "[b] 王五" in md
    # alert flag marker present on the in-group row too
    assert "李四 ⚠️" in md
    # chat filter narrows the export
    md2 = generate_digest_input(db, hours=6, chats=["技术群"])
    assert "羊毛群" not in md2.split("告警置顶")[1] or "技术群" in md2
    assert "## 群：技术群" in md2


def test_export_rpc_writes_file(tmp_path):
    s = RpcServer(home=str(tmp_path))
    try:
        s.db.insert_msgs_batch([("a", 1, "群", 1, "u", cn_now().isoformat(), "导出内容测试", 0)])
        out = asyncio.run(s.export_digest_input({"hours": 6}))
        import os
        assert os.path.exists(out["path"])
        assert out["path"].startswith(s.paths.exports_dir)
        assert "导出内容测试" in out["markdown"]
        assert out["chars"] == len(out["markdown"])
    finally:
        s.db.close()


def test_account_stats_rpc(tmp_path):
    s = RpcServer(home=str(tmp_path))
    try:
        s.db.upsert_account(1, "/x/1.session", None, "alice", "Alice")
        s.db.insert_msgs_batch([("alice", 1, "g", 1, "u", cn_now().isoformat(), "消息内容测试一下", 0)])
        out = asyncio.run(s.account_stats({}))
        assert len(out["stats"]) == 1
        st = out["stats"][0]
        assert st["account"] == "alice"
        assert st["msgs_1h"] == 1
        # no listener running in tests → polling light
        assert st["light"] == "yellow"
    finally:
        s.db.close()


def test_search_rpc(tmp_path):
    s = RpcServer(home=str(tmp_path))
    try:
        s.db.insert_msgs_batch([("a", 1, "群", 1, "u", cn_now().isoformat(), "拼车车位今晚开", 0)])
        out = asyncio.run(s.messages_search({"query": "拼车", "hours": 6}))
        assert len(out["messages"]) == 1
        out2 = asyncio.run(s.messages_search({"query": "", "hours": 6}))
        assert out2["messages"] == []
    finally:
        s.db.close()


def test_join_chats_validation(tmp_path):
    s = RpcServer(home=str(tmp_path))
    try:
        out = asyncio.run(s.join_chats({"links": [], "user_ids": [1]}))
        assert "error" in out
    finally:
        s.db.close()
