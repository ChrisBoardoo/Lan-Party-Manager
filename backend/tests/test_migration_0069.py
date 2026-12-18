from pathlib import Path

from alembic import command
from alembic.config import Config
from sqlalchemy import create_engine, inspect


def test_0069_tournament_formats_upgrade_downgrade(tmp_path, monkeypatch):
    db_file = tmp_path / "mig69.db"
    monkeypatch.setenv("DATABASE_URL", f"sqlite:///{db_file}")
    cfg = Config(str(Path(__file__).resolve().parent.parent / "alembic.ini"))
    cfg.set_main_option("script_location", str(Path(__file__).resolve().parent.parent / "alembic"))

    command.upgrade(cfg, "0069_tournament_formats")
    insp = inspect(create_engine(f"sqlite:///{db_file}"))
    assert "tournament_ffa_results" in set(insp.get_table_names())
    t_cols = {c["name"] for c in insp.get_columns("tournaments")}
    m_cols = {c["name"] for c in insp.get_columns("matches")}
    assert {"third_place_match", "group_count", "swiss_rounds", "ffa_rounds", "allow_bracket_reset"} <= t_cols
    assert {"stage", "group_index", "next_winner_match_id", "next_loser_match_id"} <= m_cols

    command.upgrade(cfg, "0069_tournament_formats")

    command.downgrade(cfg, "0068_event_bingo")
    insp_after = inspect(create_engine(f"sqlite:///{db_file}"))
    assert "tournament_ffa_results" not in set(insp_after.get_table_names())
    t_cols_after = {c["name"] for c in insp_after.get_columns("tournaments")}
    m_cols_after = {c["name"] for c in insp_after.get_columns("matches")}
    assert not ({"third_place_match", "group_count", "swiss_rounds", "ffa_rounds", "allow_bracket_reset"} & t_cols_after)
    assert not ({"stage", "group_index", "next_winner_match_id", "next_loser_match_id"} & m_cols_after)
