"""Application entry: asyncio runner thread + Qt tray/dashboard."""

from __future__ import annotations

import argparse
import asyncio
import logging
import sys
from dataclasses import dataclass

from .config import Paths, load_config
from .db import Database
from .watcher import AsyncRunner, SweepEngine

log = logging.getLogger(__name__)


@dataclass
class AppContext:
    paths: Paths
    cfg: object
    db: Database
    runner: AsyncRunner
    engine: SweepEngine


def _parse_args(argv: list[str]) -> argparse.Namespace:
    p = argparse.ArgumentParser(prog="yangmao-tg-tray")
    p.add_argument("--once", action="store_true", help="run one sweep headless, no tray UI")
    p.add_argument("--report", action="store_true", help="generate digest and print path")
    p.add_argument("--home", default=None, help="data dir (default: cwd)")
    return p.parse_args(argv)


def build_ctx(home: str | None = None) -> AppContext:
    import os

    if home:
        os.environ["YANGMAO_TG_TRAY_HOME"] = os.path.abspath(home)
    paths = Paths()
    paths.ensure()
    cfg = load_config(paths)
    db = Database(paths.db_path)
    runner = AsyncRunner()
    engine = SweepEngine(db, cfg, paths)
    return AppContext(paths=paths, cfg=cfg, db=db, runner=runner, engine=engine)


def main(argv: list[str] | None = None) -> int:
    logging.basicConfig(
        level=logging.INFO,
        format="%(asctime)s %(levelname)s %(name)s: %(message)s",
    )
    args = _parse_args(sys.argv[1:] if argv is None else argv)
    ctx = build_ctx(args.home)

    if args.report:
        from .digest import write_report

        fut = ctx.runner.submit(asyncio.sleep(0))
        fut.result(timeout=5)
        print(write_report(ctx.db, ctx.paths.reports_dir, hours=ctx.cfg.report_hours))
        ctx.runner.stop()
        return 0

    if args.once:
        res = ctx.runner.submit(ctx.engine._run_sweep())  # noqa: SLF001
        results = res.result(timeout=600)
        for r in results:
            print(f"[{r.account}] scanned={r.scanned} new={r.new} alerts={r.alerts} errors={r.errors}")
        ctx.runner.stop()
        return 0

    try:
        from PyQt6.QtWidgets import QApplication
    except ImportError:
        print("PyQt6 not installed; use --once / --report headless mode", file=sys.stderr)
        ctx.runner.stop()
        return 2

    from .ui.dashboard import Dashboard
    from .ui.tray import TrayIcon

    qapp = QApplication(sys.argv[:1])
    qapp.setQuitOnLastWindowClosed(False)

    from PyQt6.QtGui import QIcon

    from .assets import asset_path

    ico = asset_path("app_icon.ico")
    if ico:
        qapp.setWindowIcon(QIcon(ico))

    dashboard = Dashboard(ctx)
    tray = TrayIcon(ctx, dashboard)
    tray.show()

    # engine loop lives on the runner thread
    ctx.runner.submit(ctx.engine.run())

    rc = qapp.exec()
    ctx.engine.stop()
    ctx.runner.stop()
    ctx.db.close()
    return rc


if __name__ == "__main__":
    raise SystemExit(main())
