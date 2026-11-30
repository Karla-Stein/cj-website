// Waitlist / enquiry form. The single place that knows where sign-ups go.
// Today: Netlify Forms. Later: change submitWaitlist() to POST to the Django API.

const cleanRef = (v) => (v || '').toUpperCase().replace(/[^A-Z0-9_-]/g, '').slice(0, 24);

// Partner referral code from the link (e.g. https://site/?ref=HOTELNAME), kept for this visit only.
// Nothing is stored on the device, so no cookie consent is needed (see the privacy notice).
let ref = '';
try {
  ref = cleanRef(new URLSearchParams(location.search).get('ref'));
  localStorage.removeItem('cj_ref'); // clean up what an older version of the site stored
} catch { /* ignore */ }

export const currentRef = () => ref;

function initReferral(form) {
  const field = form.querySelector('[name="ref"]');
  const note = form.querySelector('[data-ref-note]');
  if (!field) return;
  const code = currentRef();
  if (!code) return;
  field.value = code;
  if (note) {
    note.textContent = `Referred by ${code}.`;
    note.hidden = false;
  }
}

async function submitWaitlist(form) {
  if (import.meta.env.DEV) {
    // Netlify Forms only exist on the deployed site.
    console.info('[waitlist] dev mode, not sent:', Object.fromEntries(new FormData(form)));
    return;
  }
  const res = await fetch('/', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams(new FormData(form)).toString(),
  });
  if (!res.ok) throw new Error(`Form submit failed: ${res.status}`);
}

export function initWaitlist() {
  const form = document.querySelector('[data-waitlist]');
  if (!form) return;
  const status = form.querySelector('[data-form-status]');
  const button = form.querySelector('[type="submit"]');
  initReferral(form);

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!form.reportValidity()) return;
    button.disabled = true;
    status.textContent = 'Sending…';
    status.classList.remove('is-error');
    try {
      await submitWaitlist(form);
      const done = document.createElement('p');
      done.className = 'form-done';
      done.setAttribute('tabindex', '-1');
      done.innerHTML = "<b>You're on the list.</b> CJ will be in touch.";
      form.replaceWith(done);
      done.focus();
    } catch (err) {
      console.warn(err);
      status.textContent = "Couldn't send. Check your connection and try again.";
      status.classList.add('is-error');
      button.disabled = false;
    }
  });
}
