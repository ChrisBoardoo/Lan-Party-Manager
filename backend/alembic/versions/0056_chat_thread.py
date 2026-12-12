"""chat thread — the Craving Chat becomes one continuous thread

Decided by CrossWax (1.6.0, md/2.features/cravingchat/craving_chat_suggestions.md,
2026-11-13 and 2026-11-25): one thread for the whole crew instead of a room per
LAN, every active member writing all year round. The messages themselves don't
move: each keeps its LAN (`chat_messages.event_id`), and the thread reads them
all by date (router_chat.py). What this adds:

- ix_chat_messages_updated_at: every open chat socket polls
  `updated_at > watermark` every 2 s, now over the whole thread instead of one
  LAN's room (which had the event_id index).
- the thread's pin, app_settings `craving_chat_pinned_message_id`: the pin of
  the latest LAN that had one carries over (lan_events.pinned_message_id stays
  as it is, unused from 1.6.0).

Guarded (index already there, setting already there), so a re-run is safe and
a database built from the models (0001 on an empty file) goes through. The
downgrade drops the index and the setting; the LAN pins never moved.

Revision ID: 0056_chat_thread
Revises: 0055_avatar_frames
Create Date: 2026-11-25
"""
import sqlalchemy as sa
from alembic import op

# revision identifiers, used by Alembic.
revision = "0056_chat_thread"
down_revision = "0055_avatar_frames"
branch_labels = None
depends_on = None

INDEX = "ix_chat_messages_updated_at"
PIN_KEY = "craving_chat_pinned_message_id"


def upgrade() -> None:
    bind = op.get_bind()
    if INDEX not in {i["name"] for i in sa.inspect(bind).get_indexes("chat_messages")}:
        op.create_index(INDEX, "chat_messages", ["updated_at"])
    if bind.execute(sa.text("SELECT 1 FROM app_settings WHERE key = :k"), {"k": PIN_KEY}).first() is None:
        pinned = bind.execute(sa.text(
            "SELECT pinned_message_id FROM lan_events WHERE pinned_message_id IS NOT NULL "
            "ORDER BY start_date DESC, id DESC LIMIT 1"
        )).scalar()
        if pinned is not None:
            bind.execute(
                sa.text("INSERT INTO app_settings (key, value) VALUES (:k, :v)"),
                {"k": PIN_KEY, "v": str(pinned)},
            )


def downgrade() -> None:
    bind = op.get_bind()
    if INDEX in {i["name"] for i in sa.inspect(bind).get_indexes("chat_messages")}:
        op.drop_index(INDEX, table_name="chat_messages")
    bind.execute(sa.text("DELETE FROM app_settings WHERE key = :k"), {"k": PIN_KEY})
