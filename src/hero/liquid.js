// Liquid "CJ." hero. Loaded lazily by main.js via dynamic import().
// At rest the mark is solid and nothing renders. A swipe opens liquid holes in the letters that show a
// photo of CJ behind them; small drops fly off and fall, then it all melts closed and the loop stops.
// One swipe plays by itself after the intro, so phone visitors see the effect without touching anything.
// How: blobs are drawn on a small 2D canvas (alpha = hole strength, red/green = direction of the swipe);
// the shader wobbles that map, cuts it at a threshold for a liquid edge, and mixes letters and photo.
import {
  CanvasTexture,
  Color,
  LinearFilter,
  Mesh,
  OrthographicCamera,
  PlaneGeometry,
  SRGBColorSpace,
  Scene,
  ShaderMaterial,
  Texture,
  Vector2,
  Vector4,
  WebGLRenderer,
} from 'three';

const MAIN = 'CJ';
const ACCENT = '.'; // drawn in the accent colour, like the nav wordmark
const FONT = 'Anton, Impact, sans-serif';

const PHOTO = '/images/story-2-768.webp'; // also used by the story ring, so it is only downloaded once
const PHOTO_ASPECT = 768 / 960;
const PHOTO_FOCUS = 0.36; // height in the photo (0 top, 1 bottom) that sits in the middle of the stage

// Tuning
const MAP_SCALE = 0.35; // blob map resolution relative to css px
const MAX_BLOBS = 90;
const BLOB_LIFE = 1.5; // s until a blob has melted closed
const DROP_LIFE = 0.9; // s
const GRAVITY = 700; // css px / s²
const AUTO_TIME = 1.3; // s the automatic swipe takes

const vertexShader = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = vec4(position.xy, 0.0, 1.0); // the quad already spans the canvas
  }
`;

const fragmentShader = /* glsl */ `
  uniform sampler2D uMap;          // the letters
  uniform sampler2D uBlobs;
  uniform sampler2D uPhoto;
  uniform vec4 uPhotoRect;         // xy: bottom-left corner, zw: size (canvas uv)
  uniform vec2 uFade;              // soft photo edge (canvas uv)
  uniform vec3 uRim;
  uniform float uAspect;           // canvas width / height
  uniform float uTime;
  varying vec2 vUv;

  void main() {
    vec2 p = vec2(vUv.x * uAspect, vUv.y);
    vec2 wobble = vec2(
      sin(p.y * 13.0 + uTime * 2.1) + sin(p.y * 29.0 - p.x * 9.0 - uTime * 1.6) * 0.5,
      sin(p.x * 12.0 - uTime * 1.9) + sin(p.x * 27.0 + p.y * 11.0 + uTime * 1.4) * 0.5
    ) * 0.014;
    vec4 blob = texture2D(uBlobs, vUv + wobble / vec2(uAspect, 1.0));
    float hole = smoothstep(0.40, 0.46, blob.a);
    float rim = smoothstep(0.33, 0.40, blob.a) * (1.0 - hole);

    // Letters smear along the swipe around the hole. Canvas y points down, uv y points up.
    vec2 dir = (blob.rg - 0.5) * vec2(2.0, -2.0) * smoothstep(0.03, 0.42, blob.a);
    vec4 letters = texture2D(uMap, vUv - dir * vec2(0.12 / uAspect, 0.12));

    // The photo fades out at its own sides and at the top and bottom of the canvas.
    vec2 q = (vUv - uPhotoRect.xy) / uPhotoRect.zw;
    vec2 lo = max(uPhotoRect.xy, vec2(0.0));
    vec2 hi = min(uPhotoRect.xy + uPhotoRect.zw, vec2(1.0));
    vec2 edge = smoothstep(vec2(0.0), uFade, vUv - lo) * smoothstep(vec2(0.0), uFade, hi - vUv);
    float show = edge.x * edge.y;
    vec4 photo = vec4(texture2D(uPhoto, q).rgb * show, show);

    vec4 c = mix(letters, photo, hole);
    c = mix(c, vec4(uRim, 1.0), rim * show * 0.85);
    gl_FragColor = c;              // premultiplied
    #include <colorspace_fragment>
  }
`;

function tier() {
  const mobile = Math.min(screen.width, screen.height) < 768;
  const low = (navigator.hardwareConcurrency || 4) <= 4 || (navigator.deviceMemory || 4) <= 3;
  return { maxDpr: mobile && low ? 1.5 : 2 };
}

export async function loadPhoto() {
  const img = new Image();
  img.src = PHOTO;
  await img.decode();
  return img;
}

export async function initHero({ hero, stage, photo, onFail }) {
  const dpr = Math.min(window.devicePixelRatio || 1, tier().maxDpr);
  const mark = stage.querySelector('.hero__mark');
  const css = getComputedStyle(document.documentElement);
  const mainColor = css.getPropertyValue('--color-particle').trim() || '#f2efe9';
  const accentColor = css.getPropertyValue('--color-accent').trim() || '#ff5a36';

  const renderer = new WebGLRenderer({ antialias: false, alpha: true, powerPreference: 'high-performance' });
  renderer.setPixelRatio(dpr);
  renderer.setClearColor(0x000000, 0);
  const canvas = renderer.domElement;
  canvas.className = 'hero__canvas';
  canvas.setAttribute('aria-hidden', 'true');
  stage.appendChild(canvas); // bleeds past the side gutters (see CSS) so the liquid isn't clipped
  let { width, height } = canvas.getBoundingClientRect();
  renderer.setSize(width, height, false);

  const scene = new Scene();
  const camera = new OrthographicCamera();
  const blobCanvas = document.createElement('canvas');
  const blobCtx = blobCanvas.getContext('2d');
  const photoTexture = new Texture(photo);
  photoTexture.colorSpace = SRGBColorSpace;
  photoTexture.needsUpdate = true;
  const material = new ShaderMaterial({
    vertexShader,
    fragmentShader,
    uniforms: {
      uMap: { value: null },
      uBlobs: { value: null },
      uPhoto: { value: photoTexture },
      uPhotoRect: { value: new Vector4() },
      uFade: { value: new Vector2() },
      uRim: { value: new Color(accentColor) },
      uAspect: { value: 1 },
      uTime: { value: 0 },
    },
    transparent: true,
    premultipliedAlpha: true, // pairs with the premultiplied texture: no dark fringe on the glyph edges
    depthTest: false,
    depthWrite: false,
  });
  const geometry = new PlaneGeometry(2, 2);
  const quad = new Mesh(geometry, material);
  quad.frustumCulled = false;
  scene.add(quad);

  // ---------- The mark, drawn at device resolution ----------
  let texture = null;
  function drawMark() {
    const w = Math.max(1, Math.round(width));
    const h = Math.max(1, Math.round(height));
    const c = document.createElement('canvas');
    c.width = Math.round(w * dpr);
    c.height = Math.round(h * dpr);
    const ctx = c.getContext('2d');
    ctx.scale(dpr, dpr);

    // Same size as the static HTML letters, so the swap is invisible; shrink only if it wouldn't fit.
    const text = MAIN + ACCENT;
    const ref = 100;
    ctx.font = `400 ${ref}px ${FONT}`;
    const m = ctx.measureText(text);
    const fit = ref * Math.min((w * 0.86) / (m.actualBoundingBoxLeft + m.actualBoundingBoxRight),
      (h * 0.86) / (m.actualBoundingBoxAscent + m.actualBoundingBoxDescent));
    const cssSize = mark ? parseFloat(getComputedStyle(mark).fontSize) : 0;
    const size = cssSize > 0 ? Math.min(cssSize, fit) : fit;

    ctx.font = `400 ${size}px ${FONT}`;
    const mm = ctx.measureText(text);
    const x = (w - mm.actualBoundingBoxLeft - mm.actualBoundingBoxRight) / 2 + mm.actualBoundingBoxLeft;
    const y = (h - mm.actualBoundingBoxAscent - mm.actualBoundingBoxDescent) / 2 + mm.actualBoundingBoxAscent;
    ctx.textBaseline = 'alphabetic';
    ctx.fillStyle = mainColor;
    ctx.fillText(MAIN, x, y);
    ctx.fillStyle = accentColor;
    ctx.fillText(ACCENT, x + ctx.measureText(MAIN).width, y);

    texture?.dispose(); // a resized canvas can't reuse the old GPU allocation
    texture = new CanvasTexture(c);
    texture.colorSpace = SRGBColorSpace;
    texture.generateMipmaps = false; // drawn 1:1, never minified
    texture.minFilter = LinearFilter;
    texture.premultiplyAlpha = true;
    material.uniforms.uMap.value = texture;
  }

  // ---------- Sizes that depend on the canvas ----------
  let blobTexture = null;
  let radius = 0;
  let photoWidth = 0;
  function layout() {
    blobCanvas.width = Math.max(2, Math.round(width * MAP_SCALE));
    blobCanvas.height = Math.max(2, Math.round(height * MAP_SCALE));
    blobTexture?.dispose();
    blobTexture = new CanvasTexture(blobCanvas);
    blobTexture.generateMipmaps = false;
    blobTexture.minFilter = LinearFilter;
    radius = Math.min(height * 0.26, 70);

    // Photo: centred, full width on phones, scaled to the short stage on desktop; always fills the height.
    const w = Math.max(Math.min(width, height * 2.1), height * PHOTO_ASPECT);
    photoWidth = w;
    const h = w / PHOTO_ASPECT;
    const top = Math.min(0, Math.max(height - h, height / 2 - h * PHOTO_FOCUS));
    const u = material.uniforms;
    u.uBlobs.value = blobTexture;
    u.uAspect.value = width / height;
    u.uPhotoRect.value.set((1 - w / width) / 2, 1 - (top + h) / height, w / width, h / height);
    u.uFade.value.set(40 / width, 24 / height);
  }

  // ---------- Blobs (css px, y down) ----------
  let blobs = [];
  const clamp = (v) => Math.max(-1, Math.min(1, v));

  function addBlob(x, y, r, vx, vy, drop = false) {
    if (blobs.length >= MAX_BLOBS) blobs.shift();
    blobs.push({ x, y, r, vx, vy, drop, life: 1 });
  }

  // One stroke segment; velocity in css px / s
  function stroke(x0, y0, x1, y1, vx, vy) {
    const speed = Math.hypot(vx, vy);
    const r = radius * (0.8 + Math.min(speed / 1500, 1) * 0.4);
    const dist = Math.hypot(x1 - x0, y1 - y0);
    const steps = Math.min(12, Math.ceil(dist / (r * 0.35)));
    for (let i = 1; i <= steps; i++) {
      addBlob(x0 + ((x1 - x0) * i) / steps, y0 + ((y1 - y0) * i) / steps, r, vx, vy);
    }
    if (speed > 350 && Math.random() < 0.35) {
      const a = Math.atan2(vy, vx) + (Math.random() - 0.5) * 1.6;
      const s = Math.min(speed, 1200) * (0.25 + Math.random() * 0.3);
      addBlob(x1, y1, r * (0.3 + Math.random() * 0.3), Math.cos(a) * s, Math.sin(a) * s, true);
    }
  }

  function updateBlobs(dt) {
    const c = blobCtx;
    c.setTransform(1, 0, 0, 1, 0, 0);
    c.clearRect(0, 0, blobCanvas.width, blobCanvas.height);
    c.scale(MAP_SCALE, MAP_SCALE);
    for (const b of blobs) {
      b.life -= dt / (b.drop ? DROP_LIFE : BLOB_LIFE);
      if (b.life <= 0) continue;
      if (b.drop) {
        b.vy += GRAVITY * dt;
        b.x += b.vx * dt;
        b.y += b.vy * dt;
      }
      const a = Math.min(1, b.life * 1.8) * 0.9;
      const r = b.r * (0.55 + 0.45 * Math.min(1, b.life * 1.6));
      const rg = `${Math.round(128 + clamp(b.vx / 1400) * 127)},${Math.round(128 + clamp(b.vy / 1400) * 127)},0`;
      const g = c.createRadialGradient(b.x, b.y, 0, b.x, b.y, r);
      g.addColorStop(0, `rgba(${rg},${a})`);
      g.addColorStop(0.5, `rgba(${rg},${a * 0.85})`);
      g.addColorStop(1, `rgba(${rg},0)`);
      c.fillStyle = g;
      c.fillRect(b.x - r, b.y - r, r * 2, r * 2);
    }
    blobs = blobs.filter((b) => b.life > 0);
    blobTexture.needsUpdate = true;
  }

  // ---------- Automatic swipe: once, unless the visitor gets there first ----------
  const auto = { t: 0, on: true, x: 0, y: 0 };
  function autoSwipe(dt) {
    const from = auto.t / AUTO_TIME;
    auto.t += dt;
    const k = Math.min(1, auto.t / AUTO_TIME);
    const e = k * k * (3 - 2 * k);
    const span = Math.min(width, photoWidth) * 0.8;
    const x = width / 2 + (e - 0.5) * span;
    const y = height * (0.5 - 0.24 * Math.sin(e * Math.PI * 2.5));
    if (from > 0) stroke(auto.x, auto.y, x, y, (x - auto.x) / dt, (y - auto.y) / dt);
    auto.x = x;
    auto.y = y;
    if (k === 1) auto.on = false;
  }

  // ---------- Pointer ----------
  let rect = canvas.getBoundingClientRect();
  const pointer = { x: 0, y: 0, px: 0, py: 0, vx: 0, vy: 0, inside: false };

  function track(e) {
    pointer.x = e.clientX - rect.left;
    pointer.y = e.clientY - rect.top;
    if (!pointer.inside) {
      pointer.px = pointer.x;
      pointer.py = pointer.y;
      pointer.vx = pointer.vy = 0;
      pointer.inside = true;
    }
    auto.on = false;
    wake();
  }
  function followPointer(dt) {
    const dx = pointer.x - pointer.px;
    const dy = pointer.y - pointer.py;
    if (!pointer.inside || Math.hypot(dx, dy) < 0.5) return;
    pointer.vx += (dx / dt - pointer.vx) * 0.5;
    pointer.vy += (dy / dt - pointer.vy) * 0.5;
    stroke(pointer.px, pointer.py, pointer.x, pointer.y, pointer.vx, pointer.vy);
    pointer.px = pointer.x;
    pointer.py = pointer.y;
  }

  const opts = { passive: true };
  hero.addEventListener('pointermove', track, opts);
  hero.addEventListener('pointerdown', (e) => {
    rect = canvas.getBoundingClientRect();
    if (e.pointerType !== 'mouse') pointer.inside = false;
    track(e);
    addBlob(pointer.x, pointer.y, radius * 1.2, 0, 0); // a tap alone opens a hole
  }, opts);
  const leave = () => (pointer.inside = false);
  hero.addEventListener('pointerleave', leave, opts);
  hero.addEventListener('pointercancel', leave, opts); // the browser took over to scroll
  hero.addEventListener('pointerup', (e) => e.pointerType !== 'mouse' && leave(), opts);
  hero.addEventListener('pointerenter', () => (rect = canvas.getBoundingClientRect()), opts);
  window.addEventListener('scroll', () => (rect = canvas.getBoundingClientRect()), opts);

  // ---------- Loop: runs only while the liquid moves ----------
  let last = 0;
  let active = true; // render the first frame
  let visible = true;
  let running = false;
  let dead = false;

  function frame(now) {
    const dt = Math.min(last ? (now - last) / 1000 : 1 / 60, 0.1);
    last = now;

    if (auto.on) autoSwipe(dt);
    followPointer(dt);
    updateBlobs(dt);
    material.uniforms.uTime.value = now / 1000;
    renderer.render(scene, camera);

    // Fully settled: the canvas now shows the plain solid mark, so stop until the next movement.
    if (!auto.on && blobs.length === 0) {
      active = false;
      updateLoop();
    }
  }

  function updateLoop() {
    const shouldRun = !dead && active && visible && !document.hidden;
    if (shouldRun === running) return;
    running = shouldRun;
    last = 0;
    renderer.setAnimationLoop(running ? frame : null);
  }
  function wake() {
    active = true;
    updateLoop();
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
    const r = canvas.getBoundingClientRect();
    if (r.width === width && Math.abs(r.height - height) < 2) return; // mobile URL-bar jitter
    width = r.width;
    height = r.height;
    renderer.setSize(width, height, false);
    rect = r;
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => {
      layout();
      drawMark();
      wake();
    }, 150);
  });

  // ---------- Failure handling ----------
  function destroy() {
    dead = true;
    renderer.setAnimationLoop(null);
    io.disconnect();
    ro.disconnect();
    geometry.dispose();
    material.dispose();
    texture?.dispose();
    blobTexture?.dispose();
    photoTexture.dispose();
    renderer.dispose();
    canvas.remove();
  }
  canvas.addEventListener('webglcontextlost', () => {
    destroy();
    onFail?.();
  });

  // ---------- Start ----------
  layout();
  drawMark();
  await renderer.compileAsync(scene, camera);
  ro.observe(canvas);
  updateLoop();
  requestAnimationFrame(() => hero.classList.add('is-3d')); // fade the canvas in over the HTML mark

  return { destroy };
}
