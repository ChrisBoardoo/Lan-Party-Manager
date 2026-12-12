"""chat poll expiration — optional countdown / auto-lock for Craving Chat polls

Adds `chat_messages.poll_expires_at` (nullable UTC DateTime) so quick polls
can carry a duration (e.g. 15 min, 1 h, 24 h) and automatically close once
time is up. Existing polls keep NULL (unlimited).

Guarded, so a re-run is safe and a database built from the models goes through.

Revision ID: 0060_chat_poll_expires
Revises: 0059_bot_games
Create Date: 2026-12-09
"""
import sqlalchemy as sa
from alembic import op

# revision identifiers, used by Alembic.
revision = "0060_chat_poll_expires"
down_revision = "0059_bot_games"
branch_labels = None
depends_on = None


def _columns(bind, table: str) -> set:
    return {c["name"] for c in sa.inspect(bind).get_columns(table)}


def upgrade() -> None:
    bind = op.get_bind()
    if "poll_expires_at" not in _columns(bind, "chat_messages"):
        op.add_column("chat_messages", sa.Column("poll_expires_at", sa.DateTime(), nullable=True))


def downgrade() -> None:
    bind = op.get_bind()
    if "poll_expires_at" in _columns(bind, "chat_messages"):
        op.drop_column("chat_messages", "poll_expires_at")
