// Booking policy page: fill in the live rules from the admin (Booking rules), so the
// policy never contradicts what the booking system does. The HTML holds fallbacks.
import { API_URL } from './config.js';
import { bindBookingButtons } from './booking.js';

const hours = (n) => `${n} hour${n === 1 ? '' : 's'}`;

async function fillRules() {
  if (!API_URL) return;
  try {
    const res = await fetch(`${API_URL}/api/booking-rules/`, { headers: { Accept: 'application/json' } });
    if (!res.ok) return;
    const rules = await res.json();
    document.querySelectorAll('[data-rule="change_notice_hours"]').forEach((el) => {
      el.textContent = hours(rules.change_notice_hours);
    });
  } catch {
    /* keep the fallback text */
  }
}

bindBookingButtons();
fillRules();
