import json
from datetime import datetime, time, timedelta

from django.core import mail
from django.db import IntegrityError, transaction
from django.test import TestCase, override_settings
from django.utils import timezone

from .models import Booking, BookingRules, SessionType, TimeOff, WeeklyHours
from .slots import available_slots, is_available

BOOKING_RULES = {
    "NOTIFY_EMAIL": "cj@example.com",
    "MIN_NOTICE_HOURS": 12,
    "HORIZON_DAYS": 60,
    "SLOT_STEP_MINUTES": 30,
    "CHANGE_NOTICE_HOURS": 24,
}


def next_monday():
    """A Monday at least 3 days away, so minimum notice never interferes."""
    d = timezone.localdate() + timedelta(days=3)
    return d + timedelta(days=(7 - d.weekday()) % 7)


def at(day, hour, minute=0):
    return datetime.combine(
        day, time(hour, minute), tzinfo=timezone.get_current_timezone()
    )


class StartingDataTests(TestCase):
    """Migration 0003 fills an empty database.

    It adds the website's offers and placeholder hours.
    """

    def test_private_training_bookable_online_coaching_off(self):
        active = list(
            SessionType.objects.filter(is_active=True).values_list(
                "slug", flat=True
            )
        )
        self.assertEqual(active, ["private-training"])
        places = dict(SessionType.objects.values_list("slug", "place"))
        self.assertEqual(places["private-training"], "gym")
        self.assertEqual(places["online-coaching"], "online")

    def test_villa_hotel_placeholder_added_inactive(self):
        # Migration 0007: a villa/hotel type to fill in; online already exists
        away = SessionType.objects.get(place="away")
        self.assertEqual(
            (away.slug, away.is_active, away.buffer_minutes),
            ("private-villa-hotel", False, 45),
        )
        self.assertEqual(SessionType.objects.filter(place="online").count(), 1)

    def test_ten_hours_every_day(self):
        hours = WeeklyHours.objects.order_by("weekday")
        self.assertEqual([h.weekday for h in hours], list(range(7)))
        self.assertTrue(
            all(
                (h.start_time, h.end_time) == (time(8), time(18))
                for h in hours
            )
        )


@override_settings(BOOKING=BOOKING_RULES)
class BookingTestCase(TestCase):
    def setUp(self):
        # Start from empty tables (migration 0003 adds starting data to every
        # new database).
        WeeklyHours.objects.all().delete()
        SessionType.objects.all().delete()
        self.st = SessionType.objects.create(
            name="Private",
            slug="private-60",
            duration_minutes=60,
            buffer_minutes=30,
        )
        self.day = next_monday()
        WeeklyHours.objects.create(
            weekday=0, start_time=time(9), end_time=time(12)
        )  # Mondays 9–12

    def book(self, start, **kw):
        fields = {
            "name": "Ana",
            "email": "ana@example.com",
            "consent_at": timezone.now(),
            **kw,
        }
        return Booking.objects.create(
            session_type=self.st, start=start, **fields
        )

    def slots(self, st=None):
        return available_slots(st or self.st, self.day, 1)[self.day]


class SlotTests(BookingTestCase):
    def test_slots_fill_weekly_hours_on_the_step_grid(self):
        # 60 min sessions must end by 12:00 → 9:00, 9:30, 10:00, 10:30, 11:00
        self.assertEqual(
            self.slots(),
            [
                at(self.day, h, m)
                for h, m in [(9, 0), (9, 30), (10, 0), (10, 30), (11, 0)]
            ],
        )

    def test_no_slots_on_days_without_hours(self):
        tuesday = self.day + timedelta(days=1)
        self.assertEqual(available_slots(self.st, tuesday, 1)[tuesday], [])

    def test_booking_blocks_its_session_and_buffer(self):
        self.book(at(self.day, 9))  # 9:00–10:00, buffer until 10:30
        self.assertEqual(
            self.slots(), [at(self.day, 10, 30), at(self.day, 11)]
        )

    def test_new_session_buffer_cannot_run_into_a_later_booking(self):
        self.book(at(self.day, 11))  # 11:00–12:00
        # A 10:00 start would be blocked until 11:30, overlapping 11:00 → not
        # offered.
        self.assertEqual(self.slots(), [at(self.day, 9), at(self.day, 9, 30)])

    def test_cancelled_booking_frees_the_slot(self):
        self.book(at(self.day, 9), status=Booking.Status.CANCELLED)
        self.assertIn(at(self.day, 9), self.slots())

    def test_time_off_blocks_slots(self):
        TimeOff.objects.create(
            start=at(self.day, 10), end=at(self.day, 10, 30), note="Dentist"
        )
        self.assertEqual(
            self.slots(),
            [at(self.day, 9), at(self.day, 10, 30), at(self.day, 11)],
        )

    def test_minimum_notice(self):
        now = at(self.day, 0)  # 12 h notice → nothing before 12:00 that day
        self.assertEqual(
            available_slots(self.st, self.day, 1, now=now)[self.day], []
        )

    def test_is_available_only_for_offered_slots(self):
        self.assertTrue(is_available(self.st, at(self.day, 9, 30)))
        self.assertFalse(
            is_available(self.st, at(self.day, 9, 15))
        )  # off the grid
        self.assertFalse(
            is_available(self.st, at(self.day, 11, 30))
        )  # would end after 12:00


class DatabaseConstraintTests(BookingTestCase):
    def test_database_refuses_overlapping_confirmed_bookings(self):
        self.book(at(self.day, 9))
        with self.assertRaises(IntegrityError), transaction.atomic():
            self.book(
                at(self.day, 10)
            )  # inside the first booking's buffer (until 10:30)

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
            return self.client.post(
                "/api/bookings/",
                json.dumps(body),
                content_type="application/json",
            )

    def test_session_types(self):
        res = self.client.get("/api/session-types/")
        self.assertEqual(
            [s["slug"] for s in res.json()["session_types"]], ["private-60"]
        )

    def test_slots_endpoint(self):
        res = self.client.get(
            "/api/slots/",
            {"type": "private-60", "from": self.day.isoformat(), "days": 1},
        )
        self.assertEqual(res.status_code, 200)
        self.assertEqual(len(res.json()["days"][0]["slots"]), 5)

    def test_slots_unknown_type(self):
        self.assertEqual(
            self.client.get("/api/slots/", {"type": "nope"}).status_code, 404
        )

    def test_booking_is_created_and_emails_sent(self):
        res = self.post()
        self.assertEqual(res.status_code, 201, res.content)
        b = Booking.objects.get()
        self.assertEqual(
            (b.start, b.end, b.status),
            (at(self.day, 9), at(self.day, 10), "confirmed"),
        )
        self.assertEqual(
            sorted(m.to[0] for m in mail.outbox),
            ["ana@example.com", "cj@example.com"],
        )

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
        self.assertEqual(
            self.post(start=at(self.day, 9, 15).isoformat()).status_code, 409
        )

    def test_consent_required(self):
        res = self.post(consent=False)
        self.assertEqual(res.status_code, 400)
        self.assertIn("consent", res.json()["fields"])

    def away_type(self):
        return SessionType.objects.create(
            name="Villa",
            slug="private-away",
            place="away",
            duration_minutes=60,
            buffer_minutes=45,
        )

    def test_gym_session_is_always_at_the_gym(self):
        res = self.post(location="villa", address="Villa Sol")
        self.assertEqual(res.status_code, 201, res.content)
        b = Booking.objects.get()
        self.assertEqual((b.location, b.address), ("gym", ""))

    def test_villa_hotel_session_needs_villa_or_hotel_and_address(self):
        self.away_type()
        for location in ("gym", "online"):
            res = self.post(session_type="private-away", location=location)
            self.assertIn("location", res.json()["fields"])
        res = self.post(session_type="private-away", location="villa")
        self.assertIn("address", res.json()["fields"])
        res = self.post(
            session_type="private-away", location="hotel", address="Hotel Mar"
        )
        self.assertEqual(res.status_code, 201, res.content)
        b = Booking.objects.get()
        self.assertEqual((b.location, b.address), ("hotel", "Hotel Mar"))

    def test_villa_hotel_buffer_blocks_travel_time(self):
        self.away_type()
        res = self.post(
            session_type="private-away", location="villa", address="Villa Sol"
        )
        self.assertEqual(res.status_code, 201, res.content)
        # 9:00–10:00 + 45 min travel: the gym slots at 10:00 and 10:30 are gone
        self.assertEqual(self.slots(), [at(self.day, 11)])

    def test_session_types_api_reports_place(self):
        self.away_type()
        types = self.client.get("/api/session-types/").json()["session_types"]
        self.assertEqual(
            {t["slug"]: t["place"] for t in types},
            {"private-60": "gym", "private-away": "away"},
        )

    def test_honeypot_blocks_bots(self):
        self.assertEqual(self.post(website="spam").status_code, 400)
        self.assertEqual(Booking.objects.count(), 0)

    def test_naive_datetime_rejected(self):
        self.assertEqual(
            self.post(start=f"{self.day}T09:00:00").status_code, 400
        )

    def test_online_session_forces_online_location(self):
        SessionType.objects.create(
            name="Online",
            slug="online-45",
            duration_minutes=45,
            buffer_minutes=0,
            place="online",
        )
        res = self.post(
            session_type="online-45", location="villa"
        )  # no address needed
        self.assertEqual(res.status_code, 201, res.content)
        self.assertEqual(Booking.objects.get().location, "online")

    def test_referral_code_uppercased(self):
        self.post(ref="hotelmar")
        self.assertEqual(Booking.objects.get().ref_code, "HOTELMAR")


class ResendBackendTests(TestCase):
    """The Resend backend posts the right JSON.

    A failure never breaks a booking.
    """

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

        with self.settings(
            EMAIL_BACKEND="bookings.email_backends.ResendEmailBackend",
            RESEND_API_KEY="re_test",
            DEFAULT_FROM_EMAIL="CJ <bookings@example.com>",
            **settings_overrides,
        ), mock.patch(
            "bookings.email_backends.urllib.request.urlopen", fake_urlopen
        ):
            n = EmailMessage(
                "Hi",
                "Body",
                None,
                ["ana@example.com"],
                reply_to=["cj@example.com"],
            ).send()
        return n, captured

    def test_posts_json_to_resend(self):
        n, c = self.send()
        self.assertEqual(n, 1)
        self.assertEqual(c["url"], "https://api.resend.com/emails")
        self.assertEqual(c["auth"], "Bearer re_test")
        self.assertEqual(
            c["body"],
            {
                "from": "CJ <bookings@example.com>",
                "to": ["ana@example.com"],
                "subject": "Hi",
                "text": "Body",
                "reply_to": ["cj@example.com"],
            },
        )

    def test_html_version_is_sent_too(self):
        from unittest import mock

        from django.core.mail import EmailMultiAlternatives

        sent = {}

        class Ok:
            def read(self):
                return b"{}"

            def __enter__(self):
                return self

            def __exit__(self, *a):
                return False

        def fake(request, timeout):
            sent.update(json.loads(request.data))
            return Ok()

        with self.settings(
            EMAIL_BACKEND="bookings.email_backends.ResendEmailBackend",
            RESEND_API_KEY="re_test",
        ), mock.patch("bookings.email_backends.urllib.request.urlopen", fake):
            m = EmailMultiAlternatives("Hi", "Plain", "a@x.com", ["b@x.com"])
            m.attach_alternative("<p>Designed</p>", "text/html")
            m.send()
        self.assertEqual(
            (sent["text"], sent["html"]), ("Plain", "<p>Designed</p>")
        )

    def test_missing_key_raises(self):
        from django.core.mail import EmailMessage

        with self.settings(
            EMAIL_BACKEND="bookings.email_backends.ResendEmailBackend",
            RESEND_API_KEY="",
        ):
            with self.assertRaises(RuntimeError):
                EmailMessage(
                    "Hi", "Body", "a@example.com", ["b@example.com"]
                ).send()


@override_settings(
    BOOKING={**BOOKING_RULES, "CHANGE_NOTICE_HOURS": 24},
    SITE_URL="https://cj.example",
)
class ManageTests(BookingTestCase):
    def setUp(self):
        super().setUp()
        self.b = self.book(at(self.day, 9), email="ana@example.com")

    def post_json(self, url, body=None):
        with self.captureOnCommitCallbacks(execute=True):
            return self.client.post(
                url, json.dumps(body or {}), content_type="application/json"
            )

    def test_detail(self):
        res = self.client.get(f"/api/bookings/{self.b.token}/")
        self.assertEqual(res.status_code, 200)
        data = res.json()["booking"]
        self.assertEqual(
            (data["status"], data["can_change"]), ("confirmed", True)
        )

    def test_unknown_token(self):
        self.assertEqual(
            self.client.get(
                "/api/bookings/00000000-0000-0000-0000-000000000000/"
            ).status_code,
            404,
        )

    def test_confirmation_email_has_manage_link(self):
        from .emails import send_booking_emails

        send_booking_emails(self.b)
        self.assertIn(
            f"https://cj.example/b/{self.b.short_code}",
            mail.outbox[0].body,
        )

    def test_cancel_frees_slot_and_emails_both(self):
        res = self.post_json(f"/api/bookings/{self.b.token}/cancel/")
        self.assertEqual(res.status_code, 200)
        self.b.refresh_from_db()
        self.assertEqual(self.b.status, "cancelled")
        self.assertIsNotNone(self.b.cancelled_at)
        self.assertIn(at(self.day, 9), self.slots())
        self.assertEqual(
            sorted(m.to[0] for m in mail.outbox),
            ["ana@example.com", "cj@example.com"],
        )

    def test_cancel_twice_is_harmless(self):
        self.post_json(f"/api/bookings/{self.b.token}/cancel/")
        mail.outbox.clear()
        self.assertEqual(
            self.post_json(
                f"/api/bookings/{self.b.token}/cancel/"
            ).status_code,
            200,
        )
        self.assertEqual(mail.outbox, [])

    def test_too_late_to_change(self):
        soon = self.book(
            timezone.now() + timedelta(hours=5)
        )  # inside the 24 h window
        self.assertFalse(soon.can_change())
        self.assertEqual(
            self.post_json(f"/api/bookings/{soon.token}/cancel/").status_code,
            409,
        )
        self.assertEqual(
            self.post_json(
                f"/api/bookings/{soon.token}/reschedule/",
                {"start": (soon.start + timedelta(days=1)).isoformat()},
            ).status_code,
            409,
        )

    def test_reschedule_moves_and_emails(self):
        res = self.post_json(
            f"/api/bookings/{self.b.token}/reschedule/",
            {"start": at(self.day, 11).isoformat()},
        )
        self.assertEqual(res.status_code, 200, res.content)
        self.b.refresh_from_db()
        self.assertEqual(
            (self.b.start, self.b.end), (at(self.day, 11), at(self.day, 12))
        )
        self.assertIn(at(self.day, 9), self.slots())  # old slot is free again
        self.assertTrue(any("moved" in m.subject.lower() for m in mail.outbox))

    def test_reschedule_into_own_buffer_is_allowed(self):
        # 9:30 overlaps the booking's own current time; it must not block
        # itself.
        res = self.post_json(
            f"/api/bookings/{self.b.token}/reschedule/",
            {"start": at(self.day, 9, 30).isoformat()},
        )
        self.assertEqual(res.status_code, 200, res.content)

    def test_reschedule_onto_someone_else_is_refused(self):
        self.book(at(self.day, 11), email="ben@example.com")
        res = self.post_json(
            f"/api/bookings/{self.b.token}/reschedule/",
            {"start": at(self.day, 11).isoformat()},
        )
        self.assertEqual(res.status_code, 409)

    def test_reschedule_off_grid_refused(self):
        res = self.post_json(
            f"/api/bookings/{self.b.token}/reschedule/",
            {"start": at(self.day, 10, 15).isoformat()},
        )
        self.assertEqual(res.status_code, 409)

    def test_admin_cancel_action_emails_client(self):
        from django.contrib.auth.models import User

        User.objects.create_superuser(
            "cj", "cj@example.com", "pw-for-tests-only"
        )
        self.client.login(username="cj", password="pw-for-tests-only")
        with self.captureOnCommitCallbacks(execute=True):
            self.client.post(
                "/admin/bookings/booking/",
                {"action": "cancel_bookings", "_selected_action": [self.b.pk]},
            )
        self.b.refresh_from_db()
        self.assertEqual(self.b.status, "cancelled")
        client_mail = [m for m in mail.outbox if m.to == ["ana@example.com"]]
        self.assertEqual(len(client_mail), 1)
        self.assertIn("CJ has had to cancel", client_mail[0].body)


@override_settings(BOOKING=BOOKING_RULES)
class SlotsIgnoreTests(BookingTestCase):
    def test_slots_can_leave_out_a_booking(self):
        b = self.book(at(self.day, 9))
        params = {
            "type": "private-60",
            "from": self.day.isoformat(),
            "days": 1,
        }
        normal = self.client.get("/api/slots/", params).json()["days"][0][
            "slots"
        ]
        moving = self.client.get(
            "/api/slots/", {**params, "booking": str(b.token)}
        ).json()["days"][0]["slots"]
        self.assertEqual(len(normal), 2)  # 10:30, 11:00
        self.assertEqual(len(moving), 5)  # all of 9:00–11:00 again
        bad = self.client.get(
            "/api/slots/", {**params, "booking": "not-a-uuid"}
        )
        self.assertEqual(bad.status_code, 200)


@override_settings(BOOKING=BOOKING_RULES)
class BookingRulesTests(BookingTestCase):
    def test_starts_from_settings(self):
        r = BookingRules.load()
        self.assertEqual(
            (
                r.min_notice_hours,
                r.horizon_days,
                r.slot_step_minutes,
                r.change_notice_hours,
            ),
            (12, 60, 30, 24),
        )

    def test_admin_changes_apply_straight_away(self):
        r = BookingRules.load()
        r.slot_step_minutes = 60
        r.change_notice_hours = 48
        r.save()
        self.assertEqual(
            self.slots(), [at(self.day, 9), at(self.day, 10), at(self.day, 11)]
        )  # hourly now
        b = self.book(at(self.day, 9))
        self.assertEqual(
            b.change_deadline, at(self.day, 9) - timedelta(hours=48)
        )

    def test_only_ever_one_row(self):
        BookingRules.load()
        BookingRules(
            min_notice_hours=1,
            horizon_days=1,
            slot_step_minutes=15,
            change_notice_hours=1,
        ).save()
        self.assertEqual(BookingRules.objects.count(), 1)
        self.assertEqual(BookingRules.load().slot_step_minutes, 15)

    def test_admin_page(self):
        from django.contrib.auth.models import User

        User.objects.create_superuser(
            "cj", "cj@example.com", "pw-for-tests-only"
        )
        self.client.login(username="cj", password="pw-for-tests-only")
        res = self.client.get("/admin/bookings/bookingrules/")
        self.assertRedirects(res, "/admin/bookings/bookingrules/1/change/")
        self.assertEqual(
            self.client.get("/admin/bookings/bookingrules/add/").status_code,
            403,
        )
        res = self.client.post(
            "/admin/bookings/bookingrules/1/change/",
            {
                "min_notice_hours": 6,
                "horizon_days": 30,
                "slot_step_minutes": 2,
                "change_notice_hours": 12,
            },
        )
        self.assertContains(
            res, "Ensure this value is greater than or equal to 5"
        )  # validation shown, not saved
        self.assertEqual(BookingRules.load().slot_step_minutes, 30)


@override_settings(BOOKING=BOOKING_RULES, SITE_URL="https://cj.example")
class ReminderTests(BookingTestCase):
    """Reminders go out once, 24 h before the 24 h change deadline.

    That's 48 h before the session, and only if booked before then.
    """

    def setUp(self):
        super().setUp()
        self.start = at(self.day, 10)
        self.b = self.book(self.start)
        self.b.start_set_at = timezone.now() - timedelta(
            days=1
        )  # booked well ahead
        self.b.save()

    def run_at(self, when):
        from .reminders import send_due_reminders

        mail.outbox.clear()
        return send_due_reminders(now=when)

    def test_sent_once_inside_the_window(self):
        self.assertEqual(
            self.run_at(self.start - timedelta(hours=49)), 0
        )  # too early
        self.assertEqual(self.run_at(self.start - timedelta(hours=47)), 1)
        self.assertEqual(mail.outbox[0].to, ["ana@example.com"])
        self.assertIn("Reminder", mail.outbox[0].subject)
        deadline = timezone.localtime(self.start - timedelta(hours=24))
        self.assertIn(
            f"move or cancel by {deadline:%A %-d %B, %H:%M}",
            mail.outbox[0].body,
        )
        self.assertIn("/b/", mail.outbox[0].body)
        self.assertEqual(
            self.run_at(self.start - timedelta(hours=46)), 0
        )  # never twice

    def test_window_follows_the_rules(self):
        rules = BookingRules.load()
        rules.change_notice_hours, rules.reminder_hours_before_deadline = (
            12,
            6,
        )  # reminder 18 h before
        rules.save()
        self.assertEqual(self.run_at(self.start - timedelta(hours=19)), 0)
        self.assertEqual(self.run_at(self.start - timedelta(hours=17)), 1)

    def test_late_reminder_makes_no_false_promise(self):
        self.run_at(
            self.start - timedelta(hours=20)
        )  # server was down: already past the 24 h deadline
        self.assertNotIn("/b/", mail.outbox[0].body)
        self.assertIn("reply to this email", mail.outbox[0].body)

    def test_confirmation_after_deadline_says_so(self):
        from .emails import send_booking_emails

        late = self.book(
            timezone.now() + timedelta(hours=13), email="late@example.com"
        )
        mail.outbox.clear()
        send_booking_emails(late)
        body = next(
            m.body for m in mail.outbox if m.to == ["late@example.com"]
        )
        self.assertIn("too close to the session to change it online", body)
        self.assertNotIn("/b/", body)

    def test_late_booking_gets_no_reminder(self):
        self.b.start_set_at = self.start - timedelta(
            hours=40
        )  # booked after the 48 h reminder point
        self.b.save()
        self.assertEqual(self.run_at(self.start - timedelta(hours=30)), 0)

    def test_cancelled_and_past_skipped(self):
        self.assertEqual(
            self.run_at(self.start + timedelta(minutes=1)), 0
        )  # already started
        self.b.status = Booking.Status.CANCELLED
        self.b.save()
        self.assertEqual(self.run_at(self.start - timedelta(hours=2)), 0)

    def test_reminders_off(self):
        rules = BookingRules.load()
        rules.reminder_hours_before_deadline = 0
        rules.save()
        self.assertEqual(self.run_at(self.start - timedelta(hours=2)), 0)

    def test_moving_rearms_the_reminder(self):
        self.b.reminder_sent_at = self.start - timedelta(hours=47)
        self.b.save()
        with self.captureOnCommitCallbacks(execute=True):
            res = self.client.post(
                f"/api/bookings/{self.b.token}/reschedule/",
                json.dumps({"start": at(self.day, 11).isoformat()}),
                content_type="application/json",
            )
        self.assertEqual(res.status_code, 200, res.content)
        self.b.refresh_from_db()
        self.assertIsNone(self.b.reminder_sent_at)
        self.assertGreater(
            self.b.start_set_at, timezone.now() - timedelta(minutes=1)
        )


@override_settings(BOOKING={**BOOKING_RULES, "RETENTION_DAYS": 730})
class PrivacyTests(BookingTestCase):
    def test_rules_endpoint_matches_admin(self):
        rules = BookingRules.load()
        rules.change_notice_hours = 36
        rules.save()
        data = self.client.get("/api/booking-rules/").json()
        self.assertEqual(data["change_notice_hours"], 36)
        self.assertEqual(data["retention_days"], 730)

    def test_bookings_deleted_after_retention(self):
        from .retention import purge_old_bookings

        old = self.book(at(self.day, 9))
        keep = self.book(at(self.day, 11))
        now = old.end + timedelta(days=730, minutes=1)
        self.assertEqual(
            purge_old_bookings(now=keep.end + timedelta(days=1)), 0
        )
        self.assertEqual(purge_old_bookings(now=now), 1)
        self.assertFalse(Booking.objects.filter(pk=old.pk).exists())
        self.assertTrue(Booking.objects.filter(pk=keep.pk).exists())

    @override_settings(SITE_URL="https://cj.example")
    def test_client_emails_link_the_policy(self):
        from .emails import send_booking_emails

        send_booking_emails(self.book(at(self.day, 9)))
        client = next(m for m in mail.outbox if m.to == ["ana@example.com"])
        self.assertIn("https://cj.example/booking-policy.html", client.body)


@override_settings(BOOKING=BOOKING_RULES, SITE_URL="https://cj.example")
class ManageKeyTests(BookingTestCase):
    """Manage links use a short code; old UUID links keep working."""

    def setUp(self):
        super().setUp()
        self.a = self.book(at(self.day, 9), email="a@example.com")
        self.b = self.book(at(self.day, 11), email="b@example.com")

    def post(self, url, body=None):
        with self.captureOnCommitCallbacks(execute=True):
            return self.client.post(
                url, json.dumps(body or {}), content_type="application/json"
            )

    def test_short_code_link(self):
        self.assertRegex(self.b.short_code, r"^[A-Za-z0-9]{10}$")
        self.assertEqual(
            self.b.manage_url, f"https://cj.example/b/{self.b.short_code}"
        )
        res = self.client.get(f"/api/bookings/{self.b.short_code}/")
        self.assertEqual(res.json()["booking"]["name"], "Ana")
        self.assertEqual(res.json()["booking"]["start"][11:16], "11:00")

    def test_old_uuid_links_still_work(self):
        res = self.client.get(f"/api/bookings/{self.b.token}/")
        self.assertEqual(res.json()["booking"]["start"][11:16], "11:00")

    def test_cancel_only_touches_that_booking(self):
        self.post(f"/api/bookings/{self.b.short_code}/cancel/")
        self.a.refresh_from_db()
        self.b.refresh_from_db()
        self.assertEqual(
            (self.a.status, self.b.status), ("confirmed", "cancelled")
        )

    def test_reschedule_only_touches_that_booking(self):
        res = self.post(
            f"/api/bookings/{self.b.token}/reschedule/",
            {"start": at(self.day, 10, 30).isoformat()},
        )
        self.assertEqual(res.status_code, 200, res.content)
        self.a.refresh_from_db()
        self.b.refresh_from_db()
        self.assertEqual(self.a.start, at(self.day, 9))
        self.assertEqual(self.b.start, at(self.day, 10, 30))

    def test_unknown_or_odd_keys(self):
        for key in ["nope", "0" * 10, "x" * 300]:
            self.assertEqual(
                self.client.get(f"/api/bookings/{key}/").status_code, 404
            )
            self.assertEqual(
                self.post(f"/api/bookings/{key}/cancel/").status_code, 404
            )
        self.assertEqual(Booking.objects.filter(status="confirmed").count(), 2)


@override_settings(BOOKING=BOOKING_RULES, SITE_URL="https://cj.example")
class DesignedEmailTests(BookingTestCase):
    """Client emails have a designed HTML version with a button."""

    def html_of(self, message):
        return next(c for c, t in message.alternatives if t == "text/html")

    def test_confirmation_has_button_and_details(self):
        from .emails import send_booking_emails

        b = self.book(at(self.day, 9))
        send_booking_emails(b)
        client = next(m for m in mail.outbox if m.to == ["ana@example.com"])
        html = self.html_of(client)
        self.assertIn(f'href="https://cj.example/b/{b.short_code}"', html)
        self.assertIn("Manage booking", html)
        self.assertIn("You&#x27;re booked", html)  # escaped by the template
        self.assertIn("09:00–10:00", html)
        self.assertIn("booking-policy.html", html)
        # Plain-text version carries the same link for non-HTML email apps
        self.assertIn(
            f"Manage booking: https://cj.example/b/{b.short_code}", client.body
        )

    def test_cj_alert_stays_plain_text(self):
        from .emails import send_booking_emails

        send_booking_emails(self.book(at(self.day, 9)))
        alert = next(m for m in mail.outbox if m.to == ["cj@example.com"])
        self.assertEqual(alert.alternatives, [])

    def test_names_are_escaped(self):
        from .emails import send_booking_emails

        b = self.book(at(self.day, 9), name="<b>Eve</b>")
        send_booking_emails(b)
        client = next(m for m in mail.outbox if m.to == ["ana@example.com"])
        self.assertNotIn("<b>Eve</b>", self.html_of(client))

    def test_emails_show_the_session_description(self):
        from .emails import send_booking_emails

        booking = self.book(at(self.day, 10))
        st = booking.session_type
        for description, shown, hidden in (
            ("Test Gym,\n1 Test Street", "Test Gym, 1 Test Street", "exact"),
            ("", "exact meeting point", "Details:"),
        ):
            st.description = description
            mail.outbox.clear()
            send_booking_emails(booking)
            message = next(
                m for m in mail.outbox if m.to == ["ana@example.com"]
            )
            html = message.alternatives[0][0]
            self.assertIn(shown, message.body)
            self.assertIn(shown, html)
            self.assertNotIn(hidden, message.body)
