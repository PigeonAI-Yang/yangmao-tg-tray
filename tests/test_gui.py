import pytest

pytest.importorskip("PyQt6")


def test_qr_png_importable():
    from yangmao_tg_tray.login_qr import qr_png

    png = qr_png("tg://login?token=abc")
    assert png[:4] == b"\x89PNG"


def test_app_import():
    from yangmao_tg_tray import app

    assert callable(app.main)
