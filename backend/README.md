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

## API

| Method | Path | What |
|---|---|---|
| GET | `/api/session-types/` | Bookable session types |
| GET | `/api/slots/?type=private-60&from=2026-12-01&days=7` | Free start times by day (max 31 days) |
| POST | `/api/bookings/` | Book: JSON `session_type, start, name, email, contact, location, address, notes, ref, consent` |

`POST` answers 201 (booked), 400 (form errors in `fields`) or 409 (slot taken).

## How double bookings are prevented

1. Only offered slots can be booked (checked again at save time).
2. Booking writes take a short Postgres lock, so they happen one at a time.
3. A Postgres exclusion constraint refuses any two confirmed bookings whose session + buffer overlap.

## Admin: what CJ sets up

- **Session types:** name, duration, buffer after (travel/reset), optional price (display only).
- **Weekly hours:** one row per window, e.g. Monday 07:00–12:00 and Monday 16:00–20:00.
- **Time off:** holidays, fight nights, anything that blocks slots.
- **Bookings:** search, filter, edit, or cancel (action in the list).
