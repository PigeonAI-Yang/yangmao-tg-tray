"""Frozen-entry shim: PyInstaller target for the rpc sidecar."""

import os
import sys

# Frozen fallback for the data dir: when the host does not pass --home
# (pre-0.2.2 shells), derive it from the executable's own directory instead
# of the inherited cwd — otherwise the db lands wherever the app was
# launched from and the UI shows nothing while data accrues elsewhere.
if "--home" not in sys.argv and "YANGMAO_TG_TRAY_HOME" not in os.environ:
    if getattr(sys, "frozen", False):
        os.environ["YANGMAO_TG_TRAY_HOME"] = os.path.dirname(os.path.abspath(sys.executable))

from yangmao_tg_tray.rpc import main

if __name__ == "__main__":
    main()
