"""Alert / spam classification, ported from tg-watch watch.py."""

from __future__ import annotations

import re

DEFAULT_ALERT = (
    r"临期|母号|子号|封号潮|清退|宽限|账单日|席位|48team|k12|额度重置|翻车|中转|号池|拼车|车位|5x|10x"
)
DEFAULT_SPAM = (
    r"usdt|搬砖|取现|水房|车队|资金盘|刷单|精聊|一手|源头|公户|私户|国际户|代付|卡接|"
    r"日赚|月入|无押|无本|关注吃瓜频道|bp888|bx561|ETH|BNB|质押|交易所|矿池|钱包|充值码|"
    r"代开|发票|六合彩|内部|内幕|跑分|狗推"
)


def compile_filters(alert_pattern: str | None = None, spam_pattern: str | None = None):
    """Return (alert_re, spam_re) compiled with re.I."""
    alert_re = re.compile(alert_pattern or DEFAULT_ALERT, re.I)
    spam_re = re.compile(spam_pattern or DEFAULT_SPAM, re.I)
    return alert_re, spam_re


def classify(text: str, alert_re: re.Pattern, spam_re: re.Pattern, min_len: int = 8) -> int | None:
    """Return 1 alert, 0 normal, None drop (too short / empty)."""
    if not text or len(text) < min_len:
        return None
    if alert_re.search(text) and not spam_re.search(text):
        return 1
    return 0
