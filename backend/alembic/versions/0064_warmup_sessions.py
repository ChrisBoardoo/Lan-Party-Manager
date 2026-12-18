"""Add warmup_sessions and warmup_rsvps tables (1.8.0-rc1).

Supports express online WAN Warmup sessions linked to the Hub, Craving Chat,
Web Push reminders, and the monthly contract (`warmup_join`).
"""
from alembic import op
import sqlalchemy as sa
from sqlalchemy import inspect

revision = "0064_warmup_sessions"
down_revision = "0063_user_architect"
branch_labels = None
depends_on = None


def upgrade() -> None:
    bind = op.get_bind()
    tables = set(inspect(bind).get_table_names())

    if "warmup_sessions" not in tables:
        op.create_table(
            "warmup_sessions",
            sa.Column("id", sa.Integer(), primary_key=True),
            sa.Column("created_by", sa.Integer(), sa.ForeignKey("users.id"), nullable=False),
            sa.Column("event_id", sa.Integer(), sa.ForeignKey("lan_events.id"), nullable=True),
            sa.Column("chat_message_id", sa.Integer(), sa.ForeignKey("chat_messages.id"), nullable=True),
            sa.Column("game_name", sa.String(60), nullable=False),
            sa.Column("note", sa.String(140), nullable=True),
            sa.Column("starts_at", sa.DateTime(), nullable=False),
            sa.Column("expires_at", sa.DateTime(), nullable=False),
            sa.Column("max_players", sa.Integer(), nullable=True),
            sa.Column("status", sa.String(16), nullable=False, server_default="open"),
            sa.Column("reminded_at", sa.DateTime(), nullable=True),
            sa.Column("created_at", sa.DateTime(), server_default=sa.func.now()),
        )
        op.create_index("ix_warmup_sessions_id", "warmup_sessions", ["id"])
        op.create_index("ix_warmup_sessions_created_by", "warmup_sessions", ["created_by"])
        op.create_index("ix_warmup_sessions_event_id", "warmup_sessions", ["event_id"])
        op.create_index("ix_warmup_sessions_chat_message_id", "warmup_sessions", ["chat_message_id"])
        op.create_index("ix_warmup_sessions_starts_at", "warmup_sessions", ["starts_at"])

    if "warmup_rsvps" not in tables:
        op.create_table(
            "warmup_rsvps",
            sa.Column("id", sa.Integer(), primary_key=True),
            sa.Column("session_id", sa.Integer(), sa.ForeignKey("warmup_sessions.id"), nullable=False),
            sa.Column("user_id", sa.Integer(), sa.ForeignKey("users.id"), nullable=False),
            sa.Column("status", sa.String(12), nullable=False),
            sa.Column("updated_at", sa.DateTime(), server_default=sa.func.now()),
            sa.UniqueConstraint("session_id", "user_id", name="uq_warmup_rsvp_session_user"),
        )
        op.create_index("ix_warmup_rsvps_id", "warmup_rsvps", ["id"])
        op.create_index("ix_warmup_rsvps_session_id", "warmup_rsvps", ["session_id"])
        op.create_index("ix_warmup_rsvps_user_id", "warmup_rsvps", ["user_id"])


def downgrade() -> None:
    bind = op.get_bind()
    tables = set(inspect(bind).get_table_names())

    if "warmup_rsvps" in tables:
        op.drop_table("warmup_rsvps")
    if "warmup_sessions" in tables:
        op.drop_table("warmup_sessions")
