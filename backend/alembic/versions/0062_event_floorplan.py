"""Event 3D Floorplan & Seat Booking (1.7.0 Lot 3).

Creates two tables:
- event_floorplans: 1-to-1 per LAN event room dimensions (meters) + JSON layout (tables & markers)
- event_floorplan_seats: normalized seat reservations (1 seat per user per event, 1 user per seat)
"""
from alembic import op
import sqlalchemy as sa
from sqlalchemy import inspect

revision = "0062_event_floorplan"
down_revision = "0061_predictions_and_meals"
branch_labels = None
depends_on = None


def upgrade() -> None:
    bind = op.get_bind()
    existing = set(inspect(bind).get_table_names())

    if "event_floorplans" not in existing:
        op.create_table(
            "event_floorplans",
            sa.Column("id", sa.Integer(), primary_key=True),
            sa.Column("event_id", sa.Integer(), sa.ForeignKey("lan_events.id"), nullable=False),
            sa.Column("room_width_m", sa.Float(), nullable=False, server_default="8.0"),
            sa.Column("room_depth_m", sa.Float(), nullable=False, server_default="6.0"),
            sa.Column("room_height_m", sa.Float(), nullable=False, server_default="2.8"),
            sa.Column("seat_width_m", sa.Float(), nullable=False, server_default="0.85"),
            sa.Column("layout_json", sa.Text(), nullable=False, server_default='{"tables":[],"markers":[]}'),
            sa.Column("updated_by", sa.Integer(), sa.ForeignKey("users.id"), nullable=True),
            sa.Column("updated_at", sa.DateTime(), server_default=sa.func.now()),
            sa.UniqueConstraint("event_id", name="uq_event_floorplan_event"),
        )
        op.create_index("ix_event_floorplans_event_id", "event_floorplans", ["event_id"])

    if "event_floorplan_seats" not in existing:
        op.create_table(
            "event_floorplan_seats",
            sa.Column("id", sa.Integer(), primary_key=True),
            sa.Column("event_id", sa.Integer(), sa.ForeignKey("lan_events.id"), nullable=False),
            sa.Column("seat_key", sa.String(), nullable=False),
            sa.Column("seat_number", sa.Integer(), nullable=False, server_default="1"),
            sa.Column("user_id", sa.Integer(), sa.ForeignKey("users.id"), nullable=False),
            sa.Column("booked_at", sa.DateTime(), server_default=sa.func.now()),
            sa.UniqueConstraint("event_id", "seat_key", name="uq_floorplan_seat_key"),
            sa.UniqueConstraint("event_id", "user_id", name="uq_floorplan_seat_user"),
        )
        op.create_index("ix_event_floorplan_seats_event_id", "event_floorplan_seats", ["event_id"])
        op.create_index("ix_event_floorplan_seats_user_id", "event_floorplan_seats", ["user_id"])


def downgrade() -> None:
    bind = op.get_bind()
    existing = set(inspect(bind).get_table_names())
    if "event_floorplan_seats" in existing:
        op.drop_table("event_floorplan_seats")
    if "event_floorplans" in existing:
        op.drop_table("event_floorplans")
