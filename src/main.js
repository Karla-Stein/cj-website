import { bindBookingButtons } from './booking.js';
import { initNav, initReveals, initInterestLinks, initGlass } from './ui.js';
import { initWaitlist } from './waitlist.js';
import { initRing } from './carousel.js';
import { initStack } from './stack.js';
import { initMenu } from './menu.js';

bindBookingButtons();
initNav();
initMenu();
initReveals();
initInterestLinks();
initWaitlist();
initRing();
initStack();
initGlass();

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
      const { initHero, loadPhoto } = await import('./hero/liquid.js');
      // Fetch the photo while the CSS letter intro finishes; allSettled, because a cancelled animation rejects.
      const intro = Promise.allSettled(stage.getAnimations({ subtree: true }).map((a) => a.finished));
      const [photo] = await Promise.all([loadPhoto(), intro]);
      await initHero({ hero, stage, photo, onFail: () => hero.classList.remove('is-3d') });
    } catch (err) {
      // Static letters stay visible; the page is never blank.
      hero.classList.remove('is-3d');
      console.warn('3D hero disabled:', err);
    }
  });
}
