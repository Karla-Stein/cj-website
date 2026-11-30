"""Check for due reminders every REMINDER_CHECK_MINUTES (default 60), forever.

Hourly keeps the database (Neon free tier) asleep most of the time; reminders
go out 48 h ahead, so an hour either way doesn't matter.

Started by gunicorn.conf.py next to the web server, so no separate cron service
is needed.
"""

import logging
import os
import time

from django.core.management.base import BaseCommand
from django.db import connection

from bookings.reminders import send_due_reminders
from bookings.retention import purge_old_bookings

log = logging.getLogger(__name__)


class Command(BaseCommand):
    help = "Send due reminder emails every few minutes (runs until stopped)."

    def handle(self, *args, **options):
        minutes = max(1, int(os.environ.get("REMINDER_CHECK_MINUTES", "60")))
        log.info("Reminder loop started: checking every %s min", minutes)
        while True:
            try:
                n = send_due_reminders()
                if n:
                    log.info("Sent %s reminder(s)", n)
                purge_old_bookings()  # privacy notice: delete after 2 years
            except Exception:  # keep looping; the next check retries
                log.exception("Reminder check failed")
            finally:
                # Hold no connection while sleeping, so Neon can scale to
                # zero (it's billed while awake).
                connection.close()
            time.sleep(minutes * 60)
