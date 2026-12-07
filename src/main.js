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

// Hero photo: a slow CSS camera move (see .hero__photo in main.css). The hero is sticky, so once the next
// section has slid fully over it, pause the animation; resume when it's uncovered.
const hero = document.querySelector('.hero');
const next = hero?.nextElementSibling;
if (hero && next) {
  let queued = false;
  const check = () => {
    queued = false;
    hero.classList.toggle('is-covered', next.getBoundingClientRect().top <= 0);
  };
  window.addEventListener(
    'scroll',
    () => {
      if (!queued) {
        queued = true;
        requestAnimationFrame(check);
      }
    },
    { passive: true },
  );
  check();
}
