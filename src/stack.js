// Stacking sections: each [data-stack] section is position: sticky (see main.css), so the section
// right after it slides up over it. This script does two things:
//   --h      sets each section's height, so tall sections scroll fully before they stick
//   shade    fades a black layer over a section as the next one covers it
// Performance: the shade's opacity is set directly on its own compositor layer (will-change in CSS).
// Nothing on the section itself changes while scrolling, so its content (glass blur included) is never
// repainted. One passive scroll listener, batched to one update per frame; writes only on change.

export function initStack() {
  const items = [...document.querySelectorAll('[data-stack]')].filter((el) => el.nextElementSibling);
  if (!items.length) return;
  const covers = items.map((el) => el.nextElementSibling);

  const shades = items.map((el) => {
    const s = document.createElement('div');
    s.className = 'stack-shade';
    s.setAttribute('aria-hidden', 'true');
    el.append(s);
    return s;
  });

  const maxShade =
    parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--stack-shade')) || 0.65;
  const last = new Float32Array(shades.length).fill(-1);
  let vh = window.innerHeight;
  let queued = false;

  function measure() {
    vh = window.innerHeight;
    for (const el of items) el.style.setProperty('--h', `${el.offsetHeight}px`);
    update();
  }

  function update() {
    queued = false;
    for (let i = 0; i < shades.length; i++) {
      const nextTop = covers[i].getBoundingClientRect().top;
      const cover = Math.min(1, Math.max(0, (vh - nextTop) / vh));
      const rounded = Math.round(cover * 200) / 200;
      if (rounded !== last[i]) {
        last[i] = rounded;
        shades[i].style.opacity = rounded * maxShade;
      }
    }
  }

  const queue = () => {
    if (queued) return;
    queued = true;
    requestAnimationFrame(update);
  };

  window.addEventListener('scroll', queue, { passive: true });
  window.addEventListener('resize', queue, { passive: true });
  const ro = new ResizeObserver(measure);
  items.forEach((el) => ro.observe(el));
  measure();
}
