// Rasterise text on an offscreen 2D canvas and return random points inside the glyphs.
// Output: Float32Array of xyz triples in CSS pixels, origin at the stage centre, y up,
// a 0/1 flag per point for the accent part (the last `accentChars` characters, e.g. the "."),
// plus the draw position/size so the same text can be rendered solid.

// Draw the text in two runs (main + accent) so sampling and the solid texture place the accent identically.
export function drawText(ctx, text, accentChars, x, y, mainColor, accentColor) {
  const cut = text.length - accentChars;
  const main = text.slice(0, cut);
  ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = mainColor;
  ctx.fillText(main, x, y);
  const splitX = x + ctx.measureText(main).width;
  if (accentChars > 0) {
    ctx.fillStyle = accentColor;
    ctx.fillText(text.slice(cut), splitX, y);
  }
  return splitX;
}

export function sampleText({ text, font, width, height, count, fontSize = 0, fill = 0.86, accentChars = 0 }) {
  const w = Math.max(1, Math.round(width));
  const h = Math.max(1, Math.round(height));
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });

  // Fit the text to the stage, measured at a reference size.
  const ref = 100;
  ctx.font = `400 ${ref}px ${font}`;
  const m = ctx.measureText(text);
  const refW = m.actualBoundingBoxLeft + m.actualBoundingBoxRight;
  const refH = m.actualBoundingBoxAscent + m.actualBoundingBoxDescent;
  const fit = ref * Math.min((w * fill) / refW, (h * fill) / refH);
  const size = fontSize > 0 ? Math.min(fontSize, fit) : fit;

  ctx.font = `400 ${size}px ${font}`;
  const mm = ctx.measureText(text);
  const tw = mm.actualBoundingBoxLeft + mm.actualBoundingBoxRight;
  const th = mm.actualBoundingBoxAscent + mm.actualBoundingBoxDescent;
  const x = (w - tw) / 2 + mm.actualBoundingBoxLeft;
  const y = (h - th) / 2 + mm.actualBoundingBoxAscent;
  const splitX = drawText(ctx, text, accentChars, x, y, '#fff', '#fff');
  // Where the text was drawn, so callers can redraw it identically (e.g. at a higher resolution).
  const draw = { x, y, size };

  const data = ctx.getImageData(0, 0, w, h).data;
  const filled = [];
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (data[(y * w + x) * 4 + 3] > 140) filled.push(x, y);
    }
  }

  const available = filled.length / 2;
  const out = new Float32Array(count * 3);
  const accent = new Float32Array(count);
  if (available === 0) return { points: out, accent, area: 1, draw };

  // Partial Fisher-Yates: unique pixels while available, then reuse with jitter.
  const idx = new Uint32Array(available);
  for (let i = 0; i < available; i++) idx[i] = i;
  for (let i = 0; i < count; i++) {
    let p;
    if (i < available) {
      const j = i + Math.floor(Math.random() * (available - i));
      p = idx[j];
      idx[j] = idx[i];
      idx[i] = p;
    } else {
      p = idx[Math.floor(Math.random() * available)];
    }
    if (accentChars > 0 && filled[p * 2] >= splitX) accent[i] = 1;
    out[i * 3] = filled[p * 2] + Math.random() - w / 2;
    out[i * 3 + 1] = h / 2 - (filled[p * 2 + 1] + Math.random());
    out[i * 3 + 2] = 0;
  }
  return { points: out, accent, area: available, draw };
}
