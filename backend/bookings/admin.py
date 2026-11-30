from datetime import timedelta

from django import forms
from django.contrib import admin
from django.db import transaction
from django.utils.html import format_html
from django.utils import timezone

from .emails import send_cancelled_emails
from .models import Booking, BookingRules, SessionType, TimeOff, WeeklyHours


@admin.register(BookingRules)
class BookingRulesAdmin(admin.ModelAdmin):
    """One page with the booking rules.

    The list view jumps straight to it; there's no adding or deleting.
    """

    fields = [
        "min_notice_hours",
        "horizon_days",
        "slot_step_minutes",
        "change_notice_hours",
        "reminder_hours_before_deadline",
    ]

    def has_add_permission(self, request):
        return False

    def has_delete_permission(self, request, obj=None):
        return False

    def changelist_view(self, request, extra_context=None):
        from django.shortcuts import redirect

        return redirect(
            "admin:bookings_bookingrules_change", BookingRules.load().pk
        )


@admin.register(SessionType)
class SessionTypeAdmin(admin.ModelAdmin):
    list_display = [
        "name",
        "duration_minutes",
        "buffer_minutes",
        "price",
        "place",
        "is_active",
        "order",
    ]
    list_editable = ["is_active", "order"]
    list_filter = ["place", "is_active"]
    prepopulated_fields = {"slug": ["name"]}


@admin.register(WeeklyHours)
class WeeklyHoursAdmin(admin.ModelAdmin):
    list_display = ["weekday", "start_time", "end_time"]
    list_editable = ["start_time", "end_time"]
    list_display_links = ["weekday"]


@admin.register(TimeOff)
class TimeOffAdmin(admin.ModelAdmin):
    list_display = ["start", "end", "note"]
    date_hierarchy = "start"


class BookingAdminForm(forms.ModelForm):
    class Meta:
        model = Booking
        fields = "__all__"

    def clean(self):
        data = super().clean()
        st, start, status = (
            data.get("session_type"),
            data.get("start"),
            data.get("status"),
        )
        if st and start and status == Booking.Status.CONFIRMED:
            blocked_until = start + timedelta(
                minutes=st.duration_minutes + st.buffer_minutes
            )
            clash = (
                Booking.objects.filter(
                    status=Booking.Status.CONFIRMED,
                    start__lt=blocked_until,
                    blocked_until__gt=start,
                )
                .exclude(pk=self.instance.pk)
                .first()
            )
            if clash:
                when = timezone.localtime(clash.start)
                raise forms.ValidationError(
                    f"Overlaps {clash.name}'s booking on "
                    f"{when:%a %-d %b at %H:%M} (including the buffer after "
                    "it)."
                )
        return data


@admin.register(Booking)
class BookingAdmin(admin.ModelAdmin):
    form = BookingAdminForm
    list_display = [
        "start",
        "name",
        "session_type",
        "location",
        "status",
        "ref_code",
    ]
    list_filter = ["status", "session_type", "location"]
    search_fields = ["name", "email", "contact", "ref_code"]
    date_hierarchy = "start"
    readonly_fields = [
        "end",
        "blocked_until",
        "manage_link",
        "token",
        "consent_at",
        "created_at",
        "cancelled_at",
        "reminder_sent_at",
    ]
    actions = ["cancel_bookings"]
    fieldsets = [
        (
            "Session",
            {
                "fields": [
                    "session_type",
                    "start",
                    "end",
                    "blocked_until",
                    "status",
                ]
            },
        ),
        (
            "Client",
            {
                "fields": [
                    "name",
                    "email",
                    "contact",
                    "location",
                    "address",
                    "notes",
                    "ref_code",
                    "manage_link",
                ]
            },
        ),
        (
            "Record",
            {
                "fields": [
                    "consent_at",
                    "created_at",
                    "reminder_sent_at",
                    "cancelled_at",
                    "token",
                ],
                "classes": ["collapse"],
            },
        ),
    ]

    @admin.display(description="Client's manage link")
    def manage_link(self, obj):
        if not obj.pk:
            return "-"
        return format_html(
            '<a href="{0}" target="_blank" rel="noopener">{0}</a>',
            obj.manage_url,
        )

    def save_model(self, request, obj, form, change):
        newly_cancelled = (
            change
            and obj.status == Booking.Status.CANCELLED
            and form.initial.get("status") == Booking.Status.CONFIRMED
        )
        if obj.status == Booking.Status.CANCELLED and not obj.cancelled_at:
            obj.cancelled_at = timezone.now()
        if not obj.consent_at:
            obj.consent_at = (
                timezone.now()
            )  # added by CJ in the admin (e.g. a phone booking)
        if change and "start" in form.changed_data:
            obj.start_set_at, obj.reminder_sent_at = (
                timezone.now(),
                None,
            )  # re-arm the reminder for the new time
        super().save_model(request, obj, form, change)
        if newly_cancelled:
            transaction.on_commit(
                lambda: send_cancelled_emails(obj, by_client=False)
            )
            self.message_user(
                request, f"{obj.name} has been emailed about the cancellation."
            )

    @admin.action(description="Cancel selected bookings (emails the clients)")
    def cancel_bookings(self, request, queryset):
        bookings = list(
            queryset.filter(status=Booking.Status.CONFIRMED).select_related(
                "session_type"
            )
        )
        now = timezone.now()
        for b in bookings:
            b.status, b.cancelled_at = Booking.Status.CANCELLED, now
            b.save()
            transaction.on_commit(
                lambda b=b: send_cancelled_emails(b, by_client=False)
            )
        self.message_user(
            request,
            f"Cancelled {len(bookings)} booking(s) and emailed the clients.",
        )
