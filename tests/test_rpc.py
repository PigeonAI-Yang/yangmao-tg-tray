"""JSON-RPC sidecar tests — no real Telegram network."""

import asyncio
import io
import json
import sys

import pytest

from yangmao_tg_tray.rpc import RpcServer


@pytest.fixture()
def server(tmp_path, monkeypatch):
    s = RpcServer(home=str(tmp_path))
    yield s
    s.db.close()


def _capture(monkeypatch):
    buf = io.StringIO()
    monkeypatch.setattr(sys, "stdout", buf)
    return buf


def _lines(buf):
    return [json.loads(line) for line in buf.getvalue().strip().splitlines() if line.strip()]


def run(coro):
    return asyncio.run(coro)


def test_accounts_list_empty(server, monkeypatch):
    buf = _capture(monkeypatch)
    out = run(server.accounts_list({}))
    assert out == {"accounts": []}
    assert buf.getvalue() == ""  # pure method emits nothing


def test_dispatch_unknown_method(server, monkeypatch):
    buf = _capture(monkeypatch)
    run(server.handle(json.dumps({"id": 1, "method": "hack_the_planet", "params": {}})))
    resp = _lines(buf)[0]
    assert resp["id"] == 1 and resp["ok"] is False
    assert "unknown method" in resp["error"]


def test_dispatch_bad_json(server, monkeypatch):
    buf = _capture(monkeypatch)
    run(server.handle("not json"))
    resp = _lines(buf)[0]
    assert resp["ok"] is False


def test_sweep_interval_roundtrip(server):
    assert run(server.sweep_interval_set({"minutes": 30})) == {"interval_min": 30}
    assert run(server.sweep_interval_set({"minutes": 999})) == {"interval_min": 60}  # clamped
    assert server.interval_min() == 60


def test_report_times(server):
    run(server.report_times_set({"times": ["07:30", "21:00"]}))
    out = run(server.report_times_get({}))
    assert out["times"] == ["07:30", "21:00"]


def test_proxy_roundtrip(server):
    run(server.proxy_set({"type": "socks5", "host": "127.0.0.1", "port": 17890}))
    out = run(server.proxy_get({}))
    assert out == {"type": "socks5", "host": "127.0.0.1", "port": 17890}
    run(server.proxy_set({"type": "none"}))
    out = run(server.proxy_get({}))
    assert out["type"] == "none"


def test_proxy_spec_tuple(server):
    run(server.proxy_set({"type": "socks5", "host": "127.0.0.1", "port": 17890}))
    spec = server.proxy_spec()
    assert spec is not None
    assert spec[1] == "127.0.0.1" and spec[2] == 17890


def test_watch_set_persists(server):
    run(server.watch_set({"account": None, "groups": ["群A", "群B"]}))
    out = run(server.watch_get({"account": None}))
    assert out["watch"] == ["群A", "群B"]
    import os

    assert os.path.exists(server.paths.config_path)
    with open(server.paths.config_path, encoding="utf-8") as f:
        saved = json.load(f)
    assert saved["watch"] == ["群A", "群B"]


def test_watch_per_account(server):
    run(server.watch_set({"account": "alice", "groups": ["专属群"]}))
    assert run(server.watch_get({"account": "alice"}))["watch"] == ["专属群"]
    # global untouched
    assert run(server.watch_get({"account": None}))["watch"] == []


def test_report_generate(server):
    out = run(server.report_generate({}))
    assert "markdown" in out and "# TG 群日报" in out["markdown"]
    import os

    assert os.path.exists(out["path"])


def test_config_get(server):
    out = run(server.config_get({}))
    assert out["interval_min"] > 0
    assert out["data_dir"]
    assert out["proxy"]["type"] in ("none", "socks5", "http")


# ---------- group autodiscovery candidates ----------

def _seed_candidate(server, chat_id=77, title="新羊毛群", username=None, members=300):
    server.db.upsert_candidates([(chat_id, title, username, members)])


def test_candidates_list_empty(server):
    out = run(server.candidates_list({}))
    assert out == {"candidates": []}


def test_candidates_approve_writes_watch_json(server):
    import os
    _seed_candidate(server)
    out = run(server.candidates_approve({"chat_id": 77}))
    assert out["ok"] is True
    assert "新羊毛群" in out["watch"]
    # candidate leaves the pending queue as watching
    assert server.candidates_list and run(server.candidates_list({}))["candidates"] == []
    row = server.db.get_candidate(77)
    assert row["status"] == "watching"
    # home watch.json carries the new group — the only copy we write
    with open(server.paths.config_path, encoding="utf-8") as f:
        saved = json.load(f)
    assert "新羊毛群" in saved["watch"]
    assert os.path.exists(server.paths.config_path)


def test_candidates_approve_dedups_watch(server):
    _seed_candidate(server)
    run(server.watch_set({"account": None, "groups": ["新羊毛群"]}))
    out = run(server.candidates_approve({"chat_id": 77}))
    assert out["watch"].count("新羊毛群") == 1


def test_candidates_ignore(server):
    _seed_candidate(server, chat_id=88, title="广告群")
    out = run(server.candidates_ignore({"chat_id": 88}))
    assert out["ok"] is True
    assert run(server.candidates_list({}))["candidates"] == []
    row = server.db.get_candidate(88)
    assert row["status"] == "ignored"
    # ignored never returns to pending even if sighted again
    server.db.upsert_candidates([(88, "广告群", None, 999)])
    assert run(server.candidates_list({}))["candidates"] == []
    assert server.db.get_candidate(88)["status"] == "ignored"


def test_candidates_approve_unknown(server):
    out = run(server.candidates_approve({"chat_id": 404}))
    assert "error" in out


def test_candidates_ignore_unknown(server):
    out = run(server.candidates_ignore({"chat_id": 404}))
    assert "error" in out


def test_candidates_dispatch_registered(server, monkeypatch):
    buf = _capture(monkeypatch)
    run(server.handle(json.dumps({"id": 9, "method": "candidates_list", "params": {}})))
    resp = _lines(buf)[0]
    assert resp["ok"] is True
