"""Delete old bookings, as promised in the privacy notice.

Bookings are kept for BOOKING["RETENTION_DAYS"] (default 730 = 2 years) after
the session ends, then deleted. Called by manage.py reminder_loop every check,
and available by hand as manage.py purge_old_bookings.
"""

import logging
from datetime import timedelta

from django.conf import settings
from django.utils import timezone

from .models import Booking

log = logging.getLogger(__name__)


def purge_old_bookings(now=None):
    """Delete bookings that ended more than RETENTION_DAYS ago."""
    now = now or timezone.now()
    cutoff = now - timedelta(days=settings.BOOKING["RETENTION_DAYS"])
    deleted, _ = Booking.objects.filter(end__lt=cutoff).delete()
    if deleted:
        log.info(
            "Deleted %s booking(s) older than the retention period", deleted
        )
    return deleted
