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

// Hero "living photo": the static photo is the page's first paint (and the fallback). Once the page is
// idle and the photo has decoded, the WebGL depth effect fades in over it. Skipped for reduced motion,
// Save-Data, or when WebGL2 isn't available.
const hero = document.querySelector('.hero');
const media = hero?.querySelector('[data-hero-media]');
const photo = hero?.querySelector('[data-hero-photo]');

function canUse3D() {
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return false;
  if (navigator.connection?.saveData) return false;
  try {
    return !!document.createElement('canvas').getContext('webgl2');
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

if (media && photo && canUse3D()) {
  whenIdle(async () => {
    try {
      await photo.decode();
      const { initLivingPhoto } = await import('./hero/living-photo.js');
      await initLivingPhoto({ hero, media, photo, onFail: () => hero.classList.remove('is-living') });
    } catch (err) {
      // The static photo stays: the page is never blank.
      hero.classList.remove('is-living');
      hero.querySelector('.hero__canvas')?.remove();
      console.warn('Living photo disabled:', err);
    }
  });
}
