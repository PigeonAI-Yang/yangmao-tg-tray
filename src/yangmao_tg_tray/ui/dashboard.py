"""Dashboard window: account table + watched groups + recent messages."""

from __future__ import annotations

from PyQt6.QtCore import QTimer
from PyQt6.QtWidgets import (
    QAbstractItemView,
    QApplication,
    QHBoxLayout,
    QHeaderView,
    QLabel,
    QMainWindow,
    QMessageBox,
    QPushButton,
    QTableWidget,
    QTableWidgetItem,
    QTabWidget,
    QVBoxLayout,
    QWidget,
)

from .. import accounts as acct
from ..digest import generate_report, write_report
from .qr_dialog import QrLoginDialog


class Dashboard(QMainWindow):
    def __init__(self, ctx):
        """ctx: AppContext from app.py (db, cfg, paths, runner, engine)."""
        super().__init__()
        self.ctx = ctx
        self.setWindowTitle("yangmao-tg-tray · 账号看板")
        self.resize(860, 560)

        tabs = QTabWidget()
        tabs.addTab(self._accounts_tab(), "账号")
        tabs.addTab(self._messages_tab(), "消息")
        self.setCentralWidget(tabs)

        self._timer = QTimer(self)
        self._timer.timeout.connect(self.refresh)
        self._timer.start(15_000)
        self.refresh()

    # ---------- accounts tab ----------
    def _accounts_tab(self) -> QWidget:
        w = QWidget()
        lay = QVBoxLayout(w)

        self.acct_table = QTableWidget(0, 6)
        self.acct_table.setHorizontalHeaderLabels(
            ["账号名", "手机号 / username", "登录时间", "最新消息时间", "今日新增", "user_id"]
        )
        self.acct_table.horizontalHeader().setSectionResizeMode(QHeaderView.ResizeMode.Stretch)
        self.acct_table.setEditTriggers(QAbstractItemView.EditTrigger.NoEditTriggers)
        self.acct_table.setSelectionBehavior(QAbstractItemView.SelectionBehavior.SelectRows)
        lay.addWidget(self.acct_table)

        btns = QHBoxLayout()
        add = QPushButton("添加账号（扫码）")
        add.clicked.connect(self._add_account)
        rm = QPushButton("移除账号")
        rm.clicked.connect(self._remove_account)
        sweep = QPushButton("立即巡扫")
        sweep.clicked.connect(lambda: self.ctx.engine.submit_sweep_now(self.ctx.runner))
        btns.addWidget(add)
        btns.addWidget(rm)
        btns.addStretch(1)
        btns.addWidget(sweep)
        lay.addLayout(btns)
        return w

    def _messages_tab(self) -> QWidget:
        w = QWidget()
        lay = QVBoxLayout(w)
        self.msg_table = QTableWidget(0, 5)
        self.msg_table.setHorizontalHeaderLabels(["账号", "群", "时间", "发送者", "内容"])
        self.msg_table.horizontalHeader().setSectionResizeMode(4, QHeaderView.ResizeMode.Stretch)
        self.msg_table.setEditTriggers(QAbstractItemView.EditTrigger.NoEditTriggers)
        lay.addWidget(self.msg_table)
        return w

    # ---------- data ----------
    def refresh(self):
        rows = acct.list_accounts(self.ctx.db)
        self.acct_table.setRowCount(len(rows))
        for i, a in enumerate(rows):
            for j, val in enumerate(
                [a.display_name, a.ident, a.login_at or "", a.last_msg_at or "",
                 str(a.new_today or 0), str(a.user_id)]
            ):
                self.acct_table.setItem(i, j, QTableWidgetItem(val))

        with self.ctx.db._lock:
            msgs = self.ctx.db.con.execute(
                "SELECT account, chat_title, ts, sender, text FROM msgs "
                "ORDER BY ts DESC LIMIT 300"
            ).fetchall()
        self.msg_table.setRowCount(len(msgs))
        for i, m in enumerate(msgs):
            vals = [m["account"], m["chat_title"], (m["ts"] or "")[5:16],
                    m["sender"], (m["text"] or "")[:120]]
            for j, v in enumerate(vals):
                self.msg_table.setItem(i, j, QTableWidgetItem(str(v or "")))

    # ---------- actions ----------
    def _add_account(self):
        import secrets

        tmp = self.ctx.paths.accounts_dir
        import os

        os.makedirs(tmp, exist_ok=True)
        session_path = os.path.join(tmp, f"pending-{secrets.token_hex(4)}.session")
        dlg = QrLoginDialog(self.ctx.runner, session_path, proxy=self.ctx.cfg.proxy(), parent=self)
        dlg.login_done.connect(lambda info: self._on_login(info, session_path))
        dlg.login_failed.connect(lambda msg: QMessageBox.warning(self, "登录失败", msg))
        dlg.show()

    def _on_login(self, info: dict, pending_session: str):
        # move pending-<rand>.session -> <user_id>.session
        import os
        import shutil

        final = acct.session_path_for(self.ctx.paths.accounts_dir, info["user_id"])
        try:
            if os.path.abspath(pending_session) != os.path.abspath(final):
                if os.path.exists(final):
                    os.remove(final)
                shutil.move(pending_session, final)
        except OSError:
            final = pending_session
        self.ctx.db.upsert_account(
            user_id=info["user_id"],
            session_path=final,
            phone=info.get("phone"),
            username=info.get("username"),
            first_name=info.get("first_name"),
        )
        self.refresh()
        QMessageBox.information(self, "已登录", f"账号 {info.get('first_name') or info['user_id']} 已加入")

    def _remove_account(self):
        row = self.acct_table.currentRow()
        if row < 0:
            return
        uid = int(self.acct_table.item(row, 5).text())
        acct.remove_account(self.ctx.db, uid)
        self.refresh()

    # ---------- report ----------
    def latest_report_text(self) -> str | None:
        import os

        p = os.path.join(self.ctx.paths.reports_dir, "latest.md")
        if not os.path.exists(p):
            return None
        with open(p, encoding="utf-8") as f:
            return f.read()

    def generate_report_now(self) -> str:
        return write_report(self.ctx.db, self.ctx.paths.reports_dir, hours=self.ctx.cfg.report_hours)

    def preview_report(self) -> str:
        return generate_report(self.ctx.db, hours=self.ctx.cfg.report_hours)

    @staticmethod
    def copy_to_clipboard(text: str):
        QApplication.clipboard().setText(text)


class ReportDialog(QLabel):
    pass  # placeholder kept minimal — report is opened in default editor
