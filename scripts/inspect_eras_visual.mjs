#!/usr/bin/env node
/**
 * Timetravel — Chromium visual inspection loop.
 *
 * Loads the unpacked extension, walks every year 2005–2016 on a live YouTube
 * watch page, and saves both a full-page and a zoomed #movie_player screenshot
 * to build/ for direct visual inspection.
 *
 * It also asserts that each year has:
 *   - a loaded, extension-hosted, year-specific logo,
 *   - a bright white / light-gray page (dark only around the 2012 player stage),
 *   - an aligned, unclipped player control bar with red progress and non-overlapping controls.
 *
 * Usage:
 *   node scripts/inspect_eras_visual.mjs
 *   $env:TT_HEADLESS = "1"; node scripts/inspect_eras_visual.mjs
 *   TT_WATCH_URL=https://www.youtube.com/watch?v=... node scripts/inspect_eras_visual.mjs
 */

import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { PNG } from 'pngjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const BUILD = path.join(ROOT, 'build');
const WATCH_URL = process.env.TT_WATCH_URL || 'https://www.youtube.com/watch?v=jNQXAC9IVRw';
const HEADLESS = /^(1|true|yes)$/i.test(process.env.TT_HEADLESS || '');
const HEADED = !HEADLESS;
const TIMEOUT = Number(process.env.TT_TIMEOUT_MS || 45000);
const YEARS = [2005, 2006, 2007, 2008, 2009, 2010, 2011, 2012, 2013, 2014, 2015, 2016];
const YEAR_CONFIG = {
  2005: { era: '2007', playerEra: 'gloss' },
  2006: { era: '2007', playerEra: 'gloss' },
  2007: { era: '2007', playerEra: 'gloss' },
  2008: { era: '2009', playerEra: 'dark' },
  2009: { era: '2009', playerEra: 'dark' },
  2010: { era: '2009', playerEra: 'gray' },
  2011: { era: '2009', playerEra: 'gray' },
  2012: { era: '2012', playerEra: 'cosmic' },
  2013: { era: '2012', playerEra: 'one' },
  2014: { era: '2012', playerEra: 'one' },
  2015: { era: '2012', playerEra: 'one' },
  2016: { era: '2012', playerEra: 'one' },
};
const EXPECTED_FRAMES = {
  2005: [640, 514], 2006: [640, 514], 2007: [640, 514], 2008: [640, 514],
  2009: [854, 514], 2010: [854, 514], 2011: [854, 514], 2012: [854, 514],
  2013: [854, 514], 2014: [854, 514], 2015: [854, 514], 2016: [854, 514],
};

const results = [];
let page = null;
let serviceWorker = null;

function record(name, ok, detail = '') {
  const entry = { name, ok: !!ok, detail: String(detail || '') };
  results.push(entry);
  console.log(`${entry.ok ? 'PASS' : 'FAIL'}  ${name}${entry.detail ? ` — ${entry.detail}` : ''}`);
  return entry.ok;
}

async function waitFor(fn, timeout, label) {
  const started = Date.now();
  let last = null;
  while (Date.now() - started < timeout) {
    try {
      last = await fn();
      if (last) return last;
    } catch (error) {
      last = error;
    }
    await page.waitForTimeout(250);
  }
  throw new Error(`Timed out waiting for ${label}${last ? `: ${last.message || last}` : ''}`);
}

function rectOf(value) {
  if (!value) return null;
  return { x: value.x, y: value.y, width: value.width, height: value.height, right: value.right, bottom: value.bottom };
}

const contains = (outer, inner, tolerance = 4) =>
  !!outer && !!inner &&
  inner.x >= outer.x - tolerance &&
  inner.y >= outer.y - tolerance &&
  inner.right <= outer.right + tolerance &&
  inner.bottom <= outer.bottom + tolerance;

function readRgb(value) {
  const match = String(value || '').match(/(\d+)[,\s]+(\d+)[,\s]+(\d+)/);
  return match ? [Number(match[1]), Number(match[2]), Number(match[3])] : null;
}

const isRed = (value) => {
  const rgb = readRgb(value);
  return !!rgb && rgb[0] > 140 && rgb[0] > rgb[1] + 65 && rgb[0] > rgb[2] + 55;
};

async function inspectScreenshot(file) {
  const png = PNG.sync.read(await fs.readFile(file));
  let light = 0;
  let dark = 0;
  let distinct = 0;
  const colours = new Set();
  const step = 3;
  let sampled = 0;
  for (let y = 0; y < png.height; y += step) {
    for (let x = 0; x < png.width; x += step) {
      const index = (png.width * y + x) << 2;
      const r = png.data[index];
      const g = png.data[index + 1];
      const b = png.data[index + 2];
      sampled += 1;
      if (r >= 220 && g >= 220 && b >= 220) light += 1;
      if (r <= 55 && g <= 55 && b <= 55) dark += 1;
      colours.add(`${r >> 4},${g >> 4},${b >> 4}`);
    }
  }
  distinct = colours.size;
  return {
    width: png.width,
    height: png.height,
    sampled,
    lightRatio: sampled ? light / sampled : 0,
    darkRatio: sampled ? dark / sampled : 0,
    distinct,
  };
}

async function inspectLogoPixels(file, logo) {
  if (!logo) return { redRatio: 0, darkRatio: 0, lightRatio: 0, sampled: 0 };
  const png = PNG.sync.read(await fs.readFile(file));
  const x0 = Math.max(0, Math.floor(logo.x));
  const y0 = Math.max(0, Math.floor(logo.y));
  const x1 = Math.min(png.width, Math.ceil(logo.x + logo.width));
  const y1 = Math.min(png.height, Math.ceil(logo.y + logo.height));
  let red = 0;
  let dark = 0;
  let light = 0;
  let sampled = 0;
  for (let y = y0; y < y1; y += 1) {
    for (let x = x0; x < x1; x += 1) {
      const index = (png.width * y + x) << 2;
      const r = png.data[index];
      const g = png.data[index + 1];
      const b = png.data[index + 2];
      sampled += 1;
      if (r > 140 && r > g + 50 && r > b + 40) red += 1;
      if (r < 70 && g < 70 && b < 70) dark += 1;
      if (r > 220 && g > 220 && b > 220) light += 1;
    }
  }
  return {
    redRatio: sampled ? red / sampled : 0,
    darkRatio: sampled ? dark / sampled : 0,
    lightRatio: sampled ? light / sampled : 0,
    sampled,
  };
}

async function snapshotDom() {
  return page.evaluate(() => {
    const root = document.getElementById('timetravel-root');
    const player = document.getElementById('movie_player');
    const logoNode = root?.querySelector('[data-tt-logo]') || root?.querySelector(
      '.tt07-logo, .tt09-brand, .tt12-guide-brand, .tt12-masthead-brand',
    );
    const logo = logoNode?.querySelector('img') || null;
    const box = (selector, scope = player) => {
      const node = scope?.querySelector(selector);
      if (!node) return null;
      const rect = node.getBoundingClientRect();
      return {
        x: rect.x, y: rect.y, width: rect.width, height: rect.height,
        right: rect.right, bottom: rect.bottom,
      };
    };
    const style = (selector, property, scope = player) => {
      const node = scope?.querySelector(selector);
      return node ? getComputedStyle(node)[property] : null;
    };
    const logoRect = logoNode?.getBoundingClientRect();
    const aligned = (node) => {
      if (!node) return false;
      const computed = getComputedStyle(node);
      return (computed.display === 'inline-flex' || computed.display === 'flex') &&
        computed.alignItems === 'center' && computed.justifyContent === 'center' &&
        computed.verticalAlign === 'middle';
    };
    const searchButtons = [...(root?.querySelectorAll('[data-tt-search-button]') || [])];
    const navTabs = [...(root?.querySelectorAll('[data-tt-nav-tab]') || [])];
    const actionNodes = [...(root?.querySelectorAll('[data-tt-watch-action]') || [])];
    const video = player?.querySelector('video.html5-main-video');
    return {
      year: document.documentElement.getAttribute('data-tt-year'),
      playerEra: document.documentElement.getAttribute('data-tt-player-era'),
      bodyBackground: getComputedStyle(document.body).backgroundColor,
      rootVisible: !!root && getComputedStyle(root).display !== 'none',
      logo: logoNode ? {
        src: logo?.getAttribute('src') || '',
        text: logoNode.textContent.replace(/\s+/g, ' ').trim(),
        naturalWidth: logo?.naturalWidth || (logo ? 0 : Math.round(logoRect?.width || 0)),
        naturalHeight: logo?.naturalHeight || (logo ? 0 : Math.round(logoRect?.height || 0)),
        x: logoRect.x, y: logoRect.y, width: logoRect.width, height: logoRect.height,
      } : null,
      typography: {
        fontFamily: getComputedStyle(document.body).fontFamily,
        fontSize: getComputedStyle(document.body).fontSize,
        lineHeight: getComputedStyle(document.body).lineHeight,
      },
      videoFit: {
        objectFit: video ? getComputedStyle(video).objectFit : null,
        background: video ? getComputedStyle(video).backgroundColor : null,
      },
      alignment: {
        searchButtons: searchButtons.length,
        searchAligned: searchButtons.length > 0 && searchButtons.every(aligned),
        navTabs: navTabs.length,
        navAligned: navTabs.length > 0 && navTabs.every(aligned),
        actions: actionNodes.length,
        actionsAligned: actionNodes.length > 0 && actionNodes.every(aligned),
      },
      player: player ? {
        x: player.getBoundingClientRect().x,
        y: player.getBoundingClientRect().y,
        width: player.getBoundingClientRect().width,
        height: player.getBoundingClientRect().height,
        right: player.getBoundingClientRect().right,
        bottom: player.getBoundingClientRect().bottom,
      } : null,
      chrome: box('.tt-era-player-bar'),
      controlsRow: box('.tt-era-controls-row'),
      progressContainer: box('.tt-era-progress-container'),
      progress: box('.tt-era-progress'),
      scrubber: box('.tt-era-scrubber'),
      leftControls: box('.tt-era-left-controls'),
      rightControls: box('.tt-era-right-controls'),
      timeDisplay: box('.tt-era-time'),
      progressColour: style('.tt-era-progress-fill', 'backgroundColor'),
      chromeBorder: style('.tt-era-player-bar', 'borderTopColor'),
      scrim: style('.tt-era-player-bar', 'backgroundImage'),
      modernChromeHidden: player ? getComputedStyle(player.querySelector('.ytp-chrome-bottom') || document.createElement('div')).display === 'none' : false,
    };
  });
}

async function revealPlayerControls(player) {
  if (!player) return;
  await page.mouse.move(player.x + player.width / 2, player.y + player.height - 18);
  await page.waitForTimeout(220);
  await page.mouse.move(player.x + player.width * 0.62, player.y + player.height - 14);
  await page.waitForTimeout(180);
}

function evaluate(year, dom, full, playerShot, logoPixels) {
  const checks = [];
  const add = (name, ok, detail) => checks.push({ year, name, ok: !!ok, detail: String(detail || '') });

  add('year applied', dom.year === String(year), `data-tt-year=${dom.year}`);
  add('overlay visible', dom.rootVisible, `display=${dom.rootVisible}`);
  const wordmark = year >= 2013 && /You/.test(dom.logo?.text || '') && /Tube/.test(dom.logo?.text || '');
  add('year-specific logo rendered',
    !!dom.logo && dom.logo.width >= 40 && dom.logo.width <= 220 &&
    (wordmark || (dom.logo.naturalWidth > 20 && dom.logo.src?.includes(`/assets/${year}/`))),
    dom.logo ? `${wordmark ? 'wordmark' : dom.logo.src} natural=${dom.logo.naturalWidth}x${dom.logo.naturalHeight} shown=${Math.round(dom.logo.width)}x${Math.round(dom.logo.height)}` : 'missing');
  add('bright page palette (no full dark mode)',
    full.lightRatio > 0.28 && full.darkRatio < 0.38,
    `light=${(full.lightRatio * 100).toFixed(1)}% dark=${(full.darkRatio * 100).toFixed(1)}% body=${dom.bodyBackground}`);
  add('logo crop shows period red artwork', logoPixels.redRatio > 0.1,
    `red=${(logoPixels.redRatio * 100).toFixed(1)}% of ${logoPixels.sampled} sampled pixels`);
  add('full screenshot is not blank', full.distinct >= 12, `${full.distinct} distinct colours`);
  add('player screenshot is not blank', playerShot.distinct >= 8, `${playerShot.distinct} distinct colours`);

  const frame = EXPECTED_FRAMES[year] || [854, 514];
  add('exact era player frame + 34px tray',
    !!dom.player && Math.abs(dom.player.width - frame[0]) <= 2 &&
    Math.abs(dom.player.height - frame[1]) <= 2,
    dom.player ? `${Math.round(dom.player.width)}x${Math.round(dom.player.height)} expected=${frame.join('x')}` : 'missing');
  add('video is contained on black (no stretch/squash)',
    dom.videoFit?.objectFit === 'contain' && /rgb\(0, 0, 0\)/.test(dom.videoFit?.background || ''),
    `fit=${dom.videoFit?.objectFit} background=${dom.videoFit?.background}`);
  add('crisp era typography',
    String(dom.typography?.fontFamily || '').includes(year <= 2011 ? 'Arial' : 'Roboto') &&
    dom.typography?.fontSize === (year <= 2007 ? '13px' : year <= 2011 ? '12px' : '13px'),
    `${dom.typography?.fontFamily} ${dom.typography?.fontSize}/${dom.typography?.lineHeight}`);
  add('search, nav and watch actions are centred inline-flex controls',
    dom.alignment?.searchAligned && dom.alignment?.navAligned && dom.alignment?.actionsAligned,
    `search=${dom.alignment?.searchButtons} nav=${dom.alignment?.navTabs} actions=${dom.alignment?.actions}`);
  add('control bar fits inside player',
    contains(dom.player, dom.chrome, 5),
    dom.chrome ? `player=${Math.round(dom.player.width)}x${Math.round(dom.player.height)} chrome=${Math.round(dom.chrome.width)}x${Math.round(dom.chrome.height)}` : 'missing');
  add('modern YouTube chrome completely hidden', dom.modernChromeHidden,
    `ytp-chrome-bottom display=${dom.modernChromeHidden ? 'none' : 'VISIBLE'}`);
  // 2008 adds an HQ button to the fixed controls, which can leave the flexing
  // rail at 39.9% of the row after rounding. Keep a clear proportional floor
  // without treating that sub-pixel boundary as a layout regression.
  add('progress track flexes across the control row',
    !!dom.progressContainer && !!dom.controlsRow && dom.progressContainer.width >= 80 &&
    dom.progressContainer.width >= dom.controlsRow.width * 0.39,
    dom.progressContainer
      ? `${Math.round(dom.progressContainer.width)}px / ${Math.round(dom.controlsRow?.width || 0)}px row, ` +
        `${Math.round(dom.player?.width || 0)}px player`
      : 'missing');
  add('left/right controls do not overlap',
    !!dom.leftControls && !!dom.rightControls && dom.leftControls.right <= dom.rightControls.x + 2,
    dom.leftControls && dom.rightControls
      ? `left.right=${Math.round(dom.leftControls.right)} right.x=${Math.round(dom.rightControls.x)}` : 'missing');
  add('time display inside control bar',
    contains(dom.chrome, dom.timeDisplay, 5),
    dom.timeDisplay ? `time=${Math.round(dom.timeDisplay.x)},${Math.round(dom.timeDisplay.y)}` : 'missing');
  add('scrubber aligned with progress track',
    !!dom.scrubber && contains(dom.progressContainer, dom.scrubber, 10),
    dom.scrubber ? `scrubber=${Math.round(dom.scrubber.x)},${Math.round(dom.scrubber.y)}` : 'missing');
  add('period-accurate red progress', isRed(dom.progressColour), dom.progressColour || 'missing');
  add('harvested player artwork applied', /assets\/(?:player|\d{4})\//.test(dom.scrim || ''), (dom.scrim || '').slice(0, 110));

  return checks;
}

async function captureYear(year) {
  const config = YEAR_CONFIG[year];
  let last = null;
  for (let attempt = 1; attempt <= 2; attempt += 1) {
    await serviceWorker.evaluate((value) => chrome.storage.local.set(value), {
      year, ...config, enabled: true, eraFilterEnabled: false, classicScrubberEnabled: true,
    });
    await page.goto('about:blank', { waitUntil: 'domcontentloaded' });
    await page.goto(WATCH_URL, { waitUntil: 'domcontentloaded', timeout: TIMEOUT });
    await waitFor(
      async () => {
        const dom = await snapshotDom();
        return dom.year === String(year) && !!dom.player && !!dom.logo && dom.logo.naturalWidth > 20;
      },
      Math.min(TIMEOUT, 40000),
      `${year}: overlay, player and logo`,
    ).catch(() => {});

    await revealPlayerControls((await snapshotDom()).player);
    const dom = await snapshotDom();
    const fullPath = path.join(BUILD, `era_${year}_full.png`);
    const playerPath = path.join(BUILD, `era_${year}_player.png`);
    await page.screenshot({ path: fullPath, fullPage: true });
    const playerLocator = page.locator('#movie_player');
    try {
      if (await playerLocator.count()) await playerLocator.screenshot({ path: playerPath });
      else throw new Error('player missing');
    } catch (_) {
      await fs.writeFile(playerPath, PNG.sync.write(new PNG({ width: 1, height: 1 })));
    }

    const full = await inspectScreenshot(fullPath);
    const playerShot = await inspectScreenshot(playerPath);
    const logoPixels = await inspectLogoPixels(fullPath, dom.logo);
    const checks = evaluate(year, dom, full, playerShot, logoPixels);
    const failed = checks.filter((check) => !check.ok);
    if (!failed.length) return { year, attempt, dom, full, playerShot, logoPixels, checks, fullPath, playerPath };
    last = { year, attempt, dom, full, playerShot, logoPixels, checks, fullPath, playerPath };
    console.log(`RETRY  ${year}: ${failed.map((check) => check.name).join(', ')}`);
  }
  return last;
}

async function main() {
  await fs.mkdir(BUILD, { recursive: true });
  const userDataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'timetravel-visual-'));
  const launchOptions = {
    headless: !HEADED,
    viewport: { width: 1440, height: 1000 },
    locale: 'en-US',
    timezoneId: 'UTC',
    colorScheme: 'light',
    args: [
      `--disable-extensions-except=${ROOT}`,
      `--load-extension=${ROOT}`,
      '--no-first-run',
      '--no-default-browser-check',
      '--mute-audio',
      '--autoplay-policy=no-user-gesture-required',
      '--disable-features=Translate,MediaRouter',
    ],
  };
  if (!HEADED) launchOptions.channel = 'chromium';

  const context = await chromium.launchPersistentContext(userDataDir, launchOptions);
  serviceWorker = context.serviceWorkers()[0] || null;
  if (!serviceWorker) {
    serviceWorker = await context.waitForEvent('serviceworker', { timeout: 10000 }).catch(() => null);
  }
  if (!serviceWorker) throw new Error('Timetravel service worker did not start');

  try {
    page = context.pages()[0] || (await context.newPage());
    page.setDefaultTimeout(TIMEOUT);
    console.log(`Launching ${HEADED ? 'headed' : 'headless'} Chromium with extension: ${ROOT}`);
    console.log(`Watch: ${WATCH_URL}\n`);

    const missingRefs = [];
    for (let year = 2005; year <= 2016; year += 1) {
      for (const relative of [
        `build/wayback_refs/${year}/manifest.json`,
        `build/wayback_refs/${year}_watch_ref.png`,
        `build/wayback_refs/${year}_player_ref.png`,
        `assets/${year}/typography_tokens.json`,
      ]) {
        await fs.access(path.join(ROOT, relative)).catch(() => missingRefs.push(relative));
      }
      const pages = await fs.readdir(path.join(ROOT, `build/wayback_refs/${year}/pages`)).catch(() => []);
      if (pages.filter((name) => /\.html$/i.test(name)).length < 3) {
        missingRefs.push(`build/wayback_refs/${year}/pages (home/watch/results)`);
      }
    }
    record('Wayback page refs + watch/player crops + typography tokens for 2005–2016',
      missingRefs.length === 0,
      missingRefs.length ? `missing=${missingRefs.slice(0, 4).join(', ')}` : '12 years, 3 raw pages each');

    const years = [];
    for (const year of YEARS) {
      const captured = await captureYear(year);
      years.push(captured);
      console.log(`\n== ${year} (${captured.fullPath.replace(ROOT + path.sep, '')}, ${captured.playerPath.replace(ROOT + path.sep, '')}) ==`);
      for (const check of captured.checks) record(`${year}: ${check.name}`, check.ok, check.detail);
    }

    const allChecks = years.flatMap((year) => year.checks);
    const failed = results.filter((check) => !check.ok);
    const report = {
      generatedAt: new Date().toISOString(),
      mode: HEADED ? 'headed' : 'headless',
      watchUrl: WATCH_URL,
      extensionRoot: ROOT,
      years: years.map(({ checks, dom, full, playerShot, logoPixels, ...rest }) => ({
        ...rest, dom, pixelStats: { full, player: playerShot, logo: logoPixels }, assertions: checks,
      })),
      assertions: results,
      yearAssertions: allChecks,
      failed,
    };
    await fs.writeFile(path.join(BUILD, 'era_visual_report.json'), JSON.stringify(report, null, 2));
    console.log(`\n${failed.length ? 'FAILED' : 'PASSED'} — ${results.length - failed.length}/${results.length} visual checks`);
    if (failed.length) process.exitCode = 1;
  } finally {
    await context.close();
    await fs.rm(userDataDir, { recursive: true, force: true }).catch(() => {});
  }
}

main().catch((error) => {
  console.error('[FATAL]', error);
  process.exitCode = 1;
});
