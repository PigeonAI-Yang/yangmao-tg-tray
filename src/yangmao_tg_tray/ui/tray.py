"""System tray icon + menu."""

from __future__ import annotations

import os
import subprocess
import sys

from PyQt6.QtCore import Qt
from PyQt6.QtGui import QAction, QColor, QIcon, QPainter, QPixmap
from PyQt6.QtWidgets import QApplication, QInputDialog, QMenu, QSystemTrayIcon

from ..assets import asset_path
from ..watcher import INTERVAL_OPTIONS_MIN


def make_icon() -> QIcon:
    """Tray icon: bundled tray_icon_256.png, falling back to a drawn circle."""
    p = asset_path("tray_icon_256.png")
    if p:
        return QIcon(p)
    pix = QPixmap(32, 32)
    pix.fill(QColor(0, 0, 0, 0))
    painter = QPainter(pix)
    painter.setRenderHint(QPainter.RenderHint.Antialiasing)
    painter.setBrush(QColor("#3a9ad9"))
    painter.setPen(Qt.PenStyle.NoPen)
    painter.drawEllipse(3, 3, 26, 26)
    painter.end()
    return QIcon(pix)


class TrayIcon(QSystemTrayIcon):
    def __init__(self, ctx, dashboard, parent=None):
        super().__init__(make_icon(), parent)
        self.ctx = ctx
        self.dashboard = dashboard
        self.setToolTip("yangmao-tg-tray")

        menu = QMenu()
        show = QAction("打开看板")
        show.triggered.connect(self._show_dashboard)
        menu.addAction(show)

        sweep = QAction("立即巡扫")
        sweep.triggered.connect(lambda: ctx.engine.submit_sweep_now(ctx.runner))
        menu.addAction(sweep)

        # interval submenu
        self._interval_menu = menu.addMenu("巡扫间隔")
        self._interval_actions: dict[int, QAction] = {}
        for m in INTERVAL_OPTIONS_MIN:
            a = QAction(f"{m} 分钟", self._interval_menu)
            a.setCheckable(True)
            a.triggered.connect(lambda _c, mm=m: self._set_interval(mm))
            self._interval_menu.addAction(a)
            self._interval_actions[m] = a
        self._sync_interval_checks()

        rep_menu = menu.addMenu("日报")
        latest = QAction("查看最新日报")
        latest.triggered.connect(self._open_latest)
        gen = QAction("立即生成日报")
        gen.triggered.connect(self._gen_report)
        copy = QAction("复制日报到剪贴板")
        copy.triggered.connect(self._copy_report)
        times = QAction("设置日报时间…")
        times.triggered.connect(self._set_times)
        for a in (latest, gen, copy, times):
            rep_menu.addAction(a)

        menu.addSeparator()
        quit_a = QAction("退出")
        quit_a.triggered.connect(self._quit)
        menu.addAction(quit_a)

        self.setContextMenu(menu)
        self.activated.connect(self._activated)

    def _activated(self, reason):
        if reason == QSystemTrayIcon.ActivationReason.Trigger:
            self._show_dashboard()

    def _show_dashboard(self):
        self.dashboard.show()
        self.dashboard.raise_()
        self.dashboard.activateWindow()
        self.dashboard.refresh()

    def _sync_interval_checks(self):
        cur = self.ctx.engine.interval_min()
        for m, a in self._interval_actions.items():
            a.setChecked(m == cur)

    def _set_interval(self, minutes: int):
        self.ctx.engine.set_interval_min(minutes)
        self._sync_interval_checks()
        self.showMessage("yangmao-tg-tray", f"巡扫间隔已设为 {minutes} 分钟")

    def _open_latest(self):
        p = os.path.join(self.ctx.paths.reports_dir, "latest.md")
        if not os.path.exists(p):
            self._gen_report()
            return
        _open_file(p)

    def _gen_report(self):
        path = self.dashboard.generate_report_now()
        self.showMessage("yangmao-tg-tray", f"日报已生成: {os.path.basename(path)}")

    def _copy_report(self):
        text = self.dashboard.latest_report_text() or self.dashboard.preview_report()
        self.dashboard.copy_to_clipboard(text)
        self.showMessage("yangmao-tg-tray", "日报已复制到剪贴板")

    def _set_times(self):
        cur = ",".join(self.ctx.engine.report_times())
        s, ok = QInputDialog.getText(
            self.dashboard, "日报时间", "逗号分隔的 HH:MM 列表：", text=cur
        )
        if ok and s.strip():
            times = [t.strip() for t in s.split(",") if t.strip()]
            self.ctx.engine.set_report_times(times)

    def _quit(self):
        self.ctx.engine.stop()
        self.ctx.runner.stop()
        QApplication.quit()


def _open_file(path: str):
    if sys.platform.startswith("win"):
        os.startfile(path)  # noqa: S606
    elif sys.platform == "darwin":
        subprocess.Popen(["open", path])
    else:
        subprocess.Popen(["xdg-open", path])
