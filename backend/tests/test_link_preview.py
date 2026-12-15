"""Tests for link_preview.py — the Craving Chat's Open Graph unfurl.

No real network calls: `_is_safe_public_host` on an IP literal resolves
instantly (no DNS lookup needed), so the SSRF guard is fully testable
offline, and `fetch_preview` short-circuits before ever opening a socket for
every case exercised here (bad scheme, blocked host).
"""
from link_preview import _is_safe_public_host, fetch_preview, first_url


def test_first_url_extracts_and_strips_trailing_punctuation():
    assert first_url("check this out: https://example.com/page.") == "https://example.com/page"
    assert first_url("no link here") is None
    assert first_url("(see https://example.com/x)") == "https://example.com/x"
    assert first_url("plain text https://a.com then https://b.com") == "https://a.com"


def test_safe_public_host_rejects_private_loopback_and_link_local():
    assert _is_safe_public_host("127.0.0.1") is False
    assert _is_safe_public_host("localhost") is False
    assert _is_safe_public_host("10.0.0.5") is False
    assert _is_safe_public_host("192.168.1.1") is False
    assert _is_safe_public_host("169.254.1.1") is False  # link-local
    assert _is_safe_public_host("0.0.0.0") is False


def test_safe_public_host_accepts_a_public_ip_literal():
    # A literal IP needs no real DNS lookup, so this stays network-free.
    assert _is_safe_public_host("8.8.8.8") is True


def test_fetch_preview_rejects_non_http_scheme_without_any_network_call():
    assert fetch_preview("ftp://example.com/file") is None
    assert fetch_preview("javascript:alert(1)") is None


def test_fetch_preview_rejects_ssrf_targets_without_any_network_call():
    assert fetch_preview("http://127.0.0.1:8000/admin") is None
    assert fetch_preview("http://169.254.169.254/latest/meta-data/") is None  # cloud metadata endpoint shape
    assert fetch_preview("http://localhost/") is None
    assert fetch_preview("http://100.64.0.1/") is None  # CGNAT RFC 6598 (P2-2)


def test_fetch_preview_blocks_redirect_to_private_host(monkeypatch):
    """P2-2: HTTP 302 from a public IP to an internal address must never be followed."""
    import httpx
    import link_preview

    monkeypatch.setattr(link_preview, "_is_safe_public_host", lambda host: host == "public.example")

    class _FakeResp:
        status_code = 302
        headers = {"location": "http://127.0.0.1:8000/secret"}

        def __enter__(self):
            return self

        def __exit__(self, *a):
            return False

    seen_urls = []

    class _FakeClient:
        def __init__(self, **kw):
            assert kw.get("follow_redirects") is False

        def __enter__(self):
            return self

        def __exit__(self, *a):
            return False

        def stream(self, method, url):
            seen_urls.append(url)
            return _FakeResp()

    monkeypatch.setattr(httpx, "Client", _FakeClient)
    assert fetch_preview("https://public.example/go") is None
    assert seen_urls == ["https://public.example/go"]


def test_fetch_preview_caps_oversized_body_and_strips_unsafe_og_image(monkeypatch):
    """P2-2: streaming caps raw/decoded bytes and strips http:// or private-IP og:image."""
    import link_preview
    import httpx

    monkeypatch.setattr(link_preview, "_is_safe_public_host", lambda host: True)
    monkeypatch.setattr(link_preview, "MAX_BODY_BYTES", 512)

    html = (
        b"<html><head>"
        b'<meta property="og:title" content="Safe Title">'
        b'<meta property="og:image" content="http://192.168.1.50/pixel.png">'
        b"</head><body>" + (b"x" * 4096) + b"</body></html>"
    )

    class _FakeResp:
        status_code = 200
        headers = {"content-type": "text/html; charset=utf-8"}
        encoding = "utf-8"
        num_bytes_downloaded = len(html)

        def __enter__(self):
            return self

        def __exit__(self, *a):
            return False

        def iter_bytes(self, chunk_size=16384):
            yield html[:200]
            yield html[200:]

    class _FakeClient:
        def __init__(self, **kw):
            pass

        def __enter__(self):
            return self

        def __exit__(self, *a):
            return False

        def stream(self, method, url):
            return _FakeResp()

    monkeypatch.setattr(httpx, "Client", _FakeClient)
    preview = fetch_preview("https://public.example/post")
    assert preview is not None
    assert preview["title"] == "Safe Title"
    assert preview["image_url"] is None

