// Mobile menu: burger toggles a full-screen overlay of section links.
// Closes on link tap, Escape, or when the viewport grows to the desktop nav.

export function initMenu() {
  const toggle = document.querySelector('[data-menu-toggle]');
  const menu = document.querySelector('[data-menu]');
  if (!toggle || !menu) return;
  const root = document.documentElement;
  const desktop = window.matchMedia('(min-width: 54rem)');

  function setOpen(open, { focus = true } = {}) {
    root.classList.toggle('menu-open', open);
    menu.inert = !open;
    toggle.setAttribute('aria-expanded', String(open));
    toggle.setAttribute('aria-label', open ? 'Close menu' : 'Open menu');
    if (focus) (open ? menu.querySelector('a') : toggle).focus({ preventScroll: true });
  }

  // e.detail is 0 for keyboard-triggered clicks: only then move focus into the menu,
  // so touch users don't see the first link highlighted as if it were selected.
  toggle.addEventListener('click', (e) =>
    setOpen(!root.classList.contains('menu-open'), { focus: e.detail === 0 }),
  );

  // Section links: close first, then let the anchor jump happen with scrolling unlocked.
  for (const a of menu.querySelectorAll('a[href^="#"]')) {
    a.addEventListener('click', () => setOpen(false, { focus: false }));
  }
  // Book a Session opens Calendly on top; close the menu underneath.
  for (const b of menu.querySelectorAll('[data-book]')) {
    b.addEventListener('click', () => setOpen(false, { focus: false }));
  }

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && root.classList.contains('menu-open')) setOpen(false);
  });
  desktop.addEventListener('change', (e) => {
    if (e.matches) setOpen(false, { focus: false });
  });
}
