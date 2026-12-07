// Build the hero images from the original photo. Run after replacing assets-src/cj-hero.jpg:
//
//   .venv-tools/bin/python scripts/hero_mask.py assets-src/cj-hero.jpg assets-src/cj-hero-mask.png  (see that file for setup)
//   node scripts/build-hero-images.mjs
//
// Writes src/assets/hero/:
//   cj-hero-<width>.{avif,webp,jpg}  black & white, high contrast, metadata stripped
//   cj-hero-depth.jpg                soft depth map for the living-photo effect (people near, background far)
// and prints the width/height to put on the <img> in index.html.
import { mkdir, rm } from 'node:fs/promises';
import sharp from 'sharp';

const SRC = 'assets-src/cj-hero.jpg';
const MASK = 'assets-src/cj-hero-mask.png';
const OUT = 'src/assets/hero';
const WIDTHS = [640, 960, 1440, 2000];

// The site's photo look: black & white with a little extra contrast (like .photo img in main.css).
const grade = (img) => img.rotate().grayscale().linear(1.12, -128 * 0.12);

const { width: srcW, height: srcH } = await sharp(SRC).rotate().metadata();
const widths = [...new Set([...WIDTHS.filter((w) => w < srcW), Math.min(srcW, 2000)])].sort((a, b) => a - b);

await rm(OUT, { recursive: true, force: true });
await mkdir(OUT, { recursive: true });

for (const w of widths) {
  const base = () => grade(sharp(SRC)).resize({ width: w }); // metadata is dropped unless asked for
  await base().avif({ quality: 50, effort: 6 }).toFile(`${OUT}/cj-hero-${w}.avif`);
  await base().webp({ quality: 72 }).toFile(`${OUT}/cj-hero-${w}.webp`);
  await base().jpeg({ quality: 76, mozjpeg: true }).toFile(`${OUT}/cj-hero-${w}.jpg`);
}

// Depth: the person mask, softened so the parallax bends smoothly at the edges instead of tearing.
const depthW = Math.min(512, srcW);
await sharp(MASK)
  .resize({ width: depthW })
  .blur(Math.max(2, depthW / 80))
  .toColourspace('b-w')
  .jpeg({ quality: 85 }) // a smooth gradient: JPEG is a fraction of PNG's size
  .toFile(`${OUT}/cj-hero-depth.jpg`);

const largest = await sharp(`${OUT}/cj-hero-${widths.at(-1)}.jpg`).metadata();
console.log(`Hero images: widths ${widths.join(', ')} → ${OUT}`);
console.log(`<img width="${largest.width}" height="${largest.height}">  (source ${srcW}×${srcH})`);
