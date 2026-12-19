"""Daily Chinese markdown digest, ported & extended from tg-watch report.py."""

from __future__ import annotations

import os
import re
from datetime import datetime, timedelta

from .config import cn_now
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
    now = now or cn_now()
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


def generate_digest_input(
    db: Database,
    hours: int = 24,
    chats: list[str] | None = None,
    now: datetime | None = None,
    limit: int = 1000,
) -> str:
    """Structured markdown for feeding an external AI — every message kept,
    grouped per chat, alert-flagged rows lifted into a pinned section on top.
    Unlike the daily digest this is raw material, not an editorial summary:
    no dedup-by-text, no spam dropping, no manual-vs-alert judgement.
    """
    now = now or cn_now()
    cutoff = (now - timedelta(hours=hours)).isoformat()
    rows = db.chat_msg_rows_since(cutoff, chats=chats, limit=limit)
    rows.reverse()  # chronological inside the groups; cap dropped the oldest

    out: list[str] = [
        f"# TG 消息导出（近 {hours}h，截至 {now:%Y-%m-%d %H:%M} UTC+8）",
        "",
        f"- 消息总数：{len(rows)}" + (f"（已按上限 {limit} 截断，最旧的消息被丢弃）" if len(rows) >= limit else ""),
        "- 字段：ts 北京时间 / sender 发送者 / alert=1 为告警命中",
        "",
    ]

    alerts = [r for r in rows if r.get("alert")]
    out.append("## 告警置顶")
    if alerts:
        for r in alerts:
            out.append(
                f"- **【{r['chat_title']}】** `{r['ts'][5:16]}` "
                f"[{r['account']}] {r['sender'] or '匿名'}: {r['text'][:500]}"
            )
    else:
        out.append("- （无）")
    out.append("")

    groups: dict[str, list[dict]] = {}
    for r in rows:
        groups.setdefault(r["chat_title"] or "未知群", []).append(r)
    # busiest chat first — the AI reads top-down
    for title, items in sorted(groups.items(), key=lambda kv: -len(kv[1])):
        out.append(f"## 群：{title}（{len(items)} 条）")
        out.append("")
        for r in items:
            flag = " ⚠️" if r.get("alert") else ""
            out.append(
                f"- `{r['ts'][5:16]}` [{r['account']}] {r['sender'] or '匿名'}{flag}: {r['text']}"
            )
        out.append("")
    if not rows:
        out.append("（时间窗内无消息）")
    return "\n".join(out)


def write_digest_input(
    db: Database,
    exports_dir: str,
    hours: int = 24,
    chats: list[str] | None = None,
    now: datetime | None = None,
) -> tuple[str, str]:
    """Write the AI export to exports/digest-input-<ts>.md. Returns (path, body)."""
    now = now or cn_now()
    os.makedirs(exports_dir, exist_ok=True)
    body = generate_digest_input(db, hours=hours, chats=chats, now=now)
    path = os.path.join(exports_dir, f"digest-input-{now:%Y%m%d-%H%M}.md")
    with open(path, "w", encoding="utf-8") as f:
        f.write(body)
    return path, body


def write_report(
    db: Database,
    reports_dir: str,
    hours: int = 24,
    account: str | None = None,
    now: datetime | None = None,
) -> str:
    """Write digest to reports/<ts>.md plus latest.md copy. Returns the path."""
    now = now or cn_now()
    os.makedirs(reports_dir, exist_ok=True)
    body = generate_report(db, hours=hours, account=account, now=now)
    name = f"digest-{now:%Y%m%d-%H%M}.md"
    path = os.path.join(reports_dir, name)
    with open(path, "w", encoding="utf-8") as f:
        f.write(body)
    with open(os.path.join(reports_dir, "latest.md"), "w", encoding="utf-8") as f:
        f.write(body)
    return path
