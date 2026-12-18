"""RFC 5545 iCalendar (.ics) generator for LAN events and WAN Warmup sessions (1.9.0-rc1)."""
from datetime import date, datetime, timedelta, timezone
from typing import Optional


def _escape(text: str) -> str:
    return (
        text.replace("\\", "\\\\")
        .replace("\r\n", "\n")
        .replace("\r", "\n")
        .replace("\n", "\\n")
        .replace(",", "\\,")
        .replace(";", "\\;")
    )


def _fold(line: str) -> str:
    """Fold content lines to <= 75 UTF-8 octets per RFC 5545 section 3.1."""
    raw = line.encode("utf-8")
    if len(raw) <= 75:
        return line
    chunks: list[str] = []
    cur = ""
    limit = 75
    for ch in line:
        ch_len = len(ch.encode("utf-8"))
        if len(cur.encode("utf-8")) + ch_len > limit:
            chunks.append(cur)
            cur = " " + ch
            limit = 75
        else:
            cur += ch
    if cur:
        chunks.append(cur)
    return "\r\n".join(chunks)


def _fmt_utc(dt: datetime) -> str:
    if dt.tzinfo is not None:
        dt = dt.astimezone(timezone.utc)
    return dt.strftime("%Y%m%dT%H%M%SZ")


def _build_calendar(vevent_lines: list[str]) -> str:
    lines = [
        "BEGIN:VCALENDAR",
        "VERSION:2.0",
        "PRODID:-//LAN Party Manager//Calendar Export//EN",
        "CALSCALE:GREGORIAN",
        "METHOD:PUBLISH",
        "BEGIN:VEVENT",
        *vevent_lines,
        "END:VEVENT",
        "END:VCALENDAR",
    ]
    return "\r\n".join(_fold(line) for line in lines) + "\r\n"


def build_event_ics(
    event_id: int,
    title: str,
    start_date: date,
    end_date: date,
    location: Optional[str] = None,
    description: Optional[str] = None,
    url: Optional[str] = None,
) -> str:
    """Build an all-day multi-day VEVENT for a LAN event (RFC 5545 DTEND is exclusive)."""
    dtend_exclusive = end_date + timedelta(days=1)
    desc_parts: list[str] = []
    if description and description.strip():
        desc_parts.append(description.strip())
    if url:
        desc_parts.append(url)
    lines = [
        f"UID:lpm-event-{event_id}@lanpartymanager",
        f"DTSTAMP:{_fmt_utc(datetime.now(timezone.utc))}",
        f"DTSTART;VALUE=DATE:{start_date.strftime('%Y%m%d')}",
        f"DTEND;VALUE=DATE:{dtend_exclusive.strftime('%Y%m%d')}",
        f"SUMMARY:{_escape(title)}",
    ]
    if location and location.strip():
        lines.append(f"LOCATION:{_escape(location.strip())}")
    if desc_parts:
        joined = "\n\n".join(desc_parts)
        lines.append(f"DESCRIPTION:{_escape(joined)}")
    if url:
        lines.append(f"URL:{url}")
    lines += [
        "BEGIN:VALARM",
        "ACTION:DISPLAY",
        "TRIGGER:-P1D",
        f"DESCRIPTION:{_escape(title)}",
        "END:VALARM",
    ]
    return _build_calendar(lines)


def build_warmup_ics(
    session_id: int,
    game_name: str,
    starts_at: datetime,
    creator_name: Optional[str] = None,
    note: Optional[str] = None,
    url: Optional[str] = None,
    duration_hours: int = 2,
) -> str:
    """Build a timed UTC VEVENT for a WAN Warmup session with a 30-minute reminder."""
    ends_at = starts_at + timedelta(hours=duration_hours)
    summary = f"WAN Warmup — {game_name}"
    desc_parts: list[str] = []
    if creator_name:
        desc_parts.append(f"Hosted by {creator_name}")
    if note and note.strip():
        desc_parts.append(note.strip())
    if url:
        desc_parts.append(url)
    lines = [
        f"UID:lpm-warmup-{session_id}@lanpartymanager",
        f"DTSTAMP:{_fmt_utc(datetime.now(timezone.utc))}",
        f"DTSTART:{_fmt_utc(starts_at)}",
        f"DTEND:{_fmt_utc(ends_at)}",
        f"SUMMARY:{_escape(summary)}",
    ]
    if desc_parts:
        joined = "\n".join(desc_parts)
        lines.append(f"DESCRIPTION:{_escape(joined)}")
    if url:
        lines.append(f"URL:{url}")
    lines += [
        "BEGIN:VALARM",
        "ACTION:DISPLAY",
        "TRIGGER:-PT30M",
        f"DESCRIPTION:{_escape(summary)}",
        "END:VALARM",
    ]
    return _build_calendar(lines)
