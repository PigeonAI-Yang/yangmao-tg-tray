"""Paths, constants and watch.json loading.

API credentials: these are Telegram Desktop's *public* api_id/api_hash
(the same pair the open-source tdesktop client ships with). They are used so
that the QR-code login (ExportLoginToken / ImportLoginToken) works on our own
account pipeline without depending on a Telegram Desktop install.
"""

from __future__ import annotations

import json
import os
from dataclasses import dataclass, field
from datetime import datetime, timedelta, timezone

# Owner is in China (UTC+8, no DST since 1991) — every stored/compared/
# displayed timestamp uses this fixed offset. Naive local time is NOT
# used anywhere msgs.ts is involved.
CN_TZ = timezone(timedelta(hours=8), "Asia/Shanghai")


def cn_now() -> datetime:
    return datetime.now(CN_TZ)

# Telegram Desktop public API credentials (tdesktop ships these in-source).
API_ID = 611335
API_HASH = "d524b414d21f4d37f08684c1df41ac9c"

APP_NAME = "yangmao-tg-tray"


def _data_dir() -> str:
    base = os.environ.get("YANGMAO_TG_TRAY_HOME")
    if base:
        return base
    return os.path.abspath(".")


@dataclass
class Paths:
    root: str = field(default_factory=_data_dir)

    @property
    def accounts_dir(self) -> str:
        return os.path.join(self.root, "accounts")

    @property
    def db_path(self) -> str:
        return os.path.join(self.root, "watch.db")

    @property
    def config_path(self) -> str:
        return os.path.join(self.root, "watch.json")

    @property
    def reports_dir(self) -> str:
        return os.path.join(self.root, "reports")

    @property
    def exports_dir(self) -> str:
        return os.path.join(self.root, "exports")

    @property
    def media_dir(self) -> str:
        return os.path.join(self.root, "media")

    def ensure(self) -> None:
        os.makedirs(self.accounts_dir, exist_ok=True)
        os.makedirs(self.reports_dir, exist_ok=True)
        os.makedirs(self.exports_dir, exist_ok=True)
        os.makedirs(self.media_dir, exist_ok=True)


DEFAULT_CONFIG = {
    # global defaults; per-account overrides live under config["accounts"][session_key]
    "watch": [],
    "alert_regex": r"临期|母号|子号|封号潮|清退|宽限|账单日|席位|额度重置|翻车|中转|号池|拼车|车位",
    "spam_regex": (
        r"usdt|搬砖|取现|水房|车队|资金盘|刷单|精聊|一手|源头|公户|私户|国际户|"
        r"代付|卡接|日赚|月入|无押|无本|跑分|狗推|质押|矿池|充值码"
    ),
    "min_len": 8,
    "max_per_chat": 300,
    "dialog_limit": 300,
    "sweep_interval_min": 15,
    "report_times": ["08:00", "20:00"],
    "report_hours": 24,
    "proxy": None,  # e.g. ["socks5", "127.0.0.1", 17890]
    "accounts": {},
}


@dataclass
class AccountWatchCfg:
    watch: list[str]
    alert_regex: str
    spam_regex: str
    min_len: int
    max_per_chat: int
    dialog_limit: int
    proxy: object  # tuple|None after resolve


@dataclass
class Config:
    paths: Paths
    raw: dict

    @property
    def sweep_interval_min(self) -> int:
        return int(self.raw.get("sweep_interval_min", 15))

    @property
    def report_times(self) -> list[str]:
        return list(self.raw.get("report_times", ["08:00", "20:00"]))

    @property
    def report_hours(self) -> int:
        return int(self.raw.get("report_hours", 24))

    def proxy(self, session_key: str | None = None) -> tuple | None:
        acc = self.raw.get("accounts", {})
        spec = None
        if session_key and session_key in acc:
            spec = acc[session_key].get("proxy")
        if spec is None:
            spec = self.raw.get("proxy")
        if not spec:
            return None
        kind = str(spec[0]).lower()
        # telethon proxy type constants — same wire values as PySocks,
        # no dependency on the PySocks package itself
        if kind == "socks5":
            return (2, spec[1], int(spec[2]))
        if kind == "http":
            return (3, spec[1], int(spec[2]))
        return None

    def account_cfg(self, session_key: str | None) -> AccountWatchCfg:
        raw = dict(self.raw)
        if session_key and session_key in raw.get("accounts", {}):
            merged = dict(raw)
            merged.update(raw["accounts"][session_key])
            raw = merged
        return AccountWatchCfg(
            watch=list(raw.get("watch") or []),
            alert_regex=str(raw.get("alert_regex") or DEFAULT_CONFIG["alert_regex"]),
            spam_regex=str(raw.get("spam_regex") or DEFAULT_CONFIG["spam_regex"]),
            min_len=int(raw.get("min_len", 8)),
            max_per_chat=int(raw.get("max_per_chat", 300)),
            dialog_limit=int(raw.get("dialog_limit", 300)),
            proxy=self.proxy(session_key),
        )


def load_config(paths: Paths | None = None) -> Config:
    paths = paths or Paths()
    raw = dict(DEFAULT_CONFIG)
    raw["accounts"] = {}
    if os.path.exists(paths.config_path):
        with open(paths.config_path, encoding="utf-8") as f:
            loaded = json.load(f)
        for k, v in loaded.items():
            if k == "accounts" and isinstance(v, dict):
                raw["accounts"].update(v)
            else:
                raw[k] = v
    return Config(paths=paths, raw=raw)
