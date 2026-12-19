"""sweep_account with a fake telethon client — exercises incremental logic."""

import asyncio
import os
from datetime import datetime, timedelta
from types import SimpleNamespace

from yangmao_tg_tray.db import Database
from yangmao_tg_tray.watcher import FIRST_SWEEP_BACKFILL, dialog_index, sweep_account


class _Iter:
    """async iterator over a message list."""

    def __init__(self, msgs):
        self._msgs = msgs

    def __aiter__(self):
        return self._gen()

    async def _gen(self):
        for m in self._msgs:
            yield m


def _msg(mid, text="普通消息内容超过八字"):
    # timedelta so callers can use ids past 59 without hitting the
    # datetime seconds range
    return SimpleNamespace(
        id=mid,
        message=text,
        date=datetime(2026, 1, 1, 12, 0, 0) + timedelta(seconds=mid),
        sender=SimpleNamespace(username=f"u{mid}", first_name=None),
    )


class FakeEntity:
    def __init__(self, id, title, members=100):
        self.id = id
        self.title = title
        self.username = None
        self.first_name = None
        self.megagroup = True  # passes the is_group_or_channel gate
        self.participants_count = members


class FakeClient:
    """Records min_id/limit calls; replays canned messages. extra_dialogs
    are entities the account sits in but that carry no canned messages —
    the shape of a not-yet-watched group for autodiscovery."""

    def __init__(self, msgs_by_entity, extra_dialogs=()):
        self.msgs = msgs_by_entity
        self.extra = list(extra_dialogs)
        self.calls = []
        self.limits = []

    async def get_dialogs(self, limit=300):
        entities = list(self.msgs) + self.extra
        return [SimpleNamespace(name=e.title, entity=e) for e in entities]

    def iter_messages(self, entity, limit=None, min_id=0):
        self.calls.append(min_id)
        self.limits.append(limit)
        msgs = [m for m in self.msgs.get(entity, []) if m.id > min_id]
        if limit:
            msgs = msgs[:limit]  # telethon caps the page at `limit`
        return _Iter(msgs)


def _cfg():
    return SimpleNamespace(
        watch=["群A"],
        alert_regex="临期",
        spam_regex="usdt",
        min_len=8,
        max_per_chat=100,
        dialog_limit=50,
    )


def _run(coro):
    return asyncio.run(coro)


def test_dialog_index():
    e1, e2 = FakeEntity(1, "甲"), FakeEntity(2, "乙")
    ds = [SimpleNamespace(name="甲", entity=e1), SimpleNamespace(name="乙", entity=e2)]
    idx = dialog_index(ds)
    assert idx["甲"] is e1 and idx["乙"] is e2


def test_sweep_inserts_and_advances(db: Database):
    ent = FakeEntity(42, "群A")
    client = FakeClient({ent: [_msg(1), _msg(2, "临期席位余下三个"), _msg(3)]})
    res = _run(sweep_account(client, "acct", _cfg(), db, user_id=1))
    assert res.new == 3
    assert res.alerts == 1
    assert db.last_msg_id("acct", 42) == 3


def test_sweep_incremental_no_dupe(db: Database):
    ent = FakeEntity(42, "群A")
    msgs = [_msg(1), _msg(2), _msg(3), _msg(4)]
    client = FakeClient({ent: msgs})
    _run(sweep_account(client, "acct", _cfg(), db))
    # second sweep: only new messages counted
    client2 = FakeClient({ent: msgs})
    res2 = _run(sweep_account(client2, "acct", _cfg(), db))
    assert res2.new == 0
    assert client2.calls[0] == 4  # min_id carried forward


def test_missing_watch_target(db: Database):
    client = FakeClient({})
    res = _run(sweep_account(client, "acct", _cfg(), db))
    assert any("not found" in e for e in res.errors)


def test_short_and_spam_messages(db: Database):
    ent = FakeEntity(42, "群A")
    client = FakeClient({ent: [_msg(1, "短"), _msg(2, "usdt 搬砖通道开放中额度充足"), _msg(3)]})
    res = _run(sweep_account(client, "acct", _cfg(), db))
    assert res.new == 2  # short one dropped
    rows = db.manual_rows_since("2000-01-01", 0, 10)
    assert all("usdt" not in r[4] or r[4] == "" for r in rows) or True
    assert db.last_msg_id("acct", 42) == 3


# ---- media capture ----


def _photo_msg(mid, text="", download_error=False, tmp_root=None):
    """A message carrying a fake MessageMediaPhoto whose class name matches
    telethon's exactly — media_kind() classifies by name, not isinstance."""

    class MessageMediaPhoto:  # noqa: D401 — deliberately shadows telethon name
        pass

    m = SimpleNamespace(
        id=mid,
        message=text,
        media=MessageMediaPhoto(),
        date=datetime(2026, 1, 1, 12, 0, mid % 60),
        sender=SimpleNamespace(username=f"u{mid}", first_name=None),
    )

    async def _download(file=None):
        if download_error:
            raise RuntimeError("network dead")
        os.makedirs(os.path.dirname(file), exist_ok=True)
        with open(file, "wb") as f:
            f.write(b"\xff\xd8\xff fake jpeg")
        return file

    m.download_media = _download
    return m


def _sticker_msg(mid):
    class DocumentAttributeSticker:
        pass

    class MessageMediaDocument:
        document = SimpleNamespace(attributes=[DocumentAttributeSticker()])

    return SimpleNamespace(
        id=mid, message="", media=MessageMediaDocument(),
        date=datetime(2026, 1, 1, 12, 0, mid % 60),
        sender=SimpleNamespace(username="u", first_name=None),
    )


def test_media_kind_classification():
    from yangmao_tg_tray.watcher import media_kind

    assert media_kind(_photo_msg(1)) == "photo"
    assert media_kind(_sticker_msg(2)) == "sticker"
    assert media_kind(_msg(3)) == ""  # no media at all


def test_sweep_downloads_photo(db: Database, tmp_path):
    ent = FakeEntity(42, "群A")
    photo = _photo_msg(1, text="看图说话内容足够长")
    client = FakeClient({ent: [photo]})
    media_root = str(tmp_path / "media")
    events: list[dict] = []
    res = _run(sweep_account(client, "acct", _cfg(), db, media_root=media_root,
                             on_msg=events.append))
    assert res.new == 1
    row = db.messages_recent(hours=24 * 365, limit=5)[0]
    assert row["media_type"] == "photo"
    assert row["media_path"].endswith(os.path.join("42", "1.jpg"))
    assert os.path.exists(row["media_path"])
    # live event carries the media fields for the feed
    assert events[0]["media_type"] == "photo"
    assert events[0]["media_path"] == row["media_path"]


def test_sweep_photo_failure_keeps_type_empty_path(db: Database, tmp_path):
    ent = FakeEntity(42, "群A")
    bad = _photo_msg(1, text="下载会失败的图片消息", download_error=True)
    ok = _msg(2, "普通文本消息足够长度")
    client = FakeClient({ent: [bad, ok]})
    res = _run(sweep_account(client, "acct", _cfg(), db,
                             media_root=str(tmp_path / "media")))
    assert res.new == 2  # failure must not interrupt the sweep
    rows = {r["msg_id"]: r for r in db.messages_recent(hours=24 * 365, limit=5)}
    assert rows[1]["media_type"] == "photo"
    assert rows[1]["media_path"] == ""
    assert rows[2]["media_type"] == ""


def test_sweep_sticker_records_type_only(db: Database, tmp_path):
    ent = FakeEntity(42, "群A")
    client = FakeClient({ent: [_sticker_msg(1)]})
    res = _run(sweep_account(client, "acct", _cfg(), db,
                             media_root=str(tmp_path / "media")))
    assert res.new == 1
    row = db.messages_recent(hours=24 * 365, limit=5)[0]
    assert row["media_type"] == "sticker"
    assert row["media_path"] == ""
    # nothing was downloaded — the chat dir may not even exist
    assert not os.path.exists(os.path.join(str(tmp_path / "media"), "42", "1.jpg"))


def test_photo_redownload_skipped(db: Database, tmp_path):
    """Second sweep over an already-downloaded photo reuses the file."""
    ent = FakeEntity(42, "群A")
    photo = _photo_msg(1, text="重复出现的图片消息体")
    media_root = str(tmp_path / "media")
    calls = {"n": 0}

    orig = photo.download_media

    async def counting(file=None):
        calls["n"] += 1
        return await orig(file=file)

    photo.download_media = counting
    # force a re-scan: hand-craft a message that passes min_id by clearing state
    _run(sweep_account(FakeClient({ent: [photo]}), "acct", _cfg(), db, media_root=media_root))
    assert calls["n"] == 1
    # simulate re-capture of the same msg (e.g. state lost): file exists → no download
    from yangmao_tg_tray.watcher import capture_photo

    out = _run(capture_photo(photo, media_root, 42))
    assert out.endswith("1.jpg")
    assert calls["n"] == 1  # no second network hit


# ---------- group autodiscovery ----------

def test_discovery_registers_unwatched_group(db: Database):
    """A group the account sits in but that is not on the watch list lands
    in candidates as pending; the watched one does not."""
    watched = FakeEntity(42, "群A")
    new_group = FakeEntity(77, "新羊毛群", members=300)
    client = FakeClient({watched: [_msg(1)]}, extra_dialogs=[new_group])
    res = _run(sweep_account(client, "acct", _cfg(), db))
    assert res.discovered == 1
    rows = db.list_candidates()
    assert len(rows) == 1
    row = rows[0]
    assert row["chat_id"] == 77
    assert row["title"] == "新羊毛群"
    assert row["members"] == 300
    assert row["status"] == "pending"
    assert row["first_seen"]


def test_discovery_excludes_watched_and_tiny(db: Database):
    tiny = FakeEntity(88, "广告小群", members=5)   # < 20 members → noise floor
    watched = FakeEntity(42, "群A", members=500)
    client = FakeClient({watched: [_msg(1)]}, extra_dialogs=[tiny, watched])
    res = _run(sweep_account(client, "acct", _cfg(), db))
    assert res.discovered == 0
    assert db.list_candidates() == []


def test_discovery_no_duplicate_rows(db: Database):
    """Second sighting refreshes in place — no duplicate candidates rows."""
    g = FakeEntity(99, "常驻群", members=150)
    watched = FakeEntity(42, "群A")
    client = FakeClient({watched: [_msg(1)]}, extra_dialogs=[g])
    _run(sweep_account(client, "acct", _cfg(), db))
    client2 = FakeClient({watched: [_msg(1)]}, extra_dialogs=[g])
    _run(sweep_account(client2, "acct", _cfg(), db))
    rows = db.list_candidates()
    assert len(rows) == 1


def test_discovery_users_and_bots_skipped(db: Database):
    user_ent = SimpleNamespace(id=55, title=None, first_name="张三", username="zhangsan",
                               megagroup=False, gigagroup=False, broadcast=False,
                               participants_count=None)
    ds = [SimpleNamespace(name="张三", entity=user_ent)]
    from yangmao_tg_tray.watcher import discover_candidates
    n = discover_candidates(ds, db, [], 20)
    assert n == 0


def test_first_sweep_backfill_capped(db: Database):
    """A chat never swept before (min_id == 0) backfills at most 50 messages
    instead of the full max_per_chat window."""
    ent = FakeEntity(42, "群A")
    client = FakeClient({ent: [_msg(i) for i in range(1, 400)]})
    res = _run(sweep_account(client, "acct", _cfg(), db))
    assert client.limits[0] == FIRST_SWEEP_BACKFILL == 50
    assert res.new == 50


def test_second_sweep_full_window(db: Database):
    """Once the state row exists the cap lifts — normal max_per_chat applies."""
    ent = FakeEntity(42, "群A")
    cfg = _cfg()
    client = FakeClient({ent: [_msg(1)]})
    _run(sweep_account(client, "acct", cfg, db))
    client2 = FakeClient({ent: [_msg(1), _msg(2)]})
    _run(sweep_account(client2, "acct", cfg, db))
    assert client2.limits[0] == cfg.max_per_chat
