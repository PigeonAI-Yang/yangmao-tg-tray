"""QR login dialog. Runs telethon qr_login on the asyncio runner, renders states."""

from __future__ import annotations

from PyQt6.QtCore import Qt, pyqtSignal
from PyQt6.QtGui import QPixmap
from PyQt6.QtWidgets import (
    QDialog,
    QHBoxLayout,
    QLabel,
    QLineEdit,
    QPushButton,
    QVBoxLayout,
)

from ..login_qr import LoginState, qr_login


class QrLoginDialog(QDialog):
    """Shows the QR code, refresh button, and the 2FA password entry."""

    login_done = pyqtSignal(dict)   # {"user_id","username","phone","first_name"}
    login_failed = pyqtSignal(str)
    _state_sig = pyqtSignal(object)  # LoginState, marshalled from loop thread
    _pw_sig = pyqtSignal()

    def __init__(self, runner, session_path: str, proxy=None, parent=None):
        super().__init__(parent)
        self.setWindowTitle("扫码登录 Telegram")
        self.setMinimumWidth(340)
        self._runner = runner
        self._session_path = session_path
        self._proxy = proxy

        self._state_sig.connect(self._apply_state)
        self._pw_sig.connect(self._need_password)

        self._qr_label = QLabel("生成二维码中…")
        self._qr_label.setAlignment(Qt.AlignmentFlag.AlignCenter)
        self._qr_label.setMinimumSize(280, 280)
        self._status = QLabel("")
        self._status.setAlignment(Qt.AlignmentFlag.AlignCenter)

        self._pw = QLineEdit()
        self._pw.setEchoMode(QLineEdit.EchoMode.Password)
        self._pw.setPlaceholderText("两步验证密码")
        self._pw.setVisible(False)
        self._pw_btn = QPushButton("提交密码")
        self._pw_btn.setVisible(False)
        self._pw_btn.clicked.connect(self._submit_pw)

        self._refresh = QPushButton("刷新二维码")
        self._refresh.clicked.connect(self._start_login)
        cancel = QPushButton("取消")
        cancel.clicked.connect(self.reject)

        btns = QHBoxLayout()
        btns.addWidget(self._refresh)
        btns.addWidget(cancel)

        lay = QVBoxLayout(self)
        lay.addWidget(self._qr_label)
        lay.addWidget(self._status)
        lay.addWidget(self._pw)
        lay.addWidget(self._pw_btn)
        lay.addLayout(btns)

    def showEvent(self, ev):  # noqa: N802
        super().showEvent(ev)
        self._start_login()

    def _run_flow(self, password_provider):
        self._runner.submit(
            qr_login(
                self._session_path,
                proxy=self._proxy,
                password_provider=password_provider,
                on_state=lambda st: self._state_sig.emit(st),
            )
        ).add_done_callback(self._login_finished)

    def _start_login(self):
        self._status.setText("生成二维码中…")
        self._pw.setVisible(False)
        self._pw_btn.setVisible(False)
        # First pass with no password provider: if 2FA is needed qr_login
        # raises PasswordNeeded and we re-run with a captured password.
        self._run_flow(password_provider=None)

    def _apply_state(self, st: LoginState):
        if st.phase == "qr":
            pix = QPixmap()
            pix.loadFromData(st.png, "PNG")
            self._qr_label.setPixmap(
                pix.scaled(
                    280, 280,
                    Qt.AspectRatioMode.KeepAspectRatio,
                    Qt.TransformationMode.SmoothTransformation,
                )
            )
            self._status.setText("用手机 Telegram 扫码登录")
        elif st.phase == "expired":
            self._status.setText(st.message or "二维码已过期，正在刷新…")
        elif st.phase == "password":
            self._status.setText("已开启两步验证，请输入密码")
            self._pw.setVisible(True)
            self._pw_btn.setVisible(True)
        elif st.phase == "done":
            self._status.setText(st.message)
        elif st.phase == "error":
            self._status.setText(st.message or "出错")

    def _submit_pw(self):
        pw = self._pw.text().strip()
        if not pw:
            return
        self._pw.setVisible(False)
        self._pw_btn.setVisible(False)
        self._status.setText("验证密码中…")
        self._run_flow(password_provider=lambda: pw)

    def _login_finished(self, fut):
        try:
            info = fut.result()
        except Exception as e:  # noqa: BLE001
            if type(e).__name__ == "PasswordNeeded":
                self._pw_sig.emit()
                return
            self.login_failed.emit(f"{type(e).__name__}: {e}")
            return
        self.login_done.emit(info)

    def _need_password(self):
        self._status.setText("已开启两步验证，请输入密码")
        self._pw.setVisible(True)
        self._pw_btn.setVisible(True)
