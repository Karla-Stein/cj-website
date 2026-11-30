"""Booking emails. Plain text for now; locally they print in the terminal running the server."""

import logging

from django.conf import settings
from django.core.mail import EmailMessage
from django.utils import timezone

log = logging.getLogger(__name__)


def _when(booking):
    start = timezone.localtime(booking.start)
    end = timezone.localtime(booking.end)
    return f"{start:%A %-d %B %Y}, {start:%H:%M}–{end:%H:%M} ({start.tzinfo})"


def _where(booking):
    where = booking.get_location_display()
    return f"{where}: {booking.address}" if booking.address else where


def send_booking_emails(booking):
    """Confirmation to the client and an alert to CJ. A failed email never undoes the booking."""
    st = booking.session_type
    client_body = (
        f"Hi {booking.name},\n\n"
        f"You're booked in with CJ.\n\n"
        f"Session: {st.name} ({st.duration_minutes} min)\n"
        f"When: {_when(booking)}\n"
        f"Where: {_where(booking)}\n\n"
        # TODO: real meeting point / gym address and a cancel link once those exist.
        f"CJ will be in touch before the session with the exact meeting point.\n"
        f"Need to change something? Just reply to this email.\n\n"
        f"See you there,\nCJ"
    )
    notify = settings.BOOKING["NOTIFY_EMAIL"]
    # (subject, body, to, reply_to): the client's replies go to CJ; CJ's replies go to the client.
    alerts = [(
        f"Your session with CJ: {timezone.localtime(booking.start):%a %-d %b, %H:%M}",
        client_body, [booking.email], [notify] if notify else [],
    )]

    if notify:
        cj_body = (
            f"New booking\n\n"
            f"{st.name} ({st.duration_minutes} min)\n"
            f"{_when(booking)}\n"
            f"{_where(booking)}\n\n"
            f"Name: {booking.name}\nEmail: {booking.email}\nContact: {booking.contact or '-'}\n"
            f"Referral: {booking.ref_code or '-'}\n\nNotes:\n{booking.notes or '-'}\n"
        )
        alerts.append((
            f"New booking: {booking.name}, {timezone.localtime(booking.start):%a %-d %b %H:%M}",
            cj_body, [notify], [booking.email],
        ))

    for subject, body, to, reply_to in alerts:
        try:
            EmailMessage(subject, body, settings.DEFAULT_FROM_EMAIL, to, reply_to=reply_to).send()
        except Exception:  # noqa: BLE001 — log and carry on; the booking is already saved
            log.exception("Booking email failed (booking %s, to %s)", booking.pk, to)
