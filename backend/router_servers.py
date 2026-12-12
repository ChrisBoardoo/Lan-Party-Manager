"""Game servers — /api/servers

The crew's game servers, typed in by an admin (Settings › Game servers; 1.6.0,
roadmap piste S): the game, from the shared catalog (a new title joins it, as
in the game library), an address and a port, optionally a name, the server's
own password and a LAN. Members read them on a LAN's page: the permanent ones
(no LAN) and that LAN's. The kiosk shows them too, never with the password
(router_kiosk.py).

Gated by `servers_enabled` (default OFF): members get 404 while it's off,
admins always pass so they can fill the list first. Writes are admin-only and
audited; an audit line never carries the password.

LPM only stores and shows these: it never contacts a server (no status probe).
The instance usually can't reach the venue's network, and a backend sending
packets to an admin-typed address is its own security question.
"""
import ipaddress
import re
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, Field, field_validator
from pydantic_core import PydanticCustomError
from sqlalchemy.orm import Session, selectinload

from activity import add_audit, clip
from auth import require_admin
from database import get_db
from games_catalog import resolve_game
from models import GameServer, LanEvent, User
from router_settings import require_feature

router = APIRouter()

# The whole list is read at once and shown on a LAN's page: a cap keeps both
# small (the memory rule — no unbounded list).
MAX_SERVERS = 50

# A DNS name: dot-separated labels of letters, digits and inner hyphens. An
# IPv4 address passes it too; IPv6 is checked by ipaddress.
_HOST_LABEL = r"[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?"
_HOSTNAME = re.compile(rf"^{_HOST_LABEL}(?:\.{_HOST_LABEL})*\.?$")


def _invalid(message: str) -> PydanticCustomError:
    """A 422 whose message is the sentence itself (a plain ValueError comes
    back prefixed "Value error, ", and the admin's toast shows the message)."""
    return PydanticCustomError("invalid", message)


def normalize_address(value: str) -> str:
    """An IPv4/IPv6 address or a host name, as typed but without spaces or the
    brackets around an IPv6. Refuses anything else — a scheme, a path, a port
    (it has its own field), spaces: what's stored is exactly what a game's
    "connect" box takes."""
    value = value.strip()
    if value.startswith("[") and value.endswith("]"):
        value = value[1:-1]
    try:
        return str(ipaddress.ip_address(value))
    except ValueError:
        pass
    if len(value) > 253 or not _HOSTNAME.match(value) or value.replace(".", "").isdigit():
        raise _invalid("Enter an IP address or a host name, without http:// or a port")
    return value.rstrip(".").lower()


def _clean_optional(value: Optional[str]) -> Optional[str]:
    if value is None:
        return None
    value = value.strip()
    return value or None


class GameServerIn(BaseModel):
    game_name: str = Field(..., min_length=1, max_length=120)
    name: Optional[str] = Field(None, max_length=60)
    address: str = Field(..., min_length=1, max_length=255)
    port: int = Field(..., ge=1, le=65535)
    password: Optional[str] = Field(None, max_length=64)
    steam_join: bool = False
    event_id: Optional[int] = None

    @field_validator("address")
    @classmethod
    def _address(cls, v: str) -> str:
        return normalize_address(v)

    @field_validator("game_name")
    @classmethod
    def _game_name(cls, v: str) -> str:
        v = v.strip()
        if not v:
            raise _invalid("Pick or type a game")
        return v

    @field_validator("name", "password")
    @classmethod
    def _optional(cls, v: Optional[str]) -> Optional[str]:
        v = _clean_optional(v)
        if v is not None and any(ord(c) < 32 for c in v):
            raise _invalid("No line breaks or control characters")
        return v


class GameServerOut(BaseModel):
    id: int
    game_id: int
    game_name: str
    name: Optional[str]
    address: str
    port: int
    password: Optional[str]
    steam_join: bool
    event_id: Optional[int]
    event_title: Optional[str]


def _out(s: GameServer) -> GameServerOut:
    return GameServerOut(
        id=s.id,
        game_id=s.game_id,
        game_name=s.game.name,
        name=s.name,
        address=s.address,
        port=s.port,
        password=s.password,
        steam_join=bool(s.steam_join),
        event_id=s.event_id,
        event_title=s.event.title if s.event else None,
    )


def servers_for(db: Session, event_id: Optional[int]) -> list[GameServer]:
    """The permanent servers, plus `event_id`'s when given — what a LAN's page
    and the kiosk show. Sorted by game, then name, so two servers of one game
    sit together."""
    q = db.query(GameServer).options(selectinload(GameServer.game), selectinload(GameServer.event))
    if event_id is None:
        q = q.filter(GameServer.event_id.is_(None))
    else:
        q = q.filter((GameServer.event_id.is_(None)) | (GameServer.event_id == event_id))
    rows = q.limit(MAX_SERVERS).all()
    return sorted(rows, key=lambda s: (s.game.name.lower(), (s.name or "").lower(), s.id))


def _describe(s: GameServer) -> str:
    """One audit line: which server, where, for which LAN. Never the password."""
    label = f"{s.game.name} ({s.name})" if s.name else s.game.name
    where = f"{s.address}:{s.port}"
    lan = f", LAN: {s.event.title}" if s.event else ", every LAN"
    return clip(f"{label} — {where}{lan}")


def _apply(db: Session, server: GameServer, data: GameServerIn, admin: User) -> None:
    # The relationships, not the id columns: the audit line reads them right
    # after, and a loaded relationship doesn't follow its column.
    event = None
    if data.event_id is not None:
        event = db.query(LanEvent).filter(LanEvent.id == data.event_id).first()
        if not event:
            raise HTTPException(404, "Event not found")
    server.event = event
    server.game = resolve_game(db, data.game_name, admin.id)
    server.name = data.name
    server.address = data.address
    server.port = data.port
    server.password = data.password
    server.steam_join = data.steam_join


def _server_or_404(db: Session, server_id: int) -> GameServer:
    server = db.query(GameServer).filter(GameServer.id == server_id).first()
    if not server:
        raise HTTPException(404, "Server not found")
    return server


@router.get("/", response_model=list[GameServerOut])
def list_servers(
    event_id: Optional[int] = Query(None),
    db: Session = Depends(get_db),
    _: User = Depends(require_feature("servers")),
):
    """A LAN's servers (`event_id`): the permanent ones and that LAN's, with
    the game server's password — for signed-in members only."""
    return [_out(s) for s in servers_for(db, event_id)]


@router.get("/all", response_model=list[GameServerOut])
def list_all_servers(db: Session = Depends(get_db), _: User = Depends(require_admin)):
    """Every server, any LAN — the admin's list in Settings."""
    rows = (
        db.query(GameServer)
        .options(selectinload(GameServer.game), selectinload(GameServer.event))
        .order_by(GameServer.id)
        .limit(MAX_SERVERS)
        .all()
    )
    return [_out(s) for s in rows]


@router.post("/", response_model=GameServerOut, status_code=201)
def create_server(data: GameServerIn, db: Session = Depends(get_db), admin: User = Depends(require_admin)):
    if db.query(GameServer).count() >= MAX_SERVERS:
        raise HTTPException(409, f"At most {MAX_SERVERS} servers: remove one first")
    server = GameServer()
    _apply(db, server, data, admin)
    db.add(server)
    db.flush()
    add_audit(db, admin.id, "server_added", _describe(server))
    db.commit()
    db.refresh(server)
    return _out(server)


@router.put("/{server_id}", response_model=GameServerOut)
def update_server(
    server_id: int,
    data: GameServerIn,
    db: Session = Depends(get_db),
    admin: User = Depends(require_admin),
):
    server = _server_or_404(db, server_id)
    before = _describe(server)
    password_changed = (server.password or None) != data.password
    _apply(db, server, data, admin)
    db.flush()
    after = _describe(server)
    details = before if before == after else f"{before} → {after}"
    if password_changed:
        details += " (password changed)"
    add_audit(db, admin.id, "server_updated", clip(details))
    db.commit()
    db.refresh(server)
    return _out(server)


@router.delete("/{server_id}")
def delete_server(server_id: int, db: Session = Depends(get_db), admin: User = Depends(require_admin)):
    server = _server_or_404(db, server_id)
    add_audit(db, admin.id, "server_deleted", _describe(server))
    db.delete(server)
    db.commit()
    return {"ok": True}
