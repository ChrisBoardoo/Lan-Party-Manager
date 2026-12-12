"""One-time codes for the desktop app's Discord sign-in (K-1 of the 2026-10-20 review).

The desktop app signs in through the system browser, which comes back to the
app's loopback listener (`router_auth._complete_redirect`). That redirect is
the browser's final URL: it lands in its history (synced to the cloud when
Chrome/Edge sync is on) and in the "Signed in" tab's address bar. It used to
carry the session JWT. A desktop app that asks for it (`desktop_exchange` in
the authorize call, desktop 1.6.0+) now gets a code instead, which its Rust
side trades for the JWT with `POST /api/auth/desktop/exchange`, a request the
browser never sees.

Unlike the Discord link ticket (a signed JWT, stateless), a code has to be
good only once — the history keeps it, and the nonce rides in the same URL —
so it lives here: CODE_TTL at most, gone after its first redeem, and only with
the nonce of the attempt that started the flow. In memory: the backend runs a
single uvicorn process, a code lives a minute, and a restart in between only
means signing in again. Bounded: MAX_CODES at once, the oldest dropped first.
"""
import secrets
import threading
import time
from collections import OrderedDict

CODE_TTL = 60.0  # seconds
MAX_CODES = 256

_lock = threading.Lock()
# code -> (jwt, nonce, expires_at on the monotonic clock), oldest first
_codes: "OrderedDict[str, tuple[str, str, float]]" = OrderedDict()


def _prune(now: float) -> None:
    while _codes:
        code, (_, _, expires_at) = next(iter(_codes.items()))
        if expires_at > now:
            break
        del _codes[code]


def issue(jwt: str, nonce: str) -> str:
    """A fresh code standing for `jwt`, redeemable once with `nonce`."""
    code = secrets.token_urlsafe(32)
    now = time.monotonic()
    with _lock:
        _prune(now)
        while len(_codes) >= MAX_CODES:
            _codes.popitem(last=False)
        _codes[code] = (jwt, nonce, now + CODE_TTL)
    return code


def redeem(code: str, nonce: str) -> str | None:
    """The JWT behind `code`, or None (unknown, used, expired, or another
    attempt's nonce). A code is gone after its first try, right or wrong: a
    wrong nonce means someone else is holding it."""
    now = time.monotonic()
    with _lock:
        _prune(now)
        entry = _codes.pop(code, None)
    if entry is None:
        return None
    jwt, expected_nonce, expires_at = entry
    if expires_at <= now:
        return None
    if not secrets.compare_digest(nonce.encode("utf-8"), expected_nonce.encode("utf-8")):
        return None
    return jwt


def clear() -> None:
    """For the tests."""
    with _lock:
        _codes.clear()
