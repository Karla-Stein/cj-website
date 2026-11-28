// 3D story ring: CSS 3D transforms driven by a small spring/inertia simulation.
// Progressive enhancement: without JS, with reduced motion, or without 3D support the
// markup stays a plain horizontal swipe row (see .timeline in main.css).
//
// Input: drag / swipe / flick (pointer events), horizontal trackpad wheel, arrow keys,
// prev/next buttons, tapping a side card. Gently auto-advances until the first interaction.
// The rAF loop only runs while something moves and the ring is on screen.

const SPRING = 90; // pull towards the snapped card
const DAMPING = 17; // ≈ critically damped: settles without wobble
const FLICK = 0.32; // s of momentum carried into the snap target on release
const DRAG_THRESHOLD = 6; // px before a press counts as a drag (and swallows the click)
const AUTO_EVERY = 3200; // ms between auto-advances
const MAX_TILT = 4; // deg of lean while spinning fast

const mod = (n, m) => ((n % m) + m) % m;

export function initRing(root = document) {
  const stage = root.querySelector('[data-ring-stage]');
  const list = stage?.querySelector('[data-ring]');
  if (!stage || !list) return;
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  if (!CSS.supports('transform-style', 'preserve-3d')) return;

  const section = stage.closest('section');
  const items = [...list.children];
  const N = items.length;
  const STEP = 360 / N;
  const hud = section.querySelector('[data-ring-hud]');
  const countEl = hud?.querySelector('[data-ring-count]');
  const totalEl = hud?.querySelector('[data-ring-total]');
  const hint = hud?.querySelector('[data-ring-hint]');
  if (totalEl) totalEl.textContent = String(N).padStart(2, '0');

  section.classList.add('is-ring');
  stage.tabIndex = 0;
  stage.setAttribute('role', 'region');
  stage.setAttribute('aria-roledescription', 'carousel');
  stage.setAttribute('aria-label', "CJ's story. Use left and right arrow keys to spin.");

  // ---------- Double-sided cards: wrap each card's content as the front, add a copy as the back ----------
  const decorative = (el) => {
    el.setAttribute('aria-hidden', 'true');
    el.inert = true; // copies are visual only: no focus, no clicks on their links
    return el;
  };
  for (const li of items) {
    const face = document.createElement('div');
    face.className = 'stop__face';
    face.append(...li.childNodes);
    const shade = document.createElement('div');
    shade.className = 'stop__shade';
    face.append(shade);
    const back = decorative(face.cloneNode(true));
    back.className = 'stop__back';
    li.append(face, back);
  }

  // ---------- Mirror: the same ring, reflected in 3D under the floor ----------
  const mirror = decorative(document.createElement('ol'));
  mirror.className = 'timeline ring-mirror';
  const mirrorItems = items.map((li) => {
    const m = document.createElement('li');
    m.className = li.className;
    m.append(li.querySelector('.stop__face').cloneNode(true));
    mirror.append(m);
    return m;
  });
  const floor = decorative(document.createElement('div'));
  floor.className = 'ring-floor';
  stage.prepend(floor, mirror); // behind the real ring

  // Shade layers, written directly each frame (front, back and mirror copies).
  const shadeOf = (el) => [...el.querySelectorAll('.stop__shade')];
  const ringShades = items.map(shadeOf);
  const mirrorShades = mirrorItems.map(shadeOf);
  const ringShade =
    parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--ring-shade')) || 0.72;
  const lastDepth = new Float32Array(N).fill(-1);

  // ---------- State (angles in degrees; +angle brings the next card to the front) ----------
  let angle = 0;
  let vel = 0;
  let target = 0;
  let width = 240;
  let radius = 300;
  let mirrorShift = 0; // px: reflects the ring about the floor line under the cards
  let active = -1;
  let interacted = false;

  // ---------- Layout ----------
  function layout() {
    width = Math.round(Math.min(320, Math.max(190, stage.clientWidth * 0.58)));
    // Radius so neighbouring cards sit edge to edge, plus a small gap.
    radius = Math.round((width / 2 / Math.tan(Math.PI / N)) * 1.12);
    stage.style.setProperty('--card-w', `${width}px`);
    items.forEach((el, i) => {
      const t = `rotateY(${i * STEP}deg) translateZ(${radius}px)`;
      el.style.transform = t;
      mirrorItems[i].style.transform = t;
    });
    // Mirror about the plane y = cardHeight + gap. With the transform origin at the card centre,
    // translateY(h + 2·gap) then scaleY(-1) maps every point y to 2·(h + gap) − y.
    const gap = parseFloat(getComputedStyle(stage).getPropertyValue('--mirror-gap')) || 0;
    mirrorShift = width * 1.25 + 2 * gap;
    render();
  }

  // ---------- Render ----------
  function render() {
    const tilt = Math.max(-MAX_TILT, Math.min(MAX_TILT, vel * -0.012));
    const ring = `translateZ(${-radius}px) rotateZ(${tilt}deg) rotateY(${-angle}deg)`;
    list.style.transform = ring;
    mirror.style.transform = `translateY(${mirrorShift}px) scaleY(-1) ${ring}`;

    for (let i = 0; i < N; i++) {
      const rel = mod(i * STEP - angle + 180, 360) - 180; // -180…180, 0 = front
      const depth = Math.round(((1 - Math.cos((rel * Math.PI) / 180)) / 2) * 200) / 200; // 0 front … 1 back
      if (depth === lastDepth[i]) continue;
      lastDepth[i] = depth;
      const shade = String(depth * ringShade);
      for (const s of ringShades[i]) s.style.opacity = shade;
      for (const s of mirrorShades[i]) s.style.opacity = shade;
      // Only cards on the near side reflect; fully faded reflections are not drawn at all.
      const m = mirrorItems[i].style;
      const reflect = Math.min(1, Math.max(0, (0.55 - depth) * 4));
      m.opacity = String(reflect);
      m.visibility = reflect > 0 ? '' : 'hidden';
    }

    const idx = mod(Math.round(angle / STEP), N);
    if (idx !== active) {
      if (active >= 0) setActive(items[active], false);
      setActive(items[idx], true);
      active = idx;
      if (countEl) countEl.textContent = String(idx + 1).padStart(2, '0');
    }
  }

  function setActive(el, on) {
    el.classList.toggle('is-active', on);
    if (on) el.setAttribute('aria-current', 'true');
    else el.removeAttribute('aria-current');
    // Only the front card's links are reachable by keyboard.
    for (const a of el.querySelector('.stop__face').querySelectorAll('a, button')) a.tabIndex = on ? 0 : -1;
  }

  // ---------- Loop ----------
  let raf = 0;
  let last = 0;
  let dragging = false;
  let onScreen = false;

  function frame(now) {
    raf = 0;
    const dt = Math.min((now - (last || now)) / 1000, 1 / 30) || 1 / 60;
    last = now;

    if (!dragging) {
      const acc = (target - angle) * SPRING - vel * DAMPING;
      vel += acc * dt;
      angle += vel * dt;
      if (Math.abs(target - angle) < 0.02 && Math.abs(vel) < 0.05) {
        angle = target;
        vel = 0;
      }
    }
    render();
    if (dragging || angle !== target) kick();
    else last = 0;
  }

  function kick() {
    if (!raf && onScreen && !document.hidden) raf = requestAnimationFrame(frame);
  }

  // ---------- Navigation ----------
  function goTo(index) {
    const cur = Math.round(target / STEP);
    let diff = mod(index - cur, N);
    if (diff > N / 2) diff -= N; // shortest way round
    target = (cur + diff) * STEP;
    kick();
  }
  const nudge = (dir) => {
    target = (Math.round(target / STEP) + dir) * STEP;
    kick();
  };

  function userInteracted() {
    if (interacted) return;
    interacted = true;
    clearInterval(autoTimer);
    hint?.classList.add('is-hidden');
  }

  // ---------- Pointer: drag, flick, tap ----------
  let startX = 0;
  let startAngle = 0;
  let lastX = 0;
  let lastT = 0;
  let moved = false;
  let pointerId = null;

  stage.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 || pointerId !== null) return;
    pointerId = e.pointerId;
    startX = lastX = e.clientX;
    lastT = e.timeStamp;
    startAngle = angle;
    moved = false;
    vel = 0;
  });

  stage.addEventListener('pointermove', (e) => {
    if (e.pointerId !== pointerId) return;
    const dx = e.clientX - startX;
    if (!moved) {
      if (Math.abs(dx) < DRAG_THRESHOLD) return;
      moved = true;
      dragging = true;
      userInteracted();
      stage.classList.add('is-dragging');
      try {
        stage.setPointerCapture(pointerId); // keep the drag when the finger leaves the stage
      } catch {
        /* capture refused (e.g. pointer already gone): the drag still works inside the stage */
      }
    }
    const degPerPx = STEP / width; // one card width of drag = one card
    angle = startAngle - dx * degPerPx;
    const dt = Math.max(1, e.timeStamp - lastT) / 1000;
    const instant = (-(e.clientX - lastX) * degPerPx) / dt;
    vel = vel * 0.6 + instant * 0.4;
    lastX = e.clientX;
    lastT = e.timeStamp;
    kick();
  });

  function release(e) {
    if (e.pointerId !== pointerId) return;
    pointerId = null;
    if (!dragging) return;
    dragging = false;
    stage.classList.remove('is-dragging');
    // A pause before letting go kills the flick.
    if (e.timeStamp - lastT > 80) vel = 0;
    target = Math.round((angle + vel * FLICK) / STEP) * STEP;
    kick();
  }
  stage.addEventListener('pointerup', release);
  stage.addEventListener('pointercancel', release); // browser took over (vertical scroll)

  // Swallow the click that ends a drag; a plain tap on a side card spins it to the front.
  stage.addEventListener(
    'click',
    (e) => {
      if (moved) {
        e.preventDefault();
        e.stopPropagation();
        moved = false;
        return;
      }
      const card = e.target.closest('.stop');
      const i = items.indexOf(card);
      if (i >= 0 && i !== active) {
        e.preventDefault();
        e.stopPropagation();
        userInteracted();
        goTo(i);
      }
    },
    true,
  );

  // ---------- Trackpad (horizontal wheel) ----------
  let wheelTimer = 0;
  stage.addEventListener(
    'wheel',
    (e) => {
      if (Math.abs(e.deltaX) <= Math.abs(e.deltaY)) return; // vertical: let the page scroll
      e.preventDefault();
      userInteracted();
      dragging = true;
      angle += (e.deltaX * STEP) / width;
      vel = 0;
      kick();
      clearTimeout(wheelTimer);
      wheelTimer = setTimeout(() => {
        dragging = false;
        target = Math.round(angle / STEP) * STEP;
        kick();
      }, 120);
    },
    { passive: false },
  );

  // ---------- Keyboard + buttons ----------
  stage.addEventListener('keydown', (e) => {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
    e.preventDefault();
    userInteracted();
    nudge(e.key === 'ArrowRight' ? 1 : -1);
  });
  hud?.querySelector('[data-ring-prev]')?.addEventListener('click', () => {
    userInteracted();
    nudge(-1);
  });
  hud?.querySelector('[data-ring-next]')?.addEventListener('click', () => {
    userInteracted();
    nudge(1);
  });

  // ---------- Auto-advance (until the visitor touches it) ----------
  const autoTimer = setInterval(() => {
    if (!interacted && onScreen && !document.hidden && !dragging) nudge(1);
  }, AUTO_EVERY);

  // ---------- Visibility + resize ----------
  new IntersectionObserver(([entry]) => {
    onScreen = entry.isIntersecting;
    if (onScreen) kick();
  }).observe(stage);
  document.addEventListener('visibilitychange', kick);

  let lastW = 0;
  new ResizeObserver(() => {
    if (stage.clientWidth === lastW) return; // ignore height-only changes (mobile URL bar)
    lastW = stage.clientWidth;
    layout();
  }).observe(stage);

  layout();
}
