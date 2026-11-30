"""Booking emails: booked, moved, cancelled. Plain text; locally they print in the terminal running the server.

Each sends one email to the client (replies go to CJ) and one alert to CJ (replies go to the client).
A failed email is logged and never undoes the booking change.
"""

import logging

from django.conf import settings
from django.core.mail import EmailMessage
from django.utils import timezone

log = logging.getLogger(__name__)


def _when(start, end):
    start, end = timezone.localtime(start), timezone.localtime(end)
    return f"{start:%A %-d %B %Y}, {start:%H:%M}–{end:%H:%M} ({start.tzinfo})"


def _short(dt):
    return f"{timezone.localtime(dt):%a %-d %b, %H:%M}"


def _where(booking):
    where = booking.get_location_display()
    return f"{where}: {booking.address}" if booking.address else where


def _deadline(booking):
    return f"{timezone.localtime(booking.change_deadline):%A %-d %B, %H:%M}"


def _manage(booking, now=None):
    if not booking.can_change(now):
        return "It's too close to the session to change it online. Need to change something? Just reply to this email."
    return (
        f"Need to move or cancel? You can do it online until {_deadline(booking)}:\n{booking.manage_url}\n"
        f"After that, the session can't be changed online."
    )


def _client_details(booking):
    return (
        f"Session: {booking.session_type.name} ({booking.session_type.duration_minutes} min)\n"
        f"When: {_when(booking.start, booking.end)}\n"
        f"Where: {_where(booking)}"
    )


def _cj_details(booking):
    return (
        f"{booking.session_type.name} ({booking.session_type.duration_minutes} min)\n"
        f"{_when(booking.start, booking.end)}\n"
        f"{_where(booking)}\n\n"
        f"Name: {booking.name}\nEmail: {booking.email}\nContact: {booking.contact or '-'}\n"
        f"Referral: {booking.ref_code or '-'}\n\nNotes:\n{booking.notes or '-'}\n"
    )


def _send_one(booking, subject, body):
    notify = settings.BOOKING["NOTIFY_EMAIL"]
    try:
        EmailMessage(subject, body, settings.DEFAULT_FROM_EMAIL, [booking.email], reply_to=[notify] if notify else []).send()
    except Exception:  # noqa: BLE001
        log.exception("Booking email failed (booking %s, to %s)", booking.pk, booking.email)


def _send(booking, client_subject, client_body, cj_subject, cj_body):
    notify = settings.BOOKING["NOTIFY_EMAIL"]
    messages = [(client_subject, client_body, [booking.email], [notify] if notify else [])]
    if notify:
        messages.append((cj_subject, cj_body, [notify], [booking.email]))
    for subject, body, to, reply_to in messages:
        try:
            EmailMessage(subject, body, settings.DEFAULT_FROM_EMAIL, to, reply_to=reply_to).send()
        except Exception:  # noqa: BLE001 — log and carry on; the booking change is already saved
            log.exception("Booking email failed (booking %s, to %s)", booking.pk, to)


def send_booking_emails(booking):
    _send(
        booking,
        f"Your session with CJ: {_short(booking.start)}",
        f"Hi {booking.name},\n\nYou're booked in with CJ.\n\n{_client_details(booking)}\n\n"
        # TODO: real meeting point / gym address once CJ supplies it.
        f"CJ will be in touch before the session with the exact meeting point.\n\n"
        f"{_manage(booking)}\n\nSee you there,\nCJ",
        f"New booking: {booking.name}, {_short(booking.start)}",
        f"New booking\n\n{_cj_details(booking)}",
    )


def send_rescheduled_emails(booking, old_start):
    _send(
        booking,
        f"Your session with CJ moved to {_short(booking.start)}",
        f"Hi {booking.name},\n\nYour session has moved.\n\nWas: {_short(old_start)}\n\n{_client_details(booking)}\n\n"
        f"{_manage(booking)}\n\nSee you there,\nCJ",
        f"Moved: {booking.name}, {_short(old_start)} → {_short(booking.start)}",
        f"Booking moved by the client\n\nWas: {_short(old_start)}\n\n{_cj_details(booking)}",
    )


def send_reminder_email(booking, now=None):
    """Client only. Sent ahead of the change deadline, so the client still has time to move or cancel."""
    if booking.can_change(now):
        intro = (
            f"A reminder of your session with CJ, and your last chance to change it.\n\n{_client_details(booking)}\n\n"
            f"Can't make it? Please move or cancel by {_deadline(booking)}:\n{booking.manage_url}\n"
            f"After that, the session can't be changed online."
        )
    else:  # sent late (e.g. the server was down): no false promise of a change window
        intro = (
            f"A reminder of your session with CJ.\n\n{_client_details(booking)}\n\n"
            f"Need to change something? Just reply to this email."
        )
    _send_one(
        booking,
        f"Reminder: your session with CJ, {_short(booking.start)}",
        f"Hi {booking.name},\n\n{intro}\n\nSee you there,\nCJ",
    )


def send_cancelled_emails(booking, by_client=True):
    who = "You've cancelled" if by_client else "CJ has had to cancel"
    _send(
        booking,
        f"Cancelled: your session with CJ on {_short(booking.start)}",
        f"Hi {booking.name},\n\n{who} your session on {_when(booking.start, booking.end)}.\n\n"
        f"Want another time? Book again here: {settings.SITE_URL}/#book\n\nCJ",
        f"Cancelled: {booking.name}, {_short(booking.start)}",
        f"Booking cancelled {'by the client' if by_client else 'in the admin'}\n\n{_cj_details(booking)}",
    )
