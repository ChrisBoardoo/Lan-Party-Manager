"""game_servers — the crew's game servers, typed in by an admin

An admin lists the servers the crew plays on (1.6.0, roadmap piste S;
router_servers.py): the game (from the shared catalog), an address and a port,
optionally a name, the game server's password and a LAN. Members see them on a
LAN's page, the kiosk without the password. `servers_enabled` (app_settings,
default OFF) switches the panel on; no row is needed for that.

New table, nothing to backfill. CREATE TABLE guarded, so a re-run after a
partial failure is safe and a database built from the models (0001 on an empty
file) goes through untouched. The downgrade drops the table (the admin types
the servers again).

Revision ID: 0050_game_servers
Revises: 0049_capture_fingerprint
Create Date: 2026-11-12
"""
import sqlalchemy as sa
from alembic import op

# revision identifiers, used by Alembic.
revision = "0050_game_servers"
down_revision = "0049_capture_fingerprint"
branch_labels = None
depends_on = None


def upgrade() -> None:
    bind = op.get_bind()
    if "game_servers" in set(sa.inspect(bind).get_table_names()):
        return
    op.create_table(
        "game_servers",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("game_id", sa.Integer(), sa.ForeignKey("games.id"), nullable=False),
        sa.Column("name", sa.String(), nullable=True),
        sa.Column("address", sa.String(), nullable=False),
        sa.Column("port", sa.Integer(), nullable=False),
        sa.Column("password", sa.String(), nullable=True),
        sa.Column("steam_join", sa.Boolean(), nullable=False, server_default=sa.false()),
        sa.Column("event_id", sa.Integer(), sa.ForeignKey("lan_events.id"), nullable=True),
        sa.Column("created_at", sa.DateTime(), server_default=sa.func.now()),
    )
    op.create_index("ix_game_servers_id", "game_servers", ["id"])
    op.create_index("ix_game_servers_game_id", "game_servers", ["game_id"])
    op.create_index("ix_game_servers_event_id", "game_servers", ["event_id"])


def downgrade() -> None:
    bind = op.get_bind()
    if "game_servers" in set(sa.inspect(bind).get_table_names()):
        op.drop_table("game_servers")
