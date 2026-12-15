"""Best-effort Open Graph link preview for the Craving Chat — "paste a link,
get a WhatsApp-style card" per crew feedback. Fetched server-side (not from
the viewer's browser, which would mean CORS problems and a different result
per viewer) and cached on the message row, so every viewer sees the same
preview and it's only ever fetched once per message.

Fetching a URL a user pasted is inherently untrusted-input territory —
mitigated here, not eliminated:

  * scheme restricted to http/https
  * every hop (initial URL AND each manual redirect) is checked against
    `ip.is_global`, CGNAT (100.64.0.0/10), private, loopback, link-local,
    reserved, multicast and unspecified ranges before connecting
  * streaming download capped at MAX_BODY_BYTES (decoded) and MAX_RAW_BYTES
    (wire) under a total wall-clock deadline + bounded concurrency semaphore
  * og:image restricted to https:// URLs <= 500 chars (never private literals)
  * any failure (timeout, blocked host, non-HTML, no usable OG tags) just
    means no preview — never an error surfaced back to the sender

Residual limitation: the safety check resolves DNS once before connecting; a
DNS-rebinding attack (the domain resolves to a public IP at check time, a
private one at actual connect time) isn't fully closed by this. Acceptable
for a self-hosted app used by a trusted-ish crew, not a hardened multi-tenant
service — revisit with a pinned-IP transport if that threat model changes.
"""
import ipaddress
import re
import socket
import threading
import time
from typing import Optional
from urllib.parse import urljoin, urlparse

import httpx

FETCH_TIMEOUT = 4.0
MAX_BODY_BYTES = 512 * 1024
MAX_RAW_BYTES = 1024 * 1024
MAX_REDIRECTS = 3
MAX_IMAGE_URL_CHARS = 500
USER_AGENT = "Mozilla/5.0 (compatible; LPMLinkPreview/1.0; +self-hosted)"

_CGNAT_NET = ipaddress.ip_network("100.64.0.0/10")
_FETCH_SEM = threading.BoundedSemaphore(2)

URL_RE = re.compile(r"https?://[^\s<>\"]+")
_TRAILING_PUNCT = ".,!?;:'\")]"


def first_url(text: str) -> Optional[str]:
    """The first http(s) URL in a message, trailing punctuation stripped —
    mirrors the frontend's own linkify() so both agree on what "the link" is."""
    m = URL_RE.search(text)
    return m.group(0).rstrip(_TRAILING_PUNCT) if m else None


def _is_global_public_ip(ip: ipaddress.IPv4Address | ipaddress.IPv6Address) -> bool:
    if isinstance(ip, ipaddress.IPv6Address) and ip.ipv4_mapped is not None:
        ip = ip.ipv4_mapped
    if isinstance(ip, ipaddress.IPv4Address) and ip in _CGNAT_NET:
        return False
    return bool(
        ip.is_global
        and not ip.is_private
        and not ip.is_loopback
        and not ip.is_link_local
        and not ip.is_reserved
        and not ip.is_multicast
        and not ip.is_unspecified
    )


def _is_safe_public_host(host: str) -> bool:
    try:
        infos = socket.getaddrinfo(host, None)
    except socket.gaierror:
        return False
    if not infos:
        return False
    for info in infos:
        try:
            ip = ipaddress.ip_address(info[4][0])
        except ValueError:
            return False
        if not _is_global_public_ip(ip):
            return False
    return True


def _sanitize_image_url(raw: Optional[str]) -> Optional[str]:
    if not raw:
        return None
    cleaned = raw.strip()
    if len(cleaned) > MAX_IMAGE_URL_CHARS:
        return None
    if any(ord(c) < 32 or c.isspace() for c in cleaned):
        return None
    parsed = urlparse(cleaned)
    if parsed.scheme != "https" or not parsed.hostname:
        return None
    try:
        ip = ipaddress.ip_address(parsed.hostname)
    except ValueError:
        return cleaned
    return cleaned if _is_global_public_ip(ip) else None


def _meta(html: str, prop: str) -> Optional[str]:
    escaped = re.escape(prop)
    for pattern in (
        rf'<meta[^>]+(?:property|name)=["\']{escaped}["\'][^>]+content=["\']([^"\']*)["\']',
        rf'<meta[^>]+content=["\']([^"\']*)["\'][^>]+(?:property|name)=["\']{escaped}["\']',
    ):
        m = re.search(pattern, html, re.IGNORECASE)
        if m and m.group(1).strip():
            return m.group(1).strip()
    return None


def _read_bounded_html(client: httpx.Client, url: str, deadline: float) -> tuple[Optional[str], Optional[str]]:
    """Stream up to MAX_BODY_BYTES under a shared deadline. Returns (redirect_url, html)."""
    with client.stream("GET", url) as resp:
        if 300 <= resp.status_code < 400:
            loc = resp.headers.get("location")
            return (urljoin(url, loc), None) if loc else (None, None)
        if resp.status_code >= 400:
            return None, None
        if "text/html" not in resp.headers.get("content-type", "").lower():
            return None, None

        chunks: list[bytes] = []
        total = 0
        for chunk in resp.iter_bytes(chunk_size=16384):
            if time.monotonic() > deadline:
                return None, None
            if resp.num_bytes_downloaded > MAX_RAW_BYTES:
                break
            remaining = MAX_BODY_BYTES - total
            if remaining <= 0:
                break
            if len(chunk) > remaining:
                chunks.append(chunk[:remaining])
                total += remaining
                break
            chunks.append(chunk)
            total += len(chunk)
        encoding = resp.encoding or "utf-8"
        return None, b"".join(chunks).decode(encoding, errors="replace")


def fetch_preview(url: str) -> Optional[dict]:
    """Returns {url, title, description, image_url, site_name} or None if
    the URL is unsafe/unreachable/has nothing worth showing. Never raises —
    every failure mode is a None return, since a chat message must never
    fail to send just because its link's preview couldn't be built."""
    acquired = _FETCH_SEM.acquire(blocking=False)
    if not acquired:
        return None
    try:
        current = url
        deadline = time.monotonic() + FETCH_TIMEOUT
        html: Optional[str] = None

        with httpx.Client(
            timeout=FETCH_TIMEOUT,
            follow_redirects=False,
            headers={"User-Agent": USER_AGENT},
        ) as client:
            for _ in range(MAX_REDIRECTS + 1):
                if time.monotonic() > deadline:
                    return None
                parsed = urlparse(current)
                if parsed.scheme not in ("http", "https") or not parsed.hostname:
                    return None
                if not _is_safe_public_host(parsed.hostname):
                    return None
                redirect_to, html = _read_bounded_html(client, current, deadline)
                if redirect_to is not None:
                    current = redirect_to
                    continue
                break

        if not html:
            return None

        title = _meta(html, "og:title")
        if not title:
            m = re.search(r"<title[^>]*>([^<]+)</title>", html, re.IGNORECASE)
            title = m.group(1).strip() if m else None
        description = _meta(html, "og:description") or _meta(html, "description")
        image_url = _sanitize_image_url(_meta(html, "og:image"))
        site_name = _meta(html, "og:site_name")

        if not title and not description and not image_url:
            return None

        return {
            "url": url,
            "title": title[:200] if title else None,
            "description": description[:400] if description else None,
            "image_url": image_url,
            "site_name": site_name[:80] if site_name else None,
        }
    except Exception:
        return None
    finally:
        _FETCH_SEM.release()
