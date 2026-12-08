#!/usr/bin/env node
/**
 * Build the masthead logo images the 2012–2016 renderer (eras/2012.js) uses,
 * from logo art already harvested into this project:
 *
 *   2012       assets/2012/logo_main.png is the 2012 master sprite; its
 *              wordmark slice (100x40 at y=641) sits on opaque white. The
 *              slice is cut out with white converted to alpha so it sits on
 *              the textured page canvas (mix-blend-mode cannot reach the
 *              canvas from inside the masthead's stacking context).
 *   2013–2016  assets/yt_2013/media/logo_small_2x-vflPgZfLm.png, the archived
 *              2x masthead logo, copied as-is (shown at 73x30).
 *
 * Writes assets/<year>/logo_masthead.png. Usage: node scripts/build_masthead_logos.mjs
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const out = (year) => path.join(ROOT, 'assets', String(year), 'logo_masthead.png');

const sprite = await fs.readFile(path.join(ROOT, 'assets/2012/logo_main.png'));
const { chromium } = await import('playwright');
const browser = await chromium.launch();
const page = await browser.newPage();
const png2012 = await page.evaluate(async (src) => {
  const img = new Image(); img.src = src; await img.decode();
  const c = document.createElement('canvas'); c.width = 100; c.height = 40;
  const ctx = c.getContext('2d');
  ctx.drawImage(img, 0, 641, 100, 40, 0, 0, 100, 40);
  const data = ctx.getImageData(0, 0, 100, 40);
  const d = data.data;
  for (let i = 0; i < d.length; i += 4) {
    // Un-composite from white: the smallest alpha that reproduces the pixel
    // over a white background, then recover the colour at that alpha.
    const a = Math.max(255 - d[i], 255 - d[i + 1], 255 - d[i + 2]) / 255 * (d[i + 3] / 255);
    if (a <= 0.004) { d[i + 3] = 0; continue; }
    for (let k = 0; k < 3; k += 1) d[i + k] = Math.round(255 - (255 - d[i + k]) / a);
    d[i + 3] = Math.round(a * 255);
  }
  ctx.putImageData(data, 0, 0);
  return c.toDataURL('image/png').split(',')[1];
}, `data:image/png;base64,${sprite.toString('base64')}`);
await browser.close();
await fs.writeFile(out(2012), Buffer.from(png2012, 'base64'));

const logo2x = await fs.readFile(path.join(ROOT, 'assets/yt_2013/media/logo_small_2x-vflPgZfLm.png'));
for (const year of [2013, 2014, 2015, 2016]) await fs.writeFile(out(year), logo2x);
console.log('wrote assets/2012–2016/logo_masthead.png');
