#!/usr/bin/env node
/**
 * Offline preview of every era player bar, 2005–2016.
 *
 * Extracts the pure bar builder (TT_BAR_MARKUP_BEGIN/END) from
 * content/timetravel.js, mounts each year's bar with eras/player_skins.css,
 * and screenshots the stack next to nothing but itself — compare it with the
 * YouTube player-bar evolution reference image.
 *
 * Usage:
 *   node scripts/render_player_bars.mjs            # writes build/player_bars_preview.{html,png}
 *   node scripts/render_player_bars.mjs --no-shot  # HTML only
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const BUILD = path.join(ROOT, 'build');
const source = await fs.readFile(path.join(ROOT, 'content/timetravel.js'), 'utf8');
const begin = source.indexOf('/* TT_BAR_MARKUP_BEGIN');
const end = source.indexOf('/* TT_BAR_MARKUP_END */');
if (begin < 0 || end < 0) throw new Error('TT_BAR_MARKUP markers not found in content/timetravel.js');
const block = source.slice(begin, end);
// eslint-disable-next-line no-new-func
const api = new Function(`${block}\nreturn { eraPlayerBarMarkup, barStyleFor, formatBarClock, BAR_STYLES };`)();

const css = await fs.readFile(path.join(ROOT, 'eras/player_skins.css'), 'utf8');
const demo = { cur: 0, dur: 222, played: 0, buffered: 0.35 };
const rows = [];
for (let year = 2005; year <= 2016; year += 1) {
  const style = api.barStyleFor(year);
  const width = year <= 2008 ? 640 : 854;
  const label = api.BAR_STYLES.find((entry) => entry.id === style)?.label || style;
  rows.push(`<section class="row"><h2>${year}<small>${style} · ${label}</small></h2>
  <div class="frame" style="width:${width}px">
    <div class="tt-era-player-bar tt-bar-preview" data-tt-bar="${style}" data-tt-year="${year}">${api.eraPlayerBarMarkup(year)}</div>
  </div></section>`);
}

const script = `
for (const bar of document.querySelectorAll('.tt-era-player-bar')) {
  const fill = bar.querySelector('.tt-era-progress-fill');
  const buf = bar.querySelector('.tt-era-buffered');
  const knob = bar.querySelector('.tt-era-scrubber');
  if (fill) fill.style.width = '${demo.played * 100}%';
  if (buf) buf.style.width = '${demo.buffered * 100}%';
  if (knob) knob.style.left = 'calc(${demo.played * 100}% + ${0.5 - demo.played} * var(--knob-w))';
  const time = bar.querySelector('.tt-era-time');
  if (time) {
    const fmt = ${api.formatBarClock.toString()};
    const style = time.dataset.ttTimeStyle;
    time.querySelector('.tt-time-cur').textContent = fmt(${demo.cur}, style, 'cur');
    time.querySelector('.tt-time-dur').textContent = fmt(${demo.dur}, style, 'dur');
  }
  for (const b of bar.querySelectorAll('[data-tt-player-control="play"]')) b.dataset.state = 'playing';
}`;

const html = `<!doctype html><html><head><meta charset="utf-8"><title>Timetravel player bars 2005–2016</title>
<style>${css}
body { margin: 16px; background: #ffffff; font: 13px Arial, sans-serif; }
.row { display: flex; align-items: center; gap: 16px; margin: 0 0 14px; }
.row h2 { width: 150px; margin: 0; font-size: 22px; text-align: right; }
.row h2 small { display: block; font-size: 11px; font-weight: 400; color: #777; }
.frame { position: relative; height: 34px; background: #000; }
</style></head><body>${rows.join('\n')}<script>${script}</script></body></html>`;

await fs.mkdir(BUILD, { recursive: true });
const htmlFile = path.join(BUILD, 'player_bars_preview.html');
await fs.writeFile(htmlFile, html);
console.log(`wrote ${path.relative(ROOT, htmlFile)}`);

if (!process.argv.includes('--no-shot')) {
  const { chromium } = await import('playwright');
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1060, height: 700 }, deviceScaleFactor: 1 });
  await page.goto(`file:///${htmlFile.replace(/\\/g, '/')}`);
  const png = path.join(BUILD, 'player_bars_preview.png');
  await page.screenshot({ path: png, fullPage: true });
  await browser.close();
  console.log(`wrote ${path.relative(ROOT, png)}`);
}
