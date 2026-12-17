"""PyInstaller one-file build script (not run in CI).

Usage:  python build.py
Output: dist/yangmao-tg-tray.exe (single-file, windowed)
"""

from __future__ import annotations

import subprocess
import sys

CMD = [
    sys.executable, "-m", "PyInstaller",
    "--onefile",
    "--windowed",
    "--name", "yangmao-tg-tray",
    "--icon", "assets/app_icon.ico",
    "--add-data", "assets/tray_icon_256.png;yangmao_tg_tray/assets",
    "--add-data", "assets/app_icon.ico;yangmao_tg_tray/assets",
    "--collect-all", "telethon",
    "--hidden-import", "qrcode",
    "--hidden-import", "PIL",
    "src/yangmao_tg_tray/app.py",
]


def main() -> int:
    print("+", " ".join(CMD))
    return subprocess.call(CMD)


if __name__ == "__main__":
    raise SystemExit(main())
