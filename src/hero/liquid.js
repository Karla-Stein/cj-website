// Liquid "CJ." hero. Loaded lazily by main.js via dynamic import().
// At rest the mark is solid and nothing renders. Moving the pointer (or a finger) over the hero leaves
// a short trail; a fragment shader bends the text around it: it drags along the motion, ripples outward
// and splits colour slightly at the edges, then settles back to solid and the render loop stops.
// One full-screen quad, one texture, no per-frame allocations.
import {
  CanvasTexture,
  LinearFilter,
  Mesh,
  OrthographicCamera,
  PlaneGeometry,
  SRGBColorSpace,
  Scene,
  ShaderMaterial,
  Vector4,
  WebGLRenderer,
} from 'three';

const MAIN = 'CJ';
const ACCENT = '.'; // drawn in the accent colour, like the nav wordmark
const FONT = 'Anton, Impact, sans-serif';

// Tuning. Distances are in units of the canvas height.
const TRAIL = 20; // trail points kept (ring buffer)
const LIFETIME = 1.1; // s a trail point lasts
const RADIUS = 0.2; // reach of each point
const DRAG = 0.012; // how far the liquid follows the pointer's motion
const RIPPLE = 0.012; // ripple strength
const MAX_SPEED = 8; // cap on pointer speed (heights per second)

const vertexShader = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = vec4(position.xy, 0.0, 1.0); // the quad already spans the canvas
  }
`;

const fragmentShader = /* glsl */ `
  #define TRAIL ${TRAIL}
  uniform sampler2D uMap;
  uniform float uAspect;           // canvas width / height
  uniform float uTime;
  uniform float uEnergy;           // 0 at rest … 1 fully disturbed
  uniform vec4 uTrail[TRAIL];      // xy: position (uv), zw: velocity (heights / s)
  uniform float uLife[TRAIL];      // 1 new … 0 gone
  varying vec2 vUv;

  void main() {
    vec2 offset = vec2(0.0);       // in height units; x is converted back to uv at the end
    for (int i = 0; i < TRAIL; i++) {
      float life = uLife[i];
      if (life <= 0.001) continue;
      vec2 d = vUv - uTrail[i].xy;
      d.x *= uAspect;
      float dist = length(d);
      float w = exp(-(dist * dist) / ${(RADIUS * RADIUS).toFixed(4)}) * life;
      offset -= uTrail[i].zw * w * ${DRAG.toFixed(4)};                       // drag along the motion
      float ring = sin(dist * 55.0 - (1.0 - life) * 14.0);                    // rings spreading outward
      offset += (d / max(dist, 1e-4)) * ring * w * ${RIPPLE.toFixed(4)};
    }
    offset += vec2(sin(vUv.y * 18.0 + uTime * 3.0), cos(vUv.x * 14.0 + uTime * 2.5)) * 0.002 * uEnergy;
    offset.x /= uAspect;

    vec2 suv = vUv + offset;
    vec2 split = vec2(min(length(offset) * 0.12, 0.003), 0.0); // faint colour split where the liquid moves
    vec4 c = texture2D(uMap, suv);
    float r = texture2D(uMap, suv + split).r;
    float b = texture2D(uMap, suv - split).b;
    gl_FragColor = vec4(r, c.g, b, c.a);            // premultiplied colour from the texture
    #include <colorspace_fragment>
  }
`;

function tier() {
  const mobile = Math.min(screen.width, screen.height) < 768;
  const low = (navigator.hardwareConcurrency || 4) <= 4 || (navigator.deviceMemory || 4) <= 3;
  return { maxDpr: mobile && low ? 1.5 : 2 };
}

export async function initHero({ hero, stage, onFail }) {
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
  const trail = Array.from({ length: TRAIL }, () => new Vector4());
  const life = new Float32Array(TRAIL);
  const material = new ShaderMaterial({
    vertexShader,
    fragmentShader,
    uniforms: {
      uMap: { value: null },
      uAspect: { value: width / height },
      uTime: { value: 0 },
      uEnergy: { value: 0 },
      uTrail: { value: trail },
      uLife: { value: life },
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

  // ---------- Pointer → trail ----------
  let rect = canvas.getBoundingClientRect();
  const pointer = { x: 0, y: 0, vx: 0, vy: 0, t: 0, inside: false, moved: false };
  let head = 0;

  function track(e) {
    const x = (e.clientX - rect.left) / rect.width;
    const y = 1 - (e.clientY - rect.top) / rect.height;
    const dt = Math.max(1, e.timeStamp - pointer.t) / 1000;
    if (pointer.inside) {
      // Smoothed velocity in canvas heights per second.
      pointer.vx = pointer.vx * 0.5 + (((x - pointer.x) * rect.width) / rect.height / dt) * 0.5;
      pointer.vy = pointer.vy * 0.5 + ((y - pointer.y) / dt) * 0.5;
    }
    pointer.x = x;
    pointer.y = y;
    pointer.t = e.timeStamp;
  }

  function addPoint(vx, vy) {
    const s = Math.hypot(vx, vy);
    const k = s > MAX_SPEED ? MAX_SPEED / s : 1;
    trail[head].set(pointer.x, pointer.y, vx * k, vy * k);
    life[head] = 1;
    head = (head + 1) % TRAIL;
  }

  const opts = { passive: true };
  hero.addEventListener('pointermove', (e) => {
    track(e);
    pointer.inside = true;
    pointer.moved = true;
    wake();
  }, opts);
  hero.addEventListener('pointerdown', (e) => {
    rect = canvas.getBoundingClientRect();
    pointer.inside = false;
    track(e);
    pointer.inside = true;
    pointer.vx = pointer.vy = 0;
    addPoint(0, 0); // a tap drops a ripple
    wake();
  }, opts);
  const leave = () => {
    pointer.inside = false;
    pointer.vx = pointer.vy = 0;
  };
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

  function frame(now) {
    const dt = Math.min(last ? (now - last) / 1000 : 1 / 60, 0.1);
    last = now;

    if (pointer.moved) {
      pointer.moved = false;
      addPoint(pointer.vx, pointer.vy);
    }
    let energy = 0;
    for (let i = 0; i < TRAIL; i++) {
      if (life[i] > 0) life[i] = Math.max(0, life[i] - dt / LIFETIME);
      energy += life[i];
    }
    material.uniforms.uTime.value = now / 1000;
    material.uniforms.uEnergy.value = Math.min(1, energy / 4);
    renderer.render(scene, camera);

    // Fully settled: the canvas now shows the plain solid mark, so stop until the next movement.
    if (energy === 0) {
      active = false;
      updateLoop();
    }
  }

  function updateLoop() {
    const shouldRun = active && visible && !document.hidden;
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
    material.uniforms.uAspect.value = width / height;
    rect = r;
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => {
      drawMark();
      wake();
    }, 150);
  });

  // ---------- Failure handling ----------
  function destroy() {
    renderer.setAnimationLoop(null);
    io.disconnect();
    ro.disconnect();
    geometry.dispose();
    material.dispose();
    texture?.dispose();
    renderer.dispose();
    canvas.remove();
  }
  canvas.addEventListener('webglcontextlost', () => {
    destroy();
    onFail?.();
  });

  // ---------- Start ----------
  drawMark();
  await renderer.compileAsync(scene, camera);
  ro.observe(canvas);
  updateLoop();
  requestAnimationFrame(() => hero.classList.add('is-3d')); // fade the canvas in over the HTML mark

  return { destroy };
}
