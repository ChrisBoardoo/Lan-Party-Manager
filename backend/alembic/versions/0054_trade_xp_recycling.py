"""trade XP and recycling — a trade that brings a new card pays XP, a duplicate can be recycled

Retention (1.6.0, decided by CrossWax on 2026-11-25,
md/2.features/retention_quotidienne.md §14):

- card_trades.pays_xp: set when a trade is accepted (card_trades.accept). True
  when it brought a card type new to at least one of the two members: both
  earn xp.TRADE_XP, the first few of each month. False for a round trip, which
  brings nobody anything. NULL for the trades accepted before this migration:
  what each member held then isn't kept, so they earn no XP (no catch-up) and
  keep counting for the monthly contract as they did.
- cards.recycled_at: when its owner recycled the duplicate into spendable XP
  (cards.recycle). The row stays — card_trade_items may point at it and foreign
  keys are enforced — and every read of the collection leaves it out. NULL for
  every card already there.

Nothing to backfill. Every step is guarded (column already there), so a re-run
after a partial failure is safe and a database built from the models (0001 on an
empty file) goes through untouched.

The downgrade drops both columns (batch mode: SQLite before 3.35 can't drop a
column in place). A recycled card then comes back into its owner's collection,
and the XP of trades and recycling disappears with the code that reads it: run
it with the 1.6.0 image still in place, as for every downgrade.

Revision ID: 0054_trade_xp_recycling
Revises: 0053_duel_messages
Create Date: 2026-11-25
"""
import sqlalchemy as sa
from alembic import op

# revision identifiers, used by Alembic.
revision = "0054_trade_xp_recycling"
down_revision = "0053_duel_messages"
branch_labels = None
depends_on = None


def _columns(bind, table: str) -> set:
    return {c["name"] for c in sa.inspect(bind).get_columns(table)}


def upgrade() -> None:
    bind = op.get_bind()
    if "pays_xp" not in _columns(bind, "card_trades"):
        op.add_column("card_trades", sa.Column("pays_xp", sa.Boolean(), nullable=True))
    if "recycled_at" not in _columns(bind, "cards"):
        op.add_column("cards", sa.Column("recycled_at", sa.DateTime(), nullable=True))


def downgrade() -> None:
    bind = op.get_bind()
    if "pays_xp" in _columns(bind, "card_trades"):
        with op.batch_alter_table("card_trades") as batch:
            batch.drop_column("pays_xp")
    if "recycled_at" in _columns(bind, "cards"):
        with op.batch_alter_table("cards") as batch:
            batch.drop_column("recycled_at")
