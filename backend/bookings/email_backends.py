"""Django email backend that sends through Resend's HTTPS API.

API reference: https://resend.com/docs/api-reference/emails/send-email

Why not SMTP: hosting platforms often block outgoing SMTP on smaller plans;
an HTTPS request always works. No extra library: one JSON POST per message,
using the standard library.

Settings: EMAIL_BACKEND = "bookings.email_backends.ResendEmailBackend",
RESEND_API_KEY and DEFAULT_FROM_EMAIL.
"""

import json
import logging
import urllib.error
import urllib.request

from django.conf import settings
from django.core.mail.backends.base import BaseEmailBackend

log = logging.getLogger(__name__)
API_URL = "https://api.resend.com/emails"


class ResendEmailBackend(BaseEmailBackend):
    def send_messages(self, email_messages):
        api_key = getattr(settings, "RESEND_API_KEY", "")
        if not api_key:
            if not self.fail_silently:
                raise RuntimeError("RESEND_API_KEY is not set.")
            return 0

        sent = 0
        for message in email_messages:
            payload = {
                "from": message.from_email or settings.DEFAULT_FROM_EMAIL,
                "to": message.to,
                "subject": message.subject,
                "text": message.body,
            }
            if message.cc:
                payload["cc"] = message.cc
            if message.bcc:
                payload["bcc"] = message.bcc
            if message.reply_to:
                payload["reply_to"] = message.reply_to
            # The designed version, if any (EmailMultiAlternatives)
            for content, mimetype in getattr(message, "alternatives", []):
                if mimetype == "text/html":
                    payload["html"] = content

            request = urllib.request.Request(
                API_URL,
                data=json.dumps(payload).encode(),
                headers={
                    "Authorization": f"Bearer {api_key}",
                    "Content-Type": "application/json",
                    "User-Agent": "cj-booking/1.0",
                },
                method="POST",
            )
            try:
                with urllib.request.urlopen(
                    request, timeout=getattr(settings, "EMAIL_TIMEOUT", 10)
                ) as response:
                    response.read()
                sent += 1
            except urllib.error.HTTPError as exc:
                detail = exc.read().decode(errors="replace")[:300]
                log.error(
                    "Resend refused the email (%s): %s", exc.code, detail
                )
                if not self.fail_silently:
                    raise RuntimeError(
                        f"Resend error {exc.code}: {detail}"
                    ) from exc
            except (urllib.error.URLError, TimeoutError) as exc:
                log.error("Couldn't reach Resend: %s", exc)
                if not self.fail_silently:
                    raise
        return sent
