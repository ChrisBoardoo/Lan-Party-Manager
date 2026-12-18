from pydantic import BaseModel, ConfigDict, EmailStr, Field, field_validator, model_validator
from typing import Optional
from datetime import date, datetime
from riot_id import parse_riot_id


# NIST SP 800-63B's floor for user-chosen passwords (was 6 before 1.3.4).
PASSWORD_MIN_LENGTH = 8


def _check_password_byte_limit(v: str) -> str:
    # bcrypt hard-caps input at 72 bytes; check bytes (not chars) since
    # accented characters can exceed 72 bytes at fewer than 72 characters.
    if len(v.encode("utf-8")) > 72:
        raise ValueError("Password must be 72 bytes or less (accented characters count as more than one byte)")
    return v


def _normalize_email(v: str) -> str:
    # Emails are case-insensitive in practice. Login and Discord already match
    # case-insensitively, but registration used to store the raw casing — which
    # let "Bob@x.com" and "bob@x.com" both register and made forgot-password miss
    # on a case mismatch. Normalising on input keeps every path consistent.
    return v.strip().lower()


RESERVED_USERNAME_PREFIX = "deleted_user_"


def _check_username(v: str) -> str:
    # '@' is reserved so login can tell a username apart from an email address
    # (an identifier containing '@' is always treated as an email). Whitespace
    # is rejected for the same disambiguation/robustness reason.
    if "@" in v or any(c.isspace() for c in v):
        raise ValueError("Username cannot contain '@' or spaces")
    # The name given to deleted accounts: a member taking "deleted_user_7"
    # would make deleting account 7 fail on the unique constraint.
    if v.lower().startswith(RESERVED_USERNAME_PREFIX):
        raise ValueError("This username is reserved")
    return v


# ── Auth ──────────────────────────────────────────────────────────────────────

class UserCreate(BaseModel):
    username: str = Field(..., min_length=3, max_length=50)
    email: EmailStr
    password: str = Field(..., min_length=PASSWORD_MIN_LENGTH)
    invite_code: Optional[str] = None
    arrival_date: Optional[date] = None
    departure_date: Optional[date] = None

    _validate_password = field_validator("password")(_check_password_byte_limit)
    _validate_username = field_validator("username")(_check_username)
    _validate_email = field_validator("email")(_normalize_email)


class UserLogin(BaseModel):
    # Accepts either a username or an email address. The old field name
    # `username` is still honoured via the alias so existing clients keep working.
    model_config = ConfigDict(populate_by_name=True)

    identifier: str = Field(..., validation_alias="username")
    password: str


class UserPasswordChange(BaseModel):
    current_password: str
    new_password: str = Field(..., min_length=PASSWORD_MIN_LENGTH)

    _validate_new_password = field_validator("new_password")(_check_password_byte_limit)


class ForgotPasswordRequest(BaseModel):
    email: EmailStr

    _validate_email = field_validator("email")(_normalize_email)


class ResetPasswordConfirm(BaseModel):
    token: str
    new_password: str = Field(..., min_length=PASSWORD_MIN_LENGTH)

    _validate_new_password = field_validator("new_password")(_check_password_byte_limit)


class DiscordLinkTicketRequest(BaseModel):
    password: str = Field(..., max_length=200)


class Token(BaseModel):
    access_token: str
    token_type: str


# ── Users ─────────────────────────────────────────────────────────────────────

class UserOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    username: str
    email: str
    role: str
    avatar_url: Optional[str] = None
    phone: Optional[str] = None
    clothing_size: Optional[str] = None
    is_meal_prep_volunteer: bool
    is_tournament_organizer: bool
    is_architect: bool = False
    profile_complete: bool
    is_active: bool
    deleted_at: Optional[datetime] = None
    created_at: datetime
    discord_username: Optional[str] = None
    steam_username: Optional[str] = None
    riot_id: Optional[str] = None
    has_password: bool = True
    last_seen: Optional[datetime] = None
    is_online: bool = False  # computed (last_seen within the online window); set by the router
    login_streak: int = 0
    best_login_streak: int = 0
    live_status: Optional[str] = None
    live_status_note: Optional[str] = None
    live_status_until: Optional[datetime] = None
    last_nudge_email_at: Optional[datetime] = None
    weekly_digest_opt_in: bool = False

    @model_validator(mode="after")
    def _expire_live_status(self):
        if not self.live_status or not self.live_status_until or datetime.utcnow() >= self.live_status_until:
            self.live_status = None
            self.live_status_note = None
            self.live_status_until = None
        return self


class DeletedUserOut(BaseModel):
    """One row of the admin-only deleted-accounts history (Settings). Not
    UserOut — a deleted row's own `username`/`email` are scrubbed, so this
    surfaces `deleted_username` (captured before scrubbing) instead."""
    model_config = ConfigDict(from_attributes=True)

    id: int
    deleted_username: Optional[str] = None
    deleted_at: datetime


class UserPublic(BaseModel):
    """Public view of a user — UserOut WITHOUT email, phone or linked-account
    details. Returned to viewers who are neither the user themselves nor an
    admin, and nested in every response that embeds another member (expenses,
    tournaments, streams, events, the activity feed, mini-game scores), so a
    member's contact details aren't exposed to the whole (invite-only) crew.
    tests/test_contact_privacy.py fails if a response nests UserOut again."""
    model_config = ConfigDict(from_attributes=True)

    id: int
    username: str
    role: str
    avatar_url: Optional[str] = None
    clothing_size: Optional[str] = None
    is_meal_prep_volunteer: bool
    is_tournament_organizer: bool
    is_architect: bool = False
    profile_complete: bool
    is_active: bool
    created_at: datetime
    last_seen: Optional[datetime] = None
    is_online: bool = False  # computed (last_seen within the online window); set by the router
    login_streak: int = 0
    best_login_streak: int = 0
    live_status: Optional[str] = None
    live_status_note: Optional[str] = None
    live_status_until: Optional[datetime] = None

    @model_validator(mode="after")
    def _expire_live_status(self):
        if not self.live_status or not self.live_status_until or datetime.utcnow() >= self.live_status_until:
            self.live_status = None
            self.live_status_note = None
            self.live_status_until = None
        return self


class UserUpdate(BaseModel):
    username: Optional[str] = Field(None, min_length=3, max_length=50)
    clothing_size: Optional[str] = None
    phone: Optional[str] = None
    is_meal_prep_volunteer: Optional[bool] = None
    is_tournament_organizer: Optional[bool] = None
    is_architect: Optional[bool] = None
    # "GameName#TAG". null or "" clears it. Uniqueness is checked by the router.
    riot_id: Optional[str] = Field(None, max_length=64)

    @field_validator("username")
    @classmethod
    def _validate_username(cls, v: Optional[str]) -> Optional[str]:
        return _check_username(v) if v is not None else v

    @field_validator("riot_id")
    @classmethod
    def _validate_riot_id(cls, v: Optional[str]) -> Optional[str]:
        if v is None or not v.strip():
            return None
        return parse_riot_id(v)[0]


class NudgePreviewOut(BaseModel):
    user_id: int
    username: str
    email: str
    days_inactive: int
    last_nudge_email_at: Optional[datetime] = None
    cooldown_active: bool = False
    smtp_configured: bool = False
    subject: str
    plain_body: str
    html_body: str
    highlights: list[str] = []


class NudgeSendIn(BaseModel):
    lang: str = Field("fr", pattern="^(fr|en)$")
    custom_note: Optional[str] = Field(None, max_length=400)
    force: bool = False


class NudgeSendOut(BaseModel):
    sent: bool
    last_nudge_email_at: datetime
    subject: str


class DigestPreferenceIn(BaseModel):
    enabled: bool
