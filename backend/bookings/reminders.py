"""Reminder emails, sent ahead of the change deadline.

Each client gets one reminder reminder_hours_before_deadline before their
change deadline (BookingRules; 0 = off), so they have time to move or cancel
before online changes close. With a 24 h deadline and a 24 h lead, the
reminder goes out 48 h before the session.

send_due_reminders() is called every hour by `manage.py reminder_loop`, which
gunicorn starts alongside the web server (see gunicorn.conf.py). Each booking
is claimed with a single UPDATE before its email goes out, so even
overlapping runs can never send the same reminder twice.
"""

import logging
from datetime import timedelta

from django.db.models import F
from django.utils import timezone

from .emails import send_reminder_email
from .models import Booking, BookingRules

log = logging.getLogger(__name__)


def due_reminders(now=None):
    rules = BookingRules.load()
    if not rules.reminder_hours_before_deadline:
        return Booking.objects.none()
    now = now or timezone.now()
    lead = timedelta(
        hours=rules.reminder_hours_before_deadline + rules.change_notice_hours
    )  # before the session
    return Booking.objects.filter(
        status=Booking.Status.CONFIRMED,
        reminder_sent_at__isnull=True,
        start__gt=now,
        start__lte=now + lead,
        start_set_at__lte=F("start")
        - lead,  # time was set before the reminder point
    ).select_related("session_type")


def send_due_reminders(now=None):
    """Send every reminder that is due. Returns how many were sent."""
    now = now or timezone.now()
    sent = 0
    for booking in due_reminders(now):
        claimed = Booking.objects.filter(
            pk=booking.pk, reminder_sent_at__isnull=True
        ).update(reminder_sent_at=now)
        if not claimed:
            continue  # another run got there first
        send_reminder_email(
            booking, now
        )  # failures are logged inside; never retried, so nobody gets spammed
        sent += 1
    return sent
