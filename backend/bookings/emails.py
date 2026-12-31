"""Booking emails: booked, moved, reminder, cancelled.

Client emails are sent as a designed HTML email (templates/bookings/email.html)
with a plain-text version built from the same content, for email apps that
don't show HTML. CJ's alerts are plain text. Locally, emails print in the
terminal running the server.

Clients' replies go to CJ; CJ's replies to an alert go to the client. A failed
email is logged and never undoes the booking change.
"""

import logging
from dataclasses import dataclass, field

from django.conf import settings
from django.core.mail import EmailMultiAlternatives
from django.template.loader import render_to_string
from django.utils import timezone

log = logging.getLogger(__name__)

TOO_LATE = (
    "It's too close to the session to change it online. "
    "Need to change something? Just reply to this email."
)


# ---------- Formatting ----------


def _when(start, end):
    start, end = timezone.localtime(start), timezone.localtime(end)
    return f"{start:%A %-d %B %Y}, {start:%H:%M}–{end:%H:%M} ({start.tzinfo})"


def _short(dt):
    return f"{timezone.localtime(dt):%a %-d %b, %H:%M}"


def _where(booking):
    where = booking.get_location_display()
    return f"{where}: {booking.address}" if booking.address else where


def _deadline(booking):
    deadline = timezone.localtime(booking.change_deadline)
    return f"{deadline:%A %-d %B, %H:%M}"


def _session(booking):
    st = booking.session_type
    return f"{st.name} ({st.duration_minutes} min)"


def _description(booking):
    """The session type's text from the admin, e.g. the gym's address."""
    return " ".join(booking.session_type.description.split())


def _details(booking):
    details = [
        ("Session", _session(booking)),
        ("When", _when(booking.start, booking.end)),
        ("Where", _where(booking)),
    ]
    if description := _description(booking):
        details.append(("Details", description))
    return details


def _policy_url():
    return f"{settings.SITE_URL}/booking-policy.html"


# ---------- Sending ----------


def _deliver(booking, subject, text, to, reply_to, html=None):
    message = EmailMultiAlternatives(
        subject, text, settings.DEFAULT_FROM_EMAIL, to, reply_to=reply_to
    )
    if html:
        message.attach_alternative(html, "text/html")
    try:
        message.send()
    except Exception:  # log it and move on: the booking is already saved
        log.exception(
            "Booking email failed (booking %s, to %s)", booking.pk, to
        )


@dataclass
class ClientEmail:
    """One client email; renders to both HTML and plain text."""

    subject: str
    preheader: str  # the preview line most inboxes show under the subject
    heading: str  # big title in the HTML version (a "." is added)
    intro: list[str]
    details: list[tuple[str, str]] = field(default_factory=list)
    after: list[str] = field(default_factory=list)
    button: tuple[str, str] | None = None  # (label, url)
    note: str = ""  # small print under the button

    def text(self):
        parts = list(self.intro)
        if self.details:
            parts.append("\n".join(f"{k}: {v}" for k, v in self.details))
        parts += self.after
        if self.button:
            label, url = self.button
            parts.append(f"{label}: {url}")
        if self.note:
            parts.append(self.note)
        parts.append("See you there,\nCJ")
        parts.append(f"Booking & cancellation policy: {_policy_url()}")
        return "\n\n".join(parts)

    def html(self):
        label, url = self.button or (None, None)
        return render_to_string(
            "bookings/email.html",
            {
                "subject": self.subject,
                "preheader": self.preheader,
                "heading": self.heading,
                "intro": self.intro,
                "details": self.details,
                "after": self.after,
                "button": {"label": label, "url": url} if url else None,
                "note": self.note,
                "policy_url": _policy_url(),
            },
        )


def _send(booking, email, cj_subject=None, cj_body=None):
    """Send the client email; alert CJ too if cj_subject is given."""
    notify = settings.BOOKING["NOTIFY_EMAIL"]
    cj = [notify] if notify else []
    _deliver(
        booking,
        email.subject,
        email.text(),
        [booking.email],
        cj,
        html=email.html(),
    )
    if notify and cj_subject:
        _deliver(booking, cj_subject, cj_body, cj, [booking.email])


def _cj_details(booking):
    return (
        f"{_session(booking)}\n"
        f"{_when(booking.start, booking.end)}\n"
        f"{_where(booking)}\n\n"
        f"Name: {booking.name}\n"
        f"Email: {booking.email}\n"
        f"Contact: {booking.contact or '-'}\n"
        f"Referral: {booking.ref_code or '-'}\n\n"
        f"Notes:\n{booking.notes or '-'}\n"
    )


def _manage_button(booking, now=None, label="Manage booking"):
    """Button + small print while changes are open; else a reply note."""
    if not booking.can_change(now):
        return None, TOO_LATE
    note = (
        f"Move or cancel online until {_deadline(booking)}. "
        "After that, the session can't be changed online."
    )
    return (label, booking.manage_url), note


# ---------- The emails ----------


def send_booking_emails(booking):
    button, note = _manage_button(booking)
    email = ClientEmail(
        subject=f"Your session with CJ: {_short(booking.start)}",
        preheader="You're booked in. Here are your session details.",
        heading="You're booked",
        intro=[f"Hi {booking.name},", "You're booked in with CJ."],
        details=_details(booking),
        after=[
            (
                "Not sure where to go? Just reply to this email."
                if _description(booking)
                else "CJ will be in touch before the session with the exact "
                "meeting point."
            )
        ],
        button=button,
        note=note,
    )
    _send(
        booking,
        email,
        f"New booking: {booking.name}, {_short(booking.start)}",
        f"New booking\n\n{_cj_details(booking)}",
    )


def send_rescheduled_emails(booking, old_start):
    was, now = _short(old_start), _short(booking.start)
    button, note = _manage_button(booking)
    email = ClientEmail(
        subject=f"Your session with CJ moved to {now}",
        preheader=f"Your session has moved to {now}.",
        heading="Moved",
        intro=[
            f"Hi {booking.name},",
            f"Your session has moved. It was {was}; here's the new time.",
        ],
        details=_details(booking),
        button=button,
        note=note,
    )
    _send(
        booking,
        email,
        f"Moved: {booking.name}, {was} → {now}",
        f"Booking moved by the client\n\nWas: {was}\n\n{_cj_details(booking)}",
    )


def send_reminder_email(booking, now=None):
    """Client only, sent before the change deadline so there's time to act."""
    if booking.can_change(now):
        intro = (
            "A reminder of your session with CJ, and your last chance to "
            "change it."
        )
        button = ("Move or cancel", booking.manage_url)
        note = (
            f"Can't make it? Please move or cancel by {_deadline(booking)}. "
            "After that, the session can't be changed online."
        )
    else:
        # Sent late (e.g. the server was down): no false promise of a change
        # window that has already closed.
        intro, button = "A reminder of your session with CJ.", None
        note = TOO_LATE
    email = ClientEmail(
        subject=f"Reminder: your session with CJ, {_short(booking.start)}",
        preheader=f"Your session is on {_short(booking.start)}.",
        heading="See you soon",
        intro=[f"Hi {booking.name},", intro],
        details=_details(booking),
        button=button,
        note=note,
    )
    _send(booking, email)


def send_cancelled_emails(booking, by_client=True):
    who = "You've cancelled" if by_client else "CJ has had to cancel"
    by = "by the client" if by_client else "in the admin"
    email = ClientEmail(
        subject=f"Cancelled: your session with CJ on {_short(booking.start)}",
        preheader="Your session is cancelled. Want another time?",
        heading="Cancelled",
        intro=[
            f"Hi {booking.name},",
            f"{who} your session on {_when(booking.start, booking.end)}.",
            "Want another time?",
        ],
        button=("Book a session", f"{settings.SITE_URL}/#book"),
    )
    _send(
        booking,
        email,
        f"Cancelled: {booking.name}, {_short(booking.start)}",
        f"Booking cancelled {by}\n\n{_cj_details(booking)}",
    )
