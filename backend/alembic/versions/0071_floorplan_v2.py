"""Floorplan v2 (seat monitors, check-in, templates) + Event Carpool (1.9.0-rc2).

Revision ID: 0071_floorplan_v2
Revises: 0070_rc1_bingo_isolation_and_nudge
Create Date: 2026-12-18
"""
from alembic import op
import sqlalchemy as sa
from sqlalchemy import inspect

revision = "0071_floorplan_v2"
down_revision = "0070_rc1_bingo_isolation_and_nudge"
branch_labels = None
depends_on = None


def _cols(table_name: str) -> set[str]:
    bind = op.get_bind()
    return {c["name"] for c in inspect(bind).get_columns(table_name)}


def _tables() -> set[str]:
    return set(inspect(op.get_bind()).get_table_names())


def upgrade() -> None:
    seat_cols = _cols("event_floorplan_seats")
    if "monitor_config" not in seat_cols:
        op.add_column("event_floorplan_seats", sa.Column("monitor_config", sa.Text(), nullable=True))
    if "checked_in_at" not in seat_cols:
        op.add_column("event_floorplan_seats", sa.Column("checked_in_at", sa.DateTime(), nullable=True))

    tables = _tables()
    if "floorplan_templates" not in tables:
        op.create_table(
            "floorplan_templates",
            sa.Column("id", sa.Integer(), primary_key=True),
            sa.Column("name", sa.String(length=80), nullable=False),
            sa.Column("room_width_m", sa.Float(), nullable=False, server_default="8.0"),
            sa.Column("room_depth_m", sa.Float(), nullable=False, server_default="6.0"),
            sa.Column("room_height_m", sa.Float(), nullable=False, server_default="2.8"),
            sa.Column("seat_width_m", sa.Float(), nullable=False, server_default="0.85"),
            sa.Column("layout_json", sa.Text(), nullable=False, server_default='{"tables":[],"markers":[]}'),
            sa.Column("created_by", sa.Integer(), sa.ForeignKey("users.id"), nullable=True),
            sa.Column("created_at", sa.DateTime(), server_default=sa.func.now()),
        )

    if "event_carpools" not in tables:
        op.create_table(
            "event_carpools",
            sa.Column("id", sa.Integer(), primary_key=True),
            sa.Column("event_id", sa.Integer(), sa.ForeignKey("lan_events.id"), nullable=False, index=True),
            sa.Column("driver_id", sa.Integer(), sa.ForeignKey("users.id"), nullable=False, index=True),
            sa.Column("origin", sa.String(length=100), nullable=False),
            sa.Column("departure_time", sa.String(length=60), nullable=False),
            sa.Column("passenger_seats", sa.Integer(), nullable=False, server_default="3"),
            sa.Column("trunk_slots", sa.Integer(), nullable=False, server_default="2"),
            sa.Column("note", sa.String(length=200), nullable=True),
            sa.Column("created_at", sa.DateTime(), server_default=sa.func.now()),
        )

    if "event_carpool_passengers" not in tables:
        op.create_table(
            "event_carpool_passengers",
            sa.Column("id", sa.Integer(), primary_key=True),
            sa.Column("carpool_id", sa.Integer(), sa.ForeignKey("event_carpools.id"), nullable=False, index=True),
            sa.Column("user_id", sa.Integer(), sa.ForeignKey("users.id"), nullable=False, index=True),
            sa.Column("needs_trunk", sa.Boolean(), nullable=False, server_default="1"),
            sa.Column("joined_at", sa.DateTime(), server_default=sa.func.now()),
            sa.UniqueConstraint("carpool_id", "user_id", name="uq_carpool_passenger"),
        )


def downgrade() -> None:
    tables = _tables()
    if "event_carpool_passengers" in tables:
        op.drop_table("event_carpool_passengers")
    if "event_carpools" in tables:
        op.drop_table("event_carpools")
    if "floorplan_templates" in tables:
        op.drop_table("floorplan_templates")
    seat_cols = _cols("event_floorplan_seats")
    if "checked_in_at" in seat_cols:
        with op.batch_alter_table("event_floorplan_seats") as batch_op:
            batch_op.drop_column("checked_in_at")
    if "monitor_config" in seat_cols:
        with op.batch_alter_table("event_floorplan_seats") as batch_op:
            batch_op.drop_column("monitor_config")
