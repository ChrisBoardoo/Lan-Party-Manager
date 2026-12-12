"""planning slots — block_votes.available, block_votes.hour_vote

The Planning page becomes one calendar (1.6.0,
md/1.plan/planning_refonte_google_calendar.md): a proposal is a concrete slot
and each member answers it, "I'm in" or "can't make it". An answer is a
block_votes row whose slot_start is the block's proposed_start when it was
given; only the answers to the block's current slot count, so moving a
proposal leaves the others behind without deleting them (the monthly contract
counts rows by created_at).

- block_votes.available: the answer. NOT NULL, default 1.
- block_votes.hour_vote: the rows already there approved one hour of the old
  per-game heatmap. They stay, set to 1, and count for nothing. Without the
  mark, placing a proposal from before 1.6.0 on 20:00 would have turned
  everyone's old "20:00" vote into an "I'm in" nobody gave. New rows get 0.

Both steps guarded (column already there), so a re-run after a partial
failure is safe and a database built from the models (0001 on an empty file)
goes through untouched; the backfill runs inside its guard, never twice.

The downgrade first deletes the "can't make it" answers: before 1.6.0 a row
meant "I'd play this hour", so keeping them would turn each "no" into a "yes".
Then both columns go. The "I'm in" answers stay as hour approvals.

Revision ID: 0048_planning_slots
Revises: 0047_push_subscriptions
Create Date: 2026-11-10
"""
import sqlalchemy as sa
from alembic import op

# revision identifiers, used by Alembic.
revision = "0048_planning_slots"
down_revision = "0047_push_subscriptions"
branch_labels = None
depends_on = None


def _columns(bind) -> set:
    return {c["name"] for c in sa.inspect(bind).get_columns("block_votes")}


def upgrade() -> None:
    bind = op.get_bind()
    columns = _columns(bind)
    if "available" not in columns:
        op.add_column("block_votes", sa.Column("available", sa.Boolean(), nullable=False, server_default="1"))
    if "hour_vote" not in columns:
        op.add_column("block_votes", sa.Column("hour_vote", sa.Boolean(), nullable=False, server_default="0"))
        bind.execute(sa.text("UPDATE block_votes SET hour_vote = 1"))


def downgrade() -> None:
    bind = op.get_bind()
    columns = _columns(bind)
    if "available" in columns:
        bind.execute(sa.text("DELETE FROM block_votes WHERE available = 0"))
    for column in ("hour_vote", "available"):
        if column in columns:
            op.drop_column("block_votes", column)
