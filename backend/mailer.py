import logging
import re
import smtplib
from email.header import Header
from email.mime.multipart import MIMEMultipart
from email.mime.text import MIMEText
from email.utils import formataddr, formatdate, make_msgid, parseaddr
from typing import Optional

from sqlalchemy.orm import Session

from router_settings import get_setting

logger = logging.getLogger(__name__)

_PLACEHOLDER_RE = re.compile(r"\{\{(\w+)\}\}")
_NOREPLY_PREFIXES = ("noreply@", "no-reply@", "donotreply@", "do-not-reply@")


def render_template(template: str, **kwargs) -> str:
    def _sub(match: "re.Match") -> str:
        key = match.group(1)
        return str(kwargs.get(key, match.group(0)))
    return _PLACEHOLDER_RE.sub(_sub, template)


def _resolve_sender(db: Session, username: Optional[str]) -> tuple[str, str, str]:
    """Return (formatted_from_header, envelope_addr, domain) with a human display name."""
    raw_from = (get_setting(db, "smtp_from_address") or username or "noreply@localhost").strip()
    parsed_name, addr = parseaddr(raw_from)
    addr = (addr or raw_from).strip()
    domain = addr.split("@", 1)[1].strip() if "@" in addr and addr.split("@", 1)[1].strip() else "localhost"
    display_name = parsed_name.strip() or (
        get_setting(db, "crew_name")
        or get_setting(db, "instance_name")
        or "LAN Party Manager"
    ).strip()
    formatted = formataddr((str(Header(display_name, "utf-8")), addr)) if display_name else addr
    return formatted, addr, domain


def build_email_message(
    db: Session,
    to_address: str,
    subject: str,
    body: str,
    html_body: Optional[str] = None,
) -> tuple[MIMEMultipart | MIMEText, str, str]:
    """Build an RFC 5322 compliant MIME message with Date, Message-ID, aligned
    From display name and Reply-To to avoid Gmail/Outlook spam penalties."""
    username = get_setting(db, "smtp_username")
    formatted_from, envelope_addr, domain = _resolve_sender(db, username)

    if html_body:
        msg: MIMEMultipart | MIMEText = MIMEMultipart("alternative")
        msg.attach(MIMEText(body, "plain", "utf-8"))
        msg.attach(MIMEText(html_body, "html", "utf-8"))
    else:
        msg = MIMEText(body, "plain", "utf-8")

    msg["Subject"] = Header(subject, "utf-8")
    msg["From"] = formatted_from
    msg["To"] = to_address
    msg["Date"] = formatdate(localtime=True)
    msg["Message-ID"] = make_msgid(domain=domain)
    if not envelope_addr.lower().startswith(_NOREPLY_PREFIXES):
        msg["Reply-To"] = envelope_addr

    return msg, envelope_addr, domain


def send_email(
    db: Session,
    to_address: str,
    subject: str,
    body: str,
    html_body: Optional[str] = None,
) -> bool:
    host = get_setting(db, "smtp_host")
    if not host:
        logger.info("SMTP not configured, skipping email to %s", to_address)
        return False

    port = int(get_setting(db, "smtp_port") or 587)
    username = get_setting(db, "smtp_username")
    password = get_setting(db, "smtp_password")
    use_tls = (get_setting(db, "smtp_use_tls") or "true").lower() != "false"

    msg, envelope_addr, domain = build_email_message(db, to_address, subject, body, html_body)
    ehlo_host = domain if "." in domain else None

    try:
        if port == 465:
            with smtplib.SMTP_SSL(host, port, local_hostname=ehlo_host, timeout=10) as server:
                if username and password:
                    server.login(username, password)
                server.sendmail(envelope_addr, [to_address], msg.as_string())
        else:
            with smtplib.SMTP(host, port, local_hostname=ehlo_host, timeout=10) as server:
                if use_tls:
                    server.starttls()
                if username and password:
                    server.login(username, password)
                server.sendmail(envelope_addr, [to_address], msg.as_string())
        return True
    except Exception:
        logger.exception("Failed to send email to %s", to_address)
        return False
