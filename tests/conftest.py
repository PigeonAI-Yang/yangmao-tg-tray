import pytest

from yangmao_tg_tray.db import Database


@pytest.fixture()
def db(tmp_path):
    d = Database(str(tmp_path / "watch.db"))
    yield d
    d.close()
