"""Django settings for the CJ booking backend.

Everything that differs between your Mac and the live server comes from
environment variables. Locally, put them in backend/.env (see .env.example);
on Railway, set them in the service's Variables tab.
"""

import os
from pathlib import Path

import dj_database_url

BASE_DIR = Path(__file__).resolve().parent.parent


def _load_dotenv(path: Path) -> None:
    """Read KEY=VALUE lines from .env into os.environ.

    Real environment variables win.
    """
    if not path.exists():
        return
    for line in path.read_text().splitlines():
        line = line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, value = line.split("=", 1)
        os.environ.setdefault(key.strip(), value.strip().strip('"').strip("'"))


_load_dotenv(BASE_DIR / ".env")


def env_list(name: str, default: str = "") -> list[str]:
    return [
        v.strip()
        for v in os.environ.get(name, default).split(",")
        if v.strip()
    ]


DEBUG = os.environ.get("DJANGO_DEBUG", "0") == "1"
SECRET_KEY = os.environ.get("DJANGO_SECRET_KEY", "")
if not SECRET_KEY:
    if not DEBUG:
        raise RuntimeError(
            "Set DJANGO_SECRET_KEY (or DJANGO_DEBUG=1 for local development)."
        )
    SECRET_KEY = "dev-only-insecure-key"

ALLOWED_HOSTS = env_list("DJANGO_ALLOWED_HOSTS", "localhost,127.0.0.1")
if os.environ.get("RAILWAY_ENVIRONMENT"):
    ALLOWED_HOSTS += [
        "healthcheck.railway.app"
    ]  # Railway's deploy health check uses this host
    if os.environ.get("RAILWAY_PUBLIC_DOMAIN"):
        ALLOWED_HOSTS += [os.environ["RAILWAY_PUBLIC_DOMAIN"]]
        CSRF_TRUSTED_ORIGINS_DEFAULT = (
            f"https://{os.environ['RAILWAY_PUBLIC_DOMAIN']}"
        )

CSRF_TRUSTED_ORIGINS = env_list(
    "DJANGO_CSRF_TRUSTED_ORIGINS",
    globals().get("CSRF_TRUSTED_ORIGINS_DEFAULT", ""),
)  # admin login

INSTALLED_APPS = [
    "django.contrib.admin",
    "django.contrib.auth",
    "django.contrib.contenttypes",
    "django.contrib.sessions",
    "django.contrib.messages",
    "django.contrib.staticfiles",
    "django.contrib.postgres",
    "corsheaders",
    "bookings",
]

MIDDLEWARE = [
    "django.middleware.security.SecurityMiddleware",
    # serves the admin's CSS/JS without a separate server
    "whitenoise.middleware.WhiteNoiseMiddleware",
    "corsheaders.middleware.CorsMiddleware",
    "django.contrib.sessions.middleware.SessionMiddleware",
    "django.middleware.common.CommonMiddleware",
    "django.middleware.csrf.CsrfViewMiddleware",
    "django.contrib.auth.middleware.AuthenticationMiddleware",
    "django.contrib.messages.middleware.MessageMiddleware",
    "django.middleware.clickjacking.XFrameOptionsMiddleware",
]

ROOT_URLCONF = "config.urls"

TEMPLATES = [
    {
        "BACKEND": "django.template.backends.django.DjangoTemplates",
        "DIRS": [],
        "APP_DIRS": True,
        "OPTIONS": {
            "context_processors": [
                "django.template.context_processors.request",
                "django.contrib.auth.context_processors.auth",
                "django.contrib.messages.context_processors.messages",
            ],
        },
    },
]

WSGI_APPLICATION = "config.wsgi.application"

# Database: DATABASE_URL, e.g. postgres://user:pass@host/db (Neon gives you
# this string).
DATABASES = {
    "default": dj_database_url.config(
        # local Postgres.app, current macOS user
        default="postgres:///cj_booking",
        # Close the connection after each request: an idle open connection
        # could keep Neon's compute awake (it's billed while awake). New
        # connections cost a few hundredths of a second, fine at our traffic.
        conn_max_age=0,
    )
}

_VALIDATION = "django.contrib.auth.password_validation"
AUTH_PASSWORD_VALIDATORS = [
    {"NAME": f"{_VALIDATION}.{name}"}
    for name in (
        "UserAttributeSimilarityValidator",
        "MinimumLengthValidator",
        "CommonPasswordValidator",
        "NumericPasswordValidator",
    )
]

LANGUAGE_CODE = "en-gb"
USE_I18N = True
# store everything in UTC; convert to the booking time zone for display
USE_TZ = True
TIME_ZONE = os.environ.get(
    "BOOKING_TIMEZONE", "Europe/Madrid"
)  # TODO: CJ's current time zone until the move

STATIC_URL = "static/"
STATIC_ROOT = BASE_DIR / "staticfiles"
STORAGES = {
    "default": {"BACKEND": "django.core.files.storage.FileSystemStorage"},
    # Plain storage + WhiteNoise finders: the admin's CSS/JS are served
    # straight from the installed apps,
    # so the deploy doesn't need a collectstatic step. (Static files are only
    # the admin's; the site is on Netlify.)
    "staticfiles": {
        "BACKEND": "django.contrib.staticfiles.storage.StaticFilesStorage"
    },
}
WHITENOISE_USE_FINDERS = True

DEFAULT_AUTO_FIELD = "django.db.models.BigAutoField"

# The website (Netlify) calls the API from another domain; only these origins
# may.
CORS_ALLOWED_ORIGINS = env_list(
    "CORS_ALLOWED_ORIGINS", "http://localhost:5173,http://127.0.0.1:5173"
)
CORS_URLS_REGEX = r"^/api/.*$"

# Email: printed to the terminal locally. In production:
# EMAIL_BACKEND=bookings.email_backends.ResendEmailBackend
# with RESEND_API_KEY (Resend's HTTPS API; no SMTP needed). Plain SMTP settings
# below still work too.
EMAIL_BACKEND = os.environ.get(
    "EMAIL_BACKEND", "django.core.mail.backends.console.EmailBackend"
)
RESEND_API_KEY = os.environ.get("RESEND_API_KEY", "")
EMAIL_TIMEOUT = 10  # seconds; a slow email service must never hang a booking
EMAIL_HOST = os.environ.get("EMAIL_HOST", "")
EMAIL_PORT = int(os.environ.get("EMAIL_PORT", "587"))
EMAIL_HOST_USER = os.environ.get("EMAIL_HOST_USER", "")
EMAIL_HOST_PASSWORD = os.environ.get("EMAIL_HOST_PASSWORD", "")
EMAIL_USE_TLS = os.environ.get("EMAIL_USE_TLS", "1") == "1"
DEFAULT_FROM_EMAIL = os.environ.get(
    "DEFAULT_FROM_EMAIL", "CJ <bookings@localhost>"
)

# Booking rules. NOTIFY_EMAIL lives here; the other four are only the
# *starting* values for the
# "Booking rules" page in the admin (bookings.models.BookingRules), which CJ
# edits from then on.
BOOKING = {
    "NOTIFY_EMAIL": os.environ.get(
        "BOOKING_NOTIFY_EMAIL", ""
    ),  # CJ's inbox for new-booking alerts
    "MIN_NOTICE_HOURS": int(os.environ.get("BOOKING_MIN_NOTICE_HOURS", "12")),
    "HORIZON_DAYS": int(os.environ.get("BOOKING_HORIZON_DAYS", "60")),
    "SLOT_STEP_MINUTES": int(
        os.environ.get("BOOKING_SLOT_STEP_MINUTES", "30")
    ),
    # Clients can cancel or move a booking online until this many hours before
    # it. TODO: CJ's real policy.
    "CHANGE_NOTICE_HOURS": int(
        os.environ.get("BOOKING_CHANGE_NOTICE_HOURS", "24")
    ),
    # Days a booking is kept after the session, then deleted (privacy notice).
    "RETENTION_DAYS": int(os.environ.get("BOOKING_RETENTION_DAYS", "730")),
}
# The website's address, for "manage your booking" links in emails (no trailing
# slash).
SITE_URL = os.environ.get("SITE_URL", "http://localhost:5173").rstrip("/")

if not DEBUG:
    SECURE_PROXY_SSL_HEADER = (
        "HTTP_X_FORWARDED_PROTO",
        "https",
    )  # Railway terminates HTTPS in front of Django
    SECURE_SSL_REDIRECT = True
    SECURE_REDIRECT_EXEMPT = [
        r"^health/$"
    ]  # the health check calls over plain HTTP inside Railway
    SESSION_COOKIE_SECURE = True
    CSRF_COOKIE_SECURE = True
    SECURE_HSTS_SECONDS = 60 * 60 * 24 * 30
    SECURE_CONTENT_TYPE_NOSNIFF = True

LOGGING = {
    "version": 1,
    "disable_existing_loggers": False,
    "handlers": {"console": {"class": "logging.StreamHandler"}},
    "root": {"handlers": ["console"], "level": "INFO"},
}
