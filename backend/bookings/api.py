"""JSON API for the website.

GET  /api/booking-rules/
    The live rules, shown on the booking policy page.
GET  /api/session-types/
    What can be booked.
GET  /api/slots/?type=<slug>&from=YYYY-MM-DD&days=7[&booking=<key>]
    Free start times, grouped by day. With booking=, that booking's own time
    doesn't count as busy (when moving it).
POST /api/bookings/
    Book a slot (JSON body, see BookingForm).
GET  /api/bookings/<key>/
    A booking, for the "manage your booking" page.
POST /api/bookings/<key>/cancel/
    Cancel it (until the change deadline).
POST /api/bookings/<key>/reschedule/
    Move it: JSON {"start": "<ISO date-time>"}.

The token is the secret UUID from the client's emails; it's the only "login"
needed. Plain Django views: the API is small, so no extra framework. CSRF is
off for these endpoints because they use no cookies; CORS
(settings.CORS_ALLOWED_ORIGINS) limits which websites may call them.
"""

import json
import uuid
from datetime import date, timedelta

from django import forms
from django.conf import settings
from django.db import DatabaseError, IntegrityError, connection, transaction
from django.http import JsonResponse
from django.utils import timezone
from django.utils.dateparse import parse_datetime
from django.views.decorators.csrf import csrf_exempt
from django.views.decorators.http import require_GET, require_POST

from .emails import (
    send_booking_emails,
    send_cancelled_emails,
    send_rescheduled_emails,
)
from .models import Booking, BookingRules, SessionType
from .slots import available_slots, is_available

MAX_DAYS = 31
# Any fixed number: all booking writes take this Postgres lock, so they happen
# one at a time.
# Without it, two requests for the same slot at the same instant can deadlock
# on the no-overlap check.
BOOKING_LOCK_ID = 7_301_001


def _lock():
    """Serialise booking writes (see BOOKING_LOCK_ID).

    Call inside transaction.atomic(); the lock is released at commit.
    """
    with connection.cursor() as cursor:
        cursor.execute(
            "SELECT pg_advisory_xact_lock(%s)", [BOOKING_LOCK_ID]
        )  # released at commit


def _error(message, status=400, **extra):
    return JsonResponse({"error": message, **extra}, status=status)


def _session_type_json(st):
    return {
        "slug": st.slug,
        "name": st.name,
        "description": st.description,
        "duration_minutes": st.duration_minutes,
        "place": st.place,
        "place_label": st.get_place_display(),
        "price": str(st.price) if st.price is not None else None,
    }


@require_GET
def booking_rules(request):
    """The live rules, so the booking policy page never contradicts them."""
    rules = BookingRules.load()
    return JsonResponse(
        {
            "change_notice_hours": rules.change_notice_hours,
            "reminder_hours_before_deadline": (
                rules.reminder_hours_before_deadline
            ),
            "min_notice_hours": rules.min_notice_hours,
            "retention_days": settings.BOOKING["RETENTION_DAYS"],
        }
    )


@require_GET
def session_types(request):
    return JsonResponse(
        {
            "session_types": [
                _session_type_json(st)
                for st in SessionType.objects.filter(is_active=True)
            ]
        }
    )


@require_GET
def slots(request):
    st = SessionType.objects.filter(
        slug=request.GET.get("type", ""), is_active=True
    ).first()
    if not st:
        return _error("Unknown session type.", 404)
    try:
        first = (
            date.fromisoformat(request.GET["from"])
            if "from" in request.GET
            else timezone.localdate()
        )
        days = max(1, min(MAX_DAYS, int(request.GET.get("days", 7))))
    except ValueError:
        return _error("Use from=YYYY-MM-DD and a whole number of days.")

    # ?booking=<key>: leave that booking out of the busy times, so the client
    # moving it sees its neighbours.
    ignore = None
    if request.GET.get("booking"):
        ignore = (
            _by_key(request.GET["booking"])
            .values_list("pk", flat=True)
            .first()
        )
    by_day = available_slots(st, first, days, ignore_booking_id=ignore)
    return JsonResponse(
        {
            "timezone": str(timezone.get_current_timezone()),
            "session_type": _session_type_json(st),
            "days": [
                {
                    "date": d.isoformat(),
                    "slots": [
                        timezone.localtime(t).isoformat() for t in times
                    ],
                }
                for d, times in by_day.items()
            ],
            "next_from": (first + timedelta(days=days)).isoformat(),
        }
    )


class BookingForm(forms.Form):
    session_type = forms.SlugField()
    start = forms.CharField()
    name = forms.CharField(max_length=120)
    email = forms.EmailField()
    contact = forms.CharField(max_length=120, required=False)
    location = forms.ChoiceField(choices=Booking.Location.choices)
    address = forms.CharField(max_length=200, required=False)
    notes = forms.CharField(max_length=2000, required=False)
    ref = forms.CharField(max_length=24, required=False)
    consent = forms.BooleanField(
        error_messages={"required": "Please agree to the privacy policy."}
    )
    website = forms.CharField(
        required=False
    )  # honeypot: humans never see or fill it

    def clean_session_type(self):
        st = SessionType.objects.filter(
            slug=self.cleaned_data["session_type"], is_active=True
        ).first()
        if not st:
            raise forms.ValidationError("Unknown session type.")
        return st

    def clean_start(self):
        value = parse_datetime(self.cleaned_data["start"])
        if value is None or timezone.is_naive(value):
            raise forms.ValidationError(
                "Send the start time as an ISO date-time with offset."
            )
        return value

    def clean(self):
        data = super().clean()
        st = data.get("session_type")
        if not st:
            return data
        # The session type decides where it happens; the client only picks
        # villa or hotel (and gives the address) for sessions at theirs.
        if st.place == SessionType.Place.GYM:
            data["location"], data["address"] = Booking.Location.GYM, ""
        elif st.place == SessionType.Place.ONLINE:
            data["location"], data["address"] = Booking.Location.ONLINE, ""
        else:
            away = (Booking.Location.VILLA, Booking.Location.HOTEL)
            if data.get("location") not in away:
                self.add_error("location", "Pick your villa or your hotel.")
            elif not data.get("address", "").strip():
                self.add_error("address", "Tell us the villa or hotel.")
        return data


@csrf_exempt
@require_POST
def create_booking(request):
    try:
        payload = json.loads(request.body or b"{}")
    except json.JSONDecodeError:
        return _error("Send JSON.")
    if not isinstance(payload, dict):
        return _error("Send a JSON object.")

    form = BookingForm(payload)
    if not form.is_valid():
        return _error(
            "Please check the form.", 400, fields=form.errors.get_json_data()
        )
    data = form.cleaned_data
    if data["website"]:
        return _error("Please check the form.")  # bot

    st, start = data["session_type"], data["start"]
    taken = _error(
        "Sorry, that time was just taken. Please pick another.", 409
    )

    booking = Booking(
        session_type=st,
        start=start,
        name=data["name"],
        email=data["email"],
        contact=data["contact"],
        location=data["location"],
        address=data["address"],
        notes=data["notes"],
        ref_code=data["ref"].upper(),
        consent_at=timezone.now(),
    )
    try:
        with transaction.atomic():
            _lock()
            # Checked inside the lock, so the answer can't go stale.
            if not is_available(st, start):
                return taken
            booking.save()
    except IntegrityError:
        # the database's no-overlap rule caught it (last line of defence)
        return taken
    except DatabaseError as exc:
        cause = getattr(exc, "__cause__", None)
        if getattr(cause, "sqlstate", None) == "40P01":  # deadlock: taken
            return taken
        raise

    transaction.on_commit(lambda: send_booking_emails(booking))
    return JsonResponse(
        {
            "booking": {
                "start": timezone.localtime(booking.start).isoformat(),
                "end": timezone.localtime(booking.end).isoformat(),
                "session_type": st.name,
                "location": booking.get_location_display(),
            }
        },
        status=201,
    )


# ---------- Manage a booking (link in the confirmation email) ----------

TOO_LATE = (
    "It's too close to the session to change it online. "
    "Please reply to your confirmation email."
)


def _booking_json(b):
    return {
        "start": timezone.localtime(b.start).isoformat(),
        "end": timezone.localtime(b.end).isoformat(),
        "status": b.status,
        "session_type": _session_type_json(b.session_type),
        "location": b.get_location_display(),
        "address": b.address,
        "name": b.name,
        "can_change": b.can_change(),
        "change_deadline": timezone.localtime(b.change_deadline).isoformat(),
    }


def _by_key(key):
    """Bookings matching a manage-link key: the short code, or the older UUID.

    Links already sent with the long UUID keep working.
    """
    try:
        return Booking.objects.filter(token=uuid.UUID(str(key)))
    except ValueError:
        return Booking.objects.filter(short_code=str(key)[:20])


def _find(key):
    return _by_key(key).select_related("session_type").first()


@require_GET
def booking_detail(request, key):
    b = _find(key)
    if not b:
        return _error(
            "We couldn't find that booking. Check the link in your email.", 404
        )
    return JsonResponse(
        {
            "booking": _booking_json(b),
            "timezone": str(timezone.get_current_timezone()),
        }
    )


@csrf_exempt
@require_POST
def cancel_booking(request, key):
    with transaction.atomic():
        b = (
            _by_key(key)
            .select_for_update()
            .select_related("session_type")
            .first()
        )
        if not b:
            return _error("We couldn't find that booking.", 404)
        if b.status == Booking.Status.CANCELLED:
            return JsonResponse(
                {"booking": _booking_json(b)}
            )  # already cancelled: nothing to do
        if not b.can_change():
            return _error(TOO_LATE, 409)
        b.status = Booking.Status.CANCELLED
        b.cancelled_at = timezone.now()
        b.save()
    transaction.on_commit(lambda: send_cancelled_emails(b, by_client=True))
    return JsonResponse({"booking": _booking_json(b)})


@csrf_exempt
@require_POST
def reschedule_booking(request, key):
    try:
        payload = json.loads(request.body or b"{}")
    except json.JSONDecodeError:
        return _error("Send JSON.")
    start = parse_datetime(
        str(payload.get("start", "")) if isinstance(payload, dict) else ""
    )
    if start is None or timezone.is_naive(start):
        return _error(
            "Send the new start time as an ISO date-time with offset."
        )

    taken = _error(
        "Sorry, that time was just taken. Please pick another.", 409
    )
    try:
        with transaction.atomic():
            _lock()
            b = (
                _by_key(key)
                .select_for_update()
                .select_related("session_type")
                .first()
            )
            if not b:
                return _error("We couldn't find that booking.", 404)
            if not b.can_change():
                return _error(
                    (
                        TOO_LATE
                        if b.status == Booking.Status.CONFIRMED
                        else "This booking is cancelled."
                    ),
                    409,
                )
            if start == b.start:
                return JsonResponse({"booking": _booking_json(b)})
            if not is_available(b.session_type, start, ignore_booking_id=b.pk):
                return taken
            old_start = b.start
            b.start = start
            b.start_set_at = (
                timezone.now()
            )  # re-arm the reminder for the new time
            b.reminder_sent_at = None
            b.save()
    except IntegrityError:
        return taken
    transaction.on_commit(lambda: send_rescheduled_emails(b, old_start))
    return JsonResponse({"booking": _booking_json(b)})
