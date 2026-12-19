"""messages_recent latency benchmark — the v0.3 perf gate.

Seeds 5000 synthetic messages through the batch insert path, then times the
exact query the sidecar serves for the feed. Target: < 50 ms average.

Usage:  python scripts/benchmark_feed.py [--rows 5000] [--iters 50]
Exit code 1 when the target is missed, so CI can gate on it.
"""

from __future__ import annotations

import argparse
import statistics
import sys
import tempfile
import time
from datetime import timedelta
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "src"))

from yangmao_tg_tray.config import cn_now  # noqa: E402
from yangmao_tg_tray.db import Database  # noqa: E402

TARGET_MS = 50.0

TEXTS = [
    "今晚八点临期车位发车，母号共享，速来上车",
    "AI 日报：OpenAI 发布新模型，社区热议中",
    "拼车席位还剩两个，宽限期到月底，翻车包赔",
    "技术讨论：sqlite WAL 模式下并发读写性能测试",
    "号池清仓，中转线路切换，注意封号潮避险",
]


def seed(db: Database, rows: int) -> float:
    """Insert `rows` messages through the v0.3 batch path. Returns seconds."""
    base = cn_now()
    batch = []
    t0 = time.perf_counter()
    for i in range(rows):
        ts = (base - timedelta(minutes=i % 300, seconds=i % 60)).isoformat()
        batch.append((
            "bench", 1000 + (i % 12), f"压测群{i % 12}", 10_000_000 + i,
            f"user{i % 50}", ts, TEXTS[i % len(TEXTS)] * (1 + i % 3), 1 if i % 17 == 0 else 0,
        ))
        if len(batch) >= 100:
            db.insert_msgs_batch(batch)
            batch.clear()
    if batch:
        db.insert_msgs_batch(batch)
    return time.perf_counter() - t0


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--rows", type=int, default=5000)
    ap.add_argument("--iters", type=int, default=50)
    args = ap.parse_args()

    with tempfile.TemporaryDirectory(prefix="ymt-bench-") as tmp:
        db = Database(str(Path(tmp) / "bench.db"))
        try:
            seed_s = seed(db, args.rows)
            total = db.con.execute("SELECT COUNT(*) FROM msgs").fetchone()[0]
            print(f"seeded {total} rows in {seed_s * 1000:.0f} ms "
                  f"({total / seed_s:.0f} rows/s, batch=100 single-tx)")

            timings = []
            for _ in range(args.iters):
                t0 = time.perf_counter()
                out = db.messages_recent(hours=6, limit=200)
                timings.append((time.perf_counter() - t0) * 1000)
            assert len(out) == 200

            avg = statistics.mean(timings)
            p95 = sorted(timings)[int(len(timings) * 0.95) - 1]
            print(f"messages_recent(hours=6, limit=200) over {args.iters} iters "
                  f"on {total} rows:")
            print(f"  avg  {avg:.2f} ms")
            print(f"  p95  {p95:.2f} ms")
            print(f"  min  {min(timings):.2f} ms")
            print(f"  max  {max(timings):.2f} ms")

            plan = db.con.execute(
                "EXPLAIN QUERY PLAN SELECT id, account, chat_id, chat_title, msg_id, sender, ts, text, alert "
                "FROM msgs WHERE ts >= ? ORDER BY ts DESC, id DESC LIMIT ?",
                ("2020-01-01", 200),
            ).fetchall()
            # row_factory is sqlite3.Row — str() of a Row is the object repr,
            # not the content; stringify the detail column explicitly
            uses_index = any("idx_msgs_ts" in str(r[3]) for r in plan)
            print(f"  plan uses idx_msgs_ts: {uses_index}")
            if not uses_index:
                print("  FAIL: feed query is not index-served")
                return 1

            ok = avg < TARGET_MS
            print(f"target <{TARGET_MS:.0f} ms avg: {'PASS' if ok else 'FAIL'}")
            return 0 if ok else 1
        finally:
            db.close()


if __name__ == "__main__":
    sys.exit(main())
