"""Send any reminder emails that are due, once.

Useful by hand (locally) or from a cron job.
"""

from django.core.management.base import BaseCommand

from bookings.reminders import send_due_reminders


class Command(BaseCommand):
    help = "Send reminder emails that are due now."

    def handle(self, *args, **options):
        n = send_due_reminders()
        self.stdout.write(f"Sent {n} reminder(s).")
