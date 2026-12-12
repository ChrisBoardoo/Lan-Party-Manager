import ipaddress

from slowapi import Limiter
from slowapi.util import get_remote_address


def client_key(request) -> str:
    """The rate-limit bucket of a request: its client IP, except that an IPv6
    client is bucketed by its /64. A single home connection usually gets a
    whole /64, so keying on the full address let one attacker rotate through
    billions of addresses and never hit a limit."""
    address = get_remote_address(request)
    try:
        ip = ipaddress.ip_address(address)
    except ValueError:
        return address
    if ip.version == 6:
        return str(ipaddress.ip_network(f"{ip}/64", strict=False))
    return address


limiter = Limiter(key_func=client_key)


def account_key(request) -> str:
    """The rate-limit bucket of an authenticated request: the account in its
    session token, so that a whole LAN behind one public IP doesn't share a
    single bucket. The token's signature is checked (a forged `sub` must not
    drain someone else's bucket), but not its revocation: that needs the
    database, and the endpoint refuses a revoked token anyway. A request
    without a valid token falls back to the client IP."""
    header = request.headers.get("authorization") or ""
    scheme, _, token = header.partition(" ")
    if scheme.lower() == "bearer" and token:
        import jwt  # local: auth is heavy and not needed for IP-keyed limits
        from auth import ALGORITHM, SECRET_KEY, TOKEN_TYPE_ACCESS
        try:
            payload = jwt.decode(token.strip(), SECRET_KEY, algorithms=[ALGORITHM])
        except jwt.PyJWTError:
            payload = None
        if payload and payload.get("typ") == TOKEN_TYPE_ACCESS:
            sub = payload.get("sub")
            if isinstance(sub, (str, int)) and str(sub).isdigit():
                return f"user:{sub}"
    return client_key(request)
