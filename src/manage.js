// "Manage your booking" page. Emails link to /b/<code> (Netlify serves this page there);
// older emails used /manage.html#<uuid>, which still works.
// Shows the booking and lets the client move it (same session type) or cancel it, until the deadline.
import { ApiError, cancelBooking, getBooking, rescheduleBooking } from './booking/api.js';
import { SlotPicker, descriptionLine, esc, icsHref, longDateIn, timeIn } from './booking/picker.js';

const root = document.querySelector('[data-manage]');
const fromPath = location.pathname.match(/^\/b\/([A-Za-z0-9]{6,20})\/?$/);
const token = fromPath ? fromPath[1] : decodeURIComponent(location.hash.slice(1)).trim();
let booking;
let tz = 'UTC';

const when = (b) => `${longDateIn(tz, b.start)}, ${timeIn(tz, b.start)}–${timeIn(tz, b.end)}`;
const where = (b) => (b.address ? `${b.location}: ${b.address}` : b.location);
const deadline = (b) => `${longDateIn(tz, b.change_deadline)}, ${timeIn(tz, b.change_deadline)}`;
const calendar = (b) =>
  icsHref({ start: b.start, end: b.end, title: `${b.session_type.name} with CJ`, location: where(b), description: b.session_type.description });

function show(html) {
  root.innerHTML = html;
  root.querySelector('.sheet__title')?.focus({ preventScroll: true });
  window.scrollTo({ top: 0 });
}

function summary(b, extra = '') {
  return `<div class="summary summary--done">
      <p class="summary__when">${esc(when(b))}</p>
      <p class="summary__what">${esc(b.session_type.name)} · ${esc(where(b))}</p>
      ${descriptionLine(b.session_type, 'summary__what')}
      ${extra}
    </div>`;
}

function problem(message) {
  show(`<h1 class="sheet__title" tabindex="-1">Hold on.</h1>
    <p class="sheet__lead" role="alert">${esc(message)}</p>
    <p class="sheet__fine">Still stuck? Reply to your confirmation email and CJ will sort it out.</p>`);
}

// ---------- Overview ----------
function overview(notice = '') {
  const b = booking;
  const past = new Date(b.end) < new Date();
  if (b.status === 'cancelled') {
    return show(`<h1 class="sheet__title" tabindex="-1">Cancelled<span class="accent">.</span></h1>
      ${notice ? `<p class="sheet__notice" role="status">${esc(notice)}</p>` : ''}
      ${summary(b)}
      <p class="sheet__lead">This session is cancelled. Want another time?</p>
      <a class="btn btn--block" href="/#book">Book a session</a>`);
  }
  if (past) {
    return show(`<h1 class="sheet__title" tabindex="-1">Session done.</h1>${summary(b)}
      <a class="btn btn--block" href="/#book">Book your next session</a>`);
  }
  show(`<h1 class="sheet__title" tabindex="-1">${notice ? 'Moved<span class="accent">.</span>' : 'Your session.'}</h1>
    ${notice ? `<p class="sheet__notice" role="status">${esc(notice)}</p>` : ''}
    <p class="sheet__meta">Hi ${esc(b.name.split(' ')[0])}, here's your booking.</p>
    ${summary(b)}
    ${
      b.can_change
        ? `<div class="btn-stack">
            <button class="btn btn--block" type="button" data-move>Move to another time</button>
            <button class="btn btn--block btn--ghost" type="button" data-cancel>Cancel session</button>
          </div>
          <p class="sheet__fine">You can change this online until ${esc(deadline(b))}.</p>`
        : `<p class="sheet__lead">It's too close to the session to change it online. Need to change something? Reply to your confirmation email.</p>`
    }
    <a class="text-link" href="${calendar(b)}" download="session-with-cj.ics">Add to calendar</a>
    <p class="sheet__fine"><a href="/booking-policy.html">Booking &amp; cancellation policy</a></p>`);
  root.querySelector('[data-move]')?.addEventListener('click', () => move());
  root.querySelector('[data-cancel]')?.addEventListener('click', confirmCancel);
}

// ---------- Move ----------
let picker;
async function move(notice = '') {
  if (!picker) picker = new SlotPicker(booking.session_type.slug, { ignore: token, current: booking.start });
  if (!picker.loaded) {
    show(`<h1 class="sheet__title" tabindex="-1">Pick a new time.</h1><p class="sheet__loading" role="status">Loading…</p>`);
    try {
      await picker.load({ untilFree: true });
    } catch (err) {
      return problem(err.message);
    }
  }
  show(`<button class="text-link" type="button" data-back>&larr; Back</button>
    <h1 class="sheet__title" tabindex="-1">Pick a new time.</h1>
    <p class="sheet__meta">${esc(booking.session_type.name)} · now ${esc(when(booking))}</p>
    ${notice ? `<p class="sheet__notice" role="alert">${esc(notice)}</p>` : ''}
    <div class="picker" data-picker></div>`);
  root.querySelector('[data-back]').addEventListener('click', () => overview());
  picker.render(root.querySelector('[data-picker]'), {
    onPick: confirmMove,
    emptyHtml: `<p class="sheet__lead">No other free times in the next few weeks. Reply to your confirmation email and CJ will help.</p>`,
  });
}

function confirmMove(start) {
  show(`<h1 class="sheet__title" tabindex="-1">Move it?</h1>
    <div class="summary summary--done">
      <p class="summary__what">From</p><p class="summary__when">${esc(when(booking))}</p>
    </div>
    <div class="summary summary--done">
      <p class="summary__what">To</p><p class="summary__when">${esc(longDateIn(tz, start))}, ${esc(timeIn(tz, start))}</p>
    </div>
    <div class="btn-stack">
      <button class="btn btn--block btn--large" type="button" data-yes>Move my session</button>
      <button class="btn btn--block btn--ghost" type="button" data-no>Pick another time</button>
    </div>
    <p class="form__status" data-status role="status" aria-live="polite"></p>`);
  root.querySelector('[data-no]').addEventListener('click', () => move());
  root.querySelector('[data-yes]').addEventListener('click', async (e) => {
    e.currentTarget.disabled = true;
    const status = root.querySelector('[data-status]');
    status.textContent = 'Moving…';
    try {
      booking = await rescheduleBooking(token, start);
      picker = null; // times changed
      overview("Done. You'll get an email with the new time.");
    } catch (err) {
      if (err instanceof ApiError && err.status === 409 && booking.can_change) {
        picker?.reset();
        return move(err.message);
      }
      e.currentTarget.disabled = false;
      status.classList.add('is-error');
      status.textContent = err.message;
    }
  });
}

// ---------- Cancel ----------
function confirmCancel() {
  show(`<h1 class="sheet__title" tabindex="-1">Cancel it?</h1>
    ${summary(booking)}
    <p class="sheet__lead">The time goes back on the calendar for someone else.</p>
    <div class="btn-stack">
      <button class="btn btn--block btn--ghost" type="button" data-yes>Yes, cancel my session</button>
      <button class="btn btn--block" type="button" data-no>Keep it</button>
    </div>
    <p class="form__status" data-status role="status" aria-live="polite"></p>`);
  root.querySelector('[data-no]').addEventListener('click', () => overview());
  root.querySelector('[data-yes]').addEventListener('click', async (e) => {
    e.currentTarget.disabled = true;
    const status = root.querySelector('[data-status]');
    status.textContent = 'Cancelling…';
    try {
      booking = await cancelBooking(token);
      overview("You'll get an email to confirm.");
    } catch (err) {
      e.currentTarget.disabled = false;
      status.classList.add('is-error');
      status.textContent = err.message;
    }
  });
}

// ---------- Start ----------
async function init() {
  if (!token) return problem('This link is incomplete. Open it again from your confirmation email.');
  try {
    const data = await getBooking(token);
    booking = data.booking;
    tz = data.timezone;
  } catch (err) {
    return problem(err.message);
  }
  overview();
}

// Another booking link pasted into the same tab only changes the #fragment: start again with the new token.
window.addEventListener('hashchange', () => location.reload());

init();
