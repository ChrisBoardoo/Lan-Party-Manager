"""souvenir decks

Adds (lot S1 of md/2.features/cards/cards_souvenirs_implementation.md):
  * card_faces gains the Souvenir cards: kind (member | souvenir), caption,
    emoji, position, media_id, event_trophy_id, focus_x/focus_y,
    withdrawn_at, design (JSON: the card's look); user_id and username become
    nullable (a souvenir shows no member)
  * card_boosters.kind — members | souvenirs
  * souvenir_decks — one per LAN, draft then locked
  * souvenir_withdrawal_requests — members asking the admins to withdraw a
    locked card; one pending request per member and card (partial unique
    index)

SQLite can't make a column nullable in place, so card_faces goes through
Alembic's batch mode, which copies the table into a new one and swaps them
(as 0032 did for lol_matches) — on a table that already holds the October
2026 cards: the existing rows become "member" faces, their ids unchanged.
Every ADD COLUMN default is a literal, so the non-constant-default trap that
broke 0024 on the Pi's older SQLite doesn't apply. Guarded piece by piece, so
a re-run after a partial failure is safe.

Downgrade drops the Souvenir cards first (with the boosters, offers and
listings that refer to them): the old schema has nowhere to put them.

Revision ID: 0043_souvenir_decks
Revises: 0042_card_trades
Create Date: 2026-10-30
"""
import sqlalchemy as sa
from alembic import op

# revision identifiers, used by Alembic.
revision = "0043_souvenir_decks"
down_revision = "0042_card_trades"
branch_labels = None
depends_on = None

SOUVENIR_COLUMNS = ("kind", "caption", "emoji", "position", "media_id", "event_trophy_id",
                    "focus_x", "focus_y", "withdrawn_at", "design")
# Batch mode only adds a named foreign key.
TROPHY_FK = "fk_card_faces_event_trophy_id"


def _columns(bind, table: str) -> dict:
    return {c["name"]: c for c in sa.inspect(bind).get_columns(table)}


def _indexes(bind, table: str) -> set:
    return {i["name"] for i in sa.inspect(bind).get_indexes(table)}


def _souvenir_column(name: str) -> sa.Column:
    return {
        "kind": lambda: sa.Column("kind", sa.String(), nullable=False, server_default="member"),
        "caption": lambda: sa.Column("caption", sa.String(), nullable=True),
        "emoji": lambda: sa.Column("emoji", sa.String(), nullable=True),
        "position": lambda: sa.Column("position", sa.Integer(), nullable=True),
        "media_id": lambda: sa.Column("media_id", sa.Integer(), nullable=True),
        "event_trophy_id": lambda: sa.Column("event_trophy_id", sa.Integer(), nullable=True),
        "focus_x": lambda: sa.Column("focus_x", sa.Float(), nullable=True),
        "focus_y": lambda: sa.Column("focus_y", sa.Float(), nullable=True),
        "withdrawn_at": lambda: sa.Column("withdrawn_at", sa.DateTime(), nullable=True),
        "design": lambda: sa.Column("design", sa.Text(), nullable=True),
    }[name]()


def upgrade() -> None:
    bind = op.get_bind()
    tables = set(sa.inspect(bind).get_table_names())

    faces = _columns(bind, "card_faces")
    missing = [c for c in SOUVENIR_COLUMNS if c not in faces]
    loosen = [c for c in ("user_id", "username") if faces[c]["nullable"] is False]
    if missing or loosen:
        with op.batch_alter_table("card_faces") as batch:
            if "user_id" in loosen:
                batch.alter_column("user_id", existing_type=sa.Integer(), nullable=True)
            if "username" in loosen:
                batch.alter_column("username", existing_type=sa.String(), nullable=True)
            for name in missing:
                batch.add_column(_souvenir_column(name))
            if "event_trophy_id" in missing:
                batch.create_foreign_key(TROPHY_FK, "event_trophies", ["event_trophy_id"], ["id"])
    if "ix_card_faces_media_id" not in _indexes(bind, "card_faces"):
        op.create_index("ix_card_faces_media_id", "card_faces", ["media_id"])

    if "kind" not in _columns(bind, "card_boosters"):
        op.add_column("card_boosters", sa.Column("kind", sa.String(), nullable=False, server_default="members"))

    if "souvenir_decks" not in tables:
        op.create_table(
            "souvenir_decks",
            sa.Column("id", sa.Integer(), primary_key=True, index=True),
            sa.Column("event_id", sa.Integer(), sa.ForeignKey("lan_events.id"), nullable=False, unique=True),
            sa.Column("status", sa.String(), nullable=False, server_default="draft"),
            sa.Column("created_by", sa.Integer(), sa.ForeignKey("users.id"), nullable=True),
            sa.Column("created_at", sa.DateTime(), server_default=sa.func.now()),
            sa.Column("locked_at", sa.DateTime(), nullable=True),
            sa.Column("locked_by", sa.Integer(), sa.ForeignKey("users.id"), nullable=True),
        )
    if "souvenir_withdrawal_requests" not in tables:
        op.create_table(
            "souvenir_withdrawal_requests",
            sa.Column("id", sa.Integer(), primary_key=True, index=True),
            sa.Column("face_id", sa.Integer(), sa.ForeignKey("card_faces.id"), nullable=False, index=True),
            sa.Column("user_id", sa.Integer(), sa.ForeignKey("users.id"), nullable=False),
            sa.Column("reason", sa.String(), nullable=True),
            sa.Column("created_at", sa.DateTime(), server_default=sa.func.now()),
            sa.Column("resolved_at", sa.DateTime(), nullable=True),
            sa.Column("resolved_by", sa.Integer(), sa.ForeignKey("users.id"), nullable=True),
            sa.Column("outcome", sa.String(), nullable=True),
        )
    if "uq_souvenir_request_pending" not in _indexes(bind, "souvenir_withdrawal_requests"):
        op.create_index(
            "uq_souvenir_request_pending", "souvenir_withdrawal_requests", ["face_id", "user_id"],
            unique=True, sqlite_where=sa.text("resolved_at IS NULL"),
        )


def downgrade() -> None:
    bind = op.get_bind()
    tables = set(sa.inspect(bind).get_table_names())
    if "souvenir_withdrawal_requests" in tables:
        op.drop_table("souvenir_withdrawal_requests")
    if "souvenir_decks" in tables:
        op.drop_table("souvenir_decks")

    faces = _columns(bind, "card_faces")
    if "kind" in faces:
        # Cards of a Souvenir face, wherever they are now (a purchase, a trade).
        doomed = "SELECT id FROM cards WHERE face_id IN (SELECT id FROM card_faces WHERE kind = 'souvenir')"
        bind.execute(sa.text(f"DELETE FROM card_trade_items WHERE card_id IN ({doomed})"))
        bind.execute(sa.text(
            "DELETE FROM card_trades WHERE id NOT IN (SELECT DISTINCT trade_id FROM card_trade_items)"
        ))
        bind.execute(sa.text(
            "DELETE FROM card_listings WHERE face_id IN (SELECT id FROM card_faces WHERE kind = 'souvenir')"
        ))
        bind.execute(sa.text(f"DELETE FROM cards WHERE id IN ({doomed})"))
        bind.execute(sa.text("DELETE FROM card_faces WHERE kind = 'souvenir'"))
    if "kind" in _columns(bind, "card_boosters"):
        bind.execute(sa.text("DELETE FROM card_boosters WHERE kind = 'souvenirs'"))
        with op.batch_alter_table("card_boosters") as batch:
            batch.drop_column("kind")

    if "ix_card_faces_media_id" in _indexes(bind, "card_faces"):
        op.drop_index("ix_card_faces_media_id", table_name="card_faces")
    present = [c for c in SOUVENIR_COLUMNS if c in faces]
    if present or faces["user_id"]["nullable"]:
        fks = {fk["name"] for fk in sa.inspect(bind).get_foreign_keys("card_faces")}
        with op.batch_alter_table("card_faces") as batch:
            if TROPHY_FK in fks:
                batch.drop_constraint(TROPHY_FK, type_="foreignkey")
            for name in present:
                batch.drop_column(name)
            batch.alter_column("user_id", existing_type=sa.Integer(), nullable=False)
            batch.alter_column("username", existing_type=sa.String(), nullable=False)
