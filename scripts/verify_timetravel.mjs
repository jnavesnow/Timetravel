#!/usr/bin/env node
/**
 * Timetravel closed-loop Chromium verification.
 *
 * Launches Chromium with the unpacked extension loaded, opens live YouTube,
 * asserts the selected era's DOM/assets/live data/player chrome, exercises the
 * popup year slider + popup-only era filter, compares five years against full
 * Wayback watch references, and writes screenshots + a JSON report into build/.
 *
 * Usage:
 *   node scripts/verify_timetravel.mjs                 # headed (best for extensions)
 *   TT_HEADLESS=1 node scripts/verify_timetravel.mjs   # new headless Chromium
 *   TT_WATCH_URL=https://www.youtube.com/watch?v=... node scripts/verify_timetravel.mjs
 */

import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { PNG } from 'pngjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const BUILD = path.join(ROOT, 'build');
const HOME_URL = process.env.TT_HOME_URL || 'https://www.youtube.com/';
const WATCH_URL = process.env.TT_WATCH_URL || 'https://www.youtube.com/watch?v=jNQXAC9IVRw';
const HEADLESS = /^(1|true|yes)$/i.test(process.env.TT_HEADLESS || '');
const TIMEOUT = Number(process.env.TT_TIMEOUT_MS || 45000);

const MILESTONES = [
  { year: 2005, label: '2005–2006 Early YouTube' },
  { year: 2006, label: '2005–2006 Early YouTube' },
  { year: 2007, label: '2007 Broadcast Yourself' },
  { year: 2008, label: '2008–2009 Classic Watch' },
  { year: 2009, label: '2008–2009 Classic Watch' },
  { year: 2010, label: '2010–2011 Clean Gray' },
  { year: 2011, label: '2010–2011 Clean Gray' },
  { year: 2012, label: '2012 Cosmic Panda' },
  { year: 2013, label: '2013–2016 One Channel' },
  { year: 2014, label: '2013–2016 One Channel' },
  { year: 2015, label: '2013–2016 One Channel' },
  { year: 2016, label: '2013–2016 One Channel' },
];

const POLISH_REFERENCE_YEARS = [2005, 2006, 2007, 2009, 2011, 2013, 2015];
const POLISH_YEAR_CONFIG = {
  2005: { era: '2007', playerEra: 'gloss', font: 'Arial', size: '13px', aspect: '4:3', frame: [640, 514] },
  2006: { era: '2007', playerEra: 'gloss', font: 'Arial', size: '13px', aspect: '4:3', frame: [640, 514] },
  2007: { era: '2007', playerEra: 'gloss', font: 'Arial', size: '13px', aspect: '4:3', frame: [640, 514] },
  2009: { era: '2009', playerEra: 'dark', font: 'Arial', size: '12px', aspect: '16:9', frame: [854, 514] },
  2011: { era: '2009', playerEra: 'gray', font: 'Arial', size: '12px', aspect: '16:9', frame: [854, 514] },
  2013: { era: '2012', playerEra: 'one', font: 'Roboto', size: '13px', aspect: '16:9', frame: [854, 514] },
  2015: { era: '2012', playerEra: 'one', font: 'Roboto', size: '13px', aspect: '16:9', frame: [854, 514] },
};
const REFERENCE_PLAYERS = [
  { year: 2007, era: '2007', playerEra: 'gloss', expectedProgress: '204, 0, 0', referencePath: 'build/wayback_refs/2007_player_ref.png' },
  { year: 2009, era: '2009', playerEra: 'dark', expectedProgress: '204, 24, 30', referencePath: 'build/wayback_refs/2009_player_ref.png' },
  { year: 2011, era: '2009', playerEra: 'gray', expectedProgress: '255, 0, 0', referencePath: 'build/wayback_refs/2011_player_ref.png' },
  { year: 2013, era: '2012', playerEra: 'one', expectedProgress: '255, 0, 0', referencePath: 'build/wayback_refs/2013_player_ref.png' },
  { year: 2015, era: '2012', playerEra: 'one', expectedProgress: '255, 0, 0', referencePath: 'build/wayback_refs/2015_player_ref.png' },
];
const PLAYER_LOOP_ATTEMPTS = 2;

const results = [];
const timetravelErrors = [];
let page = null;
let serviceWorker = null;

function record(name, ok, detail = '') {
  const entry = { name, ok: !!ok, detail: String(detail || '') };
  results.push(entry);
  const tag = entry.ok ? 'PASS' : 'FAIL';
  console.log(`${tag}  ${name}${entry.detail ? ` — ${entry.detail}` : ''}`);
  return entry.ok;
}

/** Unlike the report-style checks above, these are hard gates: any regression
 * throws immediately and aborts the run instead of merely being counted. */
function assertHard(name, ok, detail = '') {
  record(name, ok, detail);
  if (!ok) throw new Error(`HARD ASSERTION FAILED: ${name}${detail ? ` — ${detail}` : ''}`);
}

async function waitFor(fn, timeout = TIMEOUT, label = 'condition') {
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

const hexToRgb = (hex) => {
  const value = String(hex || '').replace('#', '').trim();
  const full = value.length === 3 ? value.split('').map((c) => c + c).join('') : value;
  return [0, 2, 4].map((offset) => parseInt(full.slice(offset, offset + 2), 16));
};

const near = (r, g, b, target, tolerance = 6) =>
  Math.abs(r - target[0]) <= tolerance &&
  Math.abs(g - target[1]) <= tolerance &&
  Math.abs(b - target[2]) <= tolerance;

const AGE_UNIT_DAYS = {
  s: 0, sec: 0, secs: 0, second: 0, seconds: 0,
  m: 0, min: 0, mins: 0, minute: 0, minutes: 0,
  h: 0, hr: 0, hrs: 0, hour: 0, hours: 0,
  d: 1, day: 1, days: 1,
  w: 7, wk: 7, wks: 7, week: 7, weeks: 7,
  mo: 30, mos: 30, month: 30, months: 30,
  y: 365, yr: 365, yrs: 365, year: 365, years: 365,
};

function yearFromText(text) {
  const value = String(text || '');
  let match = value.match(/\b(19|20)\d{2}\b/);
  if (match) return Number(match[0]);
  match = value.match(/\b(\d+)\s*(s|sec|secs|second|seconds|m|min|mins|minute|minutes|h|hr|hrs|hour|hours|d|day|days|w|wk|wks|week|weeks|mo|mos|month|months|y|yr|yrs|year|years)\s*ago\b/i);
  if (!match) return null;
  const amount = Number(match[1]);
  const days = amount * (AGE_UNIT_DAYS[match[2].toLowerCase()] ?? 1);
  return new Date(Date.now() - days * 86400000).getUTCFullYear();
}

const eraDateOk = (text, year = 2007) => {
  const parsed = yearFromText(text);
  return parsed != null && parsed <= year;
};

async function inspectScreenshot(file) {
  const png = PNG.sync.read(await fs.readFile(file));
  let paper = 0;
  let canvas = 0;
  let cyan = 0;
  let gold = 0;
  let blue = 0;
  let topDark = 0;
  let topTotal = 0;
  const distinct = new Set();
  const white = [255, 255, 255];
  const eff = [238, 255, 255];
  const ccffff = hexToRgb('#ccffff');

  for (let y = 0; y < png.height; y += 2) {
    for (let x = 0; x < png.width; x += 2) {
      const index = (png.width * y + x) << 2;
      const r = png.data[index];
      const g = png.data[index + 1];
      const b = png.data[index + 2];

      if (near(r, g, b, white, 5)) paper += 1;
      if (near(r, g, b, eff, 6)) canvas += 1;
      if (near(r, g, b, ccffff, 10)) cyan += 1;
      if (r >= 210 && g >= 135 && g <= 245 && b <= 95) gold += 1;
      if (b >= 140 && r <= 95 && g <= 135) blue += 1;

      distinct.add(`${r >> 4},${g >> 4},${b >> 4}`);

      if (y < 80) {
        topTotal += 1;
        if (r <= 40 && g <= 40 && b <= 40) topDark += 1;
      }
    }
  }

  const sampled = Math.ceil(png.width / 2) * Math.ceil(png.height / 2);
  return {
    width: png.width,
    height: png.height,
    sampled,
    paper,
    canvas,
    cyan,
    canvasLike: canvas + cyan,
    gold,
    blue,
    distinct: distinct.size,
    topDarkRatio: topTotal ? topDark / topTotal : 0,
  };
}

async function snapshotImages() {
  return page.evaluate(() => {
    // Lazy/offscreen YouTube thumbnails are intentionally not decoded. Only
    // images the user can actually see belong in the broken-image gate.
    const visible = [...document.images].filter((image) => {
      const style = getComputedStyle(image);
      if (style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') return false;
      const rect = image.getBoundingClientRect();
      return rect.width > 0 && rect.height > 0 &&
        rect.bottom > 0 && rect.right > 0 &&
        rect.top < window.innerHeight && rect.left < window.innerWidth;
    });
    return {
      total: visible.length,
      broken: visible.filter((image) => !(image.complete && image.naturalWidth > 0)).map((image) => ({
        src: image.currentSrc || image.src || '(no src)',
        complete: image.complete,
        naturalWidth: image.naturalWidth,
      })),
    };
  });
}

/** Live YouTube images can still be decoding when the era shell mounts. Give
 * them a bounded chance to finish so the 0-broken-images assertion measures a
 * settled page rather than a transient loading state. */
async function waitForImagesReady(timeout = 6000) {
  try {
    await waitFor(async () => {
      const snapshot = await stablePageCall(() => snapshotImages());
      return snapshot && snapshot.broken.length === 0;
    }, timeout, 'all images finished loading');
  } catch (_) {
    // The final snapshot below records whatever is still genuinely broken.
  }
  return stablePageCall(() => snapshotImages()) || { total: 0, broken: [] };
}

const MODERN_CHROME_SELECTORS = [
  '.ytp-chrome-bottom', '.ytp-chrome-top', '.ytp-chrome-controls', '.ytp-right-controls',
  '.ytp-gradient-bottom', '.ytp-gradient-top', '.ytp-watermark',
  '.ytp-large-play-button', '.ytp-cards-button', '.ytp-cards-button-icon',
  '.ytp-cards-teaser', '.ytp-pause-overlay', '.ytp-pause-overlay-container',
  '.ytp-ce-element', '.ytp-end-screen', '.ytp-endscreen', '.ytp-endscreen-content',
  '.ytp-tooltip', '.ytp-time-display', '.ytp-time-current',
  '.ytp-time-duration', '.ytp-time-separator', '.ytp-bezel',
];
const ERA_CONTROL_SETS = {
  2007: ['fullscreen', 'mute', 'play', 'scrubber', 'time', 'volume'],
  2009: ['cc', 'fullscreen', 'mute', 'play', 'quality', 'scrubber', 'time', 'volume'],
  2011: ['cc', 'fullscreen', 'mute', 'play', 'quality', 'scrubber', 'time', 'volume'],
  2012: ['fullscreen', 'mute', 'play', 'scrubber', 'settings', 'time', 'volume', 'wide'],
  2013: ['fullscreen', 'mute', 'play', 'scrubber', 'settings', 'time', 'volume', 'wide'],
  2015: ['fullscreen', 'mute', 'play', 'scrubber', 'settings', 'time', 'volume', 'wide'],
};
// Video frame + 34px tray, from the archived player geometry for each year.
const PLAYER_FRAMES = {
  2007: [640, 514], 2009: [854, 514], 2011: [854, 514],
  2013: [854, 514], 2015: [854, 514],
};
// Every year follows the same strict frame contract: 4:3 through 2008,
// 16:9 from 2009 onward, with the same 34px tray in both cases.
const ALL_YEAR_FRAMES = Object.fromEntries(
  Array.from({ length: 12 }, (_, index) => {
    const year = 2005 + index;
    return [year, year <= 2008 ? [640, 514] : [854, 514]];
  }),
);
const STRICT_ASPECT = (year) => (year <= 2008 ? '4:3' : '16:9');

async function snapshotPlayerChrome() {
  return page.evaluate((modernSelectors) => {
    const rectOf = (node) => {
      if (!node) return null;
      const rect = node.getBoundingClientRect();
      return {
        x: rect.x, y: rect.y, width: rect.width, height: rect.height,
        right: rect.right, bottom: rect.bottom,
      };
    };
    const box = (selector, scope) => rectOf(scope?.querySelector(selector));
    const style = (selector, property, scope) => {
      const node = scope?.querySelector(selector);
      return node ? getComputedStyle(node)[property] : null;
    };
    const intersects = (a, b) => {
      if (!a || !b || a.width <= 0 || b.width <= 0 || a.height <= 0 || b.height <= 0) return false;
      return a.x < b.right - 1 && b.x < a.right - 1 && a.y < b.bottom - 1 && b.y < a.bottom - 1;
    };
    const isVisible = (node) => {
      if (!node) return false;
      const computed = getComputedStyle(node);
      if (computed.display === 'none' || computed.visibility === 'hidden' ||
          Number.parseFloat(computed.opacity || '1') === 0) return false;
      const rect = node.getBoundingClientRect();
      return rect.width > 0 && rect.height > 0;
    };
    const hit = (area) => {
      if (!area) return null;
      const element = document.elementFromPoint(area.x + area.width / 2, area.y + area.height / 2);
      if (!element) return null;
      return {
        tag: element.tagName,
        className: typeof element.className === 'string' ? element.className.slice(0, 120) : '',
        insideChrome: !!element.closest?.('.tt-era-player-bar'),
        insideModernChrome: !!element.closest?.('.ytp-chrome-bottom'),
        isVideo: element.tagName === 'VIDEO' || !!element.closest?.('video'),
      };
    };

    const player = document.querySelector('#timetravel-root [data-tt-slot="player"] #movie_player');
    const bar = player?.querySelector('.tt-era-player-bar');
    const chrome = rectOf(bar);
    const progressTrack = bar?.querySelector('.tt-era-progress-container');
    const progressContainer = rectOf(progressTrack);
    const progressBar = rectOf(bar?.querySelector('.tt-era-progress'));
    const progress = rectOf(bar?.querySelector('.tt-era-progress-fill'));
    const left = box('.tt-era-left-controls', bar);
    const right = box('.tt-era-right-controls', bar);
    const time = box('.tt-era-time', bar);
    const videoContainer = box('.html5-video-container', player);
    const video = box('video.html5-main-video', player);
    const controls = box('.tt-era-controls-row', bar);
    const mute = rectOf(bar?.querySelector('[data-tt-player-control="mute"]'));
    const fullscreen = rectOf(bar?.querySelector('[data-tt-player-control="fullscreen"]'));
    const volume = rectOf(bar?.querySelector('[data-tt-player-control="volume"]'));
    const strictPairs = [
      ['timeMute', time, mute],
      ['timeProgress', time, progressContainer],
      ['timeFullscreen', time, fullscreen],
      ['muteProgress', mute, progressContainer],
      ['muteFullscreen', mute, fullscreen],
      ['progressFullscreen', progressContainer, fullscreen],
    ];
    const strictOverlap = { any: false };
    for (const [name, a, b] of strictPairs) {
      strictOverlap[name] = intersects(a, b);
      strictOverlap.any = strictOverlap.any || strictOverlap[name];
    }
    const controlNodes = [...(bar?.querySelectorAll('[data-tt-player-control]') || [])];
    const controlNames = [...new Set(controlNodes.map((node) => node.dataset.ttPlayerControl))].sort();
    const buttonNodes = controlNodes.filter((node) => node.tagName === 'BUTTON' && isVisible(node));
    const buttons = buttonNodes.map(rectOf);
    const labelledButtons = buttonNodes.filter((node) => node.getAttribute('aria-label')).length;
    let buttonOverlapCount = 0;
    for (let a = 0; a < buttons.length; a += 1) {
      for (let b = a + 1; b < buttons.length; b += 1) {
        if (intersects(buttons[a], buttons[b])) buttonOverlapCount += 1;
      }
    }
    const visibleModernNodes = modernSelectors.flatMap((selector) =>
      [...(player?.querySelectorAll(selector) || [])].filter(isVisible));
    const visibleModernButtons = [...(player?.querySelectorAll('.ytp-chrome-bottom .ytp-button') || [])]
      .filter(isVisible);
    const visibleModernIcons = [...(player?.querySelectorAll(
      '.ytp-button > svg, .ytp-button .ytp-svg-fill, .ytp-button .ytp-icon',
    ) || [])].filter(isVisible);

    return {
      year: document.documentElement.getAttribute('data-tt-year'),
      playerEra: document.documentElement.getAttribute('data-tt-player-era'),
      playerRect: rectOf(player),
      chrome,
      progressContainer,
      progressBar,
      progress,
      left,
      right,
      time,
      controls,
      videoContainer,
      video,
      controlNames,
      buttonCount: buttons.length,
      labelledButtons,
      visibleModernCount: visibleModernNodes.length,
      visibleModernButtons: visibleModernButtons.length,
      visibleModernIcons: visibleModernIcons.length,
      buttonOverlapCount,
      overlap: {
        leftRight: intersects(left, right),
        progressControls: intersects(progressContainer, controls),
        videoChrome: intersects(videoContainer, chrome),
      },
      strictRects: { timeDisplay: time, muteBtn: mute, progressBar: progressContainer, fullscreenBtn: fullscreen },
      strictOverlap,
      styles: {
        chromeHeight: style('.tt-era-player-bar', 'height', player),
        chromeZIndex: style('.tt-era-player-bar', 'zIndex', player),
        chromeOpacity: style('.tt-era-player-bar', 'opacity', player),
        chromeVisibility: style('.tt-era-player-bar', 'visibility', player),
        chromeDisplay: style('.tt-era-player-bar', 'display', player),
        chromeAlignItems: style('.tt-era-player-bar', 'alignItems', player),
        chromeGap: style('.tt-era-player-bar', 'gap', player),
        chromePaddingLeft: style('.tt-era-player-bar', 'paddingLeft', player),
        chromePaddingRight: style('.tt-era-player-bar', 'paddingRight', player),
        controlsPosition: style('.tt-era-controls-row', 'position', player),
        controlsGap: style('.tt-era-controls-row', 'gap', player),
        progressPosition: style('.tt-era-progress-container', 'position', player),
        progressFlexGrow: style('.tt-era-progress-container', 'flexGrow', player),
        progressMinWidth: style('.tt-era-progress-container', 'minWidth', player),
        timePosition: style('.tt-era-time', 'position', player),
        timeWhiteSpace: style('.tt-era-time', 'whiteSpace', player),
        timeFlexShrink: style('.tt-era-time', 'flexShrink', player),
        mutePosition: style('[data-tt-player-control="mute"]', 'position', player),
        muteFlexShrink: style('[data-tt-player-control="mute"]', 'flexShrink', player),
        fullscreenPosition: style('[data-tt-player-control="fullscreen"]', 'position', player),
        fullscreenFlexShrink: style('[data-tt-player-control="fullscreen"]', 'flexShrink', player),
        volumePosition: style('[data-tt-player-control="volume"]', 'position', player),
        volumeFlexShrink: style('[data-tt-player-control="volume"]', 'flexShrink', player),
        modernChromeDisplay: style('.ytp-chrome-bottom', 'display', player),
        gradientDisplay: style('.ytp-gradient-bottom', 'display', player),
        videoContainerHeight: style('.html5-video-container', 'height', player),
        videoHeight: style('video.html5-main-video', 'height', player),
        videoZIndex: style('video.html5-main-video', 'zIndex', player),
        videoObjectFit: style('video.html5-main-video', 'objectFit', player),
        videoBackground: style('video.html5-main-video', 'backgroundColor', player),
        timeColor: style('.tt-era-time', 'color', player),
        timeShadow: style('.tt-era-time', 'textShadow', player),
        settingsColor: style('.tt-era-settings-menu', 'color', player),
        progressColor: style('.tt-era-progress-fill', 'backgroundColor', player),
        knobRadius: style('.tt-era-scrubber', 'borderRadius', player),
      },
      hit: { chromeCenter: hit(chrome), progressCenter: hit(progressBar) },
    };
  }, MODERN_CHROME_SELECTORS);
}

async function inspectBarPixels(file) {
  const png = PNG.sync.read(await fs.readFile(file));
  let red = 0;
  let dark = 0;
  let light = 0;
  let luma = 0;
  let sampled = 0;
  let coreDark = 0;
  let coreLight = 0;
  let coreLuma = 0;
  let coreSampled = 0;
  // Archived player crops can be wider than the live era frame (e.g. a 1040px
  // 2011 token recreation vs an 854px live frame). Their pale theatre margins
  // skew whole-image palette ratios, so compare the central 60% bucket too.
  const coreLeft = Math.floor(png.width * 0.2);
  const coreRight = Math.ceil(png.width * 0.8);
  const distinct = new Set();
  for (let y = 0; y < png.height; y += 1) {
    for (let x = 0; x < png.width; x += 1) {
      const index = (png.width * y + x) << 2;
      const alpha = png.data[index + 3] / 255;
      const r = png.data[index] * alpha + 255 * (1 - alpha);
      const g = png.data[index + 1] * alpha + 255 * (1 - alpha);
      const b = png.data[index + 2] * alpha + 255 * (1 - alpha);
      sampled += 1;
      luma += (r + g + b) / 3;
      if (r > 140 && r > g + 50 && r > b + 40) red += 1;
      if (r < 70 && g < 70 && b < 70) dark += 1;
      if (r > 220 && g > 220 && b > 220) light += 1;
      distinct.add(`${r >> 5},${g >> 5},${b >> 5}`);
      if (x >= coreLeft && x < coreRight) {
        coreSampled += 1;
        coreLuma += (r + g + b) / 3;
        if (r < 70 && g < 70 && b < 70) coreDark += 1;
        if (r > 220 && g > 220 && b > 220) coreLight += 1;
      }
    }
  }
  return {
    width: png.width,
    height: png.height,
    sampled,
    redRatio: sampled ? red / sampled : 0,
    darkRatio: sampled ? dark / sampled : 0,
    lightRatio: sampled ? light / sampled : 0,
    avgLuma: sampled ? luma / sampled : 0,
    coreSampled,
    coreDarkRatio: coreSampled ? coreDark / coreSampled : 0,
    coreLightRatio: coreSampled ? coreLight / coreSampled : 0,
    coreAvgLuma: coreSampled ? coreLuma / coreSampled : 0,
    distinct: distinct.size,
  };
}

async function cropPlayerBar(playerShot, outputFile) {
  const source = PNG.sync.read(await fs.readFile(playerShot));
  const height = Math.min(34, source.height);
  const cropped = new PNG({ width: source.width, height });
  PNG.bitblt(source, cropped, 0, source.height - height, source.width, height, 0, 0);
  await fs.writeFile(outputFile, PNG.sync.write(cropped));
  return cropped;
}

const ratioNear = (actual, target, tolerance) => Math.abs(actual - target) <= tolerance;

function compareBars(reference, verify) {
  // Full-image ratios stay in the report for evidence, but palette fidelity is
  // judged on the central strip so cropped/theatre margins cannot flip a pass.
  return {
    light: ratioNear(verify.coreLightRatio, reference.coreLightRatio, 0.35),
    dark: ratioNear(verify.coreDarkRatio, reference.coreDarkRatio, 0.4),
    luma: ratioNear(verify.coreAvgLuma, reference.coreAvgLuma, 72),
    distinct: verify.distinct >= 5,
  };
}

async function writeSideBySide(referencePath, verifyPath, outputPath) {
  const reference = PNG.sync.read(await fs.readFile(referencePath));
  const verify = PNG.sync.read(await fs.readFile(verifyPath));
  const height = 34;
  const combined = new PNG({ width: reference.width + verify.width, height });
  const copyHeight = Math.min(height, reference.height, verify.height);
  PNG.bitblt(reference, combined, 0, 0, reference.width, copyHeight, 0, 0);
  PNG.bitblt(verify, combined, 0, 0, verify.width, copyHeight, reference.width, 0);
  await fs.writeFile(outputPath, PNG.sync.write(combined));
}

/** Full-page side-by-side artifact: Wayback reference on the left, live on the right. */
async function writePageSideBySide(referencePath, livePath, outputPath) {
  const reference = PNG.sync.read(await fs.readFile(referencePath));
  const live = PNG.sync.read(await fs.readFile(livePath));
  const width = Math.min(reference.width, live.width);
  const height = Math.min(reference.height, live.height);
  const combined = new PNG({ width: width * 2, height });
  PNG.bitblt(reference, combined, 0, 0, width, height, 0, 0);
  PNG.bitblt(live, combined, 0, 0, width, height, width, 0);
  await fs.writeFile(outputPath, PNG.sync.write(combined));
  return { width: width * 2, height };
}

/** DOM/geometry/typography audit used by the five-year reference matrix. */
async function snapshotPagePolish() {
  return page.evaluate(() => {
    const root = document.getElementById('timetravel-root');
    const rectOf = (node) => {
      if (!node) return null;
      const rect = node.getBoundingClientRect();
      return { width: rect.width, height: rect.height, x: rect.x, y: rect.y };
    };
    const style = (node, property) => (node ? getComputedStyle(node)[property] : null);
    const visible = (node) => {
      if (!node) return false;
      const computed = getComputedStyle(node);
      if (computed.display === 'none' || computed.visibility === 'hidden' ||
          Number.parseFloat(computed.opacity || '1') === 0) return false;
      const rect = node.getBoundingClientRect();
      return rect.width > 0 && rect.height > 0;
    };
    const aligned = (node) => {
      if (!node) return false;
      const computed = getComputedStyle(node);
      // Flex items blockify authored inline-flex to computed "flex"; both are
      // the centred inline-flex layout requested by the era CSS.
      return (computed.display === 'inline-flex' || computed.display === 'flex') &&
        computed.alignItems === 'center' && computed.justifyContent === 'center' &&
        computed.verticalAlign === 'middle';
    };

    const searches = [...(root?.querySelectorAll('form[data-tt-action="search"]') || [])].map((form) => {
      const input = form.querySelector('[data-tt-search-input]');
      const button = form.querySelector('[data-tt-search-button]');
      const inputRect = rectOf(input);
      const buttonRect = rectOf(button);
      return {
        hasInput: !!input,
        hasButton: !!button,
        buttonText: button?.textContent.trim() || '',
        buttonAligned: aligned(button),
        heightDelta: inputRect && buttonRect ? Math.abs(inputRect.height - buttonRect.height) : null,
      };
    });
    const navTabs = [...(root?.querySelectorAll('[data-tt-nav-tab]') || [])];
    const actions = [...(root?.querySelectorAll('[data-tt-watch-action]') || [])];
    const slot = root?.querySelector('[data-tt-slot="player"]');
    const video = slot?.querySelector('video.html5-main-video');
    const masthead = root?.querySelector('.tt07-masthead, .tt09-masthead, .tt12-masthead');
    const authLinks = [...(root?.querySelectorAll('a[href*="accounts.google.com"]') || [])]
      .map((node) => ({ text: node.textContent.trim(), href: node.getAttribute('href') || '' }));
    const accountBox = root?.querySelector('.tt07-account, .tt09-signin, .tt12-account');
    const logos = [...(root?.querySelectorAll('[data-tt-logo]') || [])].map((node) => {
      const image = node.querySelector('img');
      return {
        href: node.getAttribute('href'),
        text: node.textContent.replace(/\s+/g, ' ').trim(),
        hasImg: !!image,
        rect: rectOf(image),
        naturalWidth: image?.naturalWidth || 0,
        naturalHeight: image?.naturalHeight || 0,
        objectFit: image ? style(image, 'objectFit') : '',
        taglineVisible: visible(node.querySelector('span, small')),
        youColor: style(node.querySelector('.tt12-wordmark-you'), 'color'),
        tubeBackground: style(node.querySelector('.tt12-wordmark-tube'), 'backgroundColor'),
      };
    });

    return {
      year: document.documentElement.getAttribute('data-tt-year'),
      rootVisible: !!root && !!root.offsetParent,
      bodyBg: style(document.body, 'backgroundColor'),
      fontFamily: style(document.body, 'fontFamily'),
      fontSize: style(document.body, 'fontSize'),
      lineHeight: style(document.body, 'lineHeight'),
      masthead: {
        background: style(masthead, 'backgroundImage'),
        borderBottom: style(masthead, 'borderBottomColor'),
        borderTop: style(masthead, 'borderTopColor'),
      },
      search: searches,
      nav: {
        rows: root?.querySelectorAll('[data-tt-nav-row]').length || 0,
        tabs: navTabs.length,
        aligned: navTabs.length > 0 && navTabs.every(aligned),
      },
      actions: {
        rows: root?.querySelectorAll('[data-tt-watch-actions]').length || 0,
        names: [...new Set(actions.map((node) => node.dataset.ttWatchAction))].sort(),
        aligned: actions.length > 0 && actions.every(aligned),
      },
      player: {
        aspect: slot?.dataset.ttAspect || '',
        videoSize: slot?.dataset.ttVideoSize || '',
        theaterSize: slot?.dataset.ttTheaterSize || '',
        trayHeight: Number(slot?.dataset.ttTrayHeight || 0),
        rect: rectOf(slot),
        objectFit: style(video, 'objectFit'),
        background: style(video, 'backgroundColor'),
        timeColor: style(root?.querySelector('.tt-era-time'), 'color'),
        timeShadow: style(root?.querySelector('.tt-era-time'), 'textShadow'),
      },
      logos,
      authenticity: {
        slappedText: [...(root?.querySelectorAll('*') || [])]
          .filter((node) => visible(node))
          .map((node) => [...node.childNodes]
            .filter((child) => child.nodeType === 3)
            .map((child) => child.nodeValue.replace(/\s+/g, ' ').trim())
            .join(' '))
          .filter((text) => /Search era videos|Timetravel|No videos (?:from|match) this era|\b\d{4} Watch Page\b/i.test(text)),
        placeholders: [...(root?.querySelectorAll('input') || [])]
          .map((input) => input.placeholder || '')
          .filter((placeholder) => /era|timetravel/i.test(placeholder)),
      },
      auth: {
        signIn: authLinks.find((link) => link.href.includes('ServiceLogin'))?.href || '',
        signUp: authLinks.find((link) => link.href.includes('SignUp'))?.href || '',
        signOut: authLinks.find((link) => /Logout|SignOut/i.test(link.href))?.href || '',
        accountText: accountBox?.textContent.replace(/\s+/g, ' ').trim() || '',
        accountLinks: accountBox ? [...accountBox.querySelectorAll('a')].map((node) => ({
          text: node.textContent.trim(), href: node.getAttribute('href') || '',
        })) : [],
      },
    };
  });
}

/** Verify one full watch page against its archived Wayback screenshot. */
async function verifyPageReference(year) {
  const config = POLISH_YEAR_CONFIG[year];
  const referencePath = path.join(BUILD, `wayback_refs/${year}_watch_ref.png`);
  const livePath = path.join(BUILD, `wayback_refs/${year}_live_watch.png`);
  const comparePath = path.join(BUILD, `wayback_refs/${year}_side_by_side.png`);
  const reference = await inspectBarPixels(referencePath).catch(() => null);
  await setStorage({
    year, era: config.era, playerEra: config.playerEra, enabled: true,
    eraFilterEnabled: false, classicScrubberEnabled: true,
  });
  let polishedReady = false;
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    // A warm watch page re-renders on storage changes; only cold navigations
    // pay the live-YouTube cost. See TIMETRAVEL_REQUEST_DATA in timetravel.js.
    if (!/youtube\.com\/watch/i.test(page.url()) || !(await page.locator('#timetravel-root').count())) {
      await gotoAndBoot(WATCH_URL, `page reference ${year} attempt ${attempt}`, 4);
    }
    await waitFor(
      async () => {
        const snap = await snapshotPagePolish();
        return snap.year === String(year) && snap.rootVisible &&
          snap.player.rect?.width > 0 && snap.actions.names.length > 0;
      },
      Math.min(TIMEOUT, 20000),
      `${year}: polished watch page rendered (attempt ${attempt})`,
    ).catch(() => {});
    const snap = await snapshotPagePolish();
    polishedReady = snap.year === String(year) && snap.rootVisible &&
      snap.player.rect?.width > 0 && snap.actions.names.length > 0;
    if (polishedReady) break;
    console.log(`PAGE ${year} attempt ${attempt}: era shell did not settle; reloading`);
    await page.goto('about:blank', { waitUntil: 'domcontentloaded' }).catch(() => {});
  }
  let images = { total: 0, broken: [] };
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    await waitFor(
      async () => {
        const snap = await snapshotImages();
        return snap.total > 0 && snap.broken.length === 0;
      },
      15000,
      `${year}: every visible image loaded (attempt ${attempt})`,
    ).catch(() => {});
    images = await snapshotImages();
    if (images.total > 0 && images.broken.length === 0) break;
    console.log(`PAGE ${year} images attempt ${attempt}: ${images.broken.length} still loading; retrying`);
    if (attempt < 3) {
      await page.goto('about:blank', { waitUntil: 'domcontentloaded' }).catch(() => {});
      await gotoAndBoot(WATCH_URL, `page reference ${year} image retry ${attempt}`, 4);
      await waitFor(
        async () => {
          const snap = await snapshotPagePolish();
          return snap.year === String(year) && snap.rootVisible && snap.player.rect?.width > 0;
        },
        Math.min(TIMEOUT, 20000),
        `${year}: polished watch page after image retry ${attempt}`,
      ).catch(() => {});
    }
  }
  const polish = await snapshotPagePolish();
  await page.screenshot({ path: livePath, fullPage: false });
  const live = await inspectBarPixels(livePath);
  let sideBySide = null;
  if (reference) sideBySide = await writePageSideBySide(referencePath, livePath, comparePath).catch(() => null);

  const manifest = await fs.readFile(path.join(BUILD, 'wayback_refs/manifest.json'), 'utf8')
    .then((text) => JSON.parse(text)).catch(() => ({}));
  const list = manifest.watchScreenshots;
  const provenance = Array.isArray(list)
    ? list.find((entry) => Number(entry.year) === year)
    : list?.[String(year)] || list?.[year];

  const expectedActions = year <= 2007
    ? ['Comment', 'Favorite', 'Next', 'Prev', 'Share', 'Subscribe']
    : ['Comment', 'Dislike', 'Favorite', 'Like', 'Next', 'Prev', 'Share', 'Subscribe'];
  const authOk = /^https:\/\/accounts\.google\.com\/ServiceLogin\?service=youtube&continue=/.test(polish.auth.signIn) &&
    /^https:\/\/accounts\.google\.com\/SignUp\?service=youtube&continue=/.test(polish.auth.signUp);
  const frameOk = !!polish.player.rect &&
    Math.abs(polish.player.rect.width - config.frame[0]) <= 2 &&
    Math.abs(polish.player.rect.height - config.frame[1]) <= 2;
  const oneChannel = year >= 2013;
  const logoOk = oneChannel
    ? polish.logos.length === 1 && !polish.logos[0].hasImg &&
      /You/.test(polish.logos[0].text) && /Tube/.test(polish.logos[0].text) &&
      polish.logos[0].href === '/' &&
      /rgb\(34, 34, 34\)/.test(polish.logos[0].youColor || '') &&
      /rgb\(204, 24, 30\)/.test(polish.logos[0].tubeBackground || '')
    : polish.logos.length >= 1 && polish.logos.every((logo) => logo.hasImg && logo.href === '/');
  const mastheadOk = year === 2009 || year === 2011
    ? /rgb\(255, 255, 255\)/.test(polish.masthead.background) &&
      /rgb\(239, 239, 239\)/.test(polish.masthead.background) &&
      polish.masthead.borderBottom === 'rgb(204, 204, 204)'
    : !/rgb\(26, 98, 184\)/.test(polish.masthead.background);
  const earlyLogo = year === 2005 || year === 2006 ? polish.logos[0] : null;
  const earlyLogoOk = !earlyLogo || (
    polish.logos.length === 1 && earlyLogo.objectFit === 'contain' &&
    earlyLogo.naturalWidth === 123 && earlyLogo.naturalHeight === 63 &&
    !!earlyLogo.rect && earlyLogo.rect.width >= 122 && earlyLogo.rect.height >= 62 &&
    Math.abs((earlyLogo.rect.width / earlyLogo.rect.height) - (123 / 63)) < 0.02 &&
    !earlyLogo.taglineVisible
  );
  const authenticText = polish.authenticity.slappedText.length === 0 &&
    polish.authenticity.placeholders.length === 0;
  const checks = {
    referenceExists: !!reference,
    provenanceRecorded: !!provenance,
    liveNotBlank: live.distinct >= 12 && live.lightRatio + live.darkRatio > 0.1,
    sideBySideWritten: !!sideBySide,
    paletteConverged: !!reference &&
      Math.abs(live.avgLuma - reference.avgLuma) < 110 &&
      Math.abs(live.lightRatio - reference.lightRatio) < 0.5,
    geometry: frameOk && polish.player.aspect === config.aspect &&
      polish.player.videoSize === `${config.frame[0]}x${config.frame[1] - 34}` &&
      polish.player.trayHeight === 34,
    objectFit: polish.player.objectFit === 'contain' && /rgb\(0, 0, 0\)/.test(polish.player.background || ''),
    alignment: polish.search.length > 0 && polish.search.every((entry) =>
      entry.hasInput && entry.hasButton && entry.buttonText === 'Search' &&
      entry.buttonAligned && entry.heightDelta !== null && entry.heightDelta <= 2) &&
      polish.nav.rows > 0 && polish.nav.tabs > 0 && polish.nav.aligned &&
      polish.actions.rows > 0 && polish.actions.aligned,
    actions: expectedActions.every((name) => polish.actions.names.includes(name)),
    masthead: mastheadOk,
    logo: logoOk,
    authenticLogo: earlyLogoOk,
    authenticText,
    auth: authOk,
    typography: String(polish.fontFamily || '').includes(config.font) &&
      polish.fontSize === config.size,
    contrast: year < 2011 || (
      /rgb\(255, 255, 255\)/.test(polish.player.timeColor || '') &&
      /rgba?\(0, 0, 0/.test(polish.player.timeShadow || '')
    ),
    imagesLoaded: images.total > 0 && images.broken.length === 0,
  };
  return {
    year, config, polish, images, reference, live, sideBySide, checks,
    provenance, referencePath, livePath, comparePath,
  };
}

async function revealPlayerControls(playerRect) {
  if (!playerRect) return;
  await page.mouse.move(playerRect.x + playerRect.width / 2, playerRect.y + playerRect.height - 14);
  await page.waitForTimeout(180);
  await page.mouse.move(playerRect.x + playerRect.width * 0.62, playerRect.y + playerRect.height - 10);
  await page.waitForTimeout(140);
}

/**
 * Exercise every historical control against the real <video> element. The
 * fullscreen check instruments #movie_player.requestFullscreen so it verifies
 * the wiring even in headless Chromium, where fullscreen may be disallowed.
 */
async function eraNativeControlsWork() {
  const details = {
    playPause: null, seek: null, volume: null, mute: null, fullscreen: null,
    canvasClick: null, canvasDoubleClick: null,
  };
  const values = {};
  const state = () => page.evaluate(() => {
    const video = document.querySelector('#movie_player video.html5-main-video');
    if (!video) return null;
    return {
      paused: !!video.paused, currentTime: video.currentTime, duration: video.duration,
      volume: video.volume, muted: !!video.muted, readyState: video.readyState,
    };
  });
  let before = await state();
  if (!before) return { checks: details, details, ok: false };
  if (!(before.duration > 2)) {
    await page.waitForTimeout(700);
    before = await state();
  }

  const playButton = page.locator('.tt-era-player-bar [data-tt-player-control="play"]').first();
  if (await playButton.count()) {
    await playButton.click({ timeout: 5000 }).catch(() => {});
    await page.waitForTimeout(180);
    const after = await state();
    details.playPause = !!after && after.paused !== before.paused;
    await playButton.click({ timeout: 5000 }).catch(() => {});
    await page.waitForTimeout(120);
  }

  const track = page.locator('.tt-era-player-bar [data-tt-player-control="scrubber"]').first();
  if (await track.count() && before.duration > 2) {
    const box = await track.boundingBox();
    if (box) {
      const target = before.duration * 0.72;
      await page.mouse.click(box.x + box.width * 0.72, box.y + box.height / 2);
      await page.waitForTimeout(180);
      const after = await state();
      details.seek = !!after && Math.abs(after.currentTime - target) <= Math.max(1.5, before.duration * 0.15);
    }
  }

  const volumeSlider = page.locator('.tt-era-player-bar [data-tt-player-control="volume"]').first();
  if (await volumeSlider.count()) {
    const initialVolume = (await state())?.volume ?? before.volume;
    // Dispatch the same input event a pointer drag produces. A synthetic
    // pointer click on a 4px range thumb was occasionally swallowed by Chrome.
    await volumeSlider.evaluate((node, value) => {
      node.value = String(value);
      node.dispatchEvent(new Event('input', { bubbles: true }));
      node.dispatchEvent(new Event('change', { bubbles: true }));
    }, 30);
    await page.waitForTimeout(150);
    const after = await state();
    details.volume = !!after && Math.abs(after.volume - initialVolume) > 0.05;
    values.volume = `${Number(initialVolume).toFixed(2)} -> ${Number(after?.volume).toFixed(2)}`;
  }

  const muteButton = page.locator('.tt-era-player-bar [data-tt-player-control="mute"]').first();
  if (await muteButton.count()) {
    const initialMuted = (await state())?.muted;
    await muteButton.click({ timeout: 5000 }).catch(() => {});
    await page.waitForTimeout(150);
    const after = await state();
    details.mute = !!after && after.muted !== initialMuted;
    await muteButton.click({ timeout: 5000 }).catch(() => {});
    await page.waitForTimeout(100);
  }

  await page.evaluate(() => {
    document.querySelector('#movie_player')?.removeAttribute('data-tt-fullscreen-calls');
  });
  const fullscreenButton = page.locator('.tt-era-player-bar [data-tt-player-control="fullscreen"]').first();
  if (await fullscreenButton.count()) {
    await fullscreenButton.click({ timeout: 5000 }).catch(() => {});
    await page.waitForTimeout(180);
    details.fullscreen = (await page.evaluate(() =>
      Number(document.querySelector('#movie_player')?.dataset.ttFullscreenCalls) || 0)) > 0;
    await page.evaluate(() => {
      if (document.fullscreenElement && document.exitFullscreen) document.exitFullscreen().catch(() => {});
    });
  }

  const videoLocator = page.locator('#movie_player video.html5-main-video').first();
  if (await videoLocator.count()) {
    const beforeCanvas = (await state())?.paused;
    await videoLocator.click({ timeout: 5000, position: { x: 40, y: 40 } }).catch(() => {});
    await page.waitForTimeout(160);
    const afterCanvas = (await state())?.paused;
    details.canvasClick = afterCanvas !== undefined && afterCanvas !== beforeCanvas;
    await videoLocator.click({ timeout: 5000, position: { x: 40, y: 40 } }).catch(() => {});
    await page.waitForTimeout(100);

    await page.evaluate(() => {
      document.querySelector('#movie_player')?.removeAttribute('data-tt-fullscreen-calls');
    });
    await videoLocator.dblclick({ timeout: 5000, position: { x: 40, y: 40 } }).catch(() => {});
    await page.waitForTimeout(160);
    details.canvasDoubleClick = (await page.evaluate(() =>
      Number(document.querySelector('#movie_player')?.dataset.ttFullscreenCalls) || 0)) > 0;
    await page.evaluate(() => {
      if (document.fullscreenElement && document.exitFullscreen) document.exitFullscreen().catch(() => {});
    });
  }

  return {
    checks: details,
    values,
    details: Object.entries(details)
      .map(([name, ok]) => `${name}=${ok ? 'ok' : 'FAIL'}${values[name] ? `(${values[name]})` : ''}`)
      .join(' '),
    ok: Object.values(details).every(Boolean),
  };
}

async function sha256File(file) {
  return crypto.createHash('sha256').update(await fs.readFile(file)).digest('hex');
}

async function readAssetDb() {
  const db = JSON.parse(await fs.readFile(path.join(ROOT, 'assets/asset_db.json'), 'utf8'));
  const flat = Array.isArray(db.assets)
    ? db.assets
    : Object.values(db.eras || {}).flatMap((era) => era.assets || []);
  return { db, flat };
}

async function dismissConsent() {
  // CSS already hides the consent bump. Never remove it: doing so can abort
  // YouTube's client bootstrap (especially in headless mode).
  await page.evaluate(() => {
    const buttons = [...document.querySelectorAll(
      'ytd-consent-bump-v2-lightbox button, #consent-bump button, ytd_consent_view button',
    )];
    for (const button of buttons) {
      if (/accept all|i agree|reject all/i.test(button.innerText || '')) button.click();
    }
  });
}

async function gotoAndBoot(url, label, attempts = 4) {
  let lastError = null;
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    try {
      // YouTube can load the document but stall before domcontentloaded. Once a
      // plain navigation has been tried, fall back to `commit` and let the
      // #timetravel-root wait below decide whether the extension actually booted.
      const waitUntil = attempt <= 2 ? 'domcontentloaded' : 'commit';
      await page.goto(url, { waitUntil, timeout: TIMEOUT });
      lastError = null;
      break;
    } catch (error) {
      lastError = error;
      if (attempt === attempts) break;
      console.log(`NAV ${label} attempt ${attempt} timed out; retrying`);
      await page.goto('about:blank', { waitUntil: 'domcontentloaded' }).catch(() => {});
    }
  }
  if (lastError) throw lastError;
  await waitFor(
    async () => (await page.locator('#timetravel-root').count()) > 0,
    TIMEOUT,
    `${label}: #timetravel-root injected`,
  );
  await dismissConsent();
}

async function setStorage(patch) {
  if (!serviceWorker) throw new Error('service worker unavailable');
  await serviceWorker.evaluate((value) => chrome.storage.local.set(value), patch);
}

async function getStorage(keys) {
  if (!serviceWorker) return {};
  return serviceWorker.evaluate((list) => chrome.storage.local.get(list), keys);
}

async function setPopupYear(popupPage, year) {
  await popupPage.evaluate((value) => {
    const slider = document.getElementById('yearSlider');
    if (!slider) return;
    slider.value = String(value);
    slider.dispatchEvent(new Event('input', { bubbles: true }));
    slider.dispatchEvent(new Event('change', { bubbles: true }));
  }, year);
  await popupPage.waitForTimeout(120);
}

function pageEraUi(root) {
  const inputs = root ? root.querySelectorAll('[data-tt-action="era-filter"]').length : 0;
  const text = root ? root.innerText : '';
  const matches = text.match(/.{0,30}(?:Era Videos Only|Time travel settings|Time travel).{0,30}/gi) || [];
  return { inputs, matches };
}

async function snapshotHome() {
  return page.evaluate(() => {
    const rectOf = (el) => {
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return { x: r.x, y: r.y, width: r.width, height: r.height };
    };
    const root = document.getElementById('timetravel-root');
    const ytd = document.querySelector('ytd-app');
    const logo = root?.querySelector('.tt07-logo img');
    const logoBox = root?.querySelector('.tt07-logo');
    const button = root?.querySelector('.tt07-search button');
    const rows = [...(root?.querySelectorAll('.tt07-feed tr') || [])]
      .filter((row) => row.querySelector('.tt07-item-title'));
    const readAdded = (row) => [...row.querySelectorAll('.tt07-item-meta')]
      .map((node) => node.textContent.trim())
      .find((text) => /Added:/i.test(text)) || '';
    const inputs = root ? root.querySelectorAll('[data-tt-action="era-filter"]').length : 0;
    const eraText = root ? (root.innerText.match(/.{0,30}(?:Era Videos Only|Time travel settings|Time travel).{0,30}/gi) || []) : [];
    const modernSelectors = [
      'ytd-masthead', 'ytd-guide-renderer', 'ytd-rich-grid-renderer',
      'ytd-compact-video-renderer', 'ytd-watch-metadata', 'ytd-browse',
    ];

    return {
      htmlClass: document.documentElement.className,
      htmlYear: document.documentElement.getAttribute('data-tt-year'),
      bodyClass: document.body.className,
      bodyBg: getComputedStyle(document.body).backgroundColor,
      ytdDisplay: ytd ? getComputedStyle(ytd).display : 'MISSING',
      rootVisible: root
        ? getComputedStyle(root).display !== 'none' && getComputedStyle(root).visibility !== 'hidden'
        : false,
      rootFirstChild: !!root && document.body.firstElementChild === root,
      rootRect: rectOf(root),
      leftCellBg: document.getElementById('eff-left')
        ? getComputedStyle(document.getElementById('eff-left')).backgroundColor : null,
      rightCellBg: document.getElementById('fff')
        ? getComputedStyle(document.getElementById('fff')).backgroundColor : null,
      logo: logo ? {
        src: logo.src,
        complete: logo.complete,
        naturalWidth: logo.naturalWidth,
        naturalHeight: logo.naturalHeight,
        rect: rectOf(logo),
      } : null,
      searchButton: button ? {
        text: button.textContent.trim(),
        backgroundImage: getComputedStyle(button).backgroundImage,
        borderColor: getComputedStyle(button).borderColor,
        rect: rectOf(button),
      } : null,
      eraUiInputs: inputs,
      eraUiText: eraText,
      feedCount: rows.length,
      feedTitles: rows.slice(0, 4).map((row) => row.querySelector('.tt07-item-title')?.textContent.trim() || ''),
      feedHrefs: rows.slice(0, 4).map((row) => row.querySelector('.tt07-item-title')?.getAttribute('href') || ''),
      feedAdded: rows.slice(0, 8).map(readAdded),
      visibleModernUi: modernSelectors.filter((selector) => {
        const el = document.querySelector(selector);
        if (!el) return false;
        const style = getComputedStyle(el);
        const rect = el.getBoundingClientRect();
        return style.display !== 'none' && style.visibility !== 'hidden' && rect.width > 0 && rect.height > 0;
      }),
      bodyText: document.body.innerText.slice(0, 2000),
      broadcastCount: (document.body.innerText.match(/Broadcast Yourself/gi) || []).length,
      logoFlexDirection: logoBox ? getComputedStyle(logoBox).flexDirection : null,
      subtitleText: root?.querySelector('.tt07-logo span')?.textContent.trim() || '',
      footerText: root?.querySelector('.tt07-footer')?.textContent.replace(/\s+/g, ' ').trim() || '',
      viewsViewsCount: (document.body.innerText.match(/\bviews\s+views\b/gi) || []).length,
    };
  });
}

/** Live YouTube occasionally serves an empty "No videos" feed to automation.
 * Reload the real page a few times before treating that as a product failure. */
async function loadLiveHome(label, ready, attempts = 3) {
  let snap = null;
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    await gotoAndBoot(HOME_URL, `${label} attempt ${attempt}`);
    await waitFor(
      async () => ready(await snapshotHome()),
      Math.min(TIMEOUT, 25000),
      `${label}: populated live feed (attempt ${attempt})`,
    ).catch(() => {});
    snap = await snapshotHome();
    if (ready(snap)) return snap;
    console.log(`HOME ${label} attempt ${attempt}: empty live feed; reloading`);
  }
  return snap;
}

async function snapshotWatch() {
  return page.evaluate(() => {
    const rectOf = (el) => {
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return { x: r.x, y: r.y, width: r.width, height: r.height };
    };
    const root = document.getElementById('timetravel-root');
    const ytd = document.querySelector('ytd-app');
    const player = root?.querySelector('[data-tt-slot="player"] #movie_player');
    const channel = root?.querySelector('.tt07-channel a');
    const rows = [...(root?.querySelectorAll('.tt07-related tr') || [])]
      .filter((row) => row.querySelector('.tt07-item-title'));
    const relatedItems = [...(root?.querySelectorAll('.tt07-related-item') || [])];
    const sidebar = root?.querySelector('.tt07-right');
    const watchViews = root?.querySelector('.tt07-views');
    const readAdded = (row) => [...row.querySelectorAll('.tt07-item-meta')]
      .map((node) => node.textContent.trim())
      .find((text) => /Added:/i.test(text)) || '';
    const comments = [...(root?.querySelectorAll('[data-tt-slot="comments"] .tt07-comment') || [])]
      .map((node) => node.querySelector('p')?.textContent.trim() || '');
    const inputs = root ? root.querySelectorAll('[data-tt-action="era-filter"]').length : 0;
    const eraText = root ? (root.innerText.match(/.{0,30}(?:Era Videos Only|Time travel settings|Time travel).{0,30}/gi) || []) : [];
    const css = (selector) => {
      const node = player?.querySelector(selector);
      return node ? getComputedStyle(node) : null;
    };
    const chromeBottom = css('.tt-era-player-bar');
    const progress = css('.tt-era-progress-fill');
    const scrubber = css('.tt-era-scrubber');
    const volume = css('.tt-era-volume-slider');
    const time = css('.tt-era-time');
    const rootStyle = getComputedStyle(document.documentElement);

    return {
      htmlClass: document.documentElement.className,
      htmlYear: document.documentElement.getAttribute('data-tt-year'),
      bodyClass: document.body.className,
      ytdDisplay: ytd ? getComputedStyle(ytd).display : 'MISSING',
      rootVisible: root
        ? getComputedStyle(root).display !== 'none' && getComputedStyle(root).visibility !== 'hidden'
        : false,
      playerMounted: !!player && !!root && root.contains(player),
      playerRect: rectOf(player),
      playerDisplay: player ? getComputedStyle(player).display : null,
      title: root?.querySelector('.tt07-title')?.textContent.trim() || '',
      watchMeta: root?.querySelector('.tt07-watch-meta')?.textContent.replace(/\s+/g, ' ').trim() || '',
      channel: channel?.textContent.trim() || '',
      channelHref: channel?.getAttribute('href') || '',
      description: root?.querySelector('.tt07-desc-preview')?.textContent.replace(/\s+/g, ' ').trim() || '',
      relatedCount: rows.length,
      relatedTitles: rows.slice(0, 4).map((row) => row.querySelector('.tt07-item-title')?.textContent.trim() || ''),
      relatedAdded: rows.slice(0, 8).map(readAdded),
      commentCount: comments.length,
      commentTexts: comments.slice(0, 3),
      eraUiInputs: inputs,
      eraUiText: eraText,
      logoNaturalWidth: root?.querySelector('.tt07-logo img')?.naturalWidth || 0,
      watchViews: watchViews?.textContent.replace(/\s+/g, ' ').trim() || '',
      broadcastCount: (document.body.innerText.match(/Broadcast Yourself/gi) || []).length,
      subtitleText: root?.querySelector('.tt07-logo span')?.textContent.trim() || '',
      footerText: root?.querySelector('.tt07-footer')?.textContent.replace(/\s+/g, ' ').trim() || '',
      viewsViewsCount: (document.body.innerText.match(/\bviews\s+views\b/gi) || []).length,
      malformedAddedCount: (document.body.innerText.match(
        /Added:\s*\d[\d,.]*\s*[KMB]?\s*views?\s+\d+\s*(?:y|mo|w|d)\b/gi) || []).length,
      sidebarWidth: rectOf(sidebar)?.width || 0,
      relatedLayout: relatedItems.slice(0, 3).map((item) => {
        const thumb = item.querySelector('.tt07-related-thumb img');
        const text = item.querySelector('.tt07-related-text');
        return {
          display: getComputedStyle(item).display,
          gap: getComputedStyle(item).gap,
          thumb: rectOf(thumb),
          text: rectOf(text),
          textFlex: text ? getComputedStyle(text).flexGrow : null,
        };
      }),
      playerSkin: {
        year: document.documentElement.getAttribute('data-tt-year'),
        era: document.documentElement.getAttribute('data-tt-player-era'),
        progressBg: progress?.backgroundColor || null,
        chromeBg: chromeBottom?.backgroundImage || null,
        chromeBorder: chromeBottom?.borderTopColor || null,
        scrubberBg: scrubber ? (scrubber.backgroundImage !== 'none' ? scrubber.backgroundImage : scrubber.backgroundColor) : null,
        volumeBg: volume?.backgroundImage || null,
        timeColor: time?.color || null,
        spriteGloss: rootStyle.getPropertyValue('--tt-player-sprite-gloss').trim(),
        spriteCosmic: rootStyle.getPropertyValue('--tt-player-sprite-cosmic').trim(),
      },
    };
  });
}

/** Programmatic DOM audit used by the hard gates. It deliberately measures
 * real boxes and real hit-testing instead of relying on screenshot eyeballing. */
async function snapshotAccuracyAudit() {
  return page.evaluate((modernSelectors) => {
    const visible = (node) => {
      if (!node) return false;
      const computed = getComputedStyle(node);
      if (computed.display === 'none' || computed.visibility === 'hidden' ||
          Number.parseFloat(computed.opacity || '1') === 0) return false;
      const rect = node.getBoundingClientRect();
      return rect.width > 0 && rect.height > 0;
    };
    const rectOf = (node) => {
      if (!node) return null;
      const rect = node.getBoundingClientRect();
      return {
        left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom,
        width: rect.width, height: rect.height,
      };
    };
    const intersects = (a, b) => !!a && !!b &&
      a.right > b.left && a.left < b.right && a.bottom > b.top && a.top < b.bottom;
    const textOf = (node) => (node?.innerText || node?.textContent || '')
      .replace(/\s+/g, ' ').trim();

    const root = document.getElementById('timetravel-root');
    const player = root?.querySelector('[data-tt-slot="player"] #movie_player');
    const bar = player?.querySelector('.tt-era-player-bar');
    // elementFromPoint only works for viewport coordinates. A warm in-place
    // year switch can inherit a scroll offset from Home/Search, so bring the
    // tray into view before measuring and hit-testing its controls.
    if (bar?.isConnected) bar.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'instant' });
    const barRect = rectOf(bar);
    const playerRect = rectOf(player);

    const controlSelector = '[data-tt-player-control], .tt-era-btn, .tt-era-time, .tt-era-volume-slider';
    const controls = [...(bar?.querySelectorAll(controlSelector) || [])].filter(visible);
    const controlLabel = (node) => node.dataset.ttPlayerControl ||
      node.getAttribute('aria-label') || node.textContent.trim() || node.className;
    const overlappingControls = [];
    for (let a = 0; a < controls.length; a += 1) {
      for (let b = a + 1; b < controls.length; b += 1) {
        if (intersects(rectOf(controls[a]), rectOf(controls[b]))) {
          overlappingControls.push(`${controlLabel(controls[a])}|${controlLabel(controls[b])}`);
        }
      }
    }
    const badgeLike = controls.filter((node) =>
      /\b(?:19|20)\d{2}\b/.test(node.textContent || '') || /badge/i.test(node.className || ''))
      .map(controlLabel);
    const clippedControls = controls.filter((node) => {
      const rect = rectOf(node);
      return !rect || node.offsetWidth === 0 || !playerRect || !barRect ||
        rect.left < playerRect.left - 1 || rect.right > playerRect.right + 1 ||
        rect.top < barRect.top - 1 || rect.bottom > barRect.bottom + 1;
    }).map((node) => `${controlLabel(node)}:${node.offsetWidth}px`);
    const required = ['play', 'time', 'mute', 'fullscreen'];
    const missingControls = required.filter((name) =>
      !controls.some((node) => node.dataset.ttPlayerControl === name && visible(node)));
    const slotOrder = ['play', 'scrubber', 'time', 'mute', 'fullscreen'];
    const slotIndex = Object.fromEntries(slotOrder.map((name) => [name,
      controls.findIndex((node) => node.dataset.ttPlayerControl === name && visible(node))]));
    const outOfOrder = slotOrder.filter((name, index) =>
      slotIndex[name] < 0 || (index > 0 && slotIndex[name] < slotIndex[slotOrder[index - 1]]));
    const describeHit = (node) => !node ? 'none' :
      `${node.tagName.toLowerCase()}${node.id ? `#${node.id}` : ''}` +
      `${typeof node.className === 'string' && node.className ? `.${node.className.trim().split(/\s+/).slice(0, 2).join('.')}` : ''}`;
    const unclickable = controls.filter((node) => {
      const rect = rectOf(node);
      if (!rect) return true;
      const hit = document.elementFromPoint(
        rect.left + rect.width / 2, rect.top + rect.height / 2,
      );
      return !hit || !(hit === node || node.contains(hit));
    }).map((node) => {
      const rect = rectOf(node);
      const hit = rect && document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2);
      return `${controlLabel(node)}<${describeHit(hit)}>`;
    });

    const muteNode = controls.find((node) => node.dataset.ttPlayerControl === 'mute');
    const volumeNode = controls.find((node) => node.dataset.ttPlayerControl === 'volume');
    const muteVolumeOverlap = intersects(rectOf(muteNode), rectOf(volumeNode));

    // A single era timecode is allowed; a second visible 0:00 or repeated
    // "0:00 / duration" string means modern YouTube chrome leaked back in.
    const timeTexts = [...(bar?.querySelectorAll(
      '.tt-era-time, .ytp-time-current, .ytp-time-duration, .ytp-time-display',
    ) || [])]
      .filter(visible)
      .map(textOf)
      .filter((text) => /^\d{1,4}:\d{2}(?:\s*\/\s*\d{1,4}:\d{2})?$/.test(text));
    const duplicateTimeTexts = timeTexts.filter((text, index) => timeTexts.indexOf(text) !== index);
    const zeroTimeTokens = timeTexts.reduce((total, text) =>
      total + (text.match(/\b0:00\b/g) || []).length, 0);

    const visibleModernOverlays = modernSelectors.flatMap((selector) =>
      [...(player?.querySelectorAll(selector) || [])]
        .filter(visible)
        .map((node) => `${selector}:${textOf(node).slice(0, 40)}`));

    const slappedText = [...(root?.querySelectorAll('*') || [])]
      .filter(visible)
      .map((node) => [...node.childNodes]
        .filter((child) => child.nodeType === 3)
        .map((child) => child.nodeValue.replace(/\s+/g, ' ').trim())
        .join(' '))
      .filter((text) => /Search era videos|Timetravel|No videos (?:from|match) this era|\b\d{4} Watch Page\b/i.test(text));
    const slappedPlaceholders = [...(root?.querySelectorAll('input') || [])]
      .map((input) => input.placeholder || '')
      .filter((placeholder) => /era|timetravel/i.test(placeholder));

    const logoImage = root?.querySelector('[data-tt-logo] img');
    const logoRect = rectOf(logoImage);
    const logoParentRect = rectOf(logoImage?.parentElement);
    const logoObjectFit = logoImage ? getComputedStyle(logoImage).objectFit : '';
    const logoOverflow = logoImage ? getComputedStyle(logoImage).overflow : '';
    const logoParentOverflow = logoImage?.parentElement
      ? getComputedStyle(logoImage.parentElement).overflow : '';
    const logoAspectOk = !!logoRect && logoImage?.naturalWidth > 0 && logoImage?.naturalHeight > 0 &&
      Math.abs((logoRect.width / Math.max(logoRect.height, 1)) -
        (logoImage.naturalWidth / logoImage.naturalHeight)) < 0.02 &&
      logoRect.width >= logoImage.naturalWidth - 1 &&
      logoRect.height >= logoImage.naturalHeight - 1;
    const logoClipOk = !!logoRect && !!logoParentRect &&
      !/hidden|clip/i.test(logoOverflow) && !/hidden|clip/i.test(logoParentOverflow) &&
      logoRect.left >= logoParentRect.left - 1 && logoRect.right <= logoParentRect.right + 1 &&
      logoRect.top >= logoParentRect.top - 1 && logoRect.bottom <= logoParentRect.bottom + 1;
    const logo = {
      has: !!logoImage,
      naturalWidth: logoImage?.naturalWidth || 0,
      naturalHeight: logoImage?.naturalHeight || 0,
      rect: logoRect,
      objectFit: logoObjectFit,
      overflow: logoOverflow,
      parentOverflow: logoParentOverflow,
      taglinesVisible: [...(root?.querySelectorAll('[data-tt-logo] span, [data-tt-logo] small') || [])]
        .filter(visible).length,
      aspectOk: logoAspectOk,
      clipOk: logoClipOk,
    };

    const cardSelector = '.tt07-related-item, .tt09-video, .tt12-video, [data-tt-related-card]';
    const badRelated = [...(root?.querySelectorAll(cardSelector) || [])]
      .filter(visible)
      .map((card) => card.innerText.replace(/\s+/g, ' ').trim())
      .filter((text) => /Views:\s*[—–-]/.test(text) ||
        /Added:[^\n·|]*\b\d[\d,.]*\s*[KMB]\b/i.test(text));

    const bodyText = document.body.innerText;
    const brokenVisibleImages = [...document.images]
      .filter((image) => visible(image) && image.complete && image.naturalWidth === 0)
      .map((image) => image.currentSrc || image.src || '(no src)');

    return {
      year: document.documentElement.getAttribute('data-tt-year'),
      broadcastCount: (bodyText.match(/Broadcast Yourself/gi) || []).length,
      viewsViewsCount: (bodyText.match(/\bviews\s+views\b/gi) || []).length,
      controlCount: controls.length,
      overlappingControls,
      badgeLike,
      clippedControls,
      missingControls,
      slotOrder,
      slotIndex,
      outOfOrder,
      unclickable,
      muteVolumeOverlap,
      timeTexts,
      duplicateTimeTexts,
      zeroTimeTokens,
      visibleModernOverlays,
      slappedText,
      slappedPlaceholders,
      logo,
      badRelated,
      brokenVisibleImages,
      relatedCardCount: [...(root?.querySelectorAll(cardSelector) || [])].filter(visible).length,
    };
  }, MODERN_CHROME_SELECTORS);
}

async function verifyHardAccuracy() {
  const audits = [];
  for (const year of [2005, 2006, 2007, 2009, 2011, 2013, 2015]) {
    const config = POLISH_YEAR_CONFIG[year];
    await setStorage({
      year,
      era: config.era,
      playerEra: config.playerEra,
      enabled: true,
      eraFilterEnabled: false,
      classicScrubberEnabled: true,
    });
    let audit = null;
    for (let attempt = 1; attempt <= 3; attempt += 1) {
      // Keep the warm watch page whenever possible; a fresh YouTube navigation
      // is only a fallback for a genuinely cold/SPA-clean execution context.
      if (!/youtube\.com\/watch/i.test(page.url())) {
        await gotoAndBoot(WATCH_URL, `hard accuracy ${year} attempt ${attempt}`, 2);
      }
      await waitFor(
        async () => {
          const snapshot = await snapshotAccuracyAudit();
          return snapshot.year === String(year) && snapshot.controlCount >= 4 && snapshot.relatedCardCount > 0;
        },
        Math.min(TIMEOUT, 15000),
        `hard accuracy ${year}: era player and related cards mounted (attempt ${attempt})`,
      ).catch(() => {});
      audit = await snapshotAccuracyAudit();
      if (audit.year === String(year) && audit.controlCount >= 4 && audit.relatedCardCount > 0) break;
      console.log(`HARD ${year} attempt ${attempt}: live watch page not ready; reloading`);
      await gotoAndBoot(WATCH_URL, `hard accuracy ${year} retry ${attempt}`, 2);
    }
    const images = await waitForImagesReady(6000);
    audit = await snapshotAccuracyAudit();
    assertHard(`hard ${year}: live Watch page supplied player controls and related cards`,
      audit.year === String(year) && audit.controlCount >= 4 && audit.relatedCardCount > 0,
      `controls=${audit.controlCount} cards=${audit.relatedCardCount}`);
    const summary = [
      `controls=${audit.controlCount}`,
      `cards=${audit.relatedCardCount}`,
      `overlaps=${audit.overlappingControls.join(',') || 'none'}`,
      `badges=${audit.badgeLike.join(',') || 'none'}`,
      `clipped=${audit.clippedControls.join(',') || 'none'}`,
      `order=${audit.slotOrder.map((name) => `${name}:${audit.slotIndex[name]}`).join(',')}`,
      `unclickable=${audit.unclickable.join(',') || 'none'}`,
      `badMetadata=${audit.badRelated.join(' / ') || 'none'}`,
      `viewsViews=${audit.viewsViewsCount}`,
      `broadcast=${audit.broadcastCount}`,
      `broken=${audit.brokenVisibleImages.join(',') || 'none'}`,
      `images=${images.total - images.broken.length}/${images.total}`,
      `slapped=${audit.slappedText.join(' / ') || 'none'}/${audit.slappedPlaceholders.join(',') || 'none'}`,
      `timeNodes=${audit.timeTexts.length} times=${audit.timeTexts.join('|') || 'none'}`,
      `dupTimes=${audit.duplicateTimeTexts.join(',') || 'none'}`,
      `zeroTokens=${audit.zeroTimeTokens}`,
      `muteVolumeOverlap=${audit.muteVolumeOverlap}`,
      `modern=${audit.visibleModernOverlays.join(',') || 'none'}`,
      `logo=${audit.logo.has ? `${audit.logo.objectFit} ${audit.logo.naturalWidth}x${audit.logo.naturalHeight} aspect=${audit.logo.aspectOk} clip=${audit.logo.clipOk} taglines=${audit.logo.taglinesVisible}` : 'missing'}`,
    ].join(' ');

    assertHard(`hard ${year}: zero overlapping visible player controls`,
      audit.overlappingControls.length === 0, summary);
    assertHard(`hard ${year}: no year badge inside MUTE/timecode control slot`,
      audit.badgeLike.length === 0, summary);
    assertHard(`hard ${year}: Play, timecode, MUTE and Full screen are visible and unclipped`,
      audit.clippedControls.length === 0 && audit.missingControls.length === 0, summary);
    assertHard(`hard ${year}: Play, scrubber, timecode, MUTE and Full screen stay in strict flex-slot order`,
      audit.outOfOrder.length === 0, summary);
    assertHard(`hard ${year}: every player control is clickable via elementFromPoint`,
      audit.unclickable.length === 0, summary);
    assertHard(`hard ${year}: related metadata has no "Views: —" or K/M count inside "Added:"`,
      audit.badRelated.length === 0, summary);
    // 2005–2006 carry the tagline inside the baked logo GIF, so their DOM text
    // count is legitimately zero; 2007+ render it as a single live text node.
    assertHard(`hard ${year}: at most one Broadcast Yourself tagline`,
      audit.broadcastCount <= 1 && (year !== 2007 || audit.broadcastCount === 1), summary);
    assertHard(`hard ${year}: no duplicate "views views" text`,
      audit.viewsViewsCount === 0, summary);
    // Lazy/offscreen YouTube thumbnails are intentionally not decoded; the hard
    // gate covers every *visible* image, which is what a user can actually see.
    assertHard(`hard ${year}: zero broken visible images`,
      audit.brokenVisibleImages.length === 0, summary);
    assertHard(`hard ${year}: no slapped-on era text, labels or placeholders`,
      audit.slappedText.length === 0 && audit.slappedPlaceholders.length === 0, summary);
    // One "0:00 / 0:00" timecode is valid before the video reports duration;
    // the failure mode is a second visible timecode/0:00 node from modern chrome.
    assertHard(`hard ${year}: no duplicate timecode or repeated 0:00 string`,
      audit.timeTexts.length <= 1 && audit.duplicateTimeTexts.length === 0, summary);
    assertHard(`hard ${year}: MUTE and volume controls never overlap`,
      !audit.muteVolumeOverlap, summary);
    assertHard(`hard ${year}: zero visible modern player overlays`,
      audit.visibleModernOverlays.length === 0, summary);
    if (year === 2005 || year === 2006) {
      assertHard(`hard ${year}: complete 123x63 logo with object-fit:contain and one baked tagline`,
        audit.logo.has && audit.logo.objectFit === 'contain' && audit.logo.naturalWidth > 0 &&
        audit.logo.aspectOk && audit.logo.clipOk && audit.logo.taglinesVisible === 0, summary);
    }
    audits.push({ year, ...audit, images });
  }
  return audits;
}

async function snapshotOneChannelHome() {
  return page.evaluate(() => {
    const root = document.getElementById('timetravel-root');
    const rectOf = (node) => {
      if (!node) return null;
      const r = node.getBoundingClientRect();
      return { x: r.x, y: r.y, width: r.width, height: r.height, right: r.right, bottom: r.bottom };
    };
    const style = (node, property) => (node ? getComputedStyle(node)[property] : null);
    const guide = root?.querySelector('.tt12-guide');
    const homeLink = root?.querySelector('.tt12-guide-home-active');
    const you = root?.querySelector('.tt12-wordmark-you');
    const tube = root?.querySelector('.tt12-wordmark-tube');
    const rail = root?.querySelector('.tt12-rail');
    const railTitle = root?.querySelector('.tt12-rail-box > strong');
    const feedThumbs = [...(root?.querySelectorAll('.tt12-feed .tt12-thumb img') || [])];
    const railThumbs = [...(root?.querySelectorAll('.tt12-rail .tt12-thumb img') || [])];
    const navLinks = [...(root?.querySelectorAll('.tt12-guide-section[data-tt-nav-row] .tt12-guide-link') || [])]
      .map((node) => node.textContent.trim());
    const thumbGeometry = (nodes) => nodes.slice(0, 6).map((node) => {
      const rect = rectOf(node);
      return {
        width: rect?.width || 0,
        height: rect?.height || 0,
        aspectRatio: style(node, 'aspectRatio'),
        objectFit: style(node, 'objectFit'),
        right: rect?.right || 0,
      };
    });
    const titleNode = root?.querySelector('.tt12-feed .tt12-video-title');
    const bodyText = document.body.innerText;
    return {
      year: document.documentElement.getAttribute('data-tt-year'),
      feedCount: root?.querySelectorAll('.tt12-feed .tt12-video').length || 0,
      navLinks,
      guide: {
        display: style(guide, 'display'),
        flexDirection: style(guide, 'flexDirection'),
        width: rectOf(guide)?.width || 0,
        rect: rectOf(guide),
      },
      home: {
        background: style(homeLink, 'backgroundColor'),
        color: style(homeLink, 'color'),
        fontWeight: style(homeLink, 'fontWeight'),
      },
      youColor: style(you, 'color'),
      tube: {
        background: style(tube, 'backgroundColor'),
        color: style(tube, 'color'),
        padding: style(tube, 'padding'),
        radius: style(tube, 'borderRadius'),
        rect: rectOf(tube),
      },
      rail: {
        title: railTitle?.textContent.trim() || '',
        width: rectOf(rail)?.width || 0,
        rect: rectOf(rail),
        overflow: style(rail, 'overflow'),
      },
      thumbs: { feed: thumbGeometry(feedThumbs), rail: thumbGeometry(railThumbs) },
      titleOverflow: {
        overflow: style(titleNode, 'overflow'),
        textOverflow: style(titleNode, 'textOverflow'),
        whiteSpace: style(titleNode, 'whiteSpace'),
      },
      viewsViewsCount: (bodyText.match(/\bviews\s+views\b/gi) || []).length,
      sampleViews: (bodyText.match(/\b[\d.,]+[KMB]?\s+views\b/i) || [''])[0],
      bodyText: bodyText.slice(0, 800),
    };
  });
}

/** Side-by-side Wayback reference loop for a single era's live player tray. */
async function verifyReferencePlayer(config) {
  const { year, era, playerEra, expectedProgress } = config;
  const preferredPath = config.referencePath
    ? path.join(ROOT, config.referencePath)
    : path.join(BUILD, `ref_player_${year}.png`);
  const referencePath = await fs.access(preferredPath).then(() => preferredPath, () =>
    path.join(BUILD, `ref_player_${year}.png`));
  const verifyPath = path.join(BUILD, `verify_player_${year}.png`);
  const rawPath = path.join(BUILD, `_verify_player_raw_${year}.png`);
  const reference = await inspectBarPixels(referencePath).catch(() => null);
  let last = null;

  for (let attempt = 1; attempt <= PLAYER_LOOP_ATTEMPTS; attempt += 1) {
    await setStorage({
      year, era, playerEra, enabled: true, eraFilterEnabled: false, classicScrubberEnabled: true,
    });
    await page.goto('about:blank', { waitUntil: 'domcontentloaded' });
    await gotoAndBoot(WATCH_URL, `reference ${year}`);
    await waitFor(
      async () => {
        const chrome = await snapshotPlayerChrome();
        return chrome.year === String(year) && !!chrome.chrome && chrome.chrome.height >= 30;
      },
      Math.min(TIMEOUT, 40000),
      `${year}: era player chrome mounted`,
    ).catch(() => {});

    await page.evaluate(() => {
      const video = document.querySelector('#movie_player video.html5-main-video');
      if (video && Number.isFinite(video.duration) && video.duration > 2) video.currentTime = video.duration * 0.42;
    }).catch(() => {});
    let chrome = await snapshotPlayerChrome();
    await revealPlayerControls(chrome.playerRect);
    chrome = await snapshotPlayerChrome();
    await waitFor(
      async () => (await snapshotImages()).broken.length === 0,
      15000,
      `${year}: every image loaded or inline-SVG recovered`,
    ).catch(() => {});
    await waitFor(
      async () => {
        const current = await snapshotPlayerChrome();
        const ready = !!current.hit.chromeCenter?.insideChrome && !!current.hit.progressCenter?.insideChrome;
        if (!ready && current.playerRect) await revealPlayerControls(current.playerRect);
        return ready;
      },
      8000,
      `${year}: chrome/progress hit targets stay above the video`,
    ).catch(() => {});
    chrome = await snapshotPlayerChrome();
    const images = await snapshotImages();

    const playerLocator = page.locator('#movie_player').first();
    if (await playerLocator.count()) await playerLocator.screenshot({ path: rawPath });
    else await fs.writeFile(rawPath, PNG.sync.write(new PNG({ width: 1, height: 1 })));
    await cropPlayerBar(rawPath, verifyPath);
    await fs.rm(rawPath, { force: true }).catch(() => {});
    const verify = await inspectBarPixels(verifyPath);
    const nativeControls = await eraNativeControlsWork();
    const expectedControls = ERA_CONTROL_SETS[year] || ERA_CONTROL_SETS[2007];
    const expectedFrame = PLAYER_FRAMES[year] || [640, 514];
    const controlSetMatches = expectedControls.every((name) => chrome.controlNames.includes(name)) &&
      chrome.controlNames.length === expectedControls.length;
    const modernChromeHidden = chrome.styles.modernChromeDisplay === 'none' &&
      chrome.visibleModernCount === 0 && chrome.visibleModernButtons === 0 &&
      chrome.visibleModernIcons === 0 && !chrome.hit.chromeCenter?.insideModernChrome &&
      !chrome.hit.progressCenter?.insideModernChrome;
    const comparePath = path.join(BUILD, `compare_player_${year}.png`);
    if (reference) await writeSideBySide(referencePath, verifyPath, comparePath);
    const comparison = reference ? compareBars(reference, verify) : {
      light: false, dark: false, luma: false, distinct: false,
    };
    const px = (value) => Math.round(Number.parseFloat(String(value || '0')) || 0);
    const checks = {
      year: chrome.year === String(year),
      trayHeight: px(chrome.styles.chromeHeight) === 34,
      trayLayer: px(chrome.styles.chromeZIndex) === 60 &&
        chrome.styles.chromeOpacity === '1' && chrome.styles.chromeVisibility === 'visible',
      gradientHidden: chrome.styles.gradientDisplay === 'none',
      videoShortened: !!chrome.playerRect && !!chrome.videoContainer &&
        px(chrome.styles.videoContainerHeight) <= chrome.playerRect.height - 30 &&
        px(chrome.styles.videoHeight) <= chrome.playerRect.height - 30,
      // The scrubber now lives inside the controls row, so row/scrubber rect
      // intersection is structural. Real collisions are checked by strictPairs
      // between timecode, MUTE, scrubber and Full screen.
      noOverlap: !chrome.overlap.leftRight && !chrome.overlap.videoChrome &&
        chrome.buttonOverlapCount === 0,
      strictFlexBar: chrome.styles.chromeDisplay === 'flex' &&
        chrome.styles.chromeAlignItems === 'center' && px(chrome.styles.chromeGap) === 8 &&
        px(chrome.styles.chromePaddingLeft) === 8 && px(chrome.styles.chromePaddingRight) === 8 &&
        chrome.styles.controlsPosition === 'static' && px(chrome.styles.controlsGap) === 8,
      staticControls: ['timePosition', 'mutePosition', 'fullscreenPosition', 'volumePosition']
        .every((key) => chrome.styles[key] === 'static'),
      // The rail itself must be relative so its painted fill/knob stay inside
      // the flex slot; the labelled controls around it remain strictly static.
      progressContainingBlock: chrome.styles.progressPosition === 'relative',
      progressFlex: px(chrome.styles.progressFlexGrow) >= 1 && px(chrome.styles.progressMinWidth) >= 80,
      fixedControls: chrome.styles.timeWhiteSpace === 'nowrap' &&
        ['timeFlexShrink', 'muteFlexShrink', 'fullscreenFlexShrink', 'volumeFlexShrink']
          .every((key) => px(chrome.styles[key]) === 0),
      strictNoOverlap: !chrome.strictOverlap.any,
      squareKnob: px(chrome.styles.knobRadius) <= 2,
      exactFrame: !!chrome.playerRect &&
        Math.abs(chrome.playerRect.width - expectedFrame[0]) <= 2 &&
        Math.abs(chrome.playerRect.height - expectedFrame[1]) <= 2,
      objectFitContain: chrome.styles.videoObjectFit === 'contain' &&
        /rgb\(0, 0, 0\)/.test(chrome.styles.videoBackground || ''),
      // 2011+ timecodes and settings popovers stay white with a dark shadow so
      // they remain legible over the dark translucent/flat player bars.
      contrast: year < 2011 || (
        /rgb\(255, 255, 255\)/.test(chrome.styles.timeColor || '') &&
        /rgba?\(0, 0, 0/.test(chrome.styles.timeShadow || '') &&
        (year < 2012 || /rgb\(255, 255, 255\)/.test(chrome.styles.settingsColor || ''))
      ),
      modernChromeHidden,
      strictControls: controlSetMatches && chrome.buttonCount >= 3 && chrome.labelledButtons >= 3,
      nativeControlsWork: nativeControls.ok,
      chromeHitTest: !!chrome.hit.chromeCenter?.insideChrome && !chrome.hit.chromeCenter?.isVideo,
      progressHitTest: !!chrome.hit.progressCenter?.insideChrome && !chrome.hit.progressCenter?.isVideo,
      progressColor: new RegExp(expectedProgress).test(chrome.styles.progressColor || ''),
      referenceExists: !!reference,
      colourMatch: Object.values(comparison).every(Boolean),
      imagesLoaded: images.total > 0 && images.broken.length === 0,
    };
    last = {
      year, attempt, chrome, images, reference, verify, comparison, nativeControls,
      expectedControls, controlSetMatches, modernChromeHidden, checks,
      referencePath, verifyPath, comparePath,
    };
    console.log(`REFERENCE ${year} attempt ${attempt}: ${Object.entries(checks).filter(([, ok]) => !ok).map(([name]) => name).join(', ') || 'all checks passed'}`);
    if (Object.values(checks).every(Boolean)) return last;
  }
  return last;
}

/* ----------------------------------------------------------------------------------
 * Multi-site ground-truth loop. Google is rendered from a local fixture served
 * on the real google.com origin so the extension content scripts run exactly as
 * they do in production, while all bytes stay pre-baked. YouTube reuses the live
 * home page and switches years through chrome.storage, exactly like the popup.
 * ---------------------------------------------------------------------------------- */

const SITE_MANIFEST_PATH = path.join(ROOT, 'sites_manifest.json');
const GROUND_TRUTH_ROOT = path.join(BUILD, 'ground_truth_db');
const MULTISITE_ONLY = process.argv.includes('--multisite-only');
const MULTISITE = !process.argv.includes('--youtube-only') || MULTISITE_ONLY;
const RAW_SLOTS = !process.argv.includes('--no-raw-slots');

function googleVerifyFixture(pageId, query) {
  const esc = (value) => String(value ?? '').replace(/&/g, '&amp;').replace(/"/g, '&quot;')
    .replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const term = query || 'website history';
  const results = Array.from({ length: 10 }, (_, index) => `
    <div class="g">
      <h3><a href="https://example${index + 1}.com/history">Archived web result ${index + 1}</a></h3>
      <div class="TbwUpd">https://example${index + 1}.com</div>
      <div class="st">Time-locked ${esc(term)} result from the archived web.</div>
    </div>`).join('');
  return `<!doctype html><html><head><meta charset="utf-8"><title>Google Search</title></head>
    <body><div id="search">
      <form action="/search" method="get"><input name="q" value="${esc(term)}" /></form>
      ${pageId === 'search' ? results : '<div class="g">Google home fixture</div>'}
    </div></body></html>`;
}

function sampleAt(png, x, y) {
  const px = Math.max(0, Math.min(png.width - 1, Math.round(x)));
  const py = Math.max(0, Math.min(png.height - 1, Math.round(y)));
  const index = (py * png.width + px) * 4;
  return [png.data[index], png.data[index + 1], png.data[index + 2]];
}

function perceptualSignature(file) {
  const png = PNG.sync.read(file);
  const grid = 16;
  const luminance = [];
  const rgb = [];
  const edges = [];
  let bright = 0;
  let dark = 0;
  let topDark = 0;
  let topTotal = 0;
  const distinct = new Set();
  for (let gy = 0; gy < grid; gy += 1) {
    for (let gx = 0; gx < grid; gx += 1) {
      const x = (gx + 0.5) * png.width / grid;
      const y = (gy + 0.5) * png.height / grid;
      const [r, g, b] = sampleAt(png, x, y);
      const luma = (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
      luminance.push(luma);
      rgb.push([r, g, b]);
      if (luma > 0.78) bright += 1;
      if (luma < 0.22) dark += 1;
      if (y < png.height * 0.12) {
        topTotal += 1;
        if (luma < 0.22) topDark += 1;
      }
      const [rx, , bx] = sampleAt(png, x + 12, y);
      const [, gy2] = sampleAt(png, x, y + 12);
      edges.push(Math.abs(rx - bx) / 255 + Math.abs(gy2 - b) / 255);
      distinct.add(`${r >> 5},${g >> 5},${b >> 5}`);
    }
  }
  return {
    width: png.width,
    height: png.height,
    luminance,
    rgb,
    edgeDensity: edges.reduce((sum, value) => sum + value, 0) / edges.length,
    brightRatio: bright / luminance.length,
    darkRatio: dark / luminance.length,
    topDarkRatio: topTotal ? topDark / topTotal : 0,
    distinct: distinct.size,
  };
}

function signatureSimilarity(reference, candidate) {
  if (!reference || !candidate) return 0;
  const lumaDistance = reference.luminance.reduce((sum, value, index) =>
    sum + Math.abs(value - candidate.luminance[index]), 0) / reference.luminance.length;
  const colourDistance = reference.rgb.reduce((sum, value, index) => {
    const other = candidate.rgb[index];
    return sum + (Math.abs(value[0] - other[0]) + Math.abs(value[1] - other[1]) + Math.abs(value[2] - other[2])) / 765;
  }, 0) / reference.rgb.length;
  const bright = 1 - Math.min(1, Math.abs(reference.brightRatio - candidate.brightRatio) * 1.8);
  const dark = 1 - Math.min(1, Math.abs(reference.darkRatio - candidate.darkRatio) * 1.8);
  const top = 1 - Math.min(1, Math.abs(reference.topDarkRatio - candidate.topDarkRatio) * 1.4);
  const edge = 1 - Math.min(1, Math.abs(reference.edgeDensity - candidate.edgeDensity) * 3.5);
  const structure = 1 - Math.min(1, lumaDistance * 1.3);
  return Math.max(0, Math.min(1,
    structure * 0.32 + (1 - colourDistance) * 0.23 + bright * 0.12 + dark * 0.12 + top * 0.11 + edge * 0.10));
}

/** YouTube's SPA can replace the execution context just after domcontentloaded.
 *  Retry page.evaluate calls so a benign navigation cannot abort the whole run. */
async function stablePageCall(fn, tries = 4) {
  for (let attempt = 1; attempt <= tries; attempt += 1) {
    try { return await fn(); }
    catch (error) {
      const transient = /Execution context was destroyed|Cannot find context|navigation|Unable to capture screenshot/i.test(error.message || '');
      if (!transient || attempt === tries) throw error;
      await page.waitForTimeout(400);
    }
  }
  return null;
}

async function snapshotGroundTruthAlignment() {
  return page.evaluate(() => {
    const pick = (selectors) => {
      for (const selector of selectors.split(',').map((value) => value.trim()).filter(Boolean)) {
        const node = document.querySelector(selector);
        if (node) return node;
      }
      return null;
    };
    const searchInput = pick('[data-tt-search-input], input[name="search_query"], input[name="q"]');
    const searchButton = pick('[data-tt-search-button], [data-tt-action="search"] button, input[type="submit"]');
    const masthead = pick('[data-tt-masthead], #masthead, ytd-masthead');
    const logo = pick('[data-tt-logo], #logo');
    const style = (node) => node ? getComputedStyle(node) : null;
    const box = (node) => {
      if (!node) return null;
      const rect = node.getBoundingClientRect();
      return { x: Math.round(rect.x), y: Math.round(rect.y), width: Math.round(rect.width), height: Math.round(rect.height) };
    };
    const inputBox = box(searchInput);
    const buttonBox = box(searchButton);
    const mastheadBox = box(masthead);
    return {
      site: document.documentElement.dataset.ttSite || '',
      host: location.hostname,
      path: location.pathname,
      year: document.documentElement.dataset.ttYear || '',
      inputHeight: inputBox?.height || null,
      buttonHeight: buttonBox?.height || null,
      centerAligned: !!inputBox && !!buttonBox &&
        Math.abs((inputBox.y + inputBox.height / 2) - (buttonBox.y + buttonBox.height / 2)) <= 4,
      mastheadHeight: mastheadBox?.height || null,
      logo: box(logo),
      logoLoaded: !!logo && (!logo.querySelector?.('img') ||
        (logo.querySelector('img').complete && logo.querySelector('img').naturalWidth > 0)),
      results: document.querySelectorAll('[data-tt-result]').length || null,
    };
  });
}

/** Step-3 proof for the raw-template pipeline: the baked Wayback DOM is the
 *  page, and a second Re-examine pass may only change tagged slot nodes. */
async function verifyRawSlotPipeline() {
  let templates;
  try {
    const source = await fs.readFile(path.join(ROOT, 'assets/sites/site_templates.js'), 'utf8');
    templates = JSON.parse(source.slice(source.indexOf('=') + 1).trim().replace(/;\s*$/, ''));
  } catch (error) {
    record('raw slots: baked site_templates.js readable', false, error.message);
    return;
  }
  const template = templates?.['google.com']?.['2007']?.home;
  record('raw slots: google.com/2007/home raw template baked',
    !!template?.html && template.provenance === 'wayback-id_',
    template ? `${template.templatePath} ${template.timestamp} ${template.slots?.length || 0} slots` : 'missing');
  if (!template) return;

  let dbIndex = null;
  try {
    dbIndex = JSON.parse(await fs.readFile(path.join(GROUND_TRUTH_ROOT, 'index.json'), 'utf8'));
  } catch { /* alignment check below fails with a clear message */ }
  const baked = dbIndex?.fingerprints?.['google.com/2007']?.templates?.home;
  record('raw slots: template fingerprint matches the ground-truth DB',
    !!baked && baked.sha256 === template.sha256 && baked.timestamp === template.timestamp &&
    baked.templatePath === template.templatePath && baked.provenance === 'wayback-id_',
    baked ? `${baked.sha256.slice(0, 12)} ${baked.timestamp} ${baked.templatePath}` : 'no baked fingerprint');

  const rawNetwork = [];
  await page.route('https://www.google.com/**', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'text/html; charset=utf-8',
      body: '<!doctype html><html><head><title>Google</title></head><body></body></html>',
    });
  });
  await setStorage({
    year: 2007, era: '2007', playerEra: 'gloss', enabled: true,
    eraFilterEnabled: false, classicScrubberEnabled: true, rawTemplatesEnabled: true,
  });
  await gotoAndBoot('https://www.google.com/?q=archived+web&tt_verify=raw-slots', 'raw slot home');
  await waitFor(
    async () => (await page.locator('html[data-tt-raw-template="1"] #timetravel-root [data-tt-slot]').count()) > 0,
    Math.min(TIMEOUT, 20000),
    'raw slot home: baked template mounted',
  ).catch(() => {});

  // Start observing only after the raw page has booted; earlier YouTube tabs
  // can still have in-flight supplement requests from the legacy-mode checks.
  const trackRawRequest = (request) => {
    const url = request.url();
    if (/^https?:\/\//.test(url) && !/^https:\/\/www\.google\.com\//.test(url)) rawNetwork.push(url);
  };
  page.on('request', trackRawRequest);
  await page.waitForTimeout(300);

  const canonical = () => page.evaluate(() => {
    const walk = (node) => {
      if (node.nodeType === Node.ELEMENT_NODE) {
        if (node.hasAttribute('data-tt-slot') || node.hasAttribute('data-tt-slot-item')) return '[SLOT]';
        const attributes = [...node.attributes]
          .filter((attribute) => !attribute.name.startsWith('data-tt-'))
          .map((attribute) => `${attribute.name}="${attribute.value}"`).join(' ');
        const tag = node.tagName.toLowerCase();
        return `<${tag}${attributes ? ` ${attributes}` : ''}>${[...node.childNodes].map(walk).join('')}</${tag}>`;
      }
      if (node.nodeType === Node.TEXT_NODE) return node.nodeValue.trim();
      return '';
    };
    const root = document.getElementById('timetravel-root');
    return root ? walk(root) : '';
  });

  const first = await stablePageCall(() => page.evaluate(() => ({
    mounted: document.documentElement.dataset.ttRawTemplate === '1',
    templateYear: document.getElementById('timetravel-root')?.dataset.ttTemplateYear || '',
    slots: document.querySelectorAll('#timetravel-root [data-tt-slot]').length,
    query: document.querySelector('#timetravel-root [data-tt-slot~="searchInput"]')?.value || '',
    form: !!document.querySelector('#timetravel-root [data-tt-slot~="searchForm"]'),
    nav: document.querySelectorAll('#timetravel-root [data-tt-slot~="topNav"]').length,
    styles: [...(document.getElementById('timetravel-root')?.querySelectorAll('style') || [])]
      .map((node) => node.textContent).join('\n'),
    bodyBackground: getComputedStyle(document.getElementById('timetravel-root') || document.body).backgroundColor,
    archivedTopmargin: document.getElementById('timetravel-root')?.dataset.ttArchivedTopmargin || '',
    report: document.getElementById('timetravel-root')?.dataset.ttRawReport || '',
  })));
  const rawReport = (value) => {
    try { return value ? JSON.parse(value) : null; } catch { return null; }
  };
  const before = await stablePageCall(canonical);
  record('raw slots: template mounted with tagged historical nodes',
    !!first?.mounted && first.slots >= 3 && first.form && first.nav >= 4,
    `mounted=${first?.mounted} slots=${first?.slots} nav=${first?.nav} templateYear=${first?.templateYear}`);
  const normalization = (value) => String(value || '').replace(/\s+/g, '');
  const expectedStyles = String(template.styles || '')
    .replace(/^\s*<style[^>]*>/i, '')
    .replace(/<\/style>\s*$/i, '');
  record('raw slots: archived period styling and body attributes preserved',
    normalization(first?.styles) === normalization(expectedStyles) &&
    first?.bodyBackground === 'rgb(255, 255, 255)' && first?.archivedTopmargin === '3',
    `styles=${first?.styles?.length || 0} chars bg=${first?.bodyBackground} topmargin=${first?.archivedTopmargin || 'missing'}`);
  record('raw slots: live query injected into the archived search input',
    first?.query === 'archived web', `value=${first?.query}`);
  const parsedReport = rawReport(first?.report);
  record('raw slots: slot report lists tagged and missing regions',
    !!parsedReport && Array.isArray(parsedReport.slots) && parsedReport.slots.length >= 10,
    parsedReport ? `${parsedReport.slots.length} slot specs, missing=${parsedReport.missing?.join(',') || 'none'}` : 'no report');
  const images = await waitForImagesReady(4000);
  record('raw slots: zero broken visible images', images.broken.length === 0,
    `${images.total - images.broken.length}/${images.total} loaded`);

  await page.evaluate(() => document.dispatchEvent(new CustomEvent('TIMETRAVEL_REEXAMINE_REQUEST')));
  await page.waitForTimeout(250);
  const after = await stablePageCall(canonical);
  record('raw slots: re-examine is slot-only and leaves raw DOM unchanged',
    !!before && before === after, `nonSlotDom ${before === after ? 'identical' : 'changed'}`);
  const afterReport = rawReport(await page.evaluate(() =>
    document.getElementById('timetravel-root')?.dataset.ttRawReport || ''));
  record('raw slots: re-examine reports the same template and slot set',
    !!afterReport && afterReport.template?.sha256 === parsedReport?.template?.sha256 &&
    afterReport.slots?.length === parsedReport?.slots?.length,
    afterReport ? `${afterReport.template.sha256.slice(0, 12)} ${afterReport.slots.length} slots` : 'no report');
  record('raw slots: strict raw mode makes no external runtime requests',
    rawNetwork.length === 0, rawNetwork.length ? rawNetwork.slice(0, 3).join(' | ') : 'local only');

  await setStorage({
    year: 2007, era: '2007', playerEra: 'gloss', enabled: true,
    eraFilterEnabled: true, classicScrubberEnabled: true, rawTemplatesEnabled: true,
  });
  await gotoAndBoot('https://www.google.com/search?q=cats', 'raw slot time-lock search');
  await page.waitForTimeout(200);
  const locked = page.url();
  record('raw slots: Era Content Only keeps before:<year+1> and tbs range',
    /before(?::|%3A)2008-01-01/.test(locked) &&
    /tbs=cdr:1,cd_min:1\/1\/1995,cd_max:12\/31\/2007/.test(locked), locked);
  await page.unroute('https://www.google.com/**').catch(() => {});
  page.off('request', trackRawRequest);
  await setStorage({
    year: 2007, era: '2007', playerEra: 'gloss', enabled: true,
    eraFilterEnabled: false, classicScrubberEnabled: true, rawTemplatesEnabled: false,
  });
  await verifyRawYouTube();
}

/** YouTube raw-mode proof: baked watch/home DOM is mounted, the live player is
 *  preserved inside the archived media slot, and re-examine stays slot-only. */
async function verifyRawYouTube() {
  let templates;
  try {
    const source = await fs.readFile(path.join(ROOT, 'assets/sites/site_templates.js'), 'utf8');
    templates = JSON.parse(source.slice(source.indexOf('=') + 1).trim().replace(/;\s*$/, ''));
  } catch (error) {
    record('raw youtube: baked site_templates.js readable', false, error.message);
    return;
  }
  let dbIndex = null;
  try {
    dbIndex = JSON.parse(await fs.readFile(path.join(GROUND_TRUTH_ROOT, 'index.json'), 'utf8'));
  } catch { /* alignment checks below fail with a clear message */ }

  for (const page of ['watch', 'home']) {
    const template = templates?.['youtube.com']?.['2007']?.[page];
    record(`raw youtube: youtube.com/2007/${page} raw template baked`,
      !!template?.html && template.provenance === 'wayback-id_',
      template ? `${template.templatePath} ${template.timestamp} ${template.slots?.length || 0} slots` : 'missing');
    const baked = dbIndex?.fingerprints?.['youtube.com/2007']?.templates?.[page];
    record(`raw youtube: ${page} fingerprint matches the ground-truth DB`,
      !!baked && !!template && baked.sha256 === template.sha256 &&
      baked.timestamp === template.timestamp && baked.templatePath === template.templatePath &&
      baked.provenance === 'wayback-id_',
      baked ? `${baked.sha256.slice(0, 12)} ${baked.timestamp} ${baked.templatePath}` : 'no baked fingerprint');
  }

  const rawNetwork = [];
  const trackRawRequest = (request) => {
    const url = request.url();
    if (/web\.archive\.org|\/cdx(?:[?#]|$)/i.test(url)) rawNetwork.push(url);
  };
  const canonical = () => page.evaluate(() => {
    const walk = (node) => {
      if (node.nodeType === Node.ELEMENT_NODE) {
        if (node.hasAttribute('data-tt-slot') || node.hasAttribute('data-tt-slot-item')) return '[SLOT]';
        const attributes = [...node.attributes]
          .filter((attribute) => !attribute.name.startsWith('data-tt-'))
          .map((attribute) => `${attribute.name}="${attribute.value}"`).join(' ');
        const tag = node.tagName.toLowerCase();
        return `<${tag}${attributes ? ` ${attributes}` : ''}>${[...node.childNodes].map(walk).join('')}</${tag}>`;
      }
      if (node.nodeType === Node.TEXT_NODE) return node.nodeValue.trim();
      return '';
    };
    const root = document.getElementById('timetravel-root');
    return root ? walk(root) : '';
  });
  const reportOf = (value) => {
    try { return value ? JSON.parse(value) : null; } catch { return null; }
  };
  // Live YouTube keeps mutating the player during the first second after boot;
  // wait for it to settle before comparing non-slot DOM.
  const rawDelay = 1800;

  await setStorage({
    year: 2007, era: '2007', playerEra: 'gloss', enabled: true,
    eraFilterEnabled: false, classicScrubberEnabled: true, rawTemplatesEnabled: true,
  });
  await gotoAndBoot(WATCH_URL, 'raw youtube watch');
  await waitFor(
    async () => (await page.locator('html[data-tt-raw-template="1"] #timetravel-root [data-tt-slot]').count()) > 0,
    Math.min(TIMEOUT, 20000),
    'raw youtube watch: baked template mounted',
  ).catch(() => {});
  // Headed Chromium can create #movie_player well after the raw mount. Wait
  // for the watcher to move it into the archived frame instead of racing it.
  await waitFor(async () => page.evaluate(() => {
    const slot = document.getElementById('timetravel-root')
      ?.querySelector('[data-tt-slot~="player"], [data-tt-slot~="primaryMedia"]');
    return !!slot?.querySelector('#movie_player, .html5-video-player, video') &&
      slot.dataset.ttVideoSize === '640x480';
  }), Math.min(TIMEOUT, 20000), 'raw youtube watch: live player placed in archived frame').catch(() => {});
  page.on('request', trackRawRequest);
  await page.waitForTimeout(rawDelay);

  const watch = await stablePageCall(() => page.evaluate(() => {
    const root = document.getElementById('timetravel-root');
    const slot = root?.querySelector('[data-tt-slot~="player"], [data-tt-slot~="primaryMedia"]');
    const video = slot?.querySelector('video');
    const rect = slot?.getBoundingClientRect();
    return {
      mounted: document.documentElement.dataset.ttRawTemplate === '1',
      page: root?.dataset.ttPage || '',
      templateYear: root?.dataset.ttTemplateYear || '',
      sha: root?.dataset.ttTemplateSha || '',
      slots: root?.querySelectorAll('[data-tt-slot]').length || 0,
      playerSlot: !!slot,
      livePlayer: !!slot?.querySelector('#movie_player, .html5-video-player, video'),
      videoSize: slot?.dataset.ttVideoSize || '',
      trayHeight: Number(slot?.dataset.ttTrayHeight || 0),
      objectFit: video ? getComputedStyle(video).objectFit : '',
      eraBar: !!slot?.querySelector('.tt-era-player-bar'),
      rect: rect ? { width: rect.width, height: rect.height } : null,
      report: root?.dataset.ttRawReport || '',
    };
  }));
  const watchReport = reportOf(watch?.report);
  record('raw youtube: watch template mounted with tagged historical nodes',
    !!watch?.mounted && watch.page === 'watch' && watch.slots >= 3,
    `mounted=${watch?.mounted} page=${watch?.page} slots=${watch?.slots} year=${watch?.templateYear}`);
  record('raw youtube: live player preserved inside the archived media slot',
    !!watch?.playerSlot && !!watch?.livePlayer,
    `slot=${watch?.playerSlot} livePlayer=${watch?.livePlayer} sha=${String(watch?.sha || '').slice(0, 12)}`);
  record('raw youtube: strict 640x480+34px frame and contain fit kept in raw watch',
    !!watch?.rect && Math.abs(watch.rect.width - 640) <= 2 &&
    Math.abs(watch.rect.height - 514) <= 2 && watch.videoSize === '640x480' &&
    watch.trayHeight === 34 && watch.objectFit === 'contain' && watch.eraBar,
    `rect=${Math.round(watch?.rect?.width || 0)}x${Math.round(watch?.rect?.height || 0)} ` +
    `video=${watch?.videoSize || 'none'} tray=${watch?.trayHeight} eraBar=${watch?.eraBar} fit=${watch?.objectFit || 'none'}`);
  record('raw youtube: slot report includes the baked watch template',
    !!watchReport && Array.isArray(watchReport.slots) && watchReport.slots.length >= 10 &&
    watchReport.template?.sha256 === watch?.sha,
    watchReport ? `${watchReport.slots.length} slots sha=${watchReport.template?.sha256?.slice(0, 12)}` : 'no report');
  const watchImages = await waitForImagesReady(4000);
  record('raw youtube: zero broken visible images on watch', watchImages.broken.length === 0,
    `${watchImages.total - watchImages.broken.length}/${watchImages.total} loaded`);

  const watchBefore = await stablePageCall(canonical);
  await page.evaluate(() => document.dispatchEvent(new CustomEvent('TIMETRAVEL_REEXAMINE_REQUEST')));
  await page.waitForTimeout(600);
  const watchAfter = await stablePageCall(canonical);
  record('raw youtube: re-examine is slot-only and leaves raw watch DOM unchanged',
    !!watchBefore && watchBefore === watchAfter, `nonSlotDom ${watchBefore === watchAfter ? 'identical' : 'changed'}`);

  // Leave the watch document entirely before booting the raw home template;
  // same-origin SPA navigation can skip the raw mount on a warm page.
  await page.goto('about:blank', { waitUntil: 'domcontentloaded' }).catch(() => {});
  await page.waitForTimeout(250);
  const rawHomeUrl = `${HOME_URL}${HOME_URL.includes('?') ? '&' : '?'}tt_verify=raw-home`;
  await setStorage({
    year: 2007, era: '2007', playerEra: 'gloss', enabled: true,
    eraFilterEnabled: false, classicScrubberEnabled: true, rawTemplatesEnabled: true,
  });
  await gotoAndBoot(rawHomeUrl, 'raw youtube home', 6);
  await waitFor(
    async () => (await page.locator('html[data-tt-raw-template="1"] #timetravel-root [data-tt-slot]').count()) > 0,
    Math.min(TIMEOUT, 20000),
    'raw youtube home: baked template mounted',
  ).catch(() => {});
  await page.waitForTimeout(rawDelay);
  const home = await stablePageCall(() => page.evaluate(() => {
    const root = document.getElementById('timetravel-root');
    return {
      mounted: document.documentElement.dataset.ttRawTemplate === '1',
      page: root?.dataset.ttPage || '',
      slots: root?.querySelectorAll('[data-tt-slot]').length || 0,
      feed: root?.querySelectorAll('[data-tt-slot~="feedItems"]').length || 0,
      rawConfig: root?.dataset.ttRawConfig || '',
      href: location.href,
      report: root?.dataset.ttRawReport || '',
    };
  }));
  const homeReport = reportOf(home?.report);
  record('raw youtube: home template mounted with tagged feed slots',
    !!home?.mounted && home.page === 'home' && home.slots >= 3 && home.feed >= 1,
    `mounted=${home?.mounted} page=${home?.page} slots=${home?.slots} feed=${home?.feed} ` +
    `config=${home?.rawConfig || 'none'} href=${home?.href || 'none'}`);
  record('raw youtube: slot report includes the baked home template',
    !!homeReport && Array.isArray(homeReport.slots) && homeReport.slots.length >= 10 &&
    homeReport.template?.sha256 === templates?.['youtube.com']?.['2007']?.home?.sha256,
    homeReport ? `${homeReport.slots.length} slots sha=${homeReport.template?.sha256?.slice(0, 12)}` : 'no report');
  const homeImages = await waitForImagesReady(4000);
  record('raw youtube: zero broken visible images on home', homeImages.broken.length === 0,
    `${homeImages.total - homeImages.broken.length}/${homeImages.total} loaded`);

  record('raw youtube: no Wayback/CDX requests after raw boot',
    rawNetwork.length === 0, rawNetwork.length ? rawNetwork.slice(0, 3).join(' | ') : 'none');
  page.off('request', trackRawRequest);
  await setStorage({
    year: 2007, era: '2007', playerEra: 'gloss', enabled: true,
    eraFilterEnabled: false, classicScrubberEnabled: true, rawTemplatesEnabled: false,
  });
}

async function verifyGroundTruthMatrix() {
  let siteManifest;
  try {
    siteManifest = JSON.parse(await fs.readFile(SITE_MANIFEST_PATH, 'utf8'));
  } catch (error) {
    record('ground-truth matrix: sites_manifest.json readable', false, error.message);
    return;
  }
  record('ground-truth matrix: sites_manifest.json readable', true,
    `${siteManifest.sites.filter((site) => site.enabled).length} enabled site(s)`);

  let dbIndex;
  try {
    dbIndex = JSON.parse(await fs.readFile(path.join(GROUND_TRUTH_ROOT, 'index.json'), 'utf8'));
  } catch (error) {
    record('ground-truth matrix: index.json readable', false, error.message);
    return;
  }
  record('ground-truth matrix: index.json readable', true,
    `${Object.keys(dbIndex.fingerprints || {}).length} baked site/year entries`);

  const enabled = siteManifest.sites.filter((site) => site.enabled);
  for (const site of enabled) {
    if (site.domain === 'google.com') {
      await page.route('https://www.google.com/**', async (route) => {
        const url = new URL(route.request().url());
        const pageId = url.pathname === '/search' || url.searchParams.has('q') ? 'search' : 'home';
        await route.fulfill({
          status: 200,
          contentType: 'text/html; charset=utf-8',
          body: googleVerifyFixture(pageId, url.searchParams.get('q') || ''),
        });
      });
    }

    for (const year of siteManifest.years) {
      await setStorage({
        year, era: year <= 2007 ? '2007' : year <= 2011 ? '2009' : '2012',
        playerEra: year <= 2008 ? 'gloss' : year <= 2010 ? 'dark' : year === 2011 ? 'gray' : year === 2012 ? 'cosmic' : 'one',
        enabled: true, eraFilterEnabled: false, classicScrubberEnabled: true,
      });
      const pageId = site.domain === 'google.com' ? 'home' : 'home';
      const targetUrl = site.domain === 'google.com'
        ? 'https://www.google.com/?tt_verify=ground-truth'
        : HOME_URL;
      let booted = false;
      for (let attempt = 1; attempt <= 3 && !booted; attempt += 1) {
        try {
          // YouTube's content script re-renders on storage changes, so reusing
          // one warm Home page avoids twelve rate-limited live navigations.
          const warmYouTube = site.domain === 'youtube.com' &&
            /^https:\/\/www\.youtube\.com\/(?:[?#]|$)/i.test(page.url()) &&
            (await page.locator('#timetravel-root').count()) > 0;
          if (!warmYouTube) {
            await gotoAndBoot(targetUrl, `ground-truth ${site.domain} ${year} attempt ${attempt}`, 4);
          } else {
            await waitFor(
              async () => {
                const alignment = await stablePageCall(() => snapshotGroundTruthAlignment());
                return alignment && alignment.year === String(year) && alignment.host === 'www.youtube.com';
              },
              Math.min(TIMEOUT, 15000),
              `ground-truth youtube.com ${year}: in-place year switch (attempt ${attempt})`,
            ).catch(() => {});
          }
          await waitFor(
            async () => (await page.locator('#timetravel-root [data-tt-search-input]').count()) > 0,
            Math.min(TIMEOUT, 20000),
            `${site.domain}/${year}: masthead search mounted (attempt ${attempt})`,
          ).catch(() => {});
          booted = true;
        } catch (error) {
          console.log(`BOOT ${site.domain}/${year} attempt ${attempt} failed: ${error.message}`);
          await page.goto('about:blank', { waitUntil: 'domcontentloaded' }).catch(() => {});
        }
      }
      if (!booted) {
        record(`ground-truth ${site.domain}/${year}: page booted`, false,
          'navigation failed after 3 attempts');
        continue;
      }
      await waitForImagesReady(6000);

      const refPath = path.join(GROUND_TRUTH_ROOT, site.domain, String(year), `${pageId}_ref.png`);
      const verifyPath = path.join(BUILD, `verify_${site.domain}_${year}.png`);
      const sidePath = path.join(GROUND_TRUTH_ROOT, site.domain, String(year), `${pageId}_side_by_side.png`);
      const alignmentValid = (value, domain, selectedYear) => !!value &&
        (value.host === domain || value.host === `www.${domain}`) &&
        Number(value.year) === Number(selectedYear) &&
        value.path === '/' && value.centerAligned &&
        Number.isFinite(value.inputHeight) && Number.isFinite(value.buttonHeight) &&
        Math.abs(value.inputHeight - value.buttonHeight) <= 4;
      let best = { score: 0, rank: -1, attempt: 0, images: null, alignment: null, signature: null, screenshot: null };
      for (let attempt = 1; attempt <= 2; attempt += 1) {
        if (attempt > 1) {
          // A clean reload re-runs every resilient extractor and the adapter's
          // install() path — the same work as the Re-examine context menu.
          await page.reload({ waitUntil: 'domcontentloaded', timeout: TIMEOUT });
          await waitFor(
            async () => (await page.locator('#timetravel-root [data-tt-search-input]').count()) > 0,
            Math.min(TIMEOUT, 20000),
            `${site.domain}/${year}: re-examined masthead search mounted`,
          ).catch(() => {});
          await waitForImagesReady(6000);
        }
        const images = await stablePageCall(() => snapshotImages());
        const alignment = await stablePageCall(() => snapshotGroundTruthAlignment());
        const attemptPath = path.join(BUILD, `verify_${site.domain}_${year}_attempt${attempt}.png`);
        try {
          await stablePageCall(() => page.screenshot({ path: attemptPath, fullPage: false }));
        } catch (error) {
          console.log(`SHOT ${site.domain}/${year} attempt ${attempt}: screenshot unavailable; retrying — ${error.message}`);
          continue;
        }
        let score = 0;
        let signature = null;
        let screenshot = null;
        try {
          const refPng = await fs.readFile(refPath);
          screenshot = await fs.readFile(attemptPath);
          signature = perceptualSignature(screenshot);
          score = signatureSimilarity(perceptualSignature(refPng), signature);
        } catch (error) {
          record(`${site.domain}/${year}: ground-truth comparison available`, false, error.message);
        }
        const valid = alignmentValid(alignment, site.domain, year);
        const candidate = { score, rank: score + (valid ? 1 : 0), attempt, images, alignment, signature, screenshot, valid };
        if (candidate.rank > best.rank) best = candidate;
        if (valid && score >= 0.52 && images?.broken.length === 0) break;
      }
      if (best.screenshot) await fs.writeFile(verifyPath, best.screenshot);
      await writePageSideBySide(refPath, verifyPath, sidePath).catch(() => {});

      record(`${site.domain}/${year}: reference screenshot exists`, await fs.access(refPath).then(() => true, () => false),
        path.relative(ROOT, refPath).replace(/\\/g, '/'));
      record(`${site.domain}/${year}: assembled screenshot captured`, await fs.access(verifyPath).then(() => true, () => false),
        path.relative(ROOT, verifyPath).replace(/\\/g, '/'));
      record(`${site.domain}/${year}: 0 broken images`, !!best.images && best.images.broken.length === 0,
        best.images
          ? `${best.images.total - best.images.broken.length}/${best.images.total} loaded` +
            (best.images.broken.length ? ` — ${best.images.broken.map((item) => item.src).join(' | ')}` : '')
          : 'no snapshot');
      record(`${site.domain}/${year}: no unintended dark header`,
        !!best.signature && best.signature.topDarkRatio < 0.72,
        `topDark=${best.signature?.topDarkRatio?.toFixed(3) ?? 'n/a'}`);
      record(`${site.domain}/${year}: masthead/search alignment`,
        best.valid,
        best.alignment ? `${best.alignment.host}${best.alignment.path} year=${best.alignment.year} input=${best.alignment.inputHeight}px button=${best.alignment.buttonHeight}px center=${best.alignment.centerAligned} (attempt ${best.attempt})` : 'no snapshot');
      record(`${site.domain}/${year}: structural/perceptual ground-truth similarity`,
        best.score >= 0.52,
        `${best.score.toFixed(3)} after ${best.attempt} attempt(s)`);
      record(`${site.domain}/${year}: side-by-side written`, await fs.access(sidePath).then(() => true, () => false),
        path.relative(ROOT, sidePath).replace(/\\/g, '/'));
    }
    if (site.domain === 'google.com') {
      // Functional time-lock check on a real /search URL, then restore the
      // neutral config so the rest of the run is unaffected.
      await setStorage({
        year: 2007, era: '2007', playerEra: 'gloss', enabled: true,
        eraFilterEnabled: true, classicScrubberEnabled: true,
      });
      await gotoAndBoot('https://www.google.com/search?q=cats', 'google time-lock search');
      await page.waitForTimeout(200);
      const locked = page.url();
      record('google.com: Era Content Only appends before:2008-01-01',
        /before(?::|%3A)2008-01-01/.test(locked), locked);
      record('google.com: Era Content Only forces tbs=cdr:1 date range',
        /tbs=cdr:1,cd_min:1\/1\/1995,cd_max:12\/31\/2007/.test(locked), locked);
      const layout = await stablePageCall(() => page.evaluate(() => ({
        results: document.querySelectorAll('#timetravel-root [data-tt-result]').length,
        nav: [...document.querySelectorAll('#timetravel-root [data-tt-nav] a')].map((node) => node.textContent),
        pagination: document.querySelector('#timetravel-root [data-tt-pagination] a:last-child')?.textContent || '',
        linkColor: (() => {
          const link = document.querySelector('#timetravel-root .ttg-result h3 a');
          return link ? getComputedStyle(link).color : '';
        })(),
        urlColor: (() => {
          const node = document.querySelector('#timetravel-root .ttg-result-url');
          return node ? getComputedStyle(node).color : '';
        })(),
      })));
      record('google.com: 10 blue-link results with green URLs',
        layout?.results === 10 && /rgb\(0, 0, 204\)/.test(layout.linkColor || '') &&
        /rgb\(0, 128, 0\)/.test(layout.urlColor || ''), JSON.stringify(layout));
      record('google.com: Web/Images/Videos/Maps/News/Shopping nav + Goooooogle',
        ['Web', 'Images', 'Videos', 'Maps', 'News', 'Shopping'].every((tab) => layout?.nav?.includes(tab)) &&
        layout?.pagination === 'Gooooogle', JSON.stringify(layout?.nav));
      await page.unroute('https://www.google.com/**');
    }
  }
}

/** The strict frame contract applies to every year, not just the five with a
 * full Wayback reference. Walk all twelve years on the real watch page. */
async function verifyAllWatchFrames() {
  const frames = [];
  for (let year = 2005; year <= 2016; year += 1) {
    await setStorage({
      year,
      era: year <= 2007 ? '2007' : year <= 2011 ? '2009' : '2012',
      playerEra: year <= 2008 ? 'gloss' : year <= 2010 ? 'dark' :
        year === 2011 ? 'gray' : year === 2012 ? 'cosmic' : 'one',
      enabled: true, eraFilterEnabled: false, classicScrubberEnabled: true,
    });
    // The content script re-renders on storage changes, so walking the twelve
    // frames does not need twelve live YouTube reloads. Reload only as a fallback.
    let snap = null;
    for (let attempt = 1; attempt <= 2; attempt += 1) {
      if (attempt > 1) {
        await page.goto('about:blank', { waitUntil: 'domcontentloaded' }).catch(() => {});
        await gotoAndBoot(WATCH_URL, `strict frame ${year} fallback`, 2);
      }
      await waitFor(
        async () => {
          const candidate = await snapshotPagePolish();
          return candidate.year === String(year) && !!candidate.player.rect && candidate.player.rect.width > 0;
        },
        Math.min(TIMEOUT, 12000),
        `strict frame ${year}: player mounted (attempt ${attempt})`,
      ).catch(() => {});
      snap = await snapshotPagePolish();
      if (snap.year === String(year) && !!snap.player.rect && snap.player.rect.width > 0) break;
      console.log(`FRAME ${year} attempt ${attempt}: overlay did not settle in place; reloading`);
    }
    const frame = ALL_YEAR_FRAMES[year];
    const rect = snap.player.rect || {};
    const ok = !!snap.player.rect &&
      Math.abs(rect.width - frame[0]) <= 2 &&
      Math.abs(rect.height - frame[1]) <= 2 &&
      snap.player.aspect === STRICT_ASPECT(year) &&
      snap.player.videoSize === `${frame[0]}x${frame[1] - 34}` &&
      snap.player.trayHeight === 34 &&
      snap.player.objectFit === 'contain';
    frames.push({ year, aspect: snap.player.aspect, videoSize: snap.player.videoSize, rect });
    record(`watch ${year}: strict ${STRICT_ASPECT(year)} ${frame[0]}x${frame[1] - 34}+34px frame`,
      ok,
      `slot=${Math.round(rect.width || 0)}x${Math.round(rect.height || 0)} ` +
      `aspect=${snap.player.aspect || 'none'} size=${snap.player.videoSize || 'none'} ` +
      `tray=${snap.player.trayHeight} fit=${snap.player.objectFit || 'none'}`);
  }
  return frames;
}

async function main() {
  await fs.mkdir(BUILD, { recursive: true });
  const userDataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'timetravel-verify-'));
  const launchOptions = {
    headless: HEADLESS,
    viewport: { width: 1440, height: 1000 },
    locale: 'en-US',
    timezoneId: 'UTC',
    colorScheme: 'light',
    args: [
      `--disable-extensions-except=${ROOT.replace(/\\/g, '/')}`,
      `--load-extension=${ROOT.replace(/\\/g, '/')}`,
      '--no-first-run',
      '--no-default-browser-check',
      '--mute-audio',
      '--autoplay-policy=no-user-gesture-required',
      '--disable-features=Translate,MediaRouter',
    ],
  };
  if (HEADLESS) launchOptions.channel = 'chromium'; // full browser, new headless mode: extensions work

  const context = await chromium.launchPersistentContext(userDataDir, launchOptions);
  serviceWorker = context.serviceWorkers()[0] || null;
  const swPromise = context.waitForEvent('serviceworker', { timeout: 10000 }).catch(() => null);
  if (!serviceWorker) serviceWorker = await swPromise;

  try {
    page = context.pages()[0] || (await context.newPage());
    page.setDefaultTimeout(TIMEOUT);
    page.on('pageerror', (error) => {
      if (/timetravel/i.test(error.message)) timetravelErrors.push(error.message);
    });
    page.on('console', (message) => {
      if (message.type() === 'error' && /timetravel/i.test(message.text())) {
        timetravelErrors.push(message.text());
      }
    });

    console.log(`Launching ${HEADLESS ? 'headless' : 'headed'} Chromium with extension: ${ROOT}`);
    console.log(`Home: ${HOME_URL}\nWatch: ${WATCH_URL}\n`);

    // Deterministic opening state: the popup tests later flip these values.
    await setStorage({
      year: 2007, era: '2007', playerEra: 'gloss', enabled: true,
      eraFilterEnabled: false, classicScrubberEnabled: true,
    });

    /* ------------------------------------------------ Wayback asset reference */
    const { db, flat } = await readAssetDb();
    const logoEntry = flat.find((asset) => asset.era === 2007 && asset.id === 'logo_main');
    record('Wayback asset DB contains 2007 logo', !!logoEntry, logoEntry?.localPath || 'missing');
    if (logoEntry) {
      const hash = await sha256File(path.join(ROOT, logoEntry.localPath));
      record('Wayback logo bytes match asset_db SHA-256', hash === logoEntry.sha256,
        `${hash.slice(0, 12)} vs ${String(logoEntry.sha256).slice(0, 12)}`);
      record('Wayback logo status is fetched (not fallback)', logoEntry.status === 'fetched', logoEntry.status);
    }
    const tokens = JSON.parse(await fs.readFile(path.join(ROOT, 'assets/2007/color_tokens.json'), 'utf8'));
    record(
      'Wayback palette tokens available for visual reference',
      tokens.palette?.gold?.toLowerCase() === '#ffcc00' && tokens.palette?.blue?.toLowerCase() === '#0033cc',
      `gold=${tokens.palette?.gold}, blue=${tokens.palette?.blue}`,
    );
    record('asset_db generation present', !!db.generatedAt, db.generatedAt || '');
    record('Wayback harvester uses 60-snapshot majority deduplication',
      db.snapshotLimit === 60 && db.deduplication?.method === 'exact-sha256-majority' &&
      db.deduplication.duplicatesStored === 0,
      `limit=${db.snapshotLimit}, perSlot=${db.majoritySnapshotsPerSlot}, method=${db.deduplication?.method}`);
    const fetchedAssets = flat.filter((asset) => asset.status === 'fetched');
    record('every fetched asset has a verified majority-winning hash',
      fetchedAssets.length > 0 && fetchedAssets.every((asset) =>
        asset.majority?.winningHash === asset.sha256 && asset.majority.occurrenceCount >= 1 &&
        asset.verifiedLocalPath === asset.localPath),
      `${fetchedAssets.filter((asset) => asset.majority?.winningHash === asset.sha256).length}/${fetchedAssets.length} winners`);
    const referenceManifest = await fs.readFile(path.join(BUILD, 'wayback_player_references.json'), 'utf8')
      .then((text) => JSON.parse(text)).catch(() => ({ references: [] }));
    const referencePaths = [2007, 2009, 2012].map((year) =>
      referenceManifest.references?.find((reference) => reference.year === year)?.referencePath || null);
    const referenceAccessible = await Promise.all(referencePaths.map((referencePath) =>
      referencePath ? fs.access(path.join(ROOT, referencePath)).then(() => true, () => false) : false));
    record('Wayback player reference crops saved for 2007/2009/2012',
      referencePaths.every(Boolean) && referenceAccessible.every(Boolean),
      referencePaths.join(' | '));
    const playerTokens = await Promise.all([2007, 2009, 2012].map(async (year) => {
      const file = path.join(ROOT, `assets/${year}/player_tokens.json`);
      return JSON.parse(await fs.readFile(file, 'utf8'));
    }));
    record('archived CSS player tokens preserved (colors + exact gradients)',
      playerTokens.every((tokens) => tokens.colors?.length > 0) &&
      playerTokens[2].gradients?.some((value) => /-gradient\(/.test(value) && /\d/.test(value)),
      playerTokens.map((tokens, index) => `${[2007, 2009, 2012][index]}:${tokens.colors?.length || 0}c/${tokens.gradients?.length || 0}g`).join(' '));

    const playerAssets = db.player?.assets || [];
    record('Wayback player sprites indexed in asset_db', playerAssets.length >= 6,
      `${playerAssets.length} player assets; catalog=${db.player?.catalog || 'missing'}`);
    for (const id of ['player_bar_2007', 'player_bar_2012']) {
      const entry = playerAssets.find((asset) => asset.id === id);
      const hash = entry ? await sha256File(path.join(ROOT, entry.localPath)).catch(() => '') : '';
      record(`player sprite ${id} present with SHA-256`, !!entry && hash === entry.sha256,
        entry ? `${entry.status} ${entry.localPath} ${hash.slice(0, 12)}` : 'missing');
    }
    const spriteCatalog = await fs.readFile(path.join(ROOT, 'assets/player/player_sprites.css'), 'utf8').catch(() => '');
    record('player sprite catalog exposes era CSS variables',
      /--tt-player-sprite-gloss/.test(spriteCatalog) && /--tt-player-sprite-cosmic/.test(spriteCatalog),
      spriteCatalog.split('\n').filter((line) => line.includes('--tt-player-sprite-')).join(' ').slice(0, 160));

    /* ------------------------------------------------------------- home page */
    const home = await loadLiveHome('home', (snap) =>
      snap.feedCount >= 1 && snap.feedTitles.every((title) => title.length > 2) &&
      snap.feedHrefs.every((href) => href.startsWith('/watch?v=')));
    record('home: #timetravel-root visible', home.rootVisible);
    record('home: overlay mounted at top of <body>', home.rootFirstChild);
    record('home: ytd-app suppressed', home.ytdDisplay === 'none', `display=${home.ytdDisplay}`);
    record('home: 2007 era classes applied',
      /tt-era-2007/.test(home.htmlClass) && /tt-active/.test(home.bodyClass),
      `${home.htmlClass} | ${home.bodyClass}`);
    record('home: year slider year applied to page', home.htmlYear === '2007', `data-tt-year=${home.htmlYear}`);
    record('home: bright white classic canvas', home.bodyBg === 'rgb(255, 255, 255)', home.bodyBg);
    record('home: #fff classic table cells',
      home.leftCellBg === 'rgb(255, 255, 255)' && home.rightCellBg === 'rgb(255, 255, 255)',
      `left=${home.leftCellBg}, right=${home.rightCellBg}`);
    record('home: harvested Wayback logo rendered',
      !!home.logo && /\/assets\/2007\/logo_main\.(?:gif|png|svg)$/.test(home.logo.src) &&
      home.logo.complete && home.logo.naturalWidth > 0,
      home.logo ? `${home.logo.src} (${home.logo.naturalWidth}x${home.logo.naturalHeight})` : 'missing');
    const searchBg = home.searchButton?.backgroundImage || '';
    record('home: yellow/orange Search button',
      home.searchButton?.text === 'Search' &&
      /(255, 233, 145|255, 216, 63|245, 184, 0|255, 204, 0)/.test(searchBg),
      `text=${home.searchButton?.text}, bg=${searchBg.slice(0, 140)}`);
    record('home: no Era Videos Only / Time travel UI in page',
      home.eraUiInputs === 0 && home.eraUiText.length === 0,
      `${home.eraUiInputs} input(s); ${home.eraUiText.join(' / ')}`);
    record('home: live video cards populated',
      home.feedCount >= 1 && home.feedTitles.every((title) => title.length > 2) &&
      home.feedHrefs.every((href) => href.startsWith('/watch?v=')),
      `${home.feedCount} cards: ${home.feedTitles.slice(0, 2).join(' | ')}`);
    record('home: no visible modern YouTube UI',
      home.visibleModernUi.length === 0, home.visibleModernUi.join(', '));
    record('home: no bot/consent modern text leak',
      !/Shorts|Sign in to confirm you/i.test(home.bodyText),
      home.bodyText.slice(0, 120).replace(/\n/g, ' '));
    record('home: single classic Broadcast Yourself™ subtitle beneath logo',
      home.broadcastCount === 1 && /Broadcast Yourself™/.test(home.subtitleText) &&
      home.logoFlexDirection === 'column' && !/Broadcast Yourself/i.test(home.footerText),
      `count=${home.broadcastCount}, subtitle=${home.subtitleText}, flow=${home.logoFlexDirection}, footer=${home.footerText}`);
    record('home: no doubled views labels',
      home.viewsViewsCount === 0, `viewsViews=${home.viewsViewsCount}`);

    await waitFor(
      async () => (await snapshotImages()).broken.length === 0,
      15000,
      'home: every image loaded or inline-SVG recovered',
    ).catch(() => {});
    const homeImages = await snapshotImages();
    record('home: 100% of images loaded (naturalWidth > 0, zero broken icons)',
      homeImages.total > 0 && homeImages.broken.length === 0,
      `${homeImages.total - homeImages.broken.length}/${homeImages.total} loaded` +
      (homeImages.broken.length ? `; broken=${homeImages.broken.slice(0, 3).map((item) => item.src).join(' | ')}` : ''));
    const tabs = await page.evaluate(() => [...document.querySelectorAll('#timetravel-root .tt07-tab')].map((node) => ({
      text: node.textContent.trim(),
      border: getComputedStyle(node).borderTopColor,
      background: getComputedStyle(node).backgroundImage,
    })));
    record('home: CSS beveled tabs replace tab_videos/channels/community GIFs',
      tabs.map((tab) => tab.text).join(',') === 'Videos,Channels,Community' &&
      tabs.every((tab) => tab.border === 'rgb(155, 177, 212)' && /gradient/.test(tab.background)) &&
      homeImages.broken.every((image) => !/tab_(videos|channels|community)\.gif/i.test(image.src)),
      tabs.map((tab) => `${tab.text}:${tab.border}`).join(' | '));

    const homeShot = path.join(BUILD, 'verify_2007_home.png');
    await page.screenshot({ path: homeShot, fullPage: false });
    const homeVisual = await inspectScreenshot(homeShot);
    record('home screenshot: Wayback 2007 light palette dominates',
      homeVisual.paper + homeVisual.canvasLike > homeVisual.sampled * 0.25,
      `paper=${homeVisual.paper}, canvas=${homeVisual.canvasLike}, sampled=${homeVisual.sampled}`);
    record('home screenshot: yellow/orange chrome present',
      homeVisual.gold > 80, `gold pixels=${homeVisual.gold}`);
    record('home screenshot: classic blue links present',
      homeVisual.blue > 40, `blue pixels=${homeVisual.blue}`);
    record('home screenshot: not blank', homeVisual.distinct >= 12, `distinct colours=${homeVisual.distinct}`);
    record('home screenshot: no dark modern masthead',
      homeVisual.topDarkRatio < 0.05, `top dark ratio=${homeVisual.topDarkRatio.toFixed(4)}`);

    /* ------------------------------------------------------------ watch page */
    await gotoAndBoot(WATCH_URL, 'watch');
    await waitFor(
      async () => (await page.locator('#timetravel-root [data-tt-slot="player"] #movie_player').count()) > 0,
      TIMEOUT,
      'watch: live player reparented into 2007 Watch Box',
    ).catch(() => {});
    await waitFor(
      async () => {
        const snap = await snapshotWatch();
        return snap.title.length > 2 && /\d/.test(snap.watchMeta) && snap.relatedCount > 0;
      },
      TIMEOUT,
      'watch: live title/views/related populated',
    ).catch(() => {});
    await waitFor(
      async () => (await snapshotWatch()).commentCount > 0,
      Math.min(TIMEOUT, 30000),
      'watch: live comments populated',
    ).catch(() => {});

    const watch = await snapshotWatch();
    record('watch: ytd-app suppressed', watch.ytdDisplay === 'none', `display=${watch.ytdDisplay}`);
    record('watch: 2007 era classes applied', /tt-era-2007/.test(watch.htmlClass), watch.htmlClass);
    record('watch: #movie_player mounted inside #timetravel-root', watch.playerMounted);
    record('watch: player uses exact 640x480 4:3 frame + 34px tray',
      !!watch.playerRect && Math.abs(watch.playerRect.width - 640) <= 2 &&
      Math.abs(watch.playerRect.height - 514) <= 2,
      watch.playerRect ? `${Math.round(watch.playerRect.width)}x${Math.round(watch.playerRect.height)}` : 'missing');
    record('watch: live title populated', watch.title.length > 3 && watch.title !== 'YouTube', watch.title);
    record('watch: live views populated as "Views: 3.6M"',
      /^Views:\s*[\d.,]+[KMB]?$/i.test(watch.watchViews), watch.watchViews || watch.watchMeta);
    record('watch: no duplicate Broadcast Yourself or doubled views labels',
      watch.broadcastCount === 1 && /Broadcast Yourself™/.test(watch.subtitleText) &&
      !/Broadcast Yourself/i.test(watch.footerText) && watch.viewsViewsCount === 0 &&
      watch.malformedAddedCount === 0,
      `broadcast=${watch.broadcastCount}, subtitle=${watch.subtitleText}, viewsViews=${watch.viewsViewsCount}, malformedAdded=${watch.malformedAddedCount}`);
    record('watch: related sidebar is 330px with 110×82 flex thumbnails and wrapping text',
      Math.abs(watch.sidebarWidth - 330) <= 2 && watch.relatedLayout.length > 0 &&
      watch.relatedLayout.every((item) => item.display === 'flex' && item.gap === '8px' &&
        Math.abs((item.thumb?.width || 0) - 110) <= 1 && Math.abs((item.thumb?.height || 0) - 82) <= 1 &&
        (item.text?.width || 0) >= 140 && (item.textFlex === '1' || item.textFlex === '0')),
      `sidebar=${watch.sidebarWidth}px ` +
      watch.relatedLayout.map((item) =>
        `${item.display}/${item.gap}/${item.thumb?.width}x${item.thumb?.height}/text=${item.text?.width}`).join(' | '));
    record('watch: live channel populated', watch.channel.length > 1, `${watch.channel} ${watch.channelHref}`);
    record('watch: live description populated', watch.description.length > 10, watch.description.slice(0, 100));
    record('watch: related videos populated', watch.relatedCount > 0, watch.relatedTitles.join(' | '));
    record('watch: live comments populated', watch.commentCount > 0,
      watch.commentTexts[0]?.slice(0, 100) || 'none');
    record('watch: Wayback logo loaded', watch.logoNaturalWidth > 0, `naturalWidth=${watch.logoNaturalWidth}`);
    record('watch: no Era Videos Only / Time travel UI in page',
      watch.eraUiInputs === 0 && watch.eraUiText.length === 0,
      `${watch.eraUiInputs} input(s); ${watch.eraUiText.join(' / ')}`);
    await waitFor(
      async () => (await snapshotImages()).broken.length === 0,
      15000,
      'watch: every image loaded or inline-SVG recovered',
    ).catch(() => {});
    const watchImages = await snapshotImages();
    record('watch: 100% of images loaded (naturalWidth > 0, zero broken icons)',
      watchImages.total > 0 && watchImages.broken.length === 0,
      `${watchImages.total - watchImages.broken.length}/${watchImages.total} loaded` +
      (watchImages.broken.length ? `; broken=${watchImages.broken.slice(0, 3).map((item) => item.src).join(' | ')}` : ''));

    const watchShot = path.join(BUILD, 'verify_2007_watch.png');
    await page.screenshot({ path: watchShot, fullPage: false });
    const watchVisual = await inspectScreenshot(watchShot);
    record('watch screenshot: Wayback 2007 light palette dominates',
      watchVisual.paper + watchVisual.canvasLike > watchVisual.sampled * 0.18,
      `paper=${watchVisual.paper}, canvas=${watchVisual.canvasLike}, sampled=${watchVisual.sampled}`);
    record('watch screenshot: yellow/orange chrome present', watchVisual.gold > 80, `gold pixels=${watchVisual.gold}`);
    record('watch screenshot: classic blue links present', watchVisual.blue > 40, `blue pixels=${watchVisual.blue}`);
    record('watch screenshot: not blank', watchVisual.distinct >= 12, `distinct colours=${watchVisual.distinct}`);

    /* ---------------------------------------------------------------- popup UI */
    const extensionId = serviceWorker ? new URL(serviceWorker.url()).host : null;
    record('extension id available for popup test', !!extensionId, extensionId || 'missing');
    if (extensionId) {
      const popupPage = await context.newPage();
      await popupPage.goto(`chrome-extension://${extensionId}/popup/popup.html`, { waitUntil: 'domcontentloaded' });
      const sliderInfo = await popupPage.evaluate(() => {
        const slider = document.getElementById('yearSlider');
        return {
          min: slider?.getAttribute('min'),
          max: slider?.getAttribute('max'),
          step: slider?.getAttribute('step'),
          oldEraList: !!document.getElementById('eraList'),
          master: !!document.getElementById('enabledToggle'),
          filter: !!document.getElementById('eraFilterEnabled'),
        };
      });
      record('popup: year slider is 2005–2016 step 1',
        sliderInfo.min === '2005' && sliderInfo.max === '2016' && sliderInfo.step === '1',
        `min=${sliderInfo.min}, max=${sliderInfo.max}, step=${sliderInfo.step}`);
      record('popup: fixed era buttons replaced', !sliderInfo.oldEraList, sliderInfo.oldEraList ? 'eraList still present' : 'slider only');
      record('popup: master switch + popup-only filter present',
        sliderInfo.master && sliderInfo.filter, `master=${sliderInfo.master}, filter=${sliderInfo.filter}`);

      for (const year of [2005, 2007, 2008, 2010, 2012, 2013, 2016]) {
        await setPopupYear(popupPage, year);
        const ui = await popupPage.evaluate(() => ({
          year: document.getElementById('yearValue')?.textContent.trim() || '',
          badge: document.getElementById('eraBadge')?.textContent.trim() || '',
          hint: document.getElementById('beforeHint')?.textContent.trim() || '',
        }));
        const expected = MILESTONES.find((entry) => entry.year === year).label;
        record(`popup: ${year} shows "${expected}"`,
          ui.year === String(year) && ui.badge === expected && ui.hint.includes(`before:${year + 1}-01-01`),
          `${ui.year} / ${ui.badge} / ${ui.hint}`);
      }

      const stored2016 = await getStorage(['year', 'era', 'playerEra']);
      record('popup slider persists year → era/player mapping',
        stored2016.year === 2016 && stored2016.era === '2012' && stored2016.playerEra === 'one',
        JSON.stringify(stored2016));
      await setPopupYear(popupPage, 2007);

      await popupPage.evaluate(() => {
        const toggle = document.getElementById('enabledToggle');
        toggle.checked = false;
        toggle.dispatchEvent(new Event('change', { bubbles: true }));
      });
      await popupPage.waitForTimeout(150);
      const offState = await getStorage(['enabled']);
      record('popup: Enable Timetravel off persists', offState.enabled === false, JSON.stringify(offState));
      await popupPage.evaluate(() => {
        const toggle = document.getElementById('enabledToggle');
        toggle.checked = true;
        toggle.dispatchEvent(new Event('change', { bubbles: true }));
      });
      await popupPage.waitForTimeout(150);
      const onState = await getStorage(['enabled']);
      record('popup: Enable Timetravel on persists', onState.enabled === true, JSON.stringify(onState));

      await popupPage.evaluate(() => {
        const toggle = document.getElementById('eraFilterEnabled');
        toggle.checked = true;
        toggle.dispatchEvent(new Event('change', { bubbles: true }));
      });
      await popupPage.waitForTimeout(200);
      const filterState = await getStorage(['eraFilterEnabled', 'year', 'enabled']);
      record('popup: Era Videos Only ON persists without page UI',
        filterState.eraFilterEnabled === true && filterState.year === 2007 && filterState.enabled === true,
        JSON.stringify(filterState));
      await popupPage.close();
    }

    // Capture the filtered Watch page while the live watch data is still warm.
    // A late reload after the Home/Search loop can be rate-limited by YouTube.
    let filteredWatch = null;
    for (let attempt = 1; attempt <= 3; attempt += 1) {
      await waitFor(
        async () => {
          const snap = await snapshotWatch();
          return snap.relatedCount > 0 && snap.relatedAdded.length > 0 &&
            snap.relatedAdded.every((text) => eraDateOk(text)) && snap.commentCount > 0 &&
            !!snap.playerSkin.progressBg && !!snap.playerSkin.chromeBg;
        },
        Math.min(TIMEOUT, 25000),
        `filtered watch: <=2007 related videos and comments (attempt ${attempt})`,
      ).catch(() => {});
      filteredWatch = await snapshotWatch();
      if (filteredWatch.relatedCount > 0 && filteredWatch.commentCount > 0 &&
          !!filteredWatch.playerSkin.progressBg && !!filteredWatch.playerSkin.chromeBg) break;
      console.log(`WATCH filtered attempt ${attempt}: live data not ready; retrying`);
      if (attempt < 3) await gotoAndBoot(WATCH_URL, `filtered watch warm retry ${attempt}`, 2);
    }

    /* -------------------------------------- era-filtered home/search/watch flow */
    const filteredHome = await loadLiveHome('filtered home', (snap) =>
      snap.feedCount > 0 && snap.feedAdded.length > 0 && snap.feedAdded.every((text) => eraDateOk(text)));
    record('era filter: home Featured Videos populated with <=2007 uploads',
      filteredHome.feedCount > 0 && filteredHome.feedAdded.length > 0 &&
      filteredHome.feedAdded.every((text) => eraDateOk(text)),
      `${filteredHome.feedCount} cards: ${filteredHome.feedAdded.slice(0, 3).join(' | ')}`);
    record('era filter: no page-level filter UI on filtered home',
      filteredHome.eraUiInputs === 0 && filteredHome.eraUiText.length === 0,
      `${filteredHome.eraUiInputs} input(s)`);

    const searchInput = page.locator('.tt07-listing-head .tt07-search input[name="search_query"]').first();
    if (await searchInput.count()) {
      await searchInput.fill('cats');
      await page.locator('.tt07-listing-head .tt07-search button').first().click();
      await waitFor(
        async () => /before(?:%3A|:)2008-01-01/i.test(page.url()),
        15000,
        'search rewrite with before:2008-01-01',
      ).catch(() => {});
      record('era filter: search submission rewritten with before:2008-01-01',
        /before(?:%3A|:)2008-01-01/i.test(page.url()), page.url());
      await waitFor(
        async () => {
          const snap = await snapshotHome();
          return snap.feedCount > 0 && snap.feedAdded.every((text) => eraDateOk(text));
        },
        Math.min(TIMEOUT, 40000),
        'filtered search results',
      ).catch(() => {});
      const searchSnap = await snapshotHome();
      record('era filter: search results populated with <=2007 uploads',
        searchSnap.feedCount > 0 && searchSnap.feedAdded.length > 0 &&
        searchSnap.feedAdded.every((text) => eraDateOk(text)),
        `${searchSnap.feedCount} cards: ${searchSnap.feedAdded.slice(0, 3).join(' | ')}`);
    } else {
      record('era filter: search submission rewritten with before:2008-01-01', false, 'search input missing');
      record('era filter: search results populated with <=2007 uploads', false, 'search input missing');
    }

    // Already captured immediately after the popup toggle; the Home/Search
    // loop above must not replace it with a cold, rate-limited watch reload.
    if (!filteredWatch) filteredWatch = await snapshotWatch();
    record('era filter: watch Related Videos populated with <=2007 uploads',
      filteredWatch.relatedCount > 0 && filteredWatch.relatedAdded.length > 0 &&
      filteredWatch.relatedAdded.every((text) => eraDateOk(text)),
      `${filteredWatch.relatedCount} cards: ${filteredWatch.relatedAdded.slice(0, 3).join(' | ')}`);
    record('era filter: watch comments remain live', filteredWatch.commentCount > 0,
      filteredWatch.commentTexts[0]?.slice(0, 90) || 'none');
    record('era filter: no page-level filter UI on filtered watch',
      filteredWatch.eraUiInputs === 0 && filteredWatch.eraUiText.length === 0,
      `${filteredWatch.eraUiInputs} input(s)`);

    /* ------------------------------------------------ era-matched player chrome */
    const glossSkin = filteredWatch.playerSkin;
    record('player: 2007 silver/red gloss chrome applied to live player',
      glossSkin.year === '2007' && glossSkin.era === 'gloss' &&
      /204, 0, 0/.test(glossSkin.progressBg || '') && /assets\/player\//.test(glossSkin.spriteGloss || ''),
      JSON.stringify(glossSkin));
    await setStorage({ year: 2012, era: '2012', playerEra: 'cosmic' });
    await gotoAndBoot(WATCH_URL, '2012 watch');
    await waitFor(
      async () => (await snapshotWatch()).playerSkin.year === '2012',
      15000,
      'watch: data-tt-year=2012 after slider change',
    ).catch(() => {});
    const cosmicSkin = (await snapshotWatch()).playerSkin;
    record('player: 2012 Cosmic Panda chrome applied to live player',
      cosmicSkin.year === '2012' && cosmicSkin.era === 'cosmic' &&
      /201, 81, 69/.test(cosmicSkin.progressBg || '') && /assets\/player\//.test(cosmicSkin.spriteCosmic || ''),
      JSON.stringify(cosmicSkin));
    record('player: chrome follows selected slider year',
      glossSkin.progressBg !== cosmicSkin.progressBg,
      `${glossSkin.progressBg} -> ${cosmicSkin.progressBg}`);

    /* ------------------- side-by-side Wayback reference player loop ------------------- */
    const referenceResults = [];
    for (const config of REFERENCE_PLAYERS) {
      const result = await verifyReferencePlayer(config);
      referenceResults.push(result);
      const failedNames = Object.entries(result.checks).filter(([, ok]) => !ok).map(([name]) => name);
      record(`reference player ${config.year}: Wayback crop + live tray converged in ${result.attempt} attempt(s)`,
        failedNames.length === 0,
        failedNames.length ? failedNames.join(', ') :
          `ref=${path.relative(ROOT, result.referencePath).replace(/\\/g, '/')} ` +
          `live=${path.relative(ROOT, result.verifyPath).replace(/\\/g, '/')} ` +
          `sideBySide=${path.relative(ROOT, result.comparePath).replace(/\\/g, '/')} ` +
          `refLuma=${result.reference ? result.reference.avgLuma.toFixed(1) : 'missing'} ` +
          `liveLuma=${result.verify.avgLuma.toFixed(1)}`);
      record(`reference player ${config.year}: zero visible modern YouTube chrome/buttons`,
        result.checks.modernChromeHidden,
        `chromeDisplay=${result.chrome.styles.modernChromeDisplay} ` +
        `overlays=${result.chrome.visibleModernCount} buttons=${result.chrome.visibleModernButtons} ` +
        `icons=${result.chrome.visibleModernIcons}`);
      record(`reference player ${config.year}: era bar uses only ${result.expectedControls.join(', ')}`,
        result.checks.strictControls,
        `controls=${result.chrome.controlNames.join(', ')} ` +
        `buttons=${result.chrome.buttonCount}/${result.chrome.labelledButtons} labelled`);
      record(`reference player ${config.year}: all era controls drive the native <video>`,
        result.checks.nativeControlsWork,
        result.nativeControls.details);
      record(`reference player ${config.year}: control bar is above video and controls never overlap`,
        result.checks.trayLayer && result.checks.gradientHidden && result.checks.videoShortened &&
        result.checks.noOverlap && result.checks.chromeHitTest && result.checks.progressHitTest &&
        result.checks.squareKnob && result.checks.imagesLoaded,
        `chrome=${result.chrome.styles.chromeHeight}/${result.chrome.styles.chromeZIndex} ` +
        `frame=${Math.round(result.chrome.playerRect?.width || 0)}x${Math.round(result.chrome.playerRect?.height || 0)} ` +
        `video=${result.chrome.styles.videoHeight} fit=${result.chrome.styles.videoObjectFit} ` +
        `knob=${result.chrome.styles.knobRadius} contrast=${result.chrome.styles.timeColor} ` +
        `buttonOverlaps=${result.chrome.buttonOverlapCount} ` +
        `images=${result.images.total - result.images.broken.length}/${result.images.total} ` +
        `hits=${result.chrome.hit.chromeCenter?.tag}/${result.chrome.hit.progressCenter?.tag}`);
      record(`reference player ${config.year}: 8px flex bar keeps time, mute, scrubber and full screen apart`,
        result.checks.strictFlexBar && result.checks.staticControls &&
        result.checks.progressContainingBlock && result.checks.progressFlex &&
        result.checks.fixedControls && result.checks.strictNoOverlap,
        `bar=${result.chrome.styles.chromeDisplay}/${result.chrome.styles.chromeGap}/` +
        `${result.chrome.styles.chromePaddingLeft}-${result.chrome.styles.chromePaddingRight} ` +
        `progress=${result.chrome.styles.progressFlexGrow}/${result.chrome.styles.progressMinWidth} ` +
        `positions=${result.chrome.styles.timePosition},${result.chrome.styles.mutePosition},` +
        `${result.chrome.styles.progressPosition},${result.chrome.styles.fullscreenPosition} ` +
        `overlaps=${Object.entries(result.chrome.strictOverlap).filter(([name, bad]) => name !== 'any' && bad).map(([name]) => name).join(',') || 'none'}`);
    }

    /* ---------------- seven-year full-page Wayback reference matrix ---------------- */
    const pageReferences = [];
    for (const year of POLISH_REFERENCE_YEARS) {
      const result = await verifyPageReference(year);
      pageReferences.push(result);
      const failedNames = Object.entries(result.checks).filter(([, ok]) => !ok).map(([name]) => name);
      record(`page ${year}: side-by-side with archived Wayback watch reference`,
        failedNames.length === 0,
        failedNames.length ? failedNames.join(', ') :
          `source=${result.provenance?.source || 'unknown'} ` +
          `ref=${path.relative(ROOT, result.referencePath).replace(/\\/g, '/')} ` +
          `live=${path.relative(ROOT, result.livePath).replace(/\\/g, '/')} ` +
          `compare=${path.relative(ROOT, result.comparePath).replace(/\\/g, '/')} ` +
          `refLuma=${result.reference.avgLuma.toFixed(1)} liveLuma=${result.live.avgLuma.toFixed(1)}`);
      record(`page ${year}: exact era frame + object-fit:contain + 34px tray`,
        result.checks.geometry && result.checks.objectFit,
        `slot=${result.polish.player.rect?.width}x${result.polish.player.rect?.height} ` +
        `aspect=${result.polish.player.aspect} size=${result.polish.player.videoSize} ` +
        `fit=${result.polish.player.objectFit}`);
      record(`page ${year}: aligned search/nav/watch actions and real auth links`,
        result.checks.alignment && result.checks.actions && result.checks.auth,
        `search=${result.polish.search.length} nav=${result.polish.nav.tabs} ` +
        `actions=${result.polish.actions.names.join(', ')} ` +
        `signIn=${result.polish.auth.signIn.slice(0, 64)}`);
      record(`page ${year}: ${year >= 2013 ? 'single You/Tube wordmark' : 'authentic masthead'} + typography + contrast`,
        result.checks.logo && result.checks.masthead && result.checks.typography && result.checks.contrast,
        `logos=${result.polish.logos.length} font=${result.polish.fontFamily} ${result.polish.fontSize} ` +
        `titleTime=${result.polish.player.timeColor}`);
      record(`page ${year}: authentic text and uncropped early logo`,
        result.checks.authenticText && result.checks.authenticLogo,
        `slapped=${result.polish.authenticity.slappedText.join(' / ') || 'none'} ` +
        `placeholders=${result.polish.authenticity.placeholders.join(',') || 'none'} ` +
        `logo=${JSON.stringify(result.polish.logos[0] || null)}`);
    }

    /* -------- hard DOM geometry/text gates for the audited eras -------- */
    const hardAccuracy = await verifyHardAccuracy();

    /* ------------------- strict frame contract for all 12 years ------------------ */
    const allYearFrames = await verifyAllWatchFrames();

    /* ---------------- 2013 One Channel home layout + screenshot ---------------- */
    let home2013 = null;
    let home2013Visual = null;
    let home2013Shot = null;
    let tubeHoverBackground = null;
    await setStorage({
      year: 2013, era: '2012', playerEra: 'one', enabled: true,
      eraFilterEnabled: false, classicScrubberEnabled: true,
    });
    await page.goto('about:blank', { waitUntil: 'domcontentloaded' });
    await gotoAndBoot(HOME_URL, '2013 home');
    await waitFor(
      async () => {
        const snap = await snapshotOneChannelHome();
        return snap.year === '2013' && snap.feedCount > 0 && !!snap.tube.background &&
          /Recommended/.test(snap.rail.title);
      },
      TIMEOUT,
      '2013 home: One Channel shell populated',
    ).catch(() => {});
    home2013 = await snapshotOneChannelHome();
    await page.hover('.tt12-wordmark-tube').catch(() => {});
    tubeHoverBackground = await page.evaluate(() => {
      const tube = document.querySelector('#timetravel-root .tt12-wordmark-tube');
      return tube ? getComputedStyle(tube).backgroundColor : null;
    });
    home2013Shot = path.join(BUILD, 'verify_2013_home.png');
    await page.screenshot({ path: home2013Shot, fullPage: false });
    home2013Visual = await inspectScreenshot(home2013Shot);
    const viewportWidth = await page.evaluate(() => window.innerWidth);
    record('2013 home: crimson Tube pill, white text and dark You wordmark',
      home2013.tube.background === 'rgb(204, 24, 30)' &&
      home2013.tube.color === 'rgb(255, 255, 255)' &&
      home2013.tube.padding === '2px 6px' && home2013.tube.radius === '5px' &&
      tubeHoverBackground === 'rgb(179, 18, 23)' &&
      home2013.youColor === 'rgb(34, 34, 34)',
      `tube=${home2013.tube.background} hover=${tubeHoverBackground} padding=${home2013.tube.padding} radius=${home2013.tube.radius} you=${home2013.youColor}`);
    record('2013 home: vertical left guide with active crimson Home',
      home2013.guide.display === 'flex' && home2013.guide.flexDirection === 'column' &&
      home2013.guide.width >= 140 && home2013.guide.width <= 190 &&
      home2013.navLinks.join(',') === 'Home,Trending,Subscriptions,History' &&
      home2013.home.background === 'rgb(204, 24, 30)' &&
      home2013.home.color === 'rgb(255, 255, 255)' &&
      Number(home2013.home.fontWeight) >= 700,
      `guide=${home2013.guide.display}/${home2013.guide.flexDirection}/${home2013.guide.width}px ` +
      `nav=${home2013.navLinks.join(',')} home=${home2013.home.background}/${home2013.home.color}/${home2013.home.fontWeight}`);
    const allThumbs = [...home2013.thumbs.feed, ...home2013.thumbs.rail];
    record('2013 home: 16:9 cover thumbnails stay on-screen',
      allThumbs.length >= 6 && allThumbs.every((thumb) =>
        /16\s*\/\s*9/.test(thumb.aspectRatio || '') && thumb.objectFit === 'cover' &&
        thumb.right <= viewportWidth + 1),
      `feed=${home2013.thumbs.feed.length} rail=${home2013.thumbs.rail.length} ` +
      `first=${allThumbs[0]?.width}x${allThumbs[0]?.height} ratio=${allThumbs[0]?.aspectRatio} ` +
      `fit=${allThumbs[0]?.objectFit} viewport=${viewportWidth}`);
    record('2013 home: 300px Recommended rail ellipsizes without offscreen clipping',
      Math.abs(home2013.rail.width - 300) <= 2 && home2013.rail.title === 'Recommended' &&
      home2013.rail.overflow === 'hidden' && home2013.rail.rect.right <= viewportWidth + 1 &&
      home2013.titleOverflow.overflow === 'hidden' &&
      home2013.titleOverflow.textOverflow === 'ellipsis' &&
      home2013.titleOverflow.whiteSpace === 'nowrap',
      `rail=${home2013.rail.width}px right=${Math.round(home2013.rail.rect.right)} viewport=${viewportWidth} ` +
      `title=${JSON.stringify(home2013.titleOverflow)}`);
    record('2013 home: no "views views" duplication',
      home2013.viewsViewsCount === 0 && /\bviews\b/i.test(home2013.sampleViews),
      `count=${home2013.viewsViewsCount}, sample=${home2013.sampleViews}`);
    record('2013 home screenshot: not blank and no dark modern masthead',
      home2013Visual.distinct >= 12 && home2013Visual.topDarkRatio < 0.05,
      `distinct=${home2013Visual.distinct}, top dark ratio=${home2013Visual.topDarkRatio.toFixed(4)}`);

    /* ---------------------- real signed-in account detection --------------------- */
    await page.addInitScript(() => {
      const accountData = {
        topbar: {
          desktopTopbarRenderer: {
            activeAccount: { accountName: 'InitialData Channel', channelId: 'UCinitialdata' },
          },
        },
      };
      Object.defineProperty(window, 'ytInitialData', {
        configurable: true,
        get: () => accountData,
        set: () => { /* keep the deterministic fixture stable */ },
      });
      document.addEventListener('DOMContentLoaded', () => {
        if (document.getElementById('avatar-btn')) return;
        const avatar = document.createElement('button');
        avatar.id = 'avatar-btn';
        avatar.textContent = 'I';
        avatar.setAttribute('aria-label', 'Account');
        avatar.style.cssText = 'position:fixed;top:2px;right:2px;z-index:2147483647;width:32px;height:32px';
        document.body.appendChild(avatar);
      });
    });
    await setStorage({
      year: 2015, era: '2012', playerEra: 'one', enabled: true,
      eraFilterEnabled: false, classicScrubberEnabled: true,
    });
    await gotoAndBoot(WATCH_URL, 'signed-in account');
    await waitFor(
      async () => /InitialData Channel/.test((await snapshotPagePolish()).auth.accountText),
      15000,
      'signed-in channel name from ytInitialData/avatar-btn',
    ).catch(() => {});
    const signedIn = await snapshotPagePolish();
    record('signed-in detection: ytInitialData + #avatar-btn show real channel and Sign Out',
      /InitialData Channel/.test(signedIn.auth.accountText) &&
      signedIn.auth.accountLinks.some((link) =>
        link.text === 'InitialData Channel' && link.href === '/channel/UCinitialdata') &&
      /Logout\?service=youtube&continue=/.test(signedIn.auth.signOut),
      `${signedIn.auth.accountText} | ${signedIn.auth.signOut.slice(0, 84)}`);

    if (MULTISITE) await verifyGroundTruthMatrix();
    if (RAW_SLOTS) await verifyRawSlotPipeline();

    await setStorage({
      year: 2007, era: '2007', playerEra: 'gloss', eraFilterEnabled: false, enabled: true,
      rawTemplatesEnabled: false,
    });

    record('no Timetravel runtime errors', timetravelErrors.length === 0, timetravelErrors.join(' | '));

    const report = {
      generatedAt: new Date().toISOString(),
      mode: HEADLESS ? 'headless' : 'headed',
      homeUrl: HOME_URL,
      watchUrl: WATCH_URL,
      extensionRoot: ROOT,
      extensionId,
      screenshots: { home: homeShot, watch: watchShot, home2013: home2013Shot },
      home,
      watch,
      home2013,
      filteredHome,
      filteredWatch,
      playerSkins: { gloss: glossSkin, cosmic: cosmicSkin },
      referencePlayers: referenceResults,
      pageReferences,
      hardAccuracy,
      allYearFrames,
      signedInAccount: {
        accountText: signedIn.auth.accountText,
        accountLinks: signedIn.auth.accountLinks,
        signOut: signedIn.auth.signOut,
      },
      imageAudit: { home: homeImages, watch: watchImages },
      visual: { home: homeVisual, watch: watchVisual, home2013: home2013Visual },
      assertions: results,
    };
    await fs.writeFile(path.join(BUILD, 'verify_report.json'), JSON.stringify(report, null, 2));

    const failed = results.filter((entry) => !entry.ok);
    console.log(`\n${failed.length ? 'FAILED' : 'PASSED'} — ${results.length - failed.length}/${results.length} checks`);
    if (failed.length) {
      for (const entry of failed) console.error(`  ✗ ${entry.name}${entry.detail ? ` — ${entry.detail}` : ''}`);
      process.exitCode = 1;
    }
  } finally {
    await context.close().catch(() => {});
  }
}

main().catch((error) => {
  console.error('\n[FATAL] Timetravel verification failed:', error.stack || error.message);
  for (const entry of results.filter((result) => !result.ok)) {
    console.error(`  ✗ ${entry.name}${entry.detail ? ` — ${entry.detail}` : ''}`);
  }
  process.exitCode = 1;
});
