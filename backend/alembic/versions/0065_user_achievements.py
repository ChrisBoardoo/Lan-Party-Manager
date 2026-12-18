"""Add user_achievements table and users streak columns (1.8.0-rc1).

Supports the 100 Achievements catalog, daily connection streaks, GitHub-style
repeat multipliers (times_earned), tiered streaks, and 10 hidden secret awards.
"""
from alembic import op
import sqlalchemy as sa
from sqlalchemy import inspect

revision = "0065_user_achievements"
down_revision = "0064_warmup_sessions"
branch_labels = None
depends_on = None


def upgrade() -> None:
    bind = op.get_bind()
    insp = inspect(bind)
    tables = set(insp.get_table_names())

    user_cols = {c["name"] for c in insp.get_columns("users")}
    if "login_streak" not in user_cols:
        op.add_column("users", sa.Column("login_streak", sa.Integer(), nullable=False, server_default="0"))
    if "best_login_streak" not in user_cols:
        op.add_column("users", sa.Column("best_login_streak", sa.Integer(), nullable=False, server_default="0"))
    if "last_streak_day" not in user_cols:
        op.add_column("users", sa.Column("last_streak_day", sa.Date(), nullable=True))

    if "user_achievements" not in tables:
        op.create_table(
            "user_achievements",
            sa.Column("id", sa.Integer(), primary_key=True),
            sa.Column("user_id", sa.Integer(), sa.ForeignKey("users.id"), nullable=False),
            sa.Column("code", sa.String(40), nullable=False),
            sa.Column("tier", sa.Integer(), nullable=False, server_default="1"),
            sa.Column("times_earned", sa.Integer(), nullable=False, server_default="1"),
            sa.Column("xp_awarded", sa.Integer(), nullable=False, server_default="0"),
            sa.Column("meta_json", sa.Text(), nullable=True),
            sa.Column("unlocked_at", sa.DateTime(), server_default=sa.func.now(), nullable=False),
            sa.Column("last_unlocked_at", sa.DateTime(), server_default=sa.func.now(), nullable=False),
            sa.UniqueConstraint("user_id", "code", name="uq_user_achievement"),
        )
        op.create_index("ix_user_achievements_id", "user_achievements", ["id"])
        op.create_index("ix_user_achievements_user_id", "user_achievements", ["user_id"])


def downgrade() -> None:
    bind = op.get_bind()
    insp = inspect(bind)
    tables = set(insp.get_table_names())

    if "user_achievements" in tables:
        op.drop_table("user_achievements")

    user_cols = {c["name"] for c in insp.get_columns("users")}
    to_drop = [c for c in ("last_streak_day", "best_login_streak", "login_streak") if c in user_cols]
    if to_drop:
        with op.batch_alter_table("users") as batch_op:
            for col in to_drop:
                batch_op.drop_column(col)
