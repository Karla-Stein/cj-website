"""Fill a local database with placeholder sessions and hours (dev only).

    python manage.py seed_dev

Everything it creates is marked TODO: CJ's real sessions, durations, prices
and hours replace it in the admin. Refuses to run with DEBUG off, so it can
never touch the live database.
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

        placeholders = [
            ("private-60", "TODO: Private session at the gym", "gym", 30),
            (
                "private-villa-hotel",
                "TODO: Private session at your villa or hotel",
                "away",
                45,
            ),
            ("online-45", "TODO: Online session", "online", 15),
        ]
        for order, (slug, name, place, buffer) in enumerate(placeholders, 1):
            SessionType.objects.update_or_create(
                slug=slug,
                defaults={
                    "name": name,
                    "place": place,
                    "duration_minutes": 45 if place == "online" else 60,
                    "buffer_minutes": buffer,
                    "is_active": True,
                    "order": order,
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
