// Particle "CJ" hero. Loaded lazily by main.js via dynamic import().
// At rest CJ is solid (a textured quad drawn from the same raster the particles are sampled from,
// so both line up exactly). When the pointer disturbs it, the solid letters fade out and the
// particles scatter; once they settle home, the letters turn solid again and rendering stops.
// One Points draw call + one quad; spring physics on the CPU in typed arrays; zero per-frame allocations.
import {
  AdditiveBlending,
  BufferAttribute,
  BufferGeometry,
  CanvasTexture,
  Color,
  DynamicDrawUsage,
  LinearFilter,
  Mesh,
  MeshBasicMaterial,
  OrthographicCamera,
  PlaneGeometry,
  Points,
  SRGBColorSpace,
  Scene,
  ShaderMaterial,
  WebGLRenderer,
} from 'three';
import { drawText, sampleText } from './sampleText.js';

const TEXT = 'CJ.';
const ACCENT_CHARS = 1; // the "." is drawn in the accent colour, like the nav wordmark
const FONT = 'Anton, Impact, sans-serif';

// Physics tuning (units: CSS px and seconds)
const SPRING = 70; // pull towards home
const DAMPING = 9; // < 2*sqrt(SPRING) → a little overshoot on the snap back
const REPEL = 14000; // push strength at the pointer centre
const BURST = 1100; // one-off velocity kick on tap / click
const SLEEP_EPS = 0.02; // energy below which the sim sleeps
const SCATTER_E = 9; // energy (≈ 3px offset) above which CJ counts as dispersed
const FADE_OUT = 0.08; // s: solid → particles, fast so the break-up feels instant
const FADE_IN = 0.45; // s: particles → solid, once everything is back home

function deviceTier() {
  const cores = navigator.hardwareConcurrency || 4;
  const mem = navigator.deviceMemory || 4;
  const mobile = Math.min(screen.width, screen.height) < 768;
  const low = cores <= 4 || mem <= 3;
  if (mobile) return { count: low ? 3500 : 6000, maxDpr: low ? 1.5 : 2 };
  return { count: low ? 7000 : 11000, maxDpr: 2 };
}

const vertexShader = /* glsl */ `
  attribute vec3 aHome;
  attribute float aSize;
  attribute float aSeed;
  attribute float aAccent;
  uniform float uTime;
  uniform float uPixelRatio;
  uniform float uSizeScale;
  varying float vAlpha;
  varying float vHeat;
  varying float vSeed;
  varying float vAccent;

  void main() {
    vec3 p = position;
    vAccent = aAccent;
    vHeat = clamp(length(p.xy - aHome.xy) / 70.0, 0.0, 1.0);

    // Idle shimmer: sub-pixel drift so the letters feel alive when at rest.
    float ph = aSeed * 6.2831;
    p.xy += vec2(sin(uTime * 1.3 + ph), cos(uTime * 1.1 + ph * 2.0)) * 0.6;

    gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
    gl_PointSize = aSize * uSizeScale * uPixelRatio * (1.0 + vHeat * 0.5);

    float base = 0.5 + 0.5 * fract(aSeed * 7.13);
    vAlpha = base * (0.85 + 0.15 * sin(uTime * 2.0 + aSeed * 40.0));
    vSeed = aSeed;
  }
`;

const fragmentShader = /* glsl */ `
  uniform vec3 uColor;
  uniform vec3 uAccent;
  uniform float uSolid;
  varying float vAlpha;
  varying float vHeat;
  varying float vSeed;
  varying float vAccent;

  void main() {
    float r = length(gl_PointCoord - 0.5);
    if (r > 0.5) discard;
    float a = smoothstep(0.5, 0.1, r) * vAlpha * (1.0 - uSolid);
    float accentMix = max(max(vHeat, step(0.95, vSeed)), vAccent);
    gl_FragColor = vec4(mix(uColor, uAccent, accentMix), a);
    #include <colorspace_fragment>
  }
`;

export async function initHero({ hero, stage, onFail }) {
  const tier = deviceTier();
  let count = tier.count;
  let drawCount = count;
  let dpr = Math.min(window.devicePixelRatio || 1, tier.maxDpr);

  const mark = stage.querySelector('.hero__mark');
  const canvasBox = () => canvas.getBoundingClientRect();

  const renderer = new WebGLRenderer({
    antialias: false,
    alpha: true,
    powerPreference: 'high-performance',
  });
  renderer.setPixelRatio(dpr);
  renderer.setClearColor(0x000000, 0);
  const canvas = renderer.domElement;
  canvas.className = 'hero__canvas';
  canvas.setAttribute('aria-hidden', 'true');
  // The canvas bleeds past the side gutters (see CSS) so scattered particles aren't clipped.
  stage.appendChild(canvas);
  let { width, height } = canvasBox();
  renderer.setSize(width, height, false);

  const scene = new Scene();
  const camera = new OrthographicCamera(-width / 2, width / 2, height / 2, -height / 2, -10, 10);

  // ---------- Geometry ----------
  const positions = new Float32Array(count * 3);
  const homes = new Float32Array(count * 3);
  const velocities = new Float32Array(count * 2);
  const sizes = new Float32Array(count);
  const seeds = new Float32Array(count);
  const accents = new Float32Array(count);
  for (let i = 0; i < count; i++) {
    sizes[i] = 0.7 + Math.random() * 0.7;
    seeds[i] = Math.random();
  }

  const geometry = new BufferGeometry();
  const posAttr = new BufferAttribute(positions, 3).setUsage(DynamicDrawUsage);
  const homeAttr = new BufferAttribute(homes, 3);
  geometry.setAttribute('position', posAttr);
  geometry.setAttribute('aHome', homeAttr);
  geometry.setAttribute('aSize', new BufferAttribute(sizes, 1));
  geometry.setAttribute('aSeed', new BufferAttribute(seeds, 1));
  const accentAttr = new BufferAttribute(accents, 1);
  geometry.setAttribute('aAccent', accentAttr);

  const css = getComputedStyle(document.documentElement);
  const particleCss = css.getPropertyValue('--color-particle').trim() || '#f2efe9';
  const accentCss = css.getPropertyValue('--color-accent').trim() || '#ff5a36';
  const material = new ShaderMaterial({
    vertexShader,
    fragmentShader,
    uniforms: {
      uTime: { value: 0 },
      uPixelRatio: { value: dpr },
      uSizeScale: { value: 2 },
      uSolid: { value: 1 },
      uColor: { value: new Color(particleCss) },
      uAccent: { value: new Color(accentCss) },
    },
    transparent: true,
    depthTest: false,
    depthWrite: false,
    blending: AdditiveBlending,
  });

  const points = new Points(geometry, material);
  points.frustumCulled = false;
  points.renderOrder = 1;
  scene.add(points);

  // ---------- Solid letters ----------
  // White material: the texture carries the real colours (letters + orange dot).
  const solidMaterial = new MeshBasicMaterial({
    transparent: true,
    depthTest: false,
    depthWrite: false,
    premultipliedAlpha: true, // pairs with the premultiplied texture: no dark fringe on the glyph edges
  });
  const solidGeometry = new PlaneGeometry(1, 1);
  const solid = new Mesh(solidGeometry, solidMaterial);
  solid.renderOrder = 0;
  scene.add(solid);
  let solidTexture = null;

  // Redraw the text exactly where sampleText drew it, at device resolution so it stays crisp.
  function drawSolid(draw, w, h) {
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(w * dpr));
    c.height = Math.max(1, Math.round(h * dpr));
    const ctx = c.getContext('2d');
    ctx.scale(c.width / w, c.height / h);
    ctx.font = `400 ${draw.size}px ${FONT}`;
    drawText(ctx, TEXT, ACCENT_CHARS, draw.x, draw.y, particleCss, accentCss);

    // New texture per layout: a resized canvas can't reuse the old GPU allocation.
    solidTexture?.dispose();
    solidTexture = new CanvasTexture(c);
    solidTexture.colorSpace = SRGBColorSpace;
    solidTexture.generateMipmaps = false; // drawn 1:1, never minified
    solidTexture.minFilter = LinearFilter;
    solidTexture.premultiplyAlpha = true;
    solidMaterial.map = solidTexture;
    solidMaterial.needsUpdate = true;
    solid.scale.set(w, h, 1);
  }

  let repelRadius = 80;

  function layout(scatter) {
    // Same size as the static letters, so the crossfade doesn't jump.
    const fontSize = mark ? parseFloat(getComputedStyle(mark).fontSize) : 0;
    const { points: sampled, accent, area, draw } = sampleText({
      text: TEXT, font: FONT, width, height, count, fontSize, accentChars: ACCENT_CHARS,
    });
    homes.set(sampled);
    homeAttr.needsUpdate = true;
    accents.set(accent);
    accentAttr.needsUpdate = true;
    drawSolid(draw, Math.max(1, Math.round(width)), Math.max(1, Math.round(height)));
    needsRender = true;
    // Point size from average spacing so density looks the same on every screen.
    const spacing = Math.sqrt(area / drawCount);
    material.uniforms.uSizeScale.value = Math.max(1.6, Math.min(4, spacing * 1.5));
    repelRadius = Math.max(55, Math.min(120, Math.min(width, height) * 0.2));

    if (scatter) {
      // Intro: start scattered around the stage, then assemble.
      const spread = Math.max(width, height);
      for (let i = 0; i < count; i++) {
        const a = Math.random() * Math.PI * 2;
        const d = spread * (0.3 + Math.random() * 0.5);
        positions[i * 3] = homes[i * 3] + Math.cos(a) * d;
        positions[i * 3 + 1] = homes[i * 3 + 1] + Math.sin(a) * d;
      }
      posAttr.needsUpdate = true;
    } else {
      // Start (or re-layout) at rest: solid, no fly-in.
      positions.set(homes);
      velocities.fill(0);
      posAttr.needsUpdate = true;
    }
    awake = true;
  }

  // ---------- Pointer ----------
  const pointer = { x: 0, y: 0, vx: 0, vy: 0, active: false, burst: false, t: 0 };
  let rect = canvasBox();
  const refreshRect = () => (rect = canvasBox());

  function toLocal(e) {
    const x = e.clientX - rect.left - rect.width / 2;
    const y = rect.height / 2 - (e.clientY - rect.top);
    const now = e.timeStamp;
    const dt = Math.max(1, now - pointer.t) / 1000;
    if (pointer.active) {
      // Smoothed pointer velocity (px/s) for swipe-strength scattering.
      pointer.vx = pointer.vx * 0.6 + ((x - pointer.x) / dt) * 0.4;
      pointer.vy = pointer.vy * 0.6 + ((y - pointer.y) / dt) * 0.4;
    }
    pointer.x = x;
    pointer.y = y;
    pointer.t = now;
  }

  const onMove = (e) => {
    toLocal(e);
    pointer.active = true;
    awake = true;
  };
  const onDown = (e) => {
    refreshRect();
    pointer.active = false;
    toLocal(e);
    pointer.vx = pointer.vy = 0;
    pointer.active = true;
    pointer.burst = true;
    awake = true;
  };
  const onEnd = () => {
    pointer.active = false;
    pointer.vx = pointer.vy = 0;
  };

  const opts = { passive: true };
  hero.addEventListener('pointermove', onMove, opts);
  hero.addEventListener('pointerdown', onDown, opts);
  hero.addEventListener('pointerleave', onEnd, opts);
  hero.addEventListener('pointercancel', onEnd, opts); // fires when the browser takes over to scroll
  hero.addEventListener('pointerup', (e) => e.pointerType !== 'mouse' && onEnd(), opts);
  hero.addEventListener('pointerenter', refreshRect, opts);
  window.addEventListener('scroll', refreshRect, opts);

  // ---------- Simulation ----------
  let awake = true;
  let energy = 0;
  let needsRender = true;

  function step(dt) {
    const R = repelRadius;
    const R2 = R * R;
    const px = pointer.x;
    const py = pointer.y;
    const speed = Math.min(Math.hypot(pointer.vx, pointer.vy), 3000);
    const repel = REPEL * (1 + speed / 600);
    const active = pointer.active;
    const burst = pointer.burst;
    const BR = R * 1.8;
    const BR2 = BR * BR;
    pointer.burst = false;

    energy = 0;
    for (let i = 0; i < drawCount; i++) {
      const i3 = i * 3;
      const i2 = i * 2;
      let x = positions[i3];
      let y = positions[i3 + 1];
      let vx = velocities[i2];
      let vy = velocities[i2 + 1];
      const hx = homes[i3] - x;
      const hy = homes[i3 + 1] - y;

      let ax = hx * SPRING - vx * DAMPING;
      let ay = hy * SPRING - vy * DAMPING;

      if (active || burst) {
        const dx = x - px;
        const dy = y - py;
        const d2 = dx * dx + dy * dy;
        if (active && d2 < R2 && d2 > 0.0001) {
          const d = Math.sqrt(d2);
          const f = 1 - d / R;
          const s = (repel * f * f) / (d * sizes[i]); // smaller = lighter = flies further
          ax += dx * s;
          ay += dy * s;
        }
        if (burst && d2 < BR2 && d2 > 0.0001) {
          const d = Math.sqrt(d2);
          const k = (BURST * (1 - d / BR) * (0.6 + Math.random() * 0.8)) / d;
          vx += dx * k;
          vy += dy * k;
        }
      }

      vx += ax * dt;
      vy += ay * dt;
      x += vx * dt;
      y += vy * dt;

      positions[i3] = x;
      positions[i3 + 1] = y;
      velocities[i2] = vx;
      velocities[i2 + 1] = vy;

      const e = vx * vx + vy * vy + hx * hx + hy * hy;
      if (e > energy) energy = e;
    }
    posAttr.needsUpdate = true;

    // Pointer velocity decays when the pointer is still.
    pointer.vx *= 0.85;
    pointer.vy *= 0.85;

    if (!active && energy < SLEEP_EPS) {
      positions.set(homes);
      velocities.fill(0);
      energy = 0;
      awake = false;
    }
  }

  // ---------- Adaptive quality ----------
  let frames = 0;
  let sampleTime = 0;
  let downgrades = 0;
  function adapt(deltaMs) {
    frames++;
    if (frames < 30 || deltaMs > 100) return; // skip warm-up and tab-switch gaps
    sampleTime += deltaMs;
    if (frames < 120) return;
    const avg = sampleTime / (frames - 30);
    frames = 0;
    sampleTime = 0;
    if (avg > 21 && downgrades < 2) {
      downgrades++;
      drawCount = Math.floor(drawCount * 0.6);
      geometry.setDrawRange(0, drawCount);
      dpr = Math.max(1, dpr - 0.5);
      renderer.setPixelRatio(dpr);
      renderer.setSize(width, height, false);
      material.uniforms.uPixelRatio.value = dpr;
      material.uniforms.uSizeScale.value *= 1.2; // keep the letters looking filled
      needsRender = true;
    }
  }

  // ---------- Loop ----------
  let last = 0;
  const uSolid = material.uniforms.uSolid;
  function frame(now) {
    const deltaMs = last ? now - last : 16.7;
    last = now;
    material.uniforms.uTime.value = now / 1000;

    if (awake) {
      // Fixed substeps keep the spring stable after a dropped frame.
      let t = Math.min(deltaMs / 1000, 1 / 20);
      while (t > 0.0001) {
        const dt = Math.min(t, 1 / 60);
        step(dt);
        t -= dt;
      }
    }

    // Solid while at rest, particles while disturbed.
    const target = awake && energy > SCATTER_E ? 0 : 1;
    const prev = uSolid.value;
    const sec = Math.min(deltaMs / 1000, 0.1);
    if (target < prev) uSolid.value = Math.max(target, prev - sec / FADE_OUT);
    else if (target > prev) uSolid.value = Math.min(target, prev + sec / FADE_IN);
    solidMaterial.opacity = uSolid.value;

    // Fully solid and unchanged → the canvas already shows the right image; skip the GPU entirely.
    if (needsRender || uSolid.value < 1 || uSolid.value !== prev) {
      needsRender = false;
      adapt(deltaMs);
      renderer.render(scene, camera);
    }
  }

  let visible = true;
  let running = false;
  function updateLoop() {
    const shouldRun = visible && !document.hidden;
    if (shouldRun === running) return;
    running = shouldRun;
    last = 0;
    renderer.setAnimationLoop(running ? frame : null);
  }

  const io = new IntersectionObserver(([entry]) => {
    visible = entry.isIntersecting;
    updateLoop();
  });
  io.observe(hero);
  document.addEventListener('visibilitychange', updateLoop);

  // ---------- Resize ----------
  let resizeTimer = 0;
  const ro = new ResizeObserver(() => {
    const { width: w, height: h } = canvasBox();
    if (w === width && Math.abs(h - height) < 2) return;
    const relayout = w !== width || Math.abs(h - height) > 40;
    width = w;
    height = h;
    renderer.setSize(width, height, false);
    camera.left = -width / 2;
    camera.right = width / 2;
    camera.top = height / 2;
    camera.bottom = -height / 2;
    camera.updateProjectionMatrix();
    needsRender = true;
    refreshRect();
    // Re-sample only on real layout changes; ignores mobile URL-bar height jitter.
    if (relayout) {
      clearTimeout(resizeTimer);
      resizeTimer = setTimeout(() => layout(false), 150);
    }
  });

  // ---------- Failure handling ----------
  function destroy() {
    renderer.setAnimationLoop(null);
    io.disconnect();
    ro.disconnect();
    geometry.dispose();
    material.dispose();
    solidGeometry.dispose();
    solidMaterial.dispose();
    solidTexture?.dispose();
    renderer.dispose();
    canvas.remove();
  }
  canvas.addEventListener('webglcontextlost', () => {
    destroy();
    onFail?.();
  });

  // ---------- Start ----------
  layout(false);
  await renderer.compileAsync(scene, camera);
  ro.observe(canvas);
  updateLoop();
  // Reveal on the next frame so the fade-in transition runs.
  requestAnimationFrame(() => hero.classList.add('is-3d'));

  return { destroy };
}
