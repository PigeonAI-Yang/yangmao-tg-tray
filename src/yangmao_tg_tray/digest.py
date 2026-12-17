"""Daily Chinese markdown digest, ported & extended from tg-watch report.py."""

from __future__ import annotations

import os
import re
from datetime import datetime, timedelta, timezone

from .db import Database
from .filters import DEFAULT_SPAM

MIN_MANUAL_LEN = 30
MANUAL_LIMIT = 40


def generate_report(
    db: Database,
    hours: int = 24,
    account: str | None = None,
    spam_pattern: str | None = None,
    now: datetime | None = None,
) -> str:
    """Build the markdown digest. `now` injectable for tests."""
    now = now or datetime.now(timezone.utc)
    cutoff = (now - timedelta(hours=hours)).isoformat()
    spam_re = re.compile(spam_pattern or DEFAULT_SPAM, re.I)

    out: list[str] = [f"# TG 群日报（近 {hours}h，{now:%Y-%m-%d %H:%M}）", ""]

    counts = db.chat_counts_since(cutoff)
    if account:
        counts = [c for c in counts if c[0] == account]
    if counts:
        out.append("## 各群新增")
        for acc, chat, n in counts:
            out.append(f"- [{acc}] {chat} — {n} 条")
        out.append("")

    seen: set[str] = set()

    out.append("## 告警命中（机制/行情信号）")
    alerts = db.alert_rows_since(cutoff)
    if account:
        alerts = [r for r in alerts if r[0] == account]
    n_alert = 0
    for _acc, chat, sender, ts, text in alerts:
        if spam_re.search(text):
            continue
        key = text[:60]
        if key in seen:
            continue
        seen.add(key)
        n_alert += 1
        out.append(f"- **[{chat}]** `{ts[5:16]}` {sender}: {text[:300]}")
    if not n_alert:
        out.append("- （无）")
    out.append("")

    out.append("## 值得看的人工帖")
    manuals = db.manual_rows_since(cutoff, MIN_MANUAL_LEN, MANUAL_LIMIT)
    if account:
        manuals = [r for r in manuals if r[0] == account]
    n_man = 0
    for _acc, chat, sender, ts, text in manuals:
        if spam_re.search(text):
            continue
        key = text[:60]
        if key in seen:
            continue
        seen.add(key)
        n_man += 1
        out.append(f"- [{chat}] `{ts[5:16]}` {sender}: {text[:220]}")
    if not n_man:
        out.append("- （无）")
    out.append("")

    return "\n".join(out)


def write_report(
    db: Database,
    reports_dir: str,
    hours: int = 24,
    account: str | None = None,
    now: datetime | None = None,
) -> str:
    """Write digest to reports/<ts>.md plus latest.md copy. Returns the path."""
    now = now or datetime.now(timezone.utc)
    os.makedirs(reports_dir, exist_ok=True)
    body = generate_report(db, hours=hours, account=account, now=now)
    name = f"digest-{now:%Y%m%d-%H%M}.md"
    path = os.path.join(reports_dir, name)
    with open(path, "w", encoding="utf-8") as f:
        f.write(body)
    with open(os.path.join(reports_dir, "latest.md"), "w", encoding="utf-8") as f:
        f.write(body)
    return path
