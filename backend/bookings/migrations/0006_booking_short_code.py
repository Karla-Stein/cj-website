"""Short manage links: give every booking its own random short code.

Three steps, because a plain AddField with a callable default would give all
existing bookings the *same* code, which a unique column can't hold.
"""

import uuid

from django.db import migrations, models

import bookings.models


def fill_codes(apps, schema_editor):
    Booking = apps.get_model("bookings", "Booking")
    used = set()
    for booking in Booking.objects.filter(short_code__isnull=True):
        code = bookings.models.new_short_code()
        while code in used:
            code = bookings.models.new_short_code()
        used.add(code)
        booking.short_code = code
        booking.save(update_fields=["short_code"])


class Migration(migrations.Migration):
    dependencies = [("bookings", "0005_reminders")]

    operations = [
        migrations.AddField(
            model_name="booking",
            name="short_code",
            field=models.CharField(
                editable=False, max_length=10, null=True
            ),
        ),
        migrations.RunPython(fill_codes, migrations.RunPython.noop),
        migrations.AlterField(
            model_name="booking",
            name="short_code",
            field=models.CharField(
                default=bookings.models.new_short_code,
                editable=False,
                help_text=(
                    "Secret in the client's short manage link (/b/<code>)."
                ),
                max_length=10,
                unique=True,
            ),
        ),
        migrations.AlterField(
            model_name="booking",
            name="token",
            field=models.UUIDField(
                default=uuid.uuid4,
                editable=False,
                help_text="Older secret for manage links; still accepted.",
                unique=True,
            ),
        ),
    ]
