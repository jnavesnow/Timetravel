#!/usr/bin/env node
/**
 * Offline preview of the legacy era renderers for every year 2005–2016.
 *
 * Mounts eras/<era>.js output with the same CSS the extension injects, a mock
 * context (deterministic sample data, local harvested thumbnails) and the era
 * player bar, then screenshots each year's home and watch page to
 * build/era_layouts/<year>_<page>.png for comparison with Wayback captures.
 *
 * Usage:
 *   node scripts/render_era_layouts.mjs                 # all years, home + watch
 *   node scripts/render_era_layouts.mjs 2007,2009 watch # subset
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.join(ROOT, 'build', 'era_layouts');
const years = (process.argv[2] || '2005,2006,2007,2008,2009,2010,2011,2012,2013,2014,2015,2016')
  .split(',').map(Number);
const pages = (process.argv[3] || 'home,watch').split(',');
const fileUrl = (relative) => pathToFileURL(path.join(ROOT, relative)).href;

const source = await fs.readFile(path.join(ROOT, 'content/timetravel.js'), 'utf8');
const barBlock = source.slice(source.indexOf('/* TT_BAR_MARKUP_BEGIN'), source.indexOf('/* TT_BAR_MARKUP_END */'));
// eslint-disable-next-line no-new-func
const bar = new Function(`${barBlock}\nreturn { eraPlayerBarMarkup, barStyleFor };`)();

const ERA_FOR = (year) => (year <= 2007 ? '2007' : year <= 2011 ? '2009' : '2012');
const cssFiles = ['content/early.css', 'eras/2007.css', 'eras/2009.css', 'eras/2012.css',
  'assets/player/player_sprites.css', 'eras/player_skins.css', 'content/timetravel.css'];

const thumbDir = 'src/retro_youtube/public/assets/2007';
const thumbs = (await fs.readdir(path.join(ROOT, thumbDir))).filter((name) => /^2_\d+\.jpg$/.test(name));
const sample = (count, offset = 0) => Array.from({ length: count }, (_, index) => {
  const n = index + offset;
  return {
    id: `sample${n}`,
    url: `/watch?v=sample${n}`,
    title: `Sample video title number ${n + 1}`,
    thumb: fileUrl(`${thumbDir}/${thumbs[n % thumbs.length]}`),
    length: `${1 + (n % 9)}:${String((n * 17) % 60).padStart(2, '0')}`,
    views: `${(n + 3) * 12345} views`,
    channel: `channel${n + 1}`,
    date: `${1 + (n % 11)} months ago`,
  };
});

function pageHtml(year, page) {
  const era = ERA_FOR(year);
  const isWatch = page === 'watch';
  const ctxData = {
    year, isWatch, url: isWatch ? 'https://www.youtube.com/watch?v=sample0' : 'https://www.youtube.com/',
    info: {
      id: 'sample0', title: 'Sample watch page video', views: '1,234,567', addedLabel: 'April 23, 2005',
      length: '0:19', rating: 4.5, author: 'samplechannel', channelUrl: '#',
      description: 'A short sample description used by the offline layout preview. It wraps over a couple of lines so the description box can be checked.',
      tags: ['sample', 'preview', 'layout'], likes: '12K', subscribers: '1.2M',
    },
    feed: sample(12), related: sample(10, 3),
    comments: Array.from({ length: 4 }, (_, i) => ({
      id: `c${i}`, author: `commenter${i + 1}`, date: `${i + 1} days ago`,
      text: 'This is a sample comment used to check spacing, wrapping and the reply link.', replyCount: i % 2, replies: [],
    })),
  };
  return `<!doctype html><html data-tt-year="${year}" data-tt-era="${era}" data-tt-player-era="x" class="tt-era-${era}">
<head><meta charset="utf-8"><title>${year} ${page}</title>
${cssFiles.map((file) => `<link rel="stylesheet" href="${fileUrl(file)}">`).join('\n')}
</head><body class="tt-era-${era} tt-active tt-scrub"><div id="timetravel-root"></div>
<script>window.TimetravelEras = {}; window.chrome = { runtime: { getURL: (p) => ${JSON.stringify(fileUrl('') + '/')} + p } };</script>
<script src="${fileUrl('assets/year_assets.js')}"></script>
<script src="${fileUrl(`eras/${era}.js`)}"></script>
<script>
(() => {
  const data = ${JSON.stringify(ctxData)};
  const assets = window.TimetravelYearAssets || {};
  const url = (p) => ${JSON.stringify(fileUrl('') + '/')} + String(p || '');
  const h = (v) => String(v == null ? '' : v).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
  const views = (v) => { const m = String(v||'').match(/[\\d,]+/); if (!m) return ''; const n = Number(m[0].replace(/,/g,''));
    return n >= 1e6 ? (n/1e6).toFixed(1).replace(/\\.0$/,'') + 'M' : n.toLocaleString('en-US'); };
  const key = String(data.year);
  const stars = (assets.stars || {})[key] || {};
  const ctx = { ...data, h, formatNumber: (v) => Number(String(v).replace(/[^\\d]/g,'')).toLocaleString('en-US'),
    formatViews: views, cleanDate: (v) => String(v || ''), eraAllows: () => true, parseYear: () => data.year,
    asset: (name) => url('assets/' + key + '/' + name),
    logo: () => url((assets.logos || {})[key]), starFull: () => url(stars.full), starEmpty: () => url(stars.empty),
    likeIcon: () => url(stars.like), auth: { signIn: '#', signUp: '#', signOut: '#' },
    account: { signedIn: false }, config: { year: data.year, era: '${era}' }, data: null, playerResponse: null };
  document.getElementById('timetravel-root').innerHTML = window.TimetravelEras['${era}'].render(ctx);
  const slot = document.querySelector('[data-tt-slot="player"]');
  if (slot) {
    slot.innerHTML = '<div id="movie_player" class="html5-video-player tt-live-player" style="position:relative;width:100%;height:100%;background:#000">' +
      '<div class="html5-video-container" style="position:absolute;left:0;right:0;background:#111"></div>' +
      '<div class="tt-era-player-bar" data-tt-bar="${bar.barStyleFor(year)}">' + ${JSON.stringify(bar.eraPlayerBarMarkup(year))} + '</div></div>';
  }
})();
</script></body></html>`;
}

await fs.mkdir(OUT, { recursive: true });
const { chromium } = await import('playwright');
const browser = await chromium.launch();
const tab = await browser.newPage({ viewport: { width: 1280, height: 1000 } });
for (const year of years) {
  for (const page of pages) {
    const file = path.join(OUT, `${year}_${page}.html`);
    await fs.writeFile(file, pageHtml(year, page));
    await tab.goto(pathToFileURL(file).href, { waitUntil: 'load' });
    await tab.waitForTimeout(150);
    await tab.screenshot({ path: path.join(OUT, `${year}_${page}.png`) });
    console.log(`wrote build/era_layouts/${year}_${page}.png`);
  }
}
await browser.close();
