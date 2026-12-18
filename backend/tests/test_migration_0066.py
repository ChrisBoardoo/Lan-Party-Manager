from pathlib import Path

from alembic import command
from alembic.config import Config
from sqlalchemy import create_engine, inspect


def test_0066_user_live_status_upgrade_downgrade(tmp_path, monkeypatch):
    db_file = tmp_path / "mig66.db"
    monkeypatch.setenv("DATABASE_URL", f"sqlite:///{db_file}")
    cfg = Config(str(Path(__file__).resolve().parent.parent / "alembic.ini"))
    cfg.set_main_option("script_location", str(Path(__file__).resolve().parent.parent / "alembic"))

    command.upgrade(cfg, "0066_user_live_status")
    cols = {c["name"] for c in inspect(create_engine(f"sqlite:///{db_file}")).get_columns("users")}
    assert {"live_status", "live_status_note", "live_status_until"} <= cols

    command.upgrade(cfg, "0066_user_live_status")

    command.downgrade(cfg, "0065_user_achievements")
    cols_after = {c["name"] for c in inspect(create_engine(f"sqlite:///{db_file}")).get_columns("users")}
    assert not ({"live_status", "live_status_note", "live_status_until"} & cols_after)
