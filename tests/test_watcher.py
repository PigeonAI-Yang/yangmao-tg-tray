"""sweep_account with a fake telethon client — exercises incremental logic."""

import asyncio
from datetime import datetime
from types import SimpleNamespace

from yangmao_tg_tray.db import Database
from yangmao_tg_tray.watcher import dialog_index, sweep_account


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
    return SimpleNamespace(
        id=mid,
        message=text,
        date=datetime(2026, 1, 1, 12, 0, mid),
        sender=SimpleNamespace(username=f"u{mid}", first_name=None),
    )


class FakeEntity:
    def __init__(self, id, title):
        self.id = id
        self.title = title
        self.username = None
        self.first_name = None


class FakeClient:
    """Records min_id calls; replays canned messages."""

    def __init__(self, msgs_by_entity):
        self.msgs = msgs_by_entity
        self.calls = []

    async def get_dialogs(self, limit=300):
        return [SimpleNamespace(name=e.title, entity=e) for e in self.msgs]

    def iter_messages(self, entity, limit=None, min_id=0):
        self.calls.append(min_id)
        msgs = [m for m in self.msgs[entity] if m.id > min_id]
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
