"""Add is_architect flag on users (1.7.0-rc4).

Allows an admin to delegate 3D/2D venue floorplan editing & seat assignment
to one or more trusted crew members without granting full admin privileges.
"""
from alembic import op
import sqlalchemy as sa
from sqlalchemy import inspect

revision = "0063_user_architect"
down_revision = "0062_event_floorplan"
branch_labels = None
depends_on = None


def upgrade() -> None:
    bind = op.get_bind()
    cols = {c["name"] for c in inspect(bind).get_columns("users")}
    if "is_architect" not in cols:
        op.add_column(
            "users",
            sa.Column("is_architect", sa.Boolean(), nullable=False, server_default="0"),
        )


def downgrade() -> None:
    bind = op.get_bind()
    cols = {c["name"] for c in inspect(bind).get_columns("users")}
    if "is_architect" in cols:
        with op.batch_alter_table("users") as batch_op:
            batch_op.drop_column("is_architect")
