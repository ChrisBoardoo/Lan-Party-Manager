"""avatar frames — cosmetics bought with spendable XP

XP usages (1.6.0, decided by CrossWax on 2026-11-25, md/2.features/xp_usages.md
§5): a member buys an avatar frame with spendable XP — holo, gold or rainbow,
the foils of the Souvenir cards — which also unlocks the same effect on their
name. Bought once, kept for good; worn or not, frame and name each on their own.
`avatar_frames_enabled` (app_settings, default OFF) switches it on; no row is
needed for that.

- user_cosmetics: one row per member and item bought, with what it cost (it
  comes off the balance, cards.xp_spent). Unique per member and item.
- users.avatar_frame, users.name_effect: what the member wears, NULL for none.

Nothing to backfill. Every step is guarded (table or column already there), so
a re-run after a partial failure is safe and a database built from the models
(0001 on an empty file) goes through untouched.

The downgrade drops the table (the purchases with it: the XP they cost comes
back to the balance) and the two columns. The columns go with a plain
DROP COLUMN, not batch mode: batch would rebuild `users`, which every other
table points at, and the deployed SQLite (3.46 in python:3.11-slim) drops a
column in place.

Revision ID: 0055_avatar_frames
Revises: 0054_trade_xp_recycling
Create Date: 2026-11-25
"""
import sqlalchemy as sa
from alembic import op

# revision identifiers, used by Alembic.
revision = "0055_avatar_frames"
down_revision = "0054_trade_xp_recycling"
branch_labels = None
depends_on = None


def _columns(bind, table: str) -> set:
    return {c["name"] for c in sa.inspect(bind).get_columns(table)}


def upgrade() -> None:
    bind = op.get_bind()
    if "user_cosmetics" not in set(sa.inspect(bind).get_table_names()):
        op.create_table(
            "user_cosmetics",
            sa.Column("id", sa.Integer(), primary_key=True),
            sa.Column("user_id", sa.Integer(), sa.ForeignKey("users.id"), nullable=False),
            sa.Column("item", sa.String(), nullable=False),
            sa.Column("cost_xp", sa.Integer(), nullable=False),
            sa.Column("created_at", sa.DateTime(), server_default=sa.func.now()),
            sa.UniqueConstraint("user_id", "item", name="uq_user_cosmetics_user_item"),
        )
        op.create_index("ix_user_cosmetics_id", "user_cosmetics", ["id"])
        op.create_index("ix_user_cosmetics_user_id", "user_cosmetics", ["user_id"])
    users = _columns(bind, "users")
    if "avatar_frame" not in users:
        op.add_column("users", sa.Column("avatar_frame", sa.String(), nullable=True))
    if "name_effect" not in users:
        op.add_column("users", sa.Column("name_effect", sa.String(), nullable=True))


def downgrade() -> None:
    bind = op.get_bind()
    if "user_cosmetics" in set(sa.inspect(bind).get_table_names()):
        op.drop_table("user_cosmetics")
    for column in ("name_effect", "avatar_frame"):
        if column in _columns(bind, "users"):
            op.drop_column("users", column)
