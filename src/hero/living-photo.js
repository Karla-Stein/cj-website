// "Living photo" hero: CJ's photo with subtle depth. Loaded lazily by main.js, only after the
// static photo is already on screen (it is also the fallback whenever WebGL isn't available).
//
// One full-screen triangle in plain WebGL2 (no three.js). A depth map (people near, background far;
// made by scripts/build-hero-images.mjs) shifts near and far parts by different amounts:
//   - a slow "breathing" drift, always,
//   - the pointer on desktop,
//   - scroll progress while the hero is on screen,
// plus a gentle push-in. Renders at most 30 fps, only while visible (not off screen, not covered by the
// next section, not in a hidden tab), and never blocks the page.
import depthUrl from '../assets/hero/cj-hero-depth.jpg';

const VERT = `#version 300 es
in vec2 aPos;
out vec2 vUv;
void main() {
  vUv = aPos * 0.5 + 0.5;
  gl_Position = vec4(aPos, 0.0, 1.0);
}`;

// Same framing as the <img> (object-fit: cover + object-position = uFocus), so the swap is seamless.
const FRAG = `#version 300 es
precision highp float;
uniform sampler2D uPhoto;
uniform sampler2D uDepth;
uniform vec2 uCanvas;   // canvas size (any unit)
uniform vec2 uImage;    // photo size in pixels
uniform vec2 uFocus;    // object-position, 0..1 from the top-left
uniform vec2 uOffset;   // parallax shift for the nearest pixels, in image UV
uniform float uZoom;    // >= 1, around the focus point
in vec2 vUv;
out vec4 outColor;

void main() {
  float canvasAspect = uCanvas.x / uCanvas.y;
  float imageAspect = uImage.x / uImage.y;
  vec2 visible = canvasAspect > imageAspect ? vec2(1.0, imageAspect / canvasAspect)
                                            : vec2(canvasAspect / imageAspect, 1.0);
  visible /= uZoom;
  vec2 focus = vec2(uFocus.x, 1.0 - uFocus.y);          // GL's v runs bottom-up
  vec2 base = (1.0 - visible) * focus + vUv * visible;

  float depth = texture(uDepth, base).r;                  // 0 far … 1 near
  vec2 uv = base + (depth - 0.35) * uOffset;              // background barely moves, people move most
  outColor = texture(uPhoto, clamp(uv, vec2(0.001), vec2(0.999)));
}`;

const BASE_ZOOM = 1.05; // a little room at the edges for the shift
const PUSH_IN = 0.03; // extra zoom at the peak of the slow push-in
const PUSH_SECONDS = 24;
const DRIFT = 0.006; // breathing drift amplitude
const POINTER = 0.014; // how far the pointer can shift the nearest pixels
const SCROLL = 0.03; // vertical shift over one hero height of scrolling
const FRAME_MS = 1000 / 30;

function compile(gl, type, src) {
  const s = gl.createShader(type);
  gl.shaderSource(s, src);
  gl.compileShader(s);
  if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
  return s;
}

function texture(gl, unit, source) {
  const t = gl.createTexture();
  gl.activeTexture(gl.TEXTURE0 + unit);
  gl.bindTexture(gl.TEXTURE_2D, t);
  gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source);
  return t;
}

async function loadImage(src) {
  const img = new Image();
  img.src = src;
  await img.decode();
  return img;
}

/** Start the effect over `photo` (the hero <img>, already loaded). Returns { destroy }. */
export async function initLivingPhoto({ hero, media, photo, onFail }) {
  const depth = await loadImage(depthUrl);

  const canvas = document.createElement('canvas');
  canvas.className = 'hero__canvas';
  canvas.setAttribute('aria-hidden', 'true');
  const gl = canvas.getContext('webgl2', { alpha: false, antialias: false, powerPreference: 'low-power' });
  if (!gl) throw new Error('WebGL2 unavailable');

  const program = gl.createProgram();
  gl.attachShader(program, compile(gl, gl.VERTEX_SHADER, VERT));
  gl.attachShader(program, compile(gl, gl.FRAGMENT_SHADER, FRAG));
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program));
  gl.useProgram(program);

  // One triangle that covers the whole canvas.
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  const aPos = gl.getAttribLocation(program, 'aPos');
  gl.enableVertexAttribArray(aPos);
  gl.vertexAttribPointer(aPos, 2, gl.FLOAT, false, 0, 0);

  texture(gl, 0, photo);
  texture(gl, 1, depth);
  const u = (name) => gl.getUniformLocation(program, name);
  gl.uniform1i(u('uPhoto'), 0);
  gl.uniform1i(u('uDepth'), 1);
  gl.uniform2f(u('uImage'), photo.naturalWidth, photo.naturalHeight);
  const uCanvas = u('uCanvas');
  const uFocus = u('uFocus');
  const uOffset = u('uOffset');
  const uZoom = u('uZoom');

  // Framing comes from CSS (--hero-focus), so the canvas always matches the <img>.
  function readFocus() {
    const [x, y] = getComputedStyle(photo).objectPosition.split(' ').map((v) => parseFloat(v) / 100);
    gl.uniform2f(uFocus, Number.isFinite(x) ? x : 0.5, Number.isFinite(y) ? y : 0.5);
  }

  const phone = Math.min(screen.width, screen.height) < 768;
  const dpr = Math.min(window.devicePixelRatio || 1, phone ? 1.5 : 2);
  function resize() {
    const { width, height } = media.getBoundingClientRect();
    canvas.width = Math.max(1, Math.round(width * dpr));
    canvas.height = Math.max(1, Math.round(height * dpr));
    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.uniform2f(uCanvas, canvas.width, canvas.height);
    readFocus();
    draw(performance.now());
  }

  // ---------- Motion ----------
  const pointer = { x: 0, y: 0, tx: 0, ty: 0 };
  const finePointer = window.matchMedia('(hover: hover) and (pointer: fine)').matches;
  const onMove = (e) => {
    const r = hero.getBoundingClientRect();
    pointer.tx = ((e.clientX - r.left) / r.width) * 2 - 1;
    pointer.ty = ((e.clientY - r.top) / r.height) * 2 - 1;
  };
  const onLeave = () => {
    pointer.tx = 0;
    pointer.ty = 0;
  };
  if (finePointer) {
    hero.addEventListener('pointermove', onMove, { passive: true });
    hero.addEventListener('pointerleave', onLeave, { passive: true });
  }

  function draw(now) {
    const t = now / 1000;
    pointer.x += (pointer.tx - pointer.x) * 0.06; // eased, so the photo never snaps
    pointer.y += (pointer.ty - pointer.y) * 0.06;
    const scroll = Math.min(1, Math.max(0, -hero.getBoundingClientRect().top / hero.offsetHeight));
    const ox = Math.sin((t * Math.PI * 2) / 9) * DRIFT - pointer.x * POINTER;
    const oy = Math.cos((t * Math.PI * 2) / 11) * DRIFT * 0.7 + pointer.y * POINTER - scroll * SCROLL;
    gl.uniform2f(uOffset, ox, oy);
    gl.uniform1f(uZoom, BASE_ZOOM + PUSH_IN * (0.5 - 0.5 * Math.cos((t * Math.PI * 2) / PUSH_SECONDS)) + scroll * 0.02);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  // ---------- Loop: 30 fps, only while on screen and the tab is visible ----------
  let raf = 0;
  let last = 0;
  let visible = true;
  // The hero is sticky: once the next section has slid fully over it, it's still "on screen" for the
  // browser but hidden, so check that too and stop drawing until it's uncovered again.
  const next = hero.nextElementSibling;
  const covered = () => Boolean(next) && next.getBoundingClientRect().top <= 0;
  function frame(now) {
    raf = requestAnimationFrame(frame);
    if (now - last < FRAME_MS) return;
    last = now;
    draw(now);
  }
  function updateLoop() {
    const run = visible && !document.hidden && !covered();
    if (run && !raf) raf = requestAnimationFrame(frame);
    if (!run && raf) {
      cancelAnimationFrame(raf);
      raf = 0;
    }
  }
  const io = new IntersectionObserver(([entry]) => {
    visible = entry.isIntersecting;
    updateLoop();
  });
  const ro = new ResizeObserver(resize);

  function destroy() {
    cancelAnimationFrame(raf);
    raf = 0;
    io.disconnect();
    ro.disconnect();
    document.removeEventListener('visibilitychange', updateLoop);
    window.removeEventListener('scroll', updateLoop);
    hero.removeEventListener('pointermove', onMove);
    hero.removeEventListener('pointerleave', onLeave);
    canvas.remove();
    hero.classList.remove('is-living');
  }
  canvas.addEventListener('webglcontextlost', () => {
    destroy();
    onFail?.();
  });

  // ---------- Start: draw the first frame, then fade the canvas in over the identical photo ----------
  media.append(canvas);
  resize();
  ro.observe(media);
  io.observe(hero);
  document.addEventListener('visibilitychange', updateLoop);
  window.addEventListener('scroll', updateLoop, { passive: true });
  updateLoop();
  requestAnimationFrame(() => hero.classList.add('is-living'));
  return { destroy };
}
