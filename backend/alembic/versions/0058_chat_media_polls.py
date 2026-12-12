"""chat media and polls — photos, GIFs and quick polls in the Craving Chat

Lot 3 of the Craving Chat (1.6.0, md/2.features/cravingchat/
craving_chat_suggestions.md, points 5 and 8).

- chat_messages.image_url: a photo (re-encoded to WebP, no metadata) or a GIF
  (kept as sent), under uploads/chat/. NULL for a plain message.
- chat_poll_options: the choices of a poll (2 to 6, in `position` order); the
  message's content is its question.
- chat_poll_votes: one vote per member per poll (unique on message, user);
  voting the same choice again takes the vote back.

Nothing to backfill: no message had an image or a poll before. Guarded, so a
re-run is safe and a database built from the models goes through. The
downgrade drops the two tables (votes first) and the column (plain DROP
COLUMN, as 0055).

Revision ID: 0058_chat_media_polls
Revises: 0057_chat_reads
Create Date: 2026-11-25
"""
import sqlalchemy as sa
from alembic import op

# revision identifiers, used by Alembic.
revision = "0058_chat_media_polls"
down_revision = "0057_chat_reads"
branch_labels = None
depends_on = None


def _tables(bind) -> set:
    return set(sa.inspect(bind).get_table_names())


def _columns(bind, table: str) -> set:
    return {c["name"] for c in sa.inspect(bind).get_columns(table)}


def upgrade() -> None:
    bind = op.get_bind()
    if "image_url" not in _columns(bind, "chat_messages"):
        op.add_column("chat_messages", sa.Column("image_url", sa.String(), nullable=True))
    if "chat_poll_options" not in _tables(bind):
        op.create_table(
            "chat_poll_options",
            sa.Column("id", sa.Integer(), primary_key=True),
            sa.Column("message_id", sa.Integer(), sa.ForeignKey("chat_messages.id"), nullable=False),
            sa.Column("position", sa.Integer(), nullable=False),
            sa.Column("label", sa.String(), nullable=False),
        )
        op.create_index("ix_chat_poll_options_id", "chat_poll_options", ["id"])
        op.create_index("ix_chat_poll_options_message_id", "chat_poll_options", ["message_id"])
    if "chat_poll_votes" not in _tables(bind):
        op.create_table(
            "chat_poll_votes",
            sa.Column("id", sa.Integer(), primary_key=True),
            sa.Column("message_id", sa.Integer(), sa.ForeignKey("chat_messages.id"), nullable=False),
            sa.Column("option_id", sa.Integer(), sa.ForeignKey("chat_poll_options.id"), nullable=False),
            sa.Column("user_id", sa.Integer(), sa.ForeignKey("users.id"), nullable=False),
            sa.Column("created_at", sa.DateTime(), server_default=sa.func.now()),
            sa.UniqueConstraint("message_id", "user_id", name="uq_chat_poll_votes_message_user"),
        )
        op.create_index("ix_chat_poll_votes_id", "chat_poll_votes", ["id"])
        op.create_index("ix_chat_poll_votes_message_id", "chat_poll_votes", ["message_id"])
        op.create_index("ix_chat_poll_votes_option_id", "chat_poll_votes", ["option_id"])


def downgrade() -> None:
    bind = op.get_bind()
    for table in ("chat_poll_votes", "chat_poll_options"):
        if table in _tables(bind):
            op.drop_table(table)
    if "image_url" in _columns(bind, "chat_messages"):
        op.drop_column("chat_messages", "image_url")
