"""Work out which start times can be booked.

The rules (notice, horizon, step) come from BookingRules, which CJ edits in the
admin.

A slot is offered when:
  - it lies inside CJ's weekly hours (the whole session must fit, the buffer
  may run past the end),
  - it starts at least MIN_NOTICE_HOURS from now and within HORIZON_DAYS,
  - the session plus its buffer doesn't overlap a confirmed booking's session
  plus buffer
    (the same rule the database enforces), and
  - the session doesn't overlap any time off.
Start times sit on a grid of SLOT_STEP_MINUTES from the start of each window.
"""

from collections import defaultdict
from datetime import date, datetime, timedelta

from django.utils import timezone

from .models import Booking, BookingRules, SessionType, TimeOff, WeeklyHours


def _rules():
    r = BookingRules.load()  # edited by CJ in the admin
    return (
        timedelta(hours=r.min_notice_hours),
        timedelta(days=r.horizon_days),
        timedelta(minutes=r.slot_step_minutes),
    )


def _overlaps(a_start, a_end, b_start, b_end):
    return a_start < b_end and b_start < a_end


def available_slots(
    session_type: SessionType,
    first_day: date,
    days: int,
    now: datetime | None = None,
    ignore_booking_id=None,
):
    """Return {date: [aware datetimes]} for each day in [first_day, first_day +
    days).

    ignore_booking_id: leave this booking out of the busy times (when moving it
    to a new slot).
    """
    tz = timezone.get_current_timezone()
    now = now or timezone.now()
    notice, horizon, step = _rules()
    earliest, latest = now + notice, now + horizon
    duration = timedelta(minutes=session_type.duration_minutes)
    blocked = duration + timedelta(minutes=session_type.buffer_minutes)

    hours_by_weekday = defaultdict(list)
    for wh in WeeklyHours.objects.all():
        hours_by_weekday[wh.weekday].append(wh)

    range_start = datetime.combine(first_day, datetime.min.time(), tzinfo=tz)
    range_end = range_start + timedelta(days=days + 1)
    busy = list(
        Booking.objects.filter(
            status=Booking.Status.CONFIRMED,
            start__lt=range_end,
            blocked_until__gt=range_start - timedelta(days=1),
        )
        .exclude(pk=ignore_booking_id)
        .values_list("start", "blocked_until")
    )
    off = list(
        TimeOff.objects.filter(
            start__lt=range_end, end__gt=range_start
        ).values_list("start", "end")
    )

    result = {}
    for i in range(days):
        day = first_day + timedelta(days=i)
        slots = []
        for wh in hours_by_weekday.get(day.weekday(), []):
            t = datetime.combine(day, wh.start_time, tzinfo=tz)
            window_end = datetime.combine(day, wh.end_time, tzinfo=tz)
            while t + duration <= window_end:
                if (
                    earliest <= t <= latest
                    and not any(
                        _overlaps(t, t + blocked, s, e) for s, e in busy
                    )
                    and not any(
                        _overlaps(t, t + duration, s, e) for s, e in off
                    )
                ):
                    slots.append(t)
                t += step
        result[day] = sorted(slots)
    return result


def is_available(
    session_type: SessionType,
    start: datetime,
    now: datetime | None = None,
    ignore_booking_id=None,
) -> bool:
    """True if `start` is exactly one of the offered slots."""
    local_day = timezone.localtime(start).date()
    slots = available_slots(
        session_type,
        local_day,
        1,
        now=now,
        ignore_booking_id=ignore_booking_id,
    )
    return start in slots.get(local_day, [])
