from yangmao_tg_tray.filters import classify, compile_filters

ALERT_RE, SPAM_RE = compile_filters()


def test_alert_hit():
    assert classify("号池更新了，临期席位有三个", ALERT_RE, SPAM_RE) == 1


def test_alert_suppressed_by_spam():
    # mentions alert keyword AND spam keyword → demoted to normal
    assert classify("临期账号 usdt 结算私聊", ALERT_RE, SPAM_RE) == 0


def test_short_is_noise():
    assert classify("临期", ALERT_RE, SPAM_RE) is None
    assert classify("", ALERT_RE, SPAM_RE) is None
    assert classify(None, ALERT_RE, SPAM_RE) is None


def test_normal():
    assert classify("今天天气不错大家聊点什么吧", ALERT_RE, SPAM_RE) == 0


def test_custom_patterns():
    a, s = compile_filters("机密", "广告")
    assert classify("这是机密内容勿外传", a, s) == 1
    assert classify("机密内容含广告推广", a, s) == 0
