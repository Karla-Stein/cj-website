# Stripe deposits: plan (prepared, not built)

Status: **groundwork only.** Per CLAUDE.md, no payment code is written until this phase
starts. This document is the build plan and go-live checklist, so the phase can start
quickly once the open decisions below are answered.

## Decisions so far

- **Deposit on every bookable session**, when deposits are switched on. The rest is
  paid to CJ at the session.
- **An on/off switch: "Take deposits"** on the admin's Booking rules page
  (`BookingRules.take_deposits`, off by default):
  - **Off:** bookings confirm instantly with no payment, exactly as today.
  - **On:** the deposit flow below.
  - It can be flipped at any time.
- **Hold: 15 minutes** while the client pays.
- **Stripe Checkout**, Stripe's hosted payment page. Card data never touches CJ's site,
  which keeps PCI scope minimal. It handles Apple Pay, Google Pay and the EU's Strong
  Customer Authentication (3-D Secure).
- **Refunds follow the booking policy:**
  - Cancelled online before the change deadline: the deposit is refunded automatically.
  - Late cancellation or no-show: the deposit is kept.
  - CJ cancels: full refund, or a free new time.

## Open decisions (CJ / accountant)

| # | Question | Notes |
|---|---|---|
| 1 | Deposit amount per session type | A fixed amount (e.g. €30) or a % of the price. Fixed is clearer for clients. |
| 2 | Session prices | Shown on the site and needed to state "deposit €X, rest €Y at the session". |
| 3 | VAT (IVA) | Consumer prices in Spain must be shown **including** VAT. Does CJ charge VAT, at what rate, and from which country? |
| 4 | Invoices | Are Stripe receipts enough, or are Spanish invoices (facturas) needed? Stripe Invoicing can issue them. |
| 5 | Which country the Stripe account is in | The country where CJ's business is registered (UK or Spain). Decides the payout currency; EUR charges work either way. |

## Stripe account checklist (CJ)

1. CJ creates the Stripe account in **his or his business's name** (not the developer's).
2. Business details, identity checks, and the bank account for payouts.
3. Invite the developer as a team member (Developer role).
4. Branding: business name "CJ", accent colour `#ff5a36`, statement descriptor (e.g.
   `CJ TRAINING`).
5. Customer emails: turn on Stripe's payment receipts.
6. Keep **test mode** for the build; live keys only at go-live.

## Booking flow

1. The client picks a time in the booking sheet and fills in their details (as now).
2. The backend creates a **pending** booking that **holds the slot** for the hold time,
   plus a Stripe Checkout Session for the deposit:
   - `mode=payment`, the amount from the session type, `currency=eur`
   - `customer_email`
   - `metadata.booking=<short_code>`
   - `expires_at = now + 30 min` (Stripe's minimum). Our own hold is **15 minutes**
     (`hold_until`), so a payment can arrive after the hold. Then:
     - slot still free → confirm anyway
     - slot taken meanwhile → refund automatically and email the client to pick
       another time
   - `success_url` and `cancel_url` back to the site
3. The site sends the client to Stripe's Checkout page.
4. Stripe calls our **webhook** `POST /api/stripe/webhook/` with
   `checkout.session.completed`. We verify the signature, mark the booking **confirmed**,
   store the payment reference, and send the confirmation emails (existing code).
5. If they don't pay: the hold expires; the reminder loop (`manage.py reminder_loop`)
   cancels expired pending bookings, and the slot is free again.
6. The success page shows "You're booked" (the sheet's done screen, or the manage page)
   and polls the booking until the webhook has confirmed it.

## The "Take deposits" switch

- **Admin:** the "Take deposits" checkbox on Booking rules. It can't be ticked unless the
  Stripe keys are set and every active session type has a deposit amount; the admin
  shows a clear message otherwise.
- **API:** `GET /api/booking-rules/` gains `take_deposits` (and each session type its
  `deposit_amount`), so the site adapts without a redeploy.
- **Booking sheet:**
  - Off: "Confirm booking", instant (as now).
  - On: "Deposit €X now, €Y at the session" + "Pay deposit & book".
- **Policy page:** the Payment section is filled live from the same flag (like the
  change deadline): the "no online payment" text when off, the deposit text when on.
- **Privacy notice:** list Stripe as a processor once deposits have **ever** been on
  (payment records are kept for tax purposes after it's switched off again).
- **Switching off** doesn't affect existing bookings: paid deposits stay paid and
  refund rules still apply to them. Pending holds are honoured until they expire.
- **Switching on** only affects new bookings.

## Backend changes (when built)

- **`Booking.Status`:** add `pending` ("Awaiting deposit").
- **The no-overlap constraint must include `pending`**, so a held slot can't be taken.
  This is a migration replacing `no_overlapping_confirmed_bookings`.
- **New `Booking` fields:**
  - `hold_until`
  - `deposit_amount`
  - `stripe_checkout_id`
  - `stripe_payment_intent`
  - `paid_at`
  - `refunded_at`
  - `refund_amount`
- **`BookingRules.take_deposits`:** the switch, default off.
- **`SessionType.deposit_amount`:** required for active types while the switch is on.
  `price` already exists (display).
- **Slots, emails, reminders and the manage page:** treat `pending` as busy, but don't
  send booking emails until it's paid.
- **Cancel:** before the deadline → refund through the Stripe API, then the cancelled
  emails; after the deadline → no refund (and the page says so before confirming).
- **Reschedule:** keeps the deposit, no new payment.
- **Admin:** payment status column, "Refund deposit" action, a link to the payment in
  the Stripe dashboard.
- **Webhooks:** must be idempotent (Stripe can resend). Handle
  `checkout.session.completed`, `checkout.session.expired` and `charge.refunded`.
- **Dependency:** the official `stripe` Python library.

**Environment variables (Railway):**

- `STRIPE_SECRET_KEY`
- `STRIPE_WEBHOOK_SECRET`

The hold (15 minutes) can also become a Booking rules field if CJ wants to change it.

Test and live keys are kept separate.

## Website changes (when built)

- **Booking sheet:** follows the switch (see above); the Checkout return lands on a
  "You're booked" screen.
- **Policy and privacy pages:** the texts below, shown when deposits are on (policy
  live from the switch; privacy from the first go-live).

## Text to publish at go-live

**Booking policy, "Payment" section:**

> To book, you pay a deposit of €X online (by card, Apple Pay or Google Pay, handled
> securely by Stripe). The rest, €Y, is paid to CJ at the session. If you cancel online
> before the change deadline in your confirmation email, your deposit is refunded in
> full, usually within 5–10 days. If you cancel later or don't show up, the deposit is
> kept. If CJ cancels, you get a full refund or a free new time.

**Privacy notice, add to "Who helps us process your data":**

> **Stripe**: processes deposit payments. Your card details go directly to Stripe and
> never reach this site; we only receive the payment status and amount.

…and under "How long we keep it": payment records are kept as long as tax law requires
(TODO: confirm with the accountant, often 4–6 years in Spain), even after the booking
itself is deleted.

## Go-live checklist

1. Decisions 1–6 answered; prices and deposits filled in for each session type in the
   admin.
2. The full flow tested in test mode: pay, fail, expire, refund, late cancel,
   reschedule, payment after the 15-minute hold (slot free / slot taken), and the
   switch on → off → on.
3. Live keys and the webhook secret set in Railway; the webhook endpoint registered in
   the Stripe dashboard.
4. Policy and privacy texts published (above), with dates updated.
5. One real low-value booking made and refunded end to end.
6. Tick **Take deposits** in the admin.
