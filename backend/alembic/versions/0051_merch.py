"""merch — the crew's merch showcase

An admin lists the crew's merch (1.6.0, roadmap piste B): each item links out to
the crew's own shop; LPM takes no order and no payment. Photos are uploaded into
LPM. Members can declare "I own one" (merch_owned, one row per member and
item). `merch_enabled` (app_settings, default OFF) switches the showcase on; no
row is needed for that. No event_id: merch belongs to no LAN.

New tables, nothing to backfill. CREATE TABLE guarded, so a re-run after a
partial failure is safe and a database built from the models (0001 on an empty
file) goes through untouched. The downgrade drops the three tables, children
first (the photo files stay in uploads/merch/).

Revision ID: 0051_merch
Revises: 0050_game_servers
Create Date: 2026-11-13
"""
import sqlalchemy as sa
from alembic import op

# revision identifiers, used by Alembic.
revision = "0051_merch"
down_revision = "0050_game_servers"
branch_labels = None
depends_on = None


def upgrade() -> None:
    tables = set(sa.inspect(op.get_bind()).get_table_names())
    if "merch_items" not in tables:
        op.create_table(
            "merch_items",
            sa.Column("id", sa.Integer(), primary_key=True),
            sa.Column("name", sa.String(), nullable=False),
            sa.Column("description", sa.Text(), nullable=True),
            sa.Column("price_cents", sa.Integer(), nullable=True),
            sa.Column("link_url", sa.String(), nullable=False),
            sa.Column("sort_order", sa.Integer(), nullable=False, server_default="0"),
            sa.Column("featured", sa.Boolean(), nullable=False, server_default=sa.false()),
            sa.Column("created_at", sa.DateTime(), server_default=sa.func.now()),
        )
        op.create_index("ix_merch_items_id", "merch_items", ["id"])
    if "merch_item_photos" not in tables:
        op.create_table(
            "merch_item_photos",
            sa.Column("id", sa.Integer(), primary_key=True),
            sa.Column("item_id", sa.Integer(), sa.ForeignKey("merch_items.id"), nullable=False),
            sa.Column("url", sa.String(), nullable=False),
            sa.Column("sort_order", sa.Integer(), nullable=False, server_default="0"),
            sa.Column("created_at", sa.DateTime(), server_default=sa.func.now()),
        )
        op.create_index("ix_merch_item_photos_id", "merch_item_photos", ["id"])
        op.create_index("ix_merch_item_photos_item_id", "merch_item_photos", ["item_id"])
    if "merch_owned" not in tables:
        op.create_table(
            "merch_owned",
            sa.Column("id", sa.Integer(), primary_key=True),
            sa.Column("item_id", sa.Integer(), sa.ForeignKey("merch_items.id"), nullable=False),
            sa.Column("user_id", sa.Integer(), sa.ForeignKey("users.id"), nullable=False),
            sa.Column("size", sa.String(), nullable=True),
            sa.Column("color", sa.String(), nullable=True),
            sa.Column("created_at", sa.DateTime(), server_default=sa.func.now()),
            sa.UniqueConstraint("user_id", "item_id", name="uq_merch_owned_user_item"),
        )
        op.create_index("ix_merch_owned_id", "merch_owned", ["id"])
        op.create_index("ix_merch_owned_item_id", "merch_owned", ["item_id"])
        op.create_index("ix_merch_owned_user_id", "merch_owned", ["user_id"])


def downgrade() -> None:
    tables = set(sa.inspect(op.get_bind()).get_table_names())
    for name in ("merch_owned", "merch_item_photos", "merch_items"):  # children first
        if name in tables:
            op.drop_table(name)
