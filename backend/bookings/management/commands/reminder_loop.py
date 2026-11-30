"""Check for due reminders every REMINDER_CHECK_MINUTES (default 10), forever.

Started by gunicorn.conf.py next to the web server, so no separate cron service is needed.
"""

import logging
import os
import time

from django.core.management.base import BaseCommand
from django.db import close_old_connections

from bookings.reminders import send_due_reminders

log = logging.getLogger(__name__)


class Command(BaseCommand):
    help = "Send due reminder emails every few minutes (runs until stopped)."

    def handle(self, *args, **options):
        minutes = max(1, int(os.environ.get("REMINDER_CHECK_MINUTES", "10")))
        log.info("Reminder loop started: checking every %s min", minutes)
        while True:
            close_old_connections()  # Neon may close idle connections between checks
            try:
                n = send_due_reminders()
                if n:
                    log.info("Sent %s reminder(s)", n)
            except Exception:  # noqa: BLE001 — keep looping; the next check retries
                log.exception("Reminder check failed")
            time.sleep(minutes * 60)
