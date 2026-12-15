"""Tournament XP predictions and Event meals / culinary memory (1.7.0)

Adds three tables:
- `match_predictions`: crew members wager 10-50 spendable XP on open tournament
  matches (never players of the match itself). Gains are computed on read from
  completed match outcomes, matching xp.py's drift-free design.
- `event_meals`: per-LAN meal schedule tied to RSVP dates, assigned chef, and
  optional dish photo stored under uploads/meals/.
- `event_meal_likes`: "Thanks chef!" acknowledgements feeding Chef XP bonuses.

Guarded, so a re-run is safe and a database built from the models goes through.

Revision ID: 0061_predictions_and_meals
Revises: 0060_chat_poll_expires
Create Date: 2026-12-12
"""
import sqlalchemy as sa
from alembic import op

revision = "0061_predictions_and_meals"
down_revision = "0060_chat_poll_expires"
branch_labels = None
depends_on = None


def _tables(bind) -> set:
    return set(sa.inspect(bind).get_table_names())


def upgrade() -> None:
    bind = op.get_bind()
    existing = _tables(bind)

    if "match_predictions" not in existing:
        op.create_table(
            "match_predictions",
            sa.Column("id", sa.Integer(), primary_key=True),
            sa.Column("match_id", sa.Integer(), sa.ForeignKey("matches.id"), nullable=False),
            sa.Column("user_id", sa.Integer(), sa.ForeignKey("users.id"), nullable=False),
            sa.Column("predicted_team_id", sa.Integer(), sa.ForeignKey("teams.id"), nullable=False),
            sa.Column("wager_xp", sa.Integer(), nullable=False),
            sa.Column("created_at", sa.DateTime(), server_default=sa.func.now()),
            sa.UniqueConstraint("match_id", "user_id", name="uq_match_prediction_user"),
        )
        op.create_index("ix_match_predictions_match_id", "match_predictions", ["match_id"])
        op.create_index("ix_match_predictions_user_id", "match_predictions", ["user_id"])

    if "event_meals" not in existing:
        op.create_table(
            "event_meals",
            sa.Column("id", sa.Integer(), primary_key=True),
            sa.Column("event_id", sa.Integer(), sa.ForeignKey("lan_events.id"), nullable=False),
            sa.Column("meal_date", sa.Date(), nullable=False),
            sa.Column("slot", sa.String(), nullable=False, server_default="dinner"),
            sa.Column("title", sa.String(), nullable=False),
            sa.Column("description", sa.Text(), nullable=True),
            sa.Column("chef_user_id", sa.Integer(), sa.ForeignKey("users.id"), nullable=True),
            sa.Column("photo_url", sa.String(), nullable=True),
            sa.Column("created_by", sa.Integer(), sa.ForeignKey("users.id"), nullable=False),
            sa.Column("created_at", sa.DateTime(), server_default=sa.func.now()),
        )
        op.create_index("ix_event_meals_event_id", "event_meals", ["event_id"])

    if "event_meal_likes" not in existing:
        op.create_table(
            "event_meal_likes",
            sa.Column("id", sa.Integer(), primary_key=True),
            sa.Column("meal_id", sa.Integer(), sa.ForeignKey("event_meals.id"), nullable=False),
            sa.Column("user_id", sa.Integer(), sa.ForeignKey("users.id"), nullable=False),
            sa.Column("created_at", sa.DateTime(), server_default=sa.func.now()),
            sa.UniqueConstraint("meal_id", "user_id", name="uq_event_meal_like_user"),
        )
        op.create_index("ix_event_meal_likes_meal_id", "event_meal_likes", ["meal_id"])


def downgrade() -> None:
    bind = op.get_bind()
    existing = _tables(bind)
    if "event_meal_likes" in existing:
        op.drop_table("event_meal_likes")
    if "event_meals" in existing:
        op.drop_table("event_meals")
    if "match_predictions" in existing:
        op.drop_table("match_predictions")
