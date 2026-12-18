from pathlib import Path

from alembic import command
from alembic.config import Config
from sqlalchemy import create_engine, inspect


def test_0065_user_achievements_upgrade_downgrade(tmp_path, monkeypatch):
    db_file = tmp_path / "mig65.db"
    monkeypatch.setenv("DATABASE_URL", f"sqlite:///{db_file}")
    cfg = Config(str(Path(__file__).resolve().parent.parent / "alembic.ini"))
    cfg.set_main_option("script_location", str(Path(__file__).resolve().parent.parent / "alembic"))

    command.upgrade(cfg, "0065_user_achievements")
    engine = create_engine(f"sqlite:///{db_file}")
    insp = inspect(engine)
    assert "user_achievements" in set(insp.get_table_names())
    user_cols = {c["name"] for c in insp.get_columns("users")}
    assert {"login_streak", "best_login_streak", "last_streak_day"} <= user_cols

    # Idempotent upgrade on already-migrated schema
    command.upgrade(cfg, "0065_user_achievements")

    command.downgrade(cfg, "0064_warmup_sessions")
    insp_after = inspect(create_engine(f"sqlite:///{db_file}"))
    assert "user_achievements" not in set(insp_after.get_table_names())
    user_cols_after = {c["name"] for c in insp_after.get_columns("users")}
    assert not ({"login_streak", "best_login_streak", "last_streak_day"} & user_cols_after)
