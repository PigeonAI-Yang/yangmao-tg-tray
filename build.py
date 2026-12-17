"""PyInstaller one-file build script (not run in CI directly).

Usage:  python build.py            → both exe
        python build.py rpc        → only the rpc sidecar (console)
        python build.py tray       → only the legacy tray app (windowed)

Output: dist/yangmao-tg-rpc.exe     (console sidecar for the Tauri shell)
        dist/yangmao-tg-tray.exe    (legacy single-file tray app)
"""

from __future__ import annotations

import subprocess
import sys

COMMON = [
    "--collect-all", "telethon",
    "--hidden-import", "qrcode",
    "--hidden-import", "PIL",
]

RPC_CMD = [
    sys.executable, "-m", "PyInstaller",
    "--onefile",
    "--console",
    "--name", "yangmao-tg-rpc",
    *COMMON,
    "src/yangmao_tg_tray/rpc_main.py",
]

TRAY_CMD = [
    sys.executable, "-m", "PyInstaller",
    "--onefile",
    "--windowed",
    "--name", "yangmao-tg-tray",
    "--icon", "assets/app_icon.ico",
    "--add-data", "assets/tray_icon_256.png;yangmao_tg_tray/assets",
    "--add-data", "assets/app_icon.ico;yangmao_tg_tray/assets",
    *COMMON,
    "src/yangmao_tg_tray/app.py",
]


def run(cmd: list[str]) -> int:
    print("+", " ".join(cmd))
    return subprocess.call(cmd)


def main() -> int:
    which = sys.argv[1] if len(sys.argv) > 1 else "all"
    rc = 0
    if which in ("all", "rpc"):
        rc |= run(RPC_CMD)
    if which in ("all", "tray"):
        rc |= run(TRAY_CMD)
    return rc


if __name__ == "__main__":
    raise SystemExit(main())
