// Booking sheet: session → day & time → details → booked.
// Loaded on demand by src/booking.js the first time someone taps Book a Session.
// Full screen on phones, a centred panel on desktop. Uses <dialog> for focus trapping and Escape.
import { ApiError, createBooking, getSessionTypes, getSlots } from './api.js';
import { readStoredRef } from '../waitlist.js';

const DAYS_PER_FETCH = 14;
const MAX_EMPTY_FETCHES = 4; // look up to ~8 weeks ahead for the first free day

const esc = (s) =>
  String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

let dialog;
let body;
let stepLabel;
let backBtn;
let state;
let pushedHistory = false;
let closingFromPopstate = false;

// ---------- Formatting (dates come from the API in CJ's time zone) ----------
const dayParts = (iso) => {
  const d = new Date(`${iso}T12:00:00Z`); // a calendar date: format in UTC so it never shifts
  const f = (o) => new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', ...o }).format(d);
  return { weekday: f({ weekday: 'short' }), day: f({ day: 'numeric' }), month: f({ month: 'short' }), long: f({ weekday: 'long', day: 'numeric', month: 'long' }) };
};
const timeOf = (iso) =>
  new Intl.DateTimeFormat('en-GB', { timeZone: state.timezone, hour: '2-digit', minute: '2-digit' }).format(new Date(iso));
const offsetLabel = (iso) =>
  new Intl.DateTimeFormat('en-GB', { timeZone: state.timezone, timeZoneName: 'shortOffset' })
    .formatToParts(new Date(iso))
    .find((p) => p.type === 'timeZoneName')?.value || '';
const visitorInOtherZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone !== state.timezone;
const online = () => Boolean(state.type?.is_online);
const durationLabel = (st) => `${st.duration_minutes} min${st.price ? ` · €${Number(st.price).toFixed(0)}` : ''}`;

// ---------- Shell ----------
function build() {
  dialog = document.createElement('dialog');
  dialog.className = 'sheet';
  dialog.setAttribute('aria-labelledby', 'sheet-title');
  dialog.innerHTML = `
    <div class="sheet__panel">
      <header class="sheet__head">
        <button class="sheet__icon" type="button" data-back aria-label="Back" hidden>&larr;</button>
        <p class="sheet__step" data-step-label></p>
        <button class="sheet__icon" type="button" data-close aria-label="Close booking">&times;</button>
      </header>
      <div class="sheet__body" data-body></div>
    </div>`;
  document.body.append(dialog);
  body = dialog.querySelector('[data-body]');
  stepLabel = dialog.querySelector('[data-step-label]');
  backBtn = dialog.querySelector('[data-back]');

  dialog.querySelector('[data-close]').addEventListener('click', () => dialog.close());
  backBtn.addEventListener('click', () => state.back?.());
  // Tap on the dark backdrop (outside the panel) closes on desktop.
  dialog.addEventListener('click', (e) => {
    if (e.target === dialog) dialog.close();
  });
  dialog.addEventListener('close', onClose);
  window.addEventListener('popstate', () => {
    if (!dialog.open) return;
    closingFromPopstate = true; // Android back button / browser back: just close
    dialog.close();
  });
}

function onClose() {
  document.documentElement.classList.remove('sheet-open');
  if (closingFromPopstate) {
    closingFromPopstate = false;
    pushedHistory = false;
  } else if (pushedHistory) {
    pushedHistory = false;
    history.back();
  } else if (location.hash === '#book') {
    history.replaceState(history.state, '', location.pathname + location.search); // arrived via a #book link
  }
  state.opener?.focus?.({ preventScroll: true });
}

function setStep(label, back) {
  stepLabel.textContent = label;
  backBtn.hidden = !back;
  state.back = back;
  body.scrollTop = 0;
}

function focusTitle() {
  body.querySelector('.sheet__title')?.focus({ preventScroll: true });
}

function showError(message, retry) {
  setStep('Booking', null);
  body.innerHTML = `
    <h2 class="sheet__title" id="sheet-title" tabindex="-1">Hold on.</h2>
    <p class="sheet__lead" role="alert">${esc(message)}</p>
    <button class="btn btn--block" type="button" data-retry>Try again</button>`;
  body.querySelector('[data-retry]').addEventListener('click', retry);
}

function showLoading(title) {
  body.innerHTML = `<h2 class="sheet__title" id="sheet-title" tabindex="-1">${esc(title)}</h2><p class="sheet__loading" role="status">Loading…</p>`;
}

// ---------- Step 1: session type ----------
async function start() {
  showLoading('Book a session');
  setStep('Booking', null);
  try {
    state.types = await getSessionTypes();
  } catch (err) {
    return showError(err.message, start);
  }
  if (!state.types.length) return showError('No sessions can be booked right now. Please check back soon.', start);
  const preset = state.types.find((t) => t.slug === state.preselect);
  if (preset || state.types.length === 1) return pickTime(preset || state.types[0]);
  pickSession();
}

function pickSession() {
  setStep('Step 1 of 3', null);
  body.innerHTML = `
    <h2 class="sheet__title" id="sheet-title" tabindex="-1">Pick a session.</h2>
    <div class="picks">
      ${state.types
        .map(
          (t) => `
        <button class="pick" type="button" data-slug="${esc(t.slug)}">
          <span class="pick__name">${esc(t.name)}</span>
          <span class="pick__meta">${esc(durationLabel(t))}</span>
          ${t.description ? `<span class="pick__desc">${esc(t.description)}</span>` : ''}
        </button>`,
        )
        .join('')}
    </div>`;
  body.querySelectorAll('.pick').forEach((b) =>
    b.addEventListener('click', () => pickTime(state.types.find((t) => t.slug === b.dataset.slug))),
  );
  focusTitle();
}

// ---------- Step 2: day & time ----------
async function pickTime(type) {
  const multi = state.types.length > 1;
  if (state.type?.slug !== type.slug) {
    state.type = type;
    state.days = [];
    state.nextFrom = null;
    state.day = null;
  }
  setStep(multi ? 'Step 2 of 3' : 'Step 1 of 2', multi ? pickSession : null);
  if (!state.days.length) {
    showLoading('Pick a time.');
    try {
      await loadDays({ untilFree: true });
    } catch (err) {
      return showError(err.message, () => pickTime(type));
    }
  }
  renderTimes();
}

async function loadDays({ untilFree = false } = {}) {
  for (let i = 0; i < (untilFree ? MAX_EMPTY_FETCHES : 1); i++) {
    const data = await getSlots(state.type.slug, state.nextFrom, DAYS_PER_FETCH);
    state.timezone = data.timezone;
    state.days.push(...data.days);
    state.nextFrom = data.next_from;
    if (!untilFree || data.days.some((d) => d.slots.length)) break;
  }
  if (!state.day || !state.days.find((d) => d.date === state.day)?.slots.length) {
    state.day = state.days.find((d) => d.slots.length)?.date ?? null;
  }
}

function renderTimes(notice = '') {
  const day = state.days.find((d) => d.date === state.day);
  const anySlot = state.days.some((d) => d.slots.length);
  const sample = day?.slots[0];
  body.innerHTML = `
    <h2 class="sheet__title" id="sheet-title" tabindex="-1">Pick a time.</h2>
    <p class="sheet__meta">${esc(state.type.name)} · ${esc(durationLabel(state.type))}</p>
    ${notice ? `<p class="sheet__notice" role="alert">${esc(notice)}</p>` : ''}
    ${
      anySlot
        ? `<div class="days" role="group" aria-label="Day">
            ${state.days
              .map((d) => {
                const p = dayParts(d.date);
                return `<button class="day" type="button" data-date="${d.date}" aria-pressed="${d.date === state.day}"
                  ${d.slots.length ? '' : 'disabled'} aria-label="${esc(p.long)}${d.slots.length ? '' : ', fully booked'}">
                  <span class="day__wd">${p.weekday}</span><span class="day__n">${p.day}</span><span class="day__m">${p.month}</span>
                </button>`;
              })
              .join('')}
            <button class="day day--more" type="button" data-more>Later<br />dates</button>
          </div>
          <h3 class="sheet__sub">${day ? esc(dayParts(day.date).long) : ''}</h3>
          <div class="times" role="group" aria-label="Start time">
            ${(day?.slots || []).map((iso) => `<button class="time" type="button" data-start="${esc(iso)}">${timeOf(iso)}</button>`).join('')}
          </div>
          ${sample && visitorInOtherZone() ? `<p class="sheet__fine">Times are local to the session (${esc(offsetLabel(sample))}).</p>` : ''}`
        : `<p class="sheet__lead">No free times in the next few weeks. Join the waitlist and CJ will be in touch.</p>
           <a class="btn btn--block" href="#waitlist" data-to-waitlist>Join the waitlist</a>`
    }`;

  body.querySelectorAll('.day[data-date]').forEach((b) =>
    b.addEventListener('click', () => {
      state.day = b.dataset.date;
      renderTimes();
      body.querySelector(`.day[data-date="${state.day}"]`)?.focus({ preventScroll: true });
    }),
  );
  body.querySelector('[data-more]')?.addEventListener('click', async (e) => {
    e.currentTarget.disabled = true;
    const strip = body.querySelector('.days');
    const scroll = strip.scrollLeft;
    try {
      await loadDays();
    } catch (err) {
      return renderTimes(err.message);
    }
    renderTimes();
    const s = body.querySelector('.days');
    s.scrollLeft = scroll;
    s.scrollBy({ left: s.clientWidth * 0.8, behavior: 'smooth' });
  });
  body.querySelectorAll('.time').forEach((b) => b.addEventListener('click', () => details(b.dataset.start)));
  body.querySelector('[data-to-waitlist]')?.addEventListener('click', () => dialog.close());

  // Keep the selected day in view.
  body.querySelector('.day[aria-pressed="true"]')?.scrollIntoView({ block: 'nearest', inline: 'center' });
  if (!notice) focusTitle();
}

// ---------- Step 3: details ----------
function details(startIso) {
  state.start = startIso;
  const multi = state.types.length > 1;
  setStep(multi ? 'Step 3 of 3' : 'Step 2 of 2', () => pickTime(state.type));
  const f = state.form;
  const loc = (value, label) =>
    `<label class="choice"><input type="radio" name="location" value="${value}" ${f.location === value ? 'checked' : ''} /> <span>${label}</span></label>`;

  body.innerHTML = `
    <h2 class="sheet__title" id="sheet-title" tabindex="-1">Your details.</h2>
    <div class="summary">
      <p class="summary__when">${esc(dayParts(state.day).long)}, ${timeOf(startIso)}</p>
      <p class="summary__what">${esc(state.type.name)} · ${esc(durationLabel(state.type))}</p>
      <button class="text-link" type="button" data-change>Change</button>
    </div>
    <form class="form sheet__form" novalidate>
      <div class="field">
        <label for="b-name">Name</label>
        <input id="b-name" name="name" type="text" autocomplete="name" required value="${esc(f.name)}" />
      </div>
      <div class="field">
        <label for="b-email">Email <span>(for your confirmation)</span></label>
        <input id="b-email" name="email" type="email" autocomplete="email" inputmode="email" required value="${esc(f.email)}" />
      </div>
      <div class="field">
        <label for="b-contact">Phone or Instagram <span>(optional)</span></label>
        <input id="b-contact" name="contact" type="text" autocomplete="tel" value="${esc(f.contact)}" />
      </div>
      ${
        online()
          ? ''
          : `<fieldset class="field field--choice">
        <legend>Where</legend>
        ${loc('gym', 'Gym')}${loc('villa', 'My villa')}${loc('hotel', 'My hotel')}
      </fieldset>
      <div class="field" data-address-field ${f.location === 'gym' ? 'hidden' : ''}>
        <label for="b-address">Villa or hotel</label>
        <input id="b-address" name="address" type="text" autocomplete="street-address" value="${esc(f.address)}" />
      </div>`
      }
      <div class="field">
        <label for="b-notes">Anything CJ should know? <span>(optional)</span></label>
        <textarea id="b-notes" name="notes" rows="3" placeholder="Goals, experience, injuries…">${esc(f.notes)}</textarea>
      </div>
      <label class="consent">
        <input type="checkbox" name="consent" ${f.consent ? 'checked' : ''} />
        <span>I agree that CJ stores these details to run my booking, as described in the <a href="/privacy.html" target="_blank">privacy notice</a>.</span>
      </label>
      <p class="visually-hidden"><label>Leave empty: <input name="website" tabindex="-1" autocomplete="off" /></label></p>
      <button class="btn btn--block btn--large" type="submit">Confirm booking</button>
      <p class="form__status" data-status role="status" aria-live="polite"></p>
    </form>`;

  const form = body.querySelector('form');
  body.querySelector('[data-change]').addEventListener('click', () => pickTime(state.type));
  form.addEventListener('input', () => remember(form));
  form.addEventListener('change', (e) => {
    remember(form);
    if (e.target.name === 'location') form.querySelector('[data-address-field]').hidden = e.target.value === 'gym';
  });
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    submit(form);
  });
  focusTitle();
}

function remember(form) {
  const d = new FormData(form);
  Object.assign(state.form, {
    name: d.get('name'), email: d.get('email'), contact: d.get('contact'),
    location: d.get('location') || state.form.location || 'gym',
    address: d.get('address') ?? state.form.address, notes: d.get('notes'), consent: d.get('consent') === 'on',
  });
}

const FIELD_INPUT = { name: 'b-name', email: 'b-email', contact: 'b-contact', address: 'b-address', notes: 'b-notes', consent: null };

function showFieldErrors(form, fields) {
  form.querySelectorAll('.field__error').forEach((el) => el.remove());
  form.querySelectorAll('[aria-invalid]').forEach((el) => el.removeAttribute('aria-invalid'));
  let first = null;
  for (const [name, errors] of Object.entries(fields)) {
    const msg = errors[0]?.message;
    if (!msg) continue;
    const input = FIELD_INPUT[name] ? form.querySelector(`#${FIELD_INPUT[name]}`) : form.querySelector(`[name="${name}"]`);
    if (!input) continue;
    input.setAttribute('aria-invalid', 'true');
    const p = document.createElement('p');
    p.className = 'field__error';
    p.id = `${input.id || name}-error`;
    p.textContent = msg;
    input.setAttribute('aria-describedby', p.id);
    const consent = input.closest('.consent');
    if (consent) consent.after(p); // below the checkbox row, so the row keeps its layout
    else (input.closest('.field') || input).append(p);
    first ??= input;
  }
  first?.focus();
}

function validate(form) {
  const errors = {};
  const d = state.form;
  if (!d.name?.trim()) errors.name = [{ message: 'Please add your name.' }];
  if (!/^\S+@\S+\.\S+$/.test(d.email || '')) errors.email = [{ message: 'Please add a valid email.' }];
  if (!online() && d.location !== 'gym' && !d.address?.trim()) errors.address = [{ message: 'Tell us the villa or hotel.' }];
  if (!d.consent) errors.consent = [{ message: 'Please agree to the privacy notice.' }];
  showFieldErrors(form, errors);
  return !Object.keys(errors).length;
}

async function submit(form) {
  remember(form);
  if (!validate(form)) return;
  const status = form.querySelector('[data-status]');
  const button = form.querySelector('[type="submit"]');
  button.disabled = true;
  status.classList.remove('is-error');
  status.textContent = 'Booking…';
  const d = state.form;
  try {
    const booking = await createBooking({
      session_type: state.type.slug,
      start: state.start,
      name: d.name.trim(),
      email: d.email.trim(),
      contact: d.contact?.trim() || '',
      location: online() ? 'online' : d.location,
      address: online() || d.location === 'gym' ? '' : d.address.trim(),
      notes: d.notes?.trim() || '',
      ref: readStoredRef(),
      consent: true,
      website: new FormData(form).get('website') || '',
    });
    done(booking);
  } catch (err) {
    button.disabled = false;
    status.textContent = '';
    if (err instanceof ApiError && err.status === 409) {
      // Slot just went: refresh times and say so.
      state.days = [];
      state.nextFrom = null;
      try {
        await loadDays({ untilFree: true });
      } catch {
        /* the notice below still explains */
      }
      setStep(state.types.length > 1 ? 'Step 2 of 3' : 'Step 1 of 2', state.types.length > 1 ? pickSession : null);
      return renderTimes(err.message);
    }
    if (err instanceof ApiError && err.status === 400 && Object.keys(err.fields || {}).length) {
      return showFieldErrors(form, err.fields);
    }
    status.classList.add('is-error');
    status.textContent = err.message;
  }
}

// ---------- Done ----------
function icsHref(booking) {
  const z = (iso) => new Date(iso).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
  const ics = [
    'BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//CJ//Booking//EN', 'BEGIN:VEVENT',
    `UID:${z(booking.start)}-${Math.random().toString(36).slice(2)}@cj`, `DTSTAMP:${z(new Date().toISOString())}`,
    `DTSTART:${z(booking.start)}`, `DTEND:${z(booking.end)}`,
    `SUMMARY:${booking.session_type} with CJ`, `LOCATION:${booking.location}`,
    'END:VEVENT', 'END:VCALENDAR',
  ].join('\r\n');
  return `data:text/calendar;charset=utf-8,${encodeURIComponent(ics)}`;
}

function done(booking) {
  setStep('Booked', null);
  body.innerHTML = `
    <h2 class="sheet__title" id="sheet-title" tabindex="-1">You're booked<span class="accent">.</span></h2>
    <div class="summary summary--done">
      <p class="summary__when">${esc(dayParts(state.day).long)}, ${timeOf(booking.start)}–${timeOf(booking.end)}</p>
      <p class="summary__what">${esc(booking.session_type)} · ${esc(booking.location)}</p>
    </div>
    <p class="sheet__lead">A confirmation is on its way to <b>${esc(state.form.email)}</b>. CJ will be in touch with the exact meeting point.</p>
    <a class="btn btn--block btn--ghost" href="${icsHref(booking)}" download="session-with-cj.ics">Add to calendar</a>
    <button class="btn btn--block" type="button" data-close-done>Done</button>`;
  body.querySelector('[data-close-done]').addEventListener('click', () => dialog.close());
  document.dispatchEvent(new CustomEvent('booking:confirmed', { detail: { type: state.type.slug } })); // for analytics later
  // A fresh start next time, but keep name/email for a second booking in the same visit.
  state.days = [];
  state.nextFrom = null;
  focusTitle();
}

// ---------- Public ----------
export function openSheet({ opener = null, type = '' } = {}) {
  if (!dialog) build();
  const keepForm = state?.form;
  state = {
    opener,
    preselect: type,
    types: [],
    type: null,
    days: [],
    nextFrom: null,
    day: null,
    timezone: 'UTC',
    form: keepForm || { name: '', email: '', contact: '', location: 'gym', address: '', notes: '', consent: false },
  };
  if (location.hash !== '#book') {
    history.pushState({ sheet: true }, '', '#book');
    pushedHistory = true;
  }
  document.documentElement.classList.add('sheet-open');
  dialog.showModal();
  start();
}
