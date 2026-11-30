import secrets
import string
import uuid
from datetime import timedelta

from django.contrib.postgres.constraints import ExclusionConstraint
from django.contrib.postgres.fields import (
    DateTimeRangeField,
    RangeBoundary,
    RangeOperators,
)
from django.core.validators import MaxValueValidator, MinValueValidator
from django.db import models
from django.db.models import F, Func, Q
from django.utils import timezone

SHORT_CODE_ALPHABET = string.ascii_letters + string.digits
SHORT_CODE_LENGTH = 10  # 62^10 ≈ 8 × 10^17: impossible to guess


def new_short_code():
    """Random code for short "manage your booking" links, e.g. k3X9pQ2aLm."""
    return "".join(
        secrets.choice(SHORT_CODE_ALPHABET) for _ in range(SHORT_CODE_LENGTH)
    )


class TsTzRange(Func):
    """Postgres tstzrange(start, end, '[)').

    A time span that includes its start but not its end.
    """

    function = "TSTZRANGE"
    output_field = DateTimeRangeField()


class BookingRules(models.Model):
    """The booking rules CJ can change in the admin.

    Always exactly one row (pk=1). It's created on first use from
    settings.BOOKING (Railway variables or defaults); after that, the admin
    wins.
    """

    min_notice_hours = models.PositiveSmallIntegerField(
        "minimum notice (hours)",
        validators=[MaxValueValidator(24 * 30)],
        help_text=(
            "How soon a new booking can start. "
            "12 = nothing earlier than 12 hours from now."
        ),
    )
    horizon_days = models.PositiveSmallIntegerField(
        "book up to (days ahead)",
        validators=[MinValueValidator(1), MaxValueValidator(365)],
        help_text="How far ahead people can book.",
    )
    slot_step_minutes = models.PositiveSmallIntegerField(
        "start times every (minutes)",
        validators=[MinValueValidator(5), MaxValueValidator(240)],
        help_text="30 = sessions can start on the hour and half hour.",
    )
    change_notice_hours = models.PositiveSmallIntegerField(
        "online changes until (hours before)",
        validators=[MaxValueValidator(24 * 30)],
        help_text=(
            "Clients can move or cancel online until this many hours before "
            "the session. After that, they reply to their email."
        ),
    )
    reminder_hours_before_deadline = models.PositiveSmallIntegerField(
        "reminder email (hours before the change deadline)",
        default=24,
        validators=[MaxValueValidator(24 * 7)],
        help_text=(
            "Clients get a reminder this many hours before their last chance "
            "to move or cancel online, so they have time to rearrange. "
            "E.g. 24 with a 24 h deadline = reminder 48 h before the session. "
            "0 = no reminders. Skipped for bookings made or moved after that "
            "point (they've just had an email)."
        ),
    )

    class Meta:
        verbose_name = "booking rules"
        verbose_name_plural = "booking rules"

    def __str__(self):
        return "Booking rules"

    def save(self, *args, **kwargs):
        self.pk = 1  # there is only ever one set of rules
        super().save(*args, **kwargs)

    @classmethod
    def load(cls):
        from django.conf import settings

        b = settings.BOOKING
        rules, _ = cls.objects.get_or_create(
            pk=1,
            defaults={
                "min_notice_hours": b["MIN_NOTICE_HOURS"],
                "horizon_days": b["HORIZON_DAYS"],
                "slot_step_minutes": b["SLOT_STEP_MINUTES"],
                "change_notice_hours": b["CHANGE_NOTICE_HOURS"],
            },
        )
        return rules


class SessionType(models.Model):
    """A kind of session a visitor can book, e.g. a 60-min private session.

    Each type happens in one kind of place, so it can have its own travel
    buffer and the booking page only asks what's relevant.
    """

    class Place(models.TextChoices):
        GYM = "gym", "At the gym"
        AWAY = "away", "At the client's villa or hotel"
        ONLINE = "online", "Online"

    name = models.CharField(max_length=80)
    slug = models.SlugField(
        unique=True,
        help_text="Used in links and by the website, e.g. private-60.",
    )
    description = models.TextField(blank=True)
    duration_minutes = models.PositiveSmallIntegerField(default=60)
    buffer_minutes = models.PositiveSmallIntegerField(
        default=15,
        help_text=(
            "Time kept free after each session (travel between villas, reset)."
        ),
    )
    price = models.DecimalField(
        max_digits=8,
        decimal_places=2,
        null=True,
        blank=True,
        help_text="Display only for now. No online payment yet.",
    )
    place = models.CharField(
        max_length=10,
        choices=Place.choices,
        default=Place.GYM,
        help_text=(
            "Where it happens. Villa/hotel sessions ask for the address; give "
            "them a longer buffer for travel."
        ),
    )
    is_active = models.BooleanField(
        default=True, help_text="Untick to hide it from the booking page."
    )
    order = models.PositiveSmallIntegerField(
        default=0, help_text="Lower numbers are listed first."
    )

    class Meta:
        ordering = ["order", "name"]

    def __str__(self):
        return f"{self.name} ({self.duration_minutes} min)"


class WeeklyHours(models.Model):
    """When CJ takes bookings in a normal week.

    Add several rows for split days (e.g. 7–11 and 16–20).
    """

    class Weekday(models.IntegerChoices):
        MONDAY = 0
        TUESDAY = 1
        WEDNESDAY = 2
        THURSDAY = 3
        FRIDAY = 4
        SATURDAY = 5
        SUNDAY = 6

    weekday = models.PositiveSmallIntegerField(choices=Weekday.choices)
    start_time = models.TimeField()
    end_time = models.TimeField()

    class Meta:
        ordering = ["weekday", "start_time"]
        verbose_name = "weekly hours"
        verbose_name_plural = "weekly hours"
        constraints = [
            models.CheckConstraint(
                condition=Q(end_time__gt=F("start_time")),
                name="weekly_hours_end_after_start",
            ),
        ]

    def __str__(self):
        day = self.get_weekday_display()
        return f"{day} {self.start_time:%H:%M}–{self.end_time:%H:%M}"


class TimeOff(models.Model):
    """Blocked time: holidays, fights to commentate, appointments.

    No slots are offered inside it.
    """

    start = models.DateTimeField()
    end = models.DateTimeField()
    note = models.CharField(max_length=120, blank=True)

    class Meta:
        ordering = ["start"]
        verbose_name = "time off"
        verbose_name_plural = "time off"
        constraints = [
            models.CheckConstraint(
                condition=Q(end__gt=F("start")),
                name="time_off_end_after_start",
            ),
        ]

    def __str__(self):
        return self.note or f"Time off from {self.start:%Y-%m-%d %H:%M}"


class Booking(models.Model):
    class Status(models.TextChoices):
        CONFIRMED = "confirmed", "Confirmed"
        CANCELLED = "cancelled", "Cancelled"

    class Location(models.TextChoices):
        GYM = "gym", "At the gym"
        VILLA = "villa", "At my villa"
        HOTEL = "hotel", "At my hotel"
        ONLINE = "online", "Online"

    session_type = models.ForeignKey(
        SessionType, on_delete=models.PROTECT, related_name="bookings"
    )
    start = models.DateTimeField(db_index=True)
    end = models.DateTimeField(editable=False)
    # end + the session type's buffer. Two confirmed bookings may never overlap
    # on [start, blocked_until).
    blocked_until = models.DateTimeField(editable=False)
    status = models.CharField(
        max_length=12, choices=Status.choices, default=Status.CONFIRMED
    )

    name = models.CharField(max_length=120)
    email = models.EmailField()
    contact = models.CharField(
        max_length=120, blank=True, help_text="Phone or Instagram handle."
    )
    location = models.CharField(
        max_length=10, choices=Location.choices, default=Location.GYM
    )
    address = models.CharField(
        max_length=200,
        blank=True,
        help_text="Villa or hotel address, if not at the gym.",
    )
    notes = models.TextField(
        blank=True,
        help_text="Goals, experience, injuries: anything CJ should know.",
    )
    ref_code = models.CharField(
        max_length=24,
        blank=True,
        help_text="Partner referral code (?ref=… links).",
    )

    consent_at = models.DateTimeField(
        help_text="When the visitor agreed to the privacy policy."
    )
    short_code = models.CharField(
        max_length=SHORT_CODE_LENGTH,
        unique=True,
        default=new_short_code,
        editable=False,
        help_text="Secret in the client's short manage link (/b/<code>).",
    )
    token = models.UUIDField(
        default=uuid.uuid4,
        unique=True,
        editable=False,
        help_text="Older secret for manage links; still accepted.",
    )
    created_at = models.DateTimeField(auto_now_add=True)
    cancelled_at = models.DateTimeField(null=True, blank=True)
    # When the current start time was set (booked or last moved). Reminders
    # only go to bookings
    # whose time was set before the reminder point, so nobody gets a reminder
    # right after confirming.
    start_set_at = models.DateTimeField(default=timezone.now, editable=False)
    reminder_sent_at = models.DateTimeField(
        null=True, blank=True, editable=False
    )

    class Meta:
        ordering = ["start"]
        constraints = [
            # The database itself refuses overlapping confirmed bookings, even
            # if two requests
            # for the same slot arrive at the same moment.
            ExclusionConstraint(
                name="no_overlapping_confirmed_bookings",
                expressions=[
                    (
                        TsTzRange("start", "blocked_until", RangeBoundary()),
                        RangeOperators.OVERLAPS,
                    )
                ],
                condition=Q(status="confirmed"),
            ),
            models.CheckConstraint(
                condition=Q(end__gt=F("start")), name="booking_end_after_start"
            ),
        ]

    @property
    def reminder_due_at(self):
        """When the reminder goes out (None if reminders are off)."""
        rules = BookingRules.load()
        if not rules.reminder_hours_before_deadline:
            return None
        return self.change_deadline - timedelta(
            hours=rules.reminder_hours_before_deadline
        )

    @property
    def change_deadline(self):
        """Until when the client may cancel or move this booking online."""
        return self.start - timedelta(
            hours=BookingRules.load().change_notice_hours
        )

    def can_change(self, now=None):
        return (
            self.status == self.Status.CONFIRMED
            and (now or timezone.now()) <= self.change_deadline
        )

    @property
    def manage_url(self):
        from django.conf import settings

        return f"{settings.SITE_URL}/b/{self.short_code}"

    def save(self, *args, **kwargs):
        st = self.session_type
        self.end = self.start + timedelta(minutes=st.duration_minutes)
        self.blocked_until = self.end + timedelta(minutes=st.buffer_minutes)
        super().save(*args, **kwargs)

    def __str__(self):
        return f"{self.name}, {self.start:%Y-%m-%d %H:%M}"
