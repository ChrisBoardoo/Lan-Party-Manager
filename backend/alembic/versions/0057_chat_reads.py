"""chat reads — unread counts, "seen by", and opt-in notifications of the chat

Lot 2 of the Craving Chat (1.6.0, md/2.features/cravingchat/
craving_chat_suggestions.md, point 4): where each member is in the thread.

- chat_reads: one row per member, written the first time they read the
  thread. `last_read_message_id` only moves forward; it's a plain integer, no
  foreign key — a deleted message keeps the place it marked. `notify_all`:
  a notification for every message, opt-in (off by default).
  `last_notified_at`: when the last one left, for the cap
  (router_chat.NOTIFY_EVERY).

New table, nothing to backfill: a member without a row has read nothing yet
(the screen counts from the newest page only, never the whole history). CREATE
TABLE guarded, so a re-run is safe and a database built from the models goes
through. The downgrade drops it.

Revision ID: 0057_chat_reads
Revises: 0056_chat_thread
Create Date: 2026-11-25
"""
import sqlalchemy as sa
from alembic import op

# revision identifiers, used by Alembic.
revision = "0057_chat_reads"
down_revision = "0056_chat_thread"
branch_labels = None
depends_on = None


def upgrade() -> None:
    if "chat_reads" in set(sa.inspect(op.get_bind()).get_table_names()):
        return
    op.create_table(
        "chat_reads",
        sa.Column("user_id", sa.Integer(), sa.ForeignKey("users.id"), primary_key=True),
        sa.Column("last_read_message_id", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("notify_all", sa.Boolean(), nullable=False, server_default="0"),
        sa.Column("last_notified_at", sa.DateTime(), nullable=True),
    )


def downgrade() -> None:
    if "chat_reads" in set(sa.inspect(op.get_bind()).get_table_names()):
        op.drop_table("chat_reads")
