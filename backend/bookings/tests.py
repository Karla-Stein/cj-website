import json
from datetime import datetime, time, timedelta

from django.core import mail
from django.db import IntegrityError, transaction
from django.test import TestCase, override_settings
from django.utils import timezone

from .models import Booking, SessionType, TimeOff, WeeklyHours
from .slots import available_slots, is_available

BOOKING_RULES = {"NOTIFY_EMAIL": "cj@example.com", "MIN_NOTICE_HOURS": 12, "HORIZON_DAYS": 60, "SLOT_STEP_MINUTES": 30}


def next_monday():
    """A Monday at least 3 days away, so the minimum-notice rule never interferes."""
    d = timezone.localdate() + timedelta(days=3)
    return d + timedelta(days=(7 - d.weekday()) % 7)


def at(day, hour, minute=0):
    return datetime.combine(day, time(hour, minute), tzinfo=timezone.get_current_timezone())


class StartingDataTests(TestCase):
    """Migration 0003 fills an empty database with the website's offers and placeholder hours."""

    def test_private_training_bookable_online_coaching_off(self):
        active = list(SessionType.objects.filter(is_active=True).values_list("slug", flat=True))
        self.assertEqual(active, ["private-training"])
        self.assertTrue(SessionType.objects.get(slug="online-coaching").is_online)

    def test_ten_hours_every_day(self):
        hours = WeeklyHours.objects.order_by("weekday")
        self.assertEqual([h.weekday for h in hours], list(range(7)))
        self.assertTrue(all((h.start_time, h.end_time) == (time(8), time(18)) for h in hours))


@override_settings(BOOKING=BOOKING_RULES)
class BookingTestCase(TestCase):
    def setUp(self):
        # Start from empty tables (migration 0003 adds starting data to every new database).
        WeeklyHours.objects.all().delete()
        SessionType.objects.all().delete()
        self.st = SessionType.objects.create(name="Private", slug="private-60", duration_minutes=60, buffer_minutes=30)
        self.day = next_monday()
        WeeklyHours.objects.create(weekday=0, start_time=time(9), end_time=time(12))  # Mondays 9–12

    def book(self, start, **kw):
        return Booking.objects.create(
            session_type=self.st, start=start, name="Ana", email="ana@example.com", consent_at=timezone.now(), **kw
        )

    def slots(self, st=None):
        return available_slots(st or self.st, self.day, 1)[self.day]


class SlotTests(BookingTestCase):
    def test_slots_fill_weekly_hours_on_the_step_grid(self):
        # 60 min sessions must end by 12:00 → 9:00, 9:30, 10:00, 10:30, 11:00
        self.assertEqual(self.slots(), [at(self.day, h, m) for h, m in [(9, 0), (9, 30), (10, 0), (10, 30), (11, 0)]])

    def test_no_slots_on_days_without_hours(self):
        tuesday = self.day + timedelta(days=1)
        self.assertEqual(available_slots(self.st, tuesday, 1)[tuesday], [])

    def test_booking_blocks_its_session_and_buffer(self):
        self.book(at(self.day, 9))  # 9:00–10:00, buffer until 10:30
        self.assertEqual(self.slots(), [at(self.day, 10, 30), at(self.day, 11)])

    def test_new_session_buffer_cannot_run_into_a_later_booking(self):
        self.book(at(self.day, 11))  # 11:00–12:00
        # A 10:00 start would be blocked until 11:30, overlapping 11:00 → not offered.
        self.assertEqual(self.slots(), [at(self.day, 9), at(self.day, 9, 30)])

    def test_cancelled_booking_frees_the_slot(self):
        self.book(at(self.day, 9), status=Booking.Status.CANCELLED)
        self.assertIn(at(self.day, 9), self.slots())

    def test_time_off_blocks_slots(self):
        TimeOff.objects.create(start=at(self.day, 10), end=at(self.day, 10, 30), note="Dentist")
        self.assertEqual(self.slots(), [at(self.day, 9), at(self.day, 10, 30), at(self.day, 11)])

    def test_minimum_notice(self):
        now = at(self.day, 0)  # 12 h notice → nothing before 12:00 that day
        self.assertEqual(available_slots(self.st, self.day, 1, now=now)[self.day], [])

    def test_is_available_only_for_offered_slots(self):
        self.assertTrue(is_available(self.st, at(self.day, 9, 30)))
        self.assertFalse(is_available(self.st, at(self.day, 9, 15)))  # off the grid
        self.assertFalse(is_available(self.st, at(self.day, 11, 30)))  # would end after 12:00


class DatabaseConstraintTests(BookingTestCase):
    def test_database_refuses_overlapping_confirmed_bookings(self):
        self.book(at(self.day, 9))
        with self.assertRaises(IntegrityError), transaction.atomic():
            self.book(at(self.day, 10))  # inside the first booking's buffer (until 10:30)

    def test_back_to_back_after_buffer_is_fine(self):
        self.book(at(self.day, 9))
        self.book(at(self.day, 10, 30))
        self.assertEqual(Booking.objects.count(), 2)

    def test_cancelled_bookings_do_not_block(self):
        self.book(at(self.day, 9), status=Booking.Status.CANCELLED)
        self.book(at(self.day, 9))
        self.assertEqual(Booking.objects.count(), 2)


class ApiTests(BookingTestCase):
    def post(self, **overrides):
        body = {
            "session_type": "private-60",
            "start": at(self.day, 9).isoformat(),
            "name": "Ana",
            "email": "ana@example.com",
            "location": "gym",
            "consent": True,
            **overrides,
        }
        with self.captureOnCommitCallbacks(execute=True):
            return self.client.post("/api/bookings/", json.dumps(body), content_type="application/json")

    def test_session_types(self):
        res = self.client.get("/api/session-types/")
        self.assertEqual([s["slug"] for s in res.json()["session_types"]], ["private-60"])

    def test_slots_endpoint(self):
        res = self.client.get("/api/slots/", {"type": "private-60", "from": self.day.isoformat(), "days": 1})
        self.assertEqual(res.status_code, 200)
        self.assertEqual(len(res.json()["days"][0]["slots"]), 5)

    def test_slots_unknown_type(self):
        self.assertEqual(self.client.get("/api/slots/", {"type": "nope"}).status_code, 404)

    def test_booking_is_created_and_emails_sent(self):
        res = self.post()
        self.assertEqual(res.status_code, 201, res.content)
        b = Booking.objects.get()
        self.assertEqual((b.start, b.end, b.status), (at(self.day, 9), at(self.day, 10), "confirmed"))
        self.assertEqual(sorted(m.to[0] for m in mail.outbox), ["ana@example.com", "cj@example.com"])

    def test_replies_go_to_the_other_side(self):
        self.post()
        by_to = {m.to[0]: m for m in mail.outbox}
        self.assertEqual(by_to["ana@example.com"].reply_to, ["cj@example.com"])
        self.assertEqual(by_to["cj@example.com"].reply_to, ["ana@example.com"])

    def test_same_slot_twice_is_rejected(self):
        self.assertEqual(self.post().status_code, 201)
        res = self.post(email="ben@example.com", name="Ben")
        self.assertEqual(res.status_code, 409)
        self.assertEqual(Booking.objects.count(), 1)

    def test_time_outside_offered_slots_is_rejected(self):
        self.assertEqual(self.post(start=at(self.day, 9, 15).isoformat()).status_code, 409)

    def test_consent_required(self):
        res = self.post(consent=False)
        self.assertEqual(res.status_code, 400)
        self.assertIn("consent", res.json()["fields"])

    def test_villa_needs_address(self):
        res = self.post(location="villa")
        self.assertEqual(res.status_code, 400)
        self.assertIn("address", res.json()["fields"])

    def test_honeypot_blocks_bots(self):
        self.assertEqual(self.post(website="spam").status_code, 400)
        self.assertEqual(Booking.objects.count(), 0)

    def test_naive_datetime_rejected(self):
        self.assertEqual(self.post(start=f"{self.day}T09:00:00").status_code, 400)

    def test_online_session_forces_online_location(self):
        SessionType.objects.create(name="Online", slug="online-45", duration_minutes=45, buffer_minutes=0, is_online=True)
        res = self.post(session_type="online-45", location="villa")  # no address needed
        self.assertEqual(res.status_code, 201, res.content)
        self.assertEqual(Booking.objects.get().location, "online")

    def test_in_person_session_cannot_pick_online(self):
        self.assertEqual(self.post(location="online").status_code, 400)

    def test_referral_code_uppercased(self):
        self.post(ref="hotelmar")
        self.assertEqual(Booking.objects.get().ref_code, "HOTELMAR")


class ResendBackendTests(TestCase):
    """The Resend backend posts the right JSON and never lets a failure break a booking."""

    def send(self, **settings_overrides):
        from unittest import mock

        from django.core.mail import EmailMessage

        captured = {}

        class FakeResponse:
            def read(self):
                return b'{"id": "x"}'

            def __enter__(self):
                return self

            def __exit__(self, *a):
                return False

        def fake_urlopen(request, timeout):
            captured["url"] = request.full_url
            captured["auth"] = request.get_header("Authorization")
            captured["body"] = json.loads(request.data)
            return FakeResponse()

        with self.settings(EMAIL_BACKEND="bookings.email_backends.ResendEmailBackend", RESEND_API_KEY="re_test",
                           DEFAULT_FROM_EMAIL="CJ <bookings@example.com>", **settings_overrides), \
                mock.patch("bookings.email_backends.urllib.request.urlopen", fake_urlopen):
            n = EmailMessage("Hi", "Body", None, ["ana@example.com"], reply_to=["cj@example.com"]).send()
        return n, captured

    def test_posts_json_to_resend(self):
        n, c = self.send()
        self.assertEqual(n, 1)
        self.assertEqual(c["url"], "https://api.resend.com/emails")
        self.assertEqual(c["auth"], "Bearer re_test")
        self.assertEqual(c["body"], {
            "from": "CJ <bookings@example.com>", "to": ["ana@example.com"], "subject": "Hi", "text": "Body",
            "reply_to": ["cj@example.com"],
        })

    def test_missing_key_raises(self):
        from django.core.mail import EmailMessage

        with self.settings(EMAIL_BACKEND="bookings.email_backends.ResendEmailBackend", RESEND_API_KEY=""):
            with self.assertRaises(RuntimeError):
                EmailMessage("Hi", "Body", "a@example.com", ["b@example.com"]).send()
