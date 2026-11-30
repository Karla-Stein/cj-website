"""Delete bookings past the retention period (see bookings/retention.py)."""

from django.core.management.base import BaseCommand

from bookings.retention import purge_old_bookings


class Command(BaseCommand):
    help = "Delete bookings that ended longer ago than the retention period."

    def handle(self, *args, **options):
        n = purge_old_bookings()
        self.stdout.write(f"Deleted {n} old booking(s).")
