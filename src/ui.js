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

// The Goals box asks for what CJ needs to know for each kind of enquiry.
const GOALS_HINTS = {
  'Fight prep & cornering': 'Fight date, discipline (MMA, boxing, BKFC), weight class, where the event is…',
};

export function initInterestLinks(select = document.querySelector('#f-interest')) {
  if (!select) return;
  const goals = document.querySelector('#f-goals');
  const defaultHint = goals?.placeholder || '';
  const updateHint = () => {
    if (goals) goals.placeholder = GOALS_HINTS[select.value] || defaultHint;
  };
  select.addEventListener('change', updateHint);
  for (const link of document.querySelectorAll('[data-interest]')) {
    link.addEventListener('click', () => {
      const value = link.dataset.interest;
      if ([...select.options].some((o) => o.value === value)) select.value = value;
      updateHint();
    });
  }
}

// Glass sheen follows the pointer on mouse/trackpad devices; touch keeps the default highlight.
export function initGlass() {
  if (!window.matchMedia('(hover: hover) and (pointer: fine)').matches) return;
  for (const el of document.querySelectorAll('.glass')) {
    el.addEventListener(
      'pointermove',
      (e) => {
        const r = el.getBoundingClientRect();
        el.style.setProperty('--mx', `${e.clientX - r.left}px`);
        el.style.setProperty('--my', `${e.clientY - r.top}px`);
      },
      { passive: true },
    );
    el.addEventListener('pointerleave', () => {
      el.style.removeProperty('--mx');
      el.style.removeProperty('--my');
    });
  }
}
