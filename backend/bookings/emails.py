"""Booking emails: booked, moved, reminder, cancelled.

Plain text; locally they print in the terminal running the server. Clients'
replies go to CJ; CJ's replies to an alert go to the client. A failed email is
logged and never undoes the booking change.
"""

import logging

from django.conf import settings
from django.core.mail import EmailMessage
from django.utils import timezone

log = logging.getLogger(__name__)

SIGN_OFF = "See you there,\nCJ"


def _policy():
    return (
        "Booking & cancellation policy: "
        f"{settings.SITE_URL}/booking-policy.html"
    )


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


def _manage(booking, now=None):
    if not booking.can_change(now):
        return (
            "It's too close to the session to change it online. "
            "Need to change something? Just reply to this email."
        )
    return (
        "Need to move or cancel? You can do it online until "
        f"{_deadline(booking)}:\n{booking.manage_url}\n"
        "After that, the session can't be changed online."
    )


def _client_details(booking):
    return (
        f"Session: {_session(booking)}\n"
        f"When: {_when(booking.start, booking.end)}\n"
        f"Where: {_where(booking)}"
    )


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


def _deliver(booking, subject, body, to, reply_to):
    try:
        EmailMessage(
            subject, body, settings.DEFAULT_FROM_EMAIL, to, reply_to=reply_to
        ).send()
    except Exception:  # log it and move on: the booking is already saved
        log.exception(
            "Booking email failed (booking %s, to %s)", booking.pk, to
        )


def _send(booking, client_subject, client_body, cj_subject=None, cj_body=None):
    """Email the client and, if cj_subject is given, alert CJ."""
    notify = settings.BOOKING["NOTIFY_EMAIL"]
    cj = [notify] if notify else []
    _deliver(booking, client_subject, client_body, [booking.email], cj)
    if notify and cj_subject:
        _deliver(booking, cj_subject, cj_body, cj, [booking.email])


def send_booking_emails(booking):
    _send(
        booking,
        f"Your session with CJ: {_short(booking.start)}",
        f"Hi {booking.name},\n\n"
        "You're booked in with CJ.\n\n"
        f"{_client_details(booking)}\n\n"
        # TODO: real meeting point / gym address once CJ supplies it.
        "CJ will be in touch before the session with the exact meeting "
        "point.\n\n"
        f"{_manage(booking)}\n\n{SIGN_OFF}\n\n{_policy()}",
        f"New booking: {booking.name}, {_short(booking.start)}",
        f"New booking\n\n{_cj_details(booking)}",
    )


def send_rescheduled_emails(booking, old_start):
    was, now = _short(old_start), _short(booking.start)
    _send(
        booking,
        f"Your session with CJ moved to {now}",
        f"Hi {booking.name},\n\n"
        "Your session has moved.\n\n"
        f"Was: {was}\n\n"
        f"{_client_details(booking)}\n\n"
        f"{_manage(booking)}\n\n{SIGN_OFF}\n\n{_policy()}",
        f"Moved: {booking.name}, {was} → {now}",
        f"Booking moved by the client\n\nWas: {was}\n\n{_cj_details(booking)}",
    )


def send_reminder_email(booking, now=None):
    """Client only, sent before the change deadline so there's time to act."""
    details = _client_details(booking)
    if booking.can_change(now):
        intro = (
            "A reminder of your session with CJ, and your last chance to "
            f"change it.\n\n{details}\n\n"
            f"Can't make it? Please move or cancel by {_deadline(booking)}:\n"
            f"{booking.manage_url}\n"
            "After that, the session can't be changed online."
        )
    else:
        # Sent late (e.g. the server was down): no false promise of a change
        # window that has already closed.
        intro = (
            f"A reminder of your session with CJ.\n\n{details}\n\n"
            "Need to change something? Just reply to this email."
        )
    _send(
        booking,
        f"Reminder: your session with CJ, {_short(booking.start)}",
        f"Hi {booking.name},\n\n{intro}\n\n{SIGN_OFF}\n\n{_policy()}",
    )


def send_cancelled_emails(booking, by_client=True):
    who = "You've cancelled" if by_client else "CJ has had to cancel"
    by = "by the client" if by_client else "in the admin"
    _send(
        booking,
        f"Cancelled: your session with CJ on {_short(booking.start)}",
        f"Hi {booking.name},\n\n"
        f"{who} your session on {_when(booking.start, booking.end)}.\n\n"
        f"Want another time? Book again here: {settings.SITE_URL}/#book\n\n"
        "CJ",
        f"Cancelled: {booking.name}, {_short(booking.start)}",
        f"Booking cancelled {by}\n\n{_cj_details(booking)}",
    )
