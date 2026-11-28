// Single entry point for every "Book a Session" button.
// Today: Calendly popup. Later: swap the body of openBooking() for the Django booking flow.
import { CALENDLY_URL } from './config.js';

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
    widgetPromise = null; // allow a retry on the next click
    throw err;
  });
  return widgetPromise;
}

function openInNewTab() {
  window.open(CALENDLY_URL, '_blank', 'noopener');
}

export async function openBooking() {
  try {
    const Calendly = await loadCalendly();
    Calendly.initPopupWidget({ url: CALENDLY_URL });
  } catch {
    openInNewTab();
  }
}

export function bindBookingButtons(root = document) {
  for (const el of root.querySelectorAll('[data-book]')) {
    if (el.tagName === 'A') el.href = CALENDLY_URL;

    // Warm the widget as soon as intent shows, so the popup opens fast.
    const prefetch = () => loadCalendly().catch(() => {});
    el.addEventListener('pointerdown', prefetch, { once: true, passive: true });
    el.addEventListener('focus', prefetch, { once: true });

    el.addEventListener('click', (e) => {
      // Let modified clicks (new tab etc.) behave like a normal link.
      if (e.metaKey || e.ctrlKey || e.shiftKey || e.button === 1) return;
      e.preventDefault();
      openBooking();
    });
  }
}
