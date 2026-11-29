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

export const getSessionTypes = () => request('/api/session-types/').then((d) => d.session_types);

export const getSlots = (type, from, days = 14) =>
  request(`/api/slots/?${new URLSearchParams({ type, days, ...(from ? { from } : {}) })}`);

export const createBooking = (body) =>
  request('/api/bookings/', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  }).then((d) => d.booking);
