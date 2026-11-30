"""Starting data for the live site, taken from the website's offers.

Runs once (Railway runs `migrate` on start). Only fills empty tables, so it never overwrites
what CJ has set up in the admin. Everything here can be changed in the admin afterwards.

- Private training: bookable. TODO: confirm length and buffer with CJ (60 min + 30 min travel).
- Online coaching: created but switched off; the website currently sends it to the waitlist.
- Weekly hours: 08:00–18:00 every day (placeholder until CJ's real hours).
"""

from datetime import time

from django.db import migrations


def seed(apps, schema_editor):
    SessionType = apps.get_model("bookings", "SessionType")
    WeeklyHours = apps.get_model("bookings", "WeeklyHours")

    if not SessionType.objects.exists():
        SessionType.objects.create(
            name="Private training",
            slug="private-training",
            description="One-to-one sessions built around your level and your goals. At your villa, your hotel or the gym.",
            duration_minutes=60,
            buffer_minutes=30,
            is_online=False,
            is_active=True,
            order=1,
        )
        SessionType.objects.create(
            name="Online coaching",
            slug="online-coaching",
            description="Not in Marbella? Train with CJ from anywhere.",
            duration_minutes=60,
            buffer_minutes=15,
            is_online=True,
            is_active=False,
            order=2,
        )

    if not WeeklyHours.objects.exists():
        WeeklyHours.objects.bulk_create(
            WeeklyHours(weekday=day, start_time=time(8), end_time=time(18)) for day in range(7)
        )


class Migration(migrations.Migration):
    dependencies = [("bookings", "0002_session_type_is_online")]

    operations = [migrations.RunPython(seed, migrations.RunPython.noop)]
