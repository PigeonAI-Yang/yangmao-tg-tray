from datetime import datetime, timedelta

from yangmao_tg_tray.digest import generate_report, write_report


def _seed(db):
    now = datetime.now()
    t = (now - timedelta(hours=2)).isoformat()
    db.insert_msg("acct", 1, "群A", 1, "u1", t, "号池更新了，临期席位有三个", 1)
    db.insert_msg("acct", 1, "群A", 2, "u2", t, "今天讨论了一下怎么写周报比较好，记录一下思路", 0)
    db.insert_msg("acct", 1, "群A", 3, "bot", t, "usdt 结算通道已开放，搬砖额度充足", 0)
    db.insert_msg("acct", 2, "群B", 1, "u3", t, "普通消息一条，长度超过三十字符用于测试人工帖输出", 0)
    return now


def test_report_sections(db):
    now = _seed(db)
    out = generate_report(db, hours=24, now=now)
    assert "# TG 群日报" in out
    assert "## 各群新增" in out
    assert "群A — 3 条" in out
    assert "## 告警命中" in out
    assert "临期席位" in out
    # spam text must not leak into alert/manual sections
    assert "usdt 结算通道" not in out
    assert "## 值得看的人工帖" in out


def test_report_account_filter(db):
    now = _seed(db)
    out = generate_report(db, hours=24, account="nobody", now=now)
    assert "群A" not in out


def test_write_report_files(db, tmp_path):
    now = _seed(db)
    p = write_report(db, str(tmp_path / "reports"), hours=24, now=now)
    import os

    assert os.path.exists(p)
    assert os.path.exists(tmp_path / "reports" / "latest.md")
    with open(p, encoding="utf-8") as f:
        assert "# TG 群日报" in f.read()
