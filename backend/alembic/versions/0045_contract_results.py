"""contract results — monthly_contracts.results, monthly_contracts.closed_at

A month's contract outcome, frozen once the month is over (quests.py,
freeze_closed_months; roadmap 1.6.0 item 1.6 C): who met it, and each
member's progress, as JSON. Until 1.6.0 every month was computed on read, past
ones included, so a rule changed later took back contracts members had been
shown as met — and XP some had spent (2026-11-10).

Nothing to backfill: the app freezes every closed month itself at startup,
with the rules it computes them with today. Mirrors 0039: plain add_column,
nullable, column-existence guard, so a re-run after a partial failure is safe.

Revision ID: 0045_contract_results
Revises: 0044_captured_matches
Create Date: 2026-11-10
"""
import sqlalchemy as sa
from alembic import op

# revision identifiers, used by Alembic.
revision = "0045_contract_results"
down_revision = "0044_captured_matches"
branch_labels = None
depends_on = None


def _has_column(bind, table: str, column: str) -> bool:
    return column in {c["name"] for c in sa.inspect(bind).get_columns(table)}


def upgrade() -> None:
    bind = op.get_bind()
    if not _has_column(bind, "monthly_contracts", "results"):
        op.add_column("monthly_contracts", sa.Column("results", sa.Text(), nullable=True))
    if not _has_column(bind, "monthly_contracts", "closed_at"):
        op.add_column("monthly_contracts", sa.Column("closed_at", sa.DateTime(), nullable=True))


def downgrade() -> None:
    op.drop_column("monthly_contracts", "closed_at")
    op.drop_column("monthly_contracts", "results")
