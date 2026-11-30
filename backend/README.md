# CJ booking backend

Django + Postgres. The website (Vite, on Netlify) calls this API; CJ manages everything in the Django admin.

## Run it locally

Needs Python 3.12 and Postgres.app running.

```sh
cd backend
python3 -m venv .venv && .venv/bin/pip install -r requirements.txt   # first time only
cp .env.example .env                                                 # first time only
createdb cj_booking                                                  # first time only
.venv/bin/python manage.py migrate
.venv/bin/python manage.py seed_dev            # placeholder sessions + hours (TODO data)
.venv/bin/python manage.py createsuperuser     # your admin login
.venv/bin/python manage.py runserver           # http://localhost:8000/admin/
.venv/bin/python manage.py test bookings       # run the tests
```

Emails print in the terminal running `runserver`.

## Code style

PEP 8, checked by **flake8** with its default rules (79-character lines) and formatted by **black**.
Both must pass before committing:

```sh
.venv/bin/pip install -r requirements-dev.txt   # first time only
.venv/bin/black . && .venv/bin/flake8
```

## API

| Method | Path | What |
|---|---|---|
| GET | `/api/session-types/` | Bookable session types |
| GET | `/api/slots/?type=private-60&from=2026-12-01&days=7` | Free start times by day (max 31 days) |
| POST | `/api/bookings/` | Book: JSON `session_type, start, name, email, contact, location, address, notes, ref, consent` |
| GET | `/api/bookings/<token>/` | A booking, for the manage page (`/manage.html#<token>`, linked in every email) |
| POST | `/api/bookings/<token>/cancel/` | Cancel (until `BOOKING_CHANGE_NOTICE_HOURS` before) |
| POST | `/api/bookings/<token>/reschedule/` | Move: JSON `{"start": "<ISO>"}`; same session type, same rules as booking |

`/api/slots/` also takes `booking=<token>`, to leave that booking out of the busy times while moving it.

`POST` answers 201 (booked), 400 (form errors in `fields`) or 409 (slot taken).

## How double bookings are prevented

1. Only offered slots can be booked (checked again at save time).
2. Booking writes take a short Postgres lock, so they happen one at a time.
3. A Postgres exclusion constraint refuses any two confirmed bookings whose session + buffer overlap.

## Admin: what CJ sets up

- **Booking rules:** minimum notice, how far ahead people can book, start-time step, and how late clients
  can move or cancel online. Changes apply straight away. (The `BOOKING_*` variables only set the starting values.)
- **Session types:** name, duration, buffer after (travel/reset), optional price (display only).
- **Weekly hours:** one row per window, e.g. Monday 07:00–12:00 and Monday 16:00–20:00.
- **Time off:** holidays, fight nights, anything that blocks slots.
- **Bookings:** search, filter, edit, or cancel (action in the list).

## Deploy (Railway + Neon)

Railway's service **Settings** (set in the dashboard; Railway no longer reads `railway.json` for new services):

| Section | Setting | Value |
|---|---|---|
| Source | Root Directory | `/backend` (check the deploy shows Python, not node) |
| Source | Watch Paths | `/backend/**` |
| Deploy | Custom Start Command (no collectstatic needed: WhiteNoise serves admin files directly) | `python manage.py migrate --noinput && gunicorn config.wsgi --bind 0.0.0.0:$PORT --workers 2 --access-logfile -` |
| Deploy | Healthcheck Path | `/health/` |
| Networking | Public domain | Generate Domain |

**Variables:** `DATABASE_URL` (Neon, direct connection), `DJANGO_SECRET_KEY`, `CORS_ALLOWED_ORIGINS`
(the Netlify site), `BOOKING_NOTIFY_EMAIL`, `BOOKING_TIMEZONE`, `SITE_URL` (the website's address, used for
"manage your booking" links in emails). Booking rules (notice, horizon, step, change deadline) are edited in the admin. Railway provides `RAILWAY_PUBLIC_DOMAIN`,
which the settings use for `ALLOWED_HOSTS` and the admin's CSRF origin.

**Website:** Netlify environment variable `VITE_API_URL=https://<railway domain>`.

**Admin user on the live database** (run locally):
`DATABASE_URL='postgresql://…' .venv/bin/python manage.py createsuperuser`

## Email (Resend)

Railway variables:

```
EMAIL_BACKEND=bookings.email_backends.ResendEmailBackend
RESEND_API_KEY=re_…                      # Resend → API Keys (sending access)
DEFAULT_FROM_EMAIL=CJ <bookings@your-domain>   # until a domain is verified: CJ <onboarding@resend.dev>
```

Without a verified domain, Resend only delivers to the email address of the Resend account itself.
Check the setup from Railway's Console tab: `python manage.py sendtestemail you@example.com`.
Clients' replies to their confirmation go to `BOOKING_NOTIFY_EMAIL`; CJ's replies to an alert go to the client.

## Privacy

Bookings are deleted automatically `BOOKING_RETENTION_DAYS` (default 730 = 2 years) after the session,
by the reminder loop (or by hand: `.venv/bin/python manage.py purge_old_bookings`). This is promised in
`privacy.html`, so keep them in sync. `GET /api/booking-rules/` publishes the live rules for
`booking-policy.html`.

## Reminder emails

Clients get one reminder `reminder_hours_before_deadline` before their **change deadline** (Booking rules in
the admin; 0 = off), so they still have time to move or cancel online. With the defaults (24 h + 24 h) that's
48 h before the session. The email states the deadline and links to the manage page. Bookings made or moved
after the reminder point are skipped (their confirmation already states the deadline); moving re-arms it.
Confirmations for bookings made after the deadline say that online changes are no longer possible.

No extra Railway service: `gunicorn.conf.py` (read automatically by gunicorn) starts `manage.py reminder_loop`
next to the web server, which checks every `REMINDER_CHECK_MINUTES` (default 60, to keep Neon's free compute low; `0` turns the loop off).
Locally (runserver), send due reminders by hand: `.venv/bin/python manage.py send_reminders`.
