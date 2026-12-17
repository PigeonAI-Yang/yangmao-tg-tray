"""QR-code login flow (telethon ExportLoginToken / ImportLoginToken under the hood).

Own-account pipeline: we scan OUR phone to log in OUR account. The session file
produced is the account key — treat accounts/*.session like a password.
"""

from __future__ import annotations

import asyncio
import io
import logging
from dataclasses import dataclass

from .config import API_HASH, API_ID

log = logging.getLogger(__name__)


class PasswordNeeded(Exception):
    """2FA password required."""


class LoginCancelled(Exception):
    pass


@dataclass
class LoginState:
    phase: str = "qr"  # qr | expired | password | done | error
    url: str = ""
    png: bytes = b""
    message: str = ""


def qr_png(url: str) -> bytes:
    import qrcode

    img = qrcode.make(url, border=2, box_size=8)
    buf = io.BytesIO()
    img.save(buf, format="PNG")
    return buf.getvalue()


async def qr_login(
    session_path: str,
    proxy: tuple | None = None,
    password_provider=None,
    on_state=None,
    client=None,
) -> dict:
    """Run the QR login flow end to end.

    on_state(LoginState) is invoked on every phase change (called from the
    asyncio loop thread — UI should marshal to its own thread).
    password_provider() -> str is awaited/called only when 2FA kicks in.
    Returns {"user_id","username","phone","first_name"}.
    """
    owns_client = client is None
    if client is None:
        from telethon import TelegramClient

        client = TelegramClient(session_path, api_id=API_ID, api_hash=API_HASH, proxy=proxy)
    await client.connect()

    def emit(state: LoginState) -> None:
        if on_state:
            try:
                on_state(state)
            except Exception:
                log.exception("on_state callback")

    try:
        # QR tokens live ~30s; regenerate until the scan lands.
        from telethon.errors import SessionPasswordNeededError

        for _ in range(20):
            qr = await client.qr_login()
            emit(LoginState(phase="qr", url=qr.url, png=qr_png(qr.url)))
            try:
                await qr.wait(timeout=60)
                break
            except TimeoutError:
                emit(LoginState(phase="expired", message="二维码已过期，正在刷新…"))
                await qr.recreate()
        else:
            emit(LoginState(phase="error", message="扫码超时"))
            raise LoginCancelled("qr login timed out")

        try:
            me = await client.get_me()
        except SessionPasswordNeededError:
            emit(LoginState(phase="password", message="已开启两步验证，请输入密码"))
            if password_provider is None:
                raise PasswordNeeded("2FA password required") from None
            pw = password_provider()
            if asyncio.iscoroutine(pw):
                pw = await pw
            if not pw:
                raise LoginCancelled("no password supplied") from None
            await client.sign_in(password=pw)
            me = await client.get_me()

        info = {
            "user_id": me.id,
            "username": getattr(me, "username", None),
            "phone": getattr(me, "phone", None),
            "first_name": getattr(me, "first_name", None),
        }
        emit(LoginState(phase="done", message=f"已登录: {info['first_name'] or info['user_id']}"))
        return info
    finally:
        if owns_client:
            await client.disconnect()
