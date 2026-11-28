// Small page behaviours: solid nav on scroll, scroll reveals, and buttons that pre-fill the waitlist interest.

export function initNav() {
  const nav = document.querySelector('[data-nav]');
  if (!nav) return;
  const update = () => nav.classList.toggle('is-solid', window.scrollY > 24);
  update();
  window.addEventListener('scroll', update, { passive: true });
}

export function initReveals() {
  const els = document.querySelectorAll('.reveal');
  if (!('IntersectionObserver' in window)) {
    els.forEach((el) => el.classList.add('is-in'));
    return;
  }
  const io = new IntersectionObserver(
    (entries) => {
      for (const e of entries) {
        if (!e.isIntersecting) continue;
        e.target.classList.add('is-in');
        io.unobserve(e.target);
      }
    },
    { rootMargin: '0px 0px -10% 0px', threshold: 0.1 },
  );
  els.forEach((el) => io.observe(el));
}

export function initInterestLinks(select = document.querySelector('#f-interest')) {
  if (!select) return;
  for (const link of document.querySelectorAll('[data-interest]')) {
    link.addEventListener('click', () => {
      const value = link.dataset.interest;
      if ([...select.options].some((o) => o.value === value)) select.value = value;
    });
  }
}
