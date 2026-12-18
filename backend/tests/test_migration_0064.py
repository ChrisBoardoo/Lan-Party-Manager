from pathlib import Path

from alembic import command
from alembic.config import Config
from sqlalchemy import create_engine, inspect


def test_0064_warmup_sessions_upgrade_downgrade(tmp_path, monkeypatch):
    db_file = tmp_path / "mig64.db"
    monkeypatch.setenv("DATABASE_URL", f"sqlite:///{db_file}")
    cfg = Config(str(Path(__file__).resolve().parent.parent / "alembic.ini"))
    cfg.set_main_option("script_location", str(Path(__file__).resolve().parent.parent / "alembic"))

    command.upgrade(cfg, "0064_warmup_sessions")
    engine = create_engine(f"sqlite:///{db_file}")
    tables = set(inspect(engine).get_table_names())
    assert "warmup_sessions" in tables
    assert "warmup_rsvps" in tables

    # Idempotent upgrade on already-migrated schema
    command.upgrade(cfg, "0064_warmup_sessions")

    command.downgrade(cfg, "0063_user_architect")
    tables_after = set(inspect(create_engine(f"sqlite:///{db_file}")).get_table_names())
    assert "warmup_sessions" not in tables_after
    assert "warmup_rsvps" not in tables_after
