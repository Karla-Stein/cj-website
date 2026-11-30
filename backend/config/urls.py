from django.contrib import admin
from django.http import JsonResponse
from django.urls import path

from bookings import api

admin.site.site_header = "CJ bookings"
admin.site.site_title = "CJ bookings"
admin.site.index_title = "Bookings, availability and time off"

urlpatterns = [
    path("admin/", admin.site.urls),
    path("api/booking-rules/", api.booking_rules),
    path("api/session-types/", api.session_types),
    path("api/slots/", api.slots),
    path("api/bookings/", api.create_booking),
    path("api/bookings/<uuid:token>/", api.booking_detail),
    path("api/bookings/<uuid:token>/cancel/", api.cancel_booking),
    path("api/bookings/<uuid:token>/reschedule/", api.reschedule_booking),
    path(
        "health/", lambda request: JsonResponse({"ok": True})
    ),  # for Railway's health check
]
