from datetime import timedelta

from django import forms
from django.contrib import admin
from django.utils import timezone

from .models import Booking, SessionType, TimeOff, WeeklyHours


@admin.register(SessionType)
class SessionTypeAdmin(admin.ModelAdmin):
    list_display = ["name", "duration_minutes", "buffer_minutes", "price", "is_online", "is_active", "order"]
    list_editable = ["is_active", "order"]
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
        st, start, status = data.get("session_type"), data.get("start"), data.get("status")
        if st and start and status == Booking.Status.CONFIRMED:
            blocked_until = start + timedelta(minutes=st.duration_minutes + st.buffer_minutes)
            clash = (
                Booking.objects.filter(status=Booking.Status.CONFIRMED, start__lt=blocked_until, blocked_until__gt=start)
                .exclude(pk=self.instance.pk)
                .first()
            )
            if clash:
                when = timezone.localtime(clash.start)
                raise forms.ValidationError(
                    f"Overlaps {clash.name}'s booking on {when:%a %-d %b at %H:%M} (including the buffer after it)."
                )
        return data


@admin.register(Booking)
class BookingAdmin(admin.ModelAdmin):
    form = BookingAdminForm
    list_display = ["start", "name", "session_type", "location", "status", "ref_code"]
    list_filter = ["status", "session_type", "location"]
    search_fields = ["name", "email", "contact", "ref_code"]
    date_hierarchy = "start"
    readonly_fields = ["end", "blocked_until", "token", "consent_at", "created_at", "cancelled_at"]
    actions = ["cancel_bookings"]
    fieldsets = [
        ("Session", {"fields": ["session_type", "start", "end", "blocked_until", "status"]}),
        ("Client", {"fields": ["name", "email", "contact", "location", "address", "notes", "ref_code"]}),
        ("Record", {"fields": ["consent_at", "created_at", "cancelled_at", "token"], "classes": ["collapse"]}),
    ]

    def save_model(self, request, obj, form, change):
        if obj.status == Booking.Status.CANCELLED and not obj.cancelled_at:
            obj.cancelled_at = timezone.now()
        if not obj.consent_at:
            obj.consent_at = timezone.now()  # added by CJ in the admin (e.g. a phone booking)
        super().save_model(request, obj, form, change)

    @admin.action(description="Cancel selected bookings")
    def cancel_bookings(self, request, queryset):
        n = queryset.filter(status=Booking.Status.CONFIRMED).update(
            status=Booking.Status.CANCELLED, cancelled_at=timezone.now()
        )
        self.message_user(request, f"Cancelled {n} booking(s). Clients are not emailed automatically yet.")
