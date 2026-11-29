"""JSON API for the website.

GET  /api/session-types/                         what can be booked
GET  /api/slots/?type=<slug>&from=YYYY-MM-DD&days=7   free start times, grouped by day
POST /api/bookings/                              book a slot (JSON body, see BookingForm)

Plain Django views: the API is small, so no extra framework. CSRF is off for these endpoints because
they use no cookies; CORS (settings.CORS_ALLOWED_ORIGINS) limits which websites may call them.
"""

import json
from datetime import date, timedelta

from django import forms
from django.db import DatabaseError, IntegrityError, connection, transaction
from django.http import JsonResponse
from django.utils import timezone
from django.utils.dateparse import parse_datetime
from django.views.decorators.csrf import csrf_exempt
from django.views.decorators.http import require_GET, require_POST

from .emails import send_booking_emails
from .models import Booking, SessionType
from .slots import available_slots, is_available

MAX_DAYS = 31
# Any fixed number: all booking writes take this Postgres lock, so they happen one at a time.
# Without it, two requests for the same slot at the same instant can deadlock on the no-overlap check.
BOOKING_LOCK_ID = 7_301_001


def _error(message, status=400, **extra):
    return JsonResponse({"error": message, **extra}, status=status)


def _session_type_json(st):
    return {
        "slug": st.slug,
        "name": st.name,
        "description": st.description,
        "duration_minutes": st.duration_minutes,
        "is_online": st.is_online,
        "price": str(st.price) if st.price is not None else None,
    }


@require_GET
def session_types(request):
    return JsonResponse({"session_types": [_session_type_json(st) for st in SessionType.objects.filter(is_active=True)]})


@require_GET
def slots(request):
    st = SessionType.objects.filter(slug=request.GET.get("type", ""), is_active=True).first()
    if not st:
        return _error("Unknown session type.", 404)
    try:
        first = date.fromisoformat(request.GET["from"]) if "from" in request.GET else timezone.localdate()
        days = max(1, min(MAX_DAYS, int(request.GET.get("days", 7))))
    except ValueError:
        return _error("Use from=YYYY-MM-DD and a whole number of days.")

    by_day = available_slots(st, first, days)
    return JsonResponse({
        "timezone": str(timezone.get_current_timezone()),
        "session_type": _session_type_json(st),
        "days": [
            {"date": d.isoformat(), "slots": [timezone.localtime(t).isoformat() for t in times]}
            for d, times in by_day.items()
        ],
        "next_from": (first + timedelta(days=days)).isoformat(),
    })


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
    consent = forms.BooleanField(error_messages={"required": "Please agree to the privacy policy."})
    website = forms.CharField(required=False)  # honeypot: humans never see or fill it

    def clean_session_type(self):
        st = SessionType.objects.filter(slug=self.cleaned_data["session_type"], is_active=True).first()
        if not st:
            raise forms.ValidationError("Unknown session type.")
        return st

    def clean_start(self):
        value = parse_datetime(self.cleaned_data["start"])
        if value is None or timezone.is_naive(value):
            raise forms.ValidationError("Send the start time as an ISO date-time with offset.")
        return value

    def clean(self):
        data = super().clean()
        st = data.get("session_type")
        if st and st.is_online:
            data["location"], data["address"] = Booking.Location.ONLINE, ""
        elif data.get("location") == Booking.Location.ONLINE:
            self.add_error("location", "Pick where you'd like to train.")
        if data.get("location") in (Booking.Location.VILLA, Booking.Location.HOTEL) and not data.get("address"):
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
        return _error("Please check the form.", 400, fields=form.errors.get_json_data())
    data = form.cleaned_data
    if data["website"]:
        return _error("Please check the form.")  # bot

    st, start = data["session_type"], data["start"]
    taken = _error("Sorry, that time was just taken. Please pick another.", 409)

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
            with connection.cursor() as cursor:
                cursor.execute("SELECT pg_advisory_xact_lock(%s)", [BOOKING_LOCK_ID])  # released at commit
            if not is_available(st, start):  # checked inside the lock, so the answer can't go stale
                return taken
            booking.save()
    except IntegrityError:
        return taken  # the database's no-overlap rule caught it (last line of defence)
    except DatabaseError as exc:
        if getattr(getattr(exc, "__cause__", None), "sqlstate", None) == "40P01":  # deadlock: treat as taken
            return taken
        raise

    transaction.on_commit(lambda: send_booking_emails(booking))
    return JsonResponse({
        "booking": {
            "start": timezone.localtime(booking.start).isoformat(),
            "end": timezone.localtime(booking.end).isoformat(),
            "session_type": st.name,
            "location": booking.get_location_display(),
        }
    }, status=201)
