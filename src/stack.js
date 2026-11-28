// Stacking sections: each [data-stack] section is position: sticky (see main.css), so the next one
// slides up over it. This script only feeds CSS three numbers per section:
//   --h      its height, so tall sections scroll fully before they stick
//   --cover  0…1, how much of the screen the next section has covered (drives shade + shrink)
//   transform-origin at the middle of its visible part, so the shrink looks centred
// One passive scroll listener, batched to one update per frame; writes only when a value changes.

export function initStack() {
  const items = [...document.querySelectorAll('[data-stack]')];
  if (items.length < 2) return;

  const last = new Float32Array(items.length).fill(-1);
  let vh = window.innerHeight;
  let queued = false;

  function measure() {
    vh = window.innerHeight;
    for (const el of items) {
      const h = el.offsetHeight; // layout height, unaffected by the scale transform
      el.style.setProperty('--h', `${h}px`);
      el.style.transformOrigin = `50% ${h > vh ? h - vh / 2 : h / 2}px`;
    }
    update();
  }

  function update() {
    queued = false;
    for (let i = 0; i < items.length - 1; i++) {
      const nextTop = items[i + 1].getBoundingClientRect().top;
      const cover = Math.min(1, Math.max(0, (vh - nextTop) / vh));
      const rounded = Math.round(cover * 500) / 500;
      if (rounded !== last[i]) {
        last[i] = rounded;
        items[i].style.setProperty('--cover', rounded);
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
