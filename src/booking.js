// Single entry point for every "Book a Session" button ([data-book], optionally data-book="<session slug>").
// Our own booking sheet (Django API) when API_URL is set; Calendly as the fallback.
// Links to #book (e.g. from the Instagram bio) open the sheet straight away.
import { API_URL, CALENDLY_URL } from './config.js';

// ---------- Our booking sheet (code loaded on first use, so the first screen stays light) ----------
let sheetPromise = null;
const loadSheet = () => {
  sheetPromise ??= import('./booking/sheet.js').catch((err) => {
    sheetPromise = null; // allow a retry
    throw err;
  });
  return sheetPromise;
};

// ---------- Calendly fallback ----------
const WIDGET_JS = 'https://assets.calendly.com/assets/external/widget.js';
const WIDGET_CSS = 'https://assets.calendly.com/assets/external/widget.css';
let widgetPromise = null;

function loadCalendly() {
  if (window.Calendly) return Promise.resolve(window.Calendly);
  if (widgetPromise) return widgetPromise;
  const css = document.createElement('link');
  css.rel = 'stylesheet';
  css.href = WIDGET_CSS;
  document.head.appendChild(css);
  widgetPromise = new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = WIDGET_JS;
    script.async = true;
    script.onload = () => (window.Calendly ? resolve(window.Calendly) : reject(new Error('Calendly missing')));
    script.onerror = reject;
    document.head.appendChild(script);
  }).catch((err) => {
    widgetPromise = null;
    throw err;
  });
  return widgetPromise;
}

async function openCalendly() {
  try {
    (await loadCalendly()).initPopupWidget({ url: CALENDLY_URL });
  } catch {
    window.open(CALENDLY_URL, '_blank', 'noopener');
  }
}

// ---------- Public ----------
const useSheet = () => Boolean(API_URL);

export async function openBooking({ opener = null, type = '' } = {}) {
  document.dispatchEvent(new CustomEvent('booking:open')); // for analytics (Book a Session taps)
  if (!useSheet()) return openCalendly();
  try {
    const { openSheet } = await loadSheet();
    openSheet({ opener, type });
  } catch {
    if (CALENDLY_URL) openCalendly();
  }
}

export function bindBookingButtons(root = document) {
  for (const el of root.querySelectorAll('[data-book]')) {
    if (el.tagName === 'A') {
      el.href = useSheet() ? '#book' : CALENDLY_URL;
      if (useSheet()) el.removeAttribute('target');
    }
    // Warm up as soon as intent shows, so the sheet opens instantly.
    const prefetch = () => (useSheet() ? loadSheet() : loadCalendly()).catch(() => {});
    el.addEventListener('pointerdown', prefetch, { once: true, passive: true });
    el.addEventListener('focus', prefetch, { once: true });

    el.addEventListener('click', (e) => {
      if (e.metaKey || e.ctrlKey || e.shiftKey || e.button === 1) return; // new tab etc.
      e.preventDefault();
      openBooking({ opener: el, type: el.dataset.book });
    });
  }

  // Arriving on a #book link opens the sheet.
  if (useSheet() && location.hash === '#book') return openBooking();

  // Otherwise warm up the booking API once the page has loaded and the phone is idle,
  // so it never competes with the first screen.
  if (useSheet()) {
    const warm = () => import('./booking/api.js').then((m) => m.warmUp()).catch(() => {});
    const idle = () => ('requestIdleCallback' in window ? requestIdleCallback(warm, { timeout: 4000 }) : setTimeout(warm, 1500));
    if (document.readyState === 'complete') idle();
    else window.addEventListener('load', idle, { once: true });
  }
}
