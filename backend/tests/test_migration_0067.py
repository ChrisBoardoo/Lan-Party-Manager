from pathlib import Path

from alembic import command
from alembic.config import Config
from sqlalchemy import create_engine, inspect


def test_0067_match_ready_notified_upgrade_downgrade(tmp_path, monkeypatch):
    db_file = tmp_path / "mig67.db"
    monkeypatch.setenv("DATABASE_URL", f"sqlite:///{db_file}")
    cfg = Config(str(Path(__file__).resolve().parent.parent / "alembic.ini"))
    cfg.set_main_option("script_location", str(Path(__file__).resolve().parent.parent / "alembic"))

    command.upgrade(cfg, "0067_match_ready_notified")
    cols = {c["name"] for c in inspect(create_engine(f"sqlite:///{db_file}")).get_columns("matches")}
    assert "notified_ready_at" in cols

    command.upgrade(cfg, "0067_match_ready_notified")

    command.downgrade(cfg, "0066_user_live_status")
    cols_after = {c["name"] for c in inspect(create_engine(f"sqlite:///{db_file}")).get_columns("matches")}
    assert "notified_ready_at" not in cols_after
