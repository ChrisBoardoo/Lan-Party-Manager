from sqlalchemy.orm import Session
from models import ActivityLog, AuditLog


def add_activity(
    db: Session,
    user_id: int,
    action: str,
    description: str,
    entity_type: str = None,
    entity_id: int = None,
    recipient_user_id: int = None,
):
    db.add(ActivityLog(
        user_id=user_id,
        action=action,
        description=description,
        entity_type=entity_type,
        entity_id=entity_id,
        recipient_user_id=recipient_user_id,
    ))
    # Most writes that change someone's XP come through here (a match decided,
    # a photo, a trophy revealed, an RSVP adjusted): drop the cached ledger.
    from xp import invalidate_ledger  # lazy: xp imports router_settings

    invalidate_ledger()
    if recipient_user_id is not None:
        # Addressed to someone: a Web Push to their devices too, held on the
        # session and sent only once it commits (push.py; a no-op while the
        # admin has push off).
        import push  # lazy, as xp: push imports router_settings

        push.queue_activity(
            db, recipient_user_id=recipient_user_id, actor_id=user_id, action=action,
            description=description, entity_type=entity_type, entity_id=entity_id,
        )


def add_audit(db: Session, admin_id: int, action: str, details: str = None):
    db.add(AuditLog(admin_id=admin_id, action=action, details=details))


# An audit line is read in a table cell: long values (a Discord template, a
# citation) are cut rather than stored whole.
AUDIT_DETAILS_MAX = 200


def clip(text: str, limit: int = AUDIT_DETAILS_MAX) -> str:
    """`text` on one line, at most `limit` characters (an ellipsis marks a cut)."""
    text = " ".join(text.split())
    return text if len(text) <= limit else text[: limit - 1] + "…"
