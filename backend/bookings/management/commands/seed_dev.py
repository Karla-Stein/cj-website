"""Fill a local database with placeholder session types and weekly hours, for
development only.

    python manage.py seed_dev

Everything it creates is marked TODO: CJ's real sessions, durations, prices and
hours replace it
in the admin. Refuses to run with DEBUG off, so it can never touch the live
database.
"""

from datetime import time

from django.conf import settings
from django.core.management.base import BaseCommand, CommandError

from bookings.models import SessionType, WeeklyHours


class Command(BaseCommand):
    help = (
        "Create placeholder session types and weekly hours "
        "(local development only)."
    )

    def handle(self, *args, **options):
        if not settings.DEBUG:
            raise CommandError("seed_dev only runs with DJANGO_DEBUG=1.")

        SessionType.objects.update_or_create(
            slug="private-60",
            defaults={
                "name": "TODO: Private 1-to-1",
                "duration_minutes": 60,
                "buffer_minutes": 30,
                "order": 1,
            },
        )
        SessionType.objects.update_or_create(
            slug="online-45",
            defaults={
                "name": "TODO: Online coaching call",
                "duration_minutes": 45,
                "buffer_minutes": 15,
                "order": 2,
                "is_online": True,
            },
        )
        if not WeeklyHours.objects.exists():
            # TODO: CJ's real hours. Placeholder: Mon–Sat, 7–12 and 16–20.
            for weekday in range(6):
                WeeklyHours.objects.create(
                    weekday=weekday, start_time=time(7), end_time=time(12)
                )
                WeeklyHours.objects.create(
                    weekday=weekday, start_time=time(16), end_time=time(20)
                )
        self.stdout.write(
            self.style.SUCCESS(
                "Placeholder session types and weekly hours are in place."
            )
        )
