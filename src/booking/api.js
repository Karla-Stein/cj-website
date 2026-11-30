// The only place that talks to the Django booking API. Moving the API means changing config.js.
import { API_URL } from '../config.js';

export class ApiError extends Error {
  constructor(message, status, fields = {}) {
    super(message);
    this.status = status;
    this.fields = fields; // { fieldName: [{ message }] } from Django form errors
  }
}

async function request(path, options = {}) {
  let res;
  try {
    res = await fetch(`${API_URL}${path}`, { ...options, headers: { Accept: 'application/json', ...options.headers } });
  } catch {
    throw new ApiError("Couldn't reach the booking system. Check your connection and try again.", 0);
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(data.error || 'Something went wrong. Please try again.', res.status, data.fields);
  return data;
}

// Kept for the page's lifetime: fetched early by warmUp() so the sheet opens instantly.
let sessionTypes = null;
export const getSessionTypes = () => {
  sessionTypes ??= request('/api/session-types/')
    .then((d) => d.session_types)
    .catch((err) => {
      sessionTypes = null; // let the sheet try again
      throw err;
    });
  return sessionTypes;
};

// Wakes the database (Neon sleeps when idle) while the visitor is still reading,
// so the booking sheet's first steps don't wait for it. Errors are ignored here;
// the sheet retries and explains if the API is really down.
export const warmUp = () => getSessionTypes().catch(() => {});

// ignore: a booking token whose own time shouldn't count as busy (when moving that booking).
export const getSlots = (type, from, days = 14, ignore = '') =>
  request(`/api/slots/?${new URLSearchParams({ type, days, ...(from ? { from } : {}), ...(ignore ? { booking: ignore } : {}) })}`);

// Manage a booking: the token comes from the link in the confirmation email.
export const getBooking = (token) => request(`/api/bookings/${encodeURIComponent(token)}/`);

const post = (path, body = {}) =>
  request(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

export const cancelBooking = (token) => post(`/api/bookings/${encodeURIComponent(token)}/cancel/`).then((d) => d.booking);

export const rescheduleBooking = (token, start) =>
  post(`/api/bookings/${encodeURIComponent(token)}/reschedule/`, { start }).then((d) => d.booking);

export const createBooking = (body) =>
  request('/api/bookings/', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  }).then((d) => d.booking);
