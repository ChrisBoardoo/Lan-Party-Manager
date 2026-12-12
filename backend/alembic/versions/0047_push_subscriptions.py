"""push_subscriptions — Web Push, one row per device

LPM installs on a phone's home screen and sends notifications to it (1.6.0,
roadmap piste M; push.py, router_push.py). One row per browser subscription:
the push service's URL (`endpoint`, unique: one device, one account), the two
keys the payload is encrypted to (`p256dh`, `auth`), and whether the device
also wants the crew's announcements. `kind` is "webpush"; a future native app
would add its own kind instead of a second table.

The VAPID keys that sign the pushes are files in data/, not rows: a copy of
the database never carries them.

New table, nothing to backfill. CREATE TABLE guarded, so a re-run after a
partial failure is safe and a database built from the models (0001 on an empty
file) goes through untouched. The downgrade drops the table (every device then
has to be turned on again).

Revision ID: 0047_push_subscriptions
Revises: 0046_tournament_best_of
Create Date: 2026-11-10
"""
import sqlalchemy as sa
from alembic import op

# revision identifiers, used by Alembic.
revision = "0047_push_subscriptions"
down_revision = "0046_tournament_best_of"
branch_labels = None
depends_on = None


def upgrade() -> None:
    bind = op.get_bind()
    if "push_subscriptions" in set(sa.inspect(bind).get_table_names()):
        return
    op.create_table(
        "push_subscriptions",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("user_id", sa.Integer(), sa.ForeignKey("users.id"), nullable=False),
        sa.Column("kind", sa.String(), nullable=False, server_default="webpush"),
        sa.Column("endpoint", sa.String(), nullable=False),
        sa.Column("p256dh", sa.String(), nullable=False),
        sa.Column("auth", sa.String(), nullable=False),
        sa.Column("announcements", sa.Boolean(), nullable=False, server_default=sa.false()),
        sa.Column("user_agent", sa.String(), nullable=True),
        sa.Column("created_at", sa.DateTime(), server_default=sa.func.now()),
        sa.Column("last_used_at", sa.DateTime(), nullable=True),
        sa.UniqueConstraint("endpoint", name="uq_push_subscription_endpoint"),
    )
    op.create_index("ix_push_subscriptions_id", "push_subscriptions", ["id"])
    op.create_index("ix_push_subscriptions_user_id", "push_subscriptions", ["user_id"])


def downgrade() -> None:
    bind = op.get_bind()
    if "push_subscriptions" in set(sa.inspect(bind).get_table_names()):
        op.drop_table("push_subscriptions")
