"""Asset path resolution.

Order of lookup:
1. PyInstaller bundle dir (sys._MEIPASS/yangmao_tg_tray/assets)
2. package-bundled assets/ (committed copies)
3. repo-root assets/ (dev checkout)
"""

from __future__ import annotations

import os
import sys

_PKG_ASSETS = os.path.join(os.path.dirname(os.path.abspath(__file__)), "assets")


def asset_path(name: str) -> str | None:
    """Absolute path to a bundled asset, or None if missing."""
    candidates = []
    meipass = getattr(sys, "_MEIPASS", None)
    if meipass:
        candidates.append(os.path.join(meipass, "yangmao_tg_tray", "assets", name))
    candidates.append(os.path.join(_PKG_ASSETS, name))
    # dev checkout: <root>/src/yangmao_tg_tray -> <root>/assets
    candidates.append(
        os.path.join(os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__)))), "assets", name)
    )
    for c in candidates:
        if os.path.exists(c):
            return c
    return None
