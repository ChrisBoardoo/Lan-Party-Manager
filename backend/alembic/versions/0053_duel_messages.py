"""duel_messages — the players' chat during a game of chess

Duels (1.6.0, roadmap piste E): the two players of a game write each other
short messages, kept with the game; the crew watching reads them (decided
2026-11-24). One row per message. Gated by `duels_enabled` like the rest.

New table, nothing to backfill. CREATE TABLE guarded, so a re-run after a
partial failure is safe and a database built from the models (0001 on an empty
file) goes through untouched. The downgrade drops it, the messages with it.

Revision ID: 0053_duel_messages
Revises: 0052_duels
Create Date: 2026-11-24
"""
import sqlalchemy as sa
from alembic import op

# revision identifiers, used by Alembic.
revision = "0053_duel_messages"
down_revision = "0052_duels"
branch_labels = None
depends_on = None


def upgrade() -> None:
    if "duel_messages" in set(sa.inspect(op.get_bind()).get_table_names()):
        return
    op.create_table(
        "duel_messages",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("duel_id", sa.Integer(), sa.ForeignKey("duels.id"), nullable=False),
        sa.Column("user_id", sa.Integer(), sa.ForeignKey("users.id"), nullable=False),
        sa.Column("content", sa.String(), nullable=False),
        sa.Column("created_at", sa.DateTime(), server_default=sa.func.now()),
    )
    op.create_index("ix_duel_messages_id", "duel_messages", ["id"])
    op.create_index("ix_duel_messages_duel_id", "duel_messages", ["duel_id"])
    op.create_index("ix_duel_messages_user_id", "duel_messages", ["user_id"])


def downgrade() -> None:
    if "duel_messages" in set(sa.inspect(op.get_bind()).get_table_names()):
        op.drop_table("duel_messages")
