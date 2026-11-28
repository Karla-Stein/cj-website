import { bindBookingButtons } from './booking.js';
import { initNav, initReveals, initInterestLinks } from './ui.js';
import { initWaitlist } from './waitlist.js';
import { initRing } from './carousel.js';

bindBookingButtons();
initNav();
initReveals();
initInterestLinks();
initWaitlist();
initRing();

const hero = document.querySelector('.hero');
const stage = hero?.querySelector('[data-hero-stage]');

function canUse3D() {
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return false;
  if (navigator.connection?.saveData) return false;
  try {
    const c = document.createElement('canvas');
    return !!c.getContext('webgl2');
  } catch {
    return false;
  }
}

function whenIdle(fn) {
  const run = () =>
    'requestIdleCallback' in window ? requestIdleCallback(fn, { timeout: 2000 }) : setTimeout(fn, 200);
  if (document.readyState === 'complete') run();
  else window.addEventListener('load', run, { once: true });
}

if (stage && canUse3D()) {
  whenIdle(async () => {
    try {
      await document.fonts.load('400 100px Anton');
      const { initHero } = await import('./hero/particles.js');
      await initHero({ hero, stage, onFail: () => hero.classList.remove('is-3d') });
    } catch (err) {
      // Static letters stay visible; the page is never blank.
      hero.classList.remove('is-3d');
      console.warn('3D hero disabled:', err);
    }
  });
}
