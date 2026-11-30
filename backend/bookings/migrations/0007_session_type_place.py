"""Session types know where they happen (gym, villa/hotel, online).

Replaces the is_online flag. Existing types: online ones become "online", all
others "gym" (CJ adds a villa/hotel type in the admin). Also adds inactive
placeholder types for villa/hotel and online sessions if none exist yet, so
CJ only has to fill in the real duration, buffer and price and tick active.
"""

from django.db import migrations, models


def set_place(apps, schema_editor):
    SessionType = apps.get_model("bookings", "SessionType")
    SessionType.objects.filter(is_online=True).update(place="online")
    SessionType.objects.filter(is_online=False).update(place="gym")


def set_is_online(apps, schema_editor):
    SessionType = apps.get_model("bookings", "SessionType")
    SessionType.objects.update(is_online=False)
    SessionType.objects.filter(place="online").update(is_online=True)


def add_placeholders(apps, schema_editor):
    SessionType = apps.get_model("bookings", "SessionType")
    placeholders = [
        {
            "place": "away",
            "slug": "private-villa-hotel",
            "name": "Private session at your villa or hotel",
            "description": (
                "One-to-one training where you're staying. "
                "TODO: confirm length, travel buffer and price."
            ),
            "buffer_minutes": 45,
            "order": 2,
        },
        {
            "place": "online",
            "slug": "online-session",
            "name": "Online session",
            "description": (
                "One-to-one video session from anywhere. "
                "TODO: confirm length and price."
            ),
            "buffer_minutes": 15,
            "order": 3,
        },
    ]
    for p in placeholders:
        # Our own untouched placeholder (e.g. after a rollback): fix its place.
        SessionType.objects.filter(slug=p["slug"], is_active=False).update(
            place=p["place"]
        )
        exists = SessionType.objects.filter(place=p["place"]).exists()
        if exists or SessionType.objects.filter(slug=p["slug"]).exists():
            continue
        SessionType.objects.create(
            duration_minutes=60, is_active=False, price=None, **p
        )


class Migration(migrations.Migration):
    dependencies = [("bookings", "0006_booking_short_code")]

    operations = [
        migrations.AddField(
            model_name="sessiontype",
            name="place",
            field=models.CharField(
                choices=[
                    ("gym", "At the gym"),
                    ("away", "At the client's villa or hotel"),
                    ("online", "Online"),
                ],
                default="gym",
                help_text=(
                    "Where it happens. Villa/hotel sessions ask for the "
                    "address; give them a longer buffer for travel."
                ),
                max_length=10,
            ),
        ),
        migrations.RunPython(set_place, set_is_online),
        migrations.RemoveField(model_name="sessiontype", name="is_online"),
        migrations.RunPython(add_placeholders, migrations.RunPython.noop),
    ]
