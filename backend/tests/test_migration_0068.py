from pathlib import Path

from alembic import command
from alembic.config import Config
from sqlalchemy import create_engine, inspect


def test_0068_event_bingo_upgrade_downgrade(tmp_path, monkeypatch):
    db_file = tmp_path / "mig68.db"
    monkeypatch.setenv("DATABASE_URL", f"sqlite:///{db_file}")
    cfg = Config(str(Path(__file__).resolve().parent.parent / "alembic.ini"))
    cfg.set_main_option("script_location", str(Path(__file__).resolve().parent.parent / "alembic"))

    command.upgrade(cfg, "0068_event_bingo")
    tables = set(inspect(create_engine(f"sqlite:///{db_file}")).get_table_names())
    assert {"event_bingo_cells", "event_bingo_votes"} <= tables

    command.upgrade(cfg, "0068_event_bingo")

    command.downgrade(cfg, "0067_match_ready_notified")
    tables_after = set(inspect(create_engine(f"sqlite:///{db_file}")).get_table_names())
    assert not ({"event_bingo_cells", "event_bingo_votes"} & tables_after)
