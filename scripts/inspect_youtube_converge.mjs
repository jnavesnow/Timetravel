#!/usr/bin/env node
/** YouTube Era Convergence Inspector (Playwright, headless Chromium).
 *
 * Loads the unpacked extension, walks home / search / watch for 2005, 2008,
 * 2011 and 2013, and audits three categories: assets (zero broken images,
 * resolvable CSS sprites, verified local bundle), data (live title / channel /
 * related / comments plus dead-link fallback recovery) and player (controls
 * bound to the native <video>, seek / volume / mute / fullscreen, zero uncaught
 * console errors). Writes TIMETRAVEL_AUDIT_REPORT.md ending in ALL_PASS / FAIL.
 */
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const REPORT = path.join(ROOT, 'TIMETRAVEL_AUDIT_REPORT.md');
const HOME_URL = 'https://www.youtube.com/';
const SEARCH_URL = 'https://www.youtube.com/results?search_query=classic+youtube';
const WATCH_URL = 'https://www.youtube.com/watch?v=jNQXAC9IVRw';
const TIMEOUT = 45000;

const ERAS = {
  2005: { era: '2007', playerEra: 'gloss' },
  2008: { era: '2009', playerEra: 'dark' },
  2011: { era: '2009', playerEra: 'gray' },
  2013: { era: '2012', playerEra: 'one' },
};
const PAGES = {
  home: { url: HOME_URL },
  search: { url: SEARCH_URL },
  watch: { url: WATCH_URL },
};

const results = [];
const uncaught = [];
const consoleErrors = [];

function record(category, name, ok, detail = '') {
  results.push({ category, name, ok: !!ok, detail });
  console.log(`${ok ? 'ok  ' : 'FAIL'} [${category}] ${name}${detail ? ` — ${detail}` : ''}`);
}

function posix(relative) {
  return relative.split(path.sep).join('/');
}

async function waitFor(fn, timeout, label) {
  const started = Date.now();
  while (Date.now() - started < timeout) {
    const value = await fn();
    if (value) return value;
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error(`timeout: ${label}`);
}

/* ------------------------------------------------------------ static assets */

async function auditAssetManifest() {
  const manifest = JSON.parse(await fs.readFile(path.join(ROOT, 'assets/yt_asset_manifest.json'), 'utf8'));
  const years = Object.keys(manifest.eras || {});
  record('assets', 'convergence manifest covers 2005/2008/2011/2013',
    ['2005', '2008', '2011', '2013'].every((year) => years.includes(year)), years.join(', '));
  let total = 0;
  let verified = 0;
  let deadLinks = 0;
  let missingFiles = 0;
  for (const era of Object.values(manifest.eras)) {
    total += era.assetCount;
    verified += era.verifiedCount;
    deadLinks += era.deadExternalLinks;
    for (const asset of era.assets) {
      const full = path.join(ROOT, asset.localPath);
      const stat = await fs.stat(full).catch(() => null);
      if (!stat || stat.size <= 0 || asset.bytes <= 0) missingFiles += 1;
    }
  }
  record('assets', 'every bundled era asset exists with non-zero bytes',
    total > 0 && verified === total && missingFiles === 0,
    `${verified}/${total} verified, ${missingFiles} missing/empty`);
  record('assets', 'zero dead external asset links in converged CSS', deadLinks === 0, `${deadLinks} dead links`);

  const manifestJson = JSON.parse(await fs.readFile(path.join(ROOT, 'manifest.json'), 'utf8'));
  const war = manifestJson.web_accessible_resources || [];
  const resources = war.flatMap((entry) => entry.resources || []);
  const eraFolders = ['assets/yt_2005/', 'assets/yt_2008/', 'assets/yt_2011/', 'assets/yt_2013/'];
  const exposed = eraFolders.every((folder) => resources.some((value) => value.startsWith(folder)));
  record('assets', 'era asset folders exposed via web_accessible_resources', exposed,
    eraFolders.filter((folder) => !resources.some((value) => value.startsWith(folder))).join(', ') || 'all exposed');
}

/* ------------------------------------------------------------------ browser */

async function snapshot(page) {
  return page.evaluate(() => {
    const root = document.getElementById('timetravel-root');
    const visibleImages = [...document.images].filter((image) => {
      const style = getComputedStyle(image);
      if (style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') return false;
      const rect = image.getBoundingClientRect();
      return rect.width > 0 && rect.height > 0 && rect.bottom > 0 && rect.right > 0 &&
        rect.top < window.innerHeight && rect.left < window.innerWidth;
    });
    const brokenImages = visibleImages
      .filter((image) => !(image.complete && image.naturalWidth > 0))
      .map((image) => image.currentSrc || image.src || '(no src)');

    // Collect extension-hosted CSS background images that must resolve locally.
    const extensionSprites = new Set();
    for (const node of document.querySelectorAll('*')) {
      const bg = getComputedStyle(node).backgroundImage || '';
      for (const match of bg.matchAll(/chrome-extension:\/\/[^/]+(\/[^)"']+)/g)) {
        extensionSprites.add(match[1].split('?')[0]);
      }
    }

    let report = null;
    try { report = JSON.parse(document.documentElement.dataset.ttConvergeReport || 'null'); } catch (_) { /* none */ }
    return {
      year: document.documentElement.getAttribute('data-tt-year'),
      rootVisible: !!root && getComputedStyle(root).display !== 'none' && getComputedStyle(root).visibility !== 'hidden',
      rootText: root ? root.innerText.slice(0, 3000) : '',
      imagesTotal: visibleImages.length,
      brokenImages,
      extensionSprites: [...extensionSprites],
      report,
    };
  });
}

async function gotoAndBoot(page, url, label) {
  let lastError = null;
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    try {
      await page.goto(url, { waitUntil: attempt <= 2 ? 'domcontentloaded' : 'commit', timeout: TIMEOUT });
      lastError = null;
      break;
    } catch (error) {
      lastError = error;
      if (attempt === 3) break;
      await page.goto('about:blank', { waitUntil: 'domcontentloaded' }).catch(() => {});
    }
  }
  if (lastError) throw lastError;
  await page.waitForSelector('#timetravel-root', { timeout: TIMEOUT });
  await waitFor(async () => {
    const report = await page.evaluate(() => {
      try { return JSON.parse(document.documentElement.dataset.ttConvergeReport || 'null'); } catch (_) { return null; }
    });
    return !!report;
  }, 12000, `${label}: convergence report published`);
}

async function runEraWalk(page, serviceWorker) {
  for (const year of Object.keys(ERAS)) {
    const cfg = { year: Number(year), ...ERAS[year], enabled: true, eraFilterEnabled: false, classicScrubberEnabled: true };
    await serviceWorker.evaluate((value) => chrome.storage.local.set(value), cfg);
    for (const [pageName, pageCfg] of Object.entries(PAGES)) {
      const label = `${year} ${pageName}`;
      try {
        await gotoAndBoot(page, pageCfg.url, label);
      } catch (error) {
        record('data', `${label}: page boots with extension`, false, String(error.message).slice(0, 160));
        continue;
      }
      // Give the bridge a bounded window to populate live data / recover images.
      await page.waitForTimeout(pageName === 'watch' ? 6000 : 4500);
      let snap = await snapshot(page);
      try {
        await waitFor(async () => {
          const current = await snapshot(page);
          return current.brokenImages.length === 0 && (!current.report || current.report.year === Number(year));
        }, 8000, `${label}: images settled`);
        snap = await snapshot(page);
      } catch (_) { /* final snapshot records reality */ }

      /* ---- assets ---- */
      record('assets', `${label}: zero broken visible images`,
        snap.imagesTotal > 0 && snap.brokenImages.length === 0,
        `${snap.imagesTotal} visible, ${snap.brokenImages.length} broken`);
      const missingSprites = [];
      for (const sprite of snap.extensionSprites) {
        const full = path.join(ROOT, sprite.replace(/^\//, ''));
        const stat = await fs.stat(full).catch(() => null);
        if (!stat || stat.size <= 0) missingSprites.push(sprite);
      }
      record('assets', `${label}: CSS sprites resolve to bundled files`,
        missingSprites.length === 0,
        missingSprites.length ? missingSprites.slice(0, 3).join(', ') : `${snap.extensionSprites.length} sprite(s) OK`);

      /* ---- data ---- */
      const report = snap.report || {};
      const data = report.data || {};
      if (pageName === 'watch') {
        record('data', `${label}: live title + channel populated`,
          !!data.title && data.title !== 'YouTube' && !!data.channel,
          `${data.title || '(none)'} / ${data.channel || '(none)'}`);
        record('data', `${label}: live title reflected in historical layout`,
          !!data.title && snap.rootText.includes(data.title.slice(0, 24)), data.title || '(none)');
        record('data', `${label}: related videos populated`, (data.relatedCount || 0) > 0,
          `${data.relatedCount || 0} related`);
        record('data', `${label}: comments populated`, (data.commentCount || 0) > 0,
          `${data.commentCount || 0} comments`);
      } else if (pageName === 'home') {
        record('data', `${label}: live home feed populated`, (data.feedCount || 0) > 0,
          `${data.feedCount || 0} cards`);
      } else {
        record('data', `${label}: results page renders era layout`, snap.rootVisible && snap.imagesTotal > 0,
          `${snap.imagesTotal} images`);
      }
      const recovered = (report.fallbacks || []).filter((entry) => entry.localPath).length;
      record('data', `${label}: broken-link recovery recorded`, recovered > 0 && report.year === Number(year),
        `${recovered} local recovery(s), year=${report.year}`);
    }
  }
}

async function testFallbackWaterfall(serviceWorker) {
  // The service worker cannot receive its own chrome.runtime.sendMessage, so
  // exercise the exact resolver API the message handler delegates to.
  const response = await serviceWorker.evaluate(async () =>
    globalThis.TimetravelYoutubeFallback.resolveFallback({
      url: 'https://web.archive.org/web/19990101000000id_/s.ytimg.com/yt/img/dead_asset_never_existed.gif',
      kind: 'thumbnail', year: 2005, timeoutMs: 3000,
    }));
  record('data', 'dead archived thumbnail recovered from local bundle',
    response?.ok && response.result?.source === 'local-bundle' &&
    /assets\/yt_2005\/fallback_thumb/.test(response.result?.localPath || ''),
    response?.ok ? `${response.result.source} ${response.result.localPath}` : 'no result');

  const metadata = await serviceWorker.evaluate(async () =>
    globalThis.TimetravelYoutubeFallback.resolveFallback({
      url: 'https://www.youtube.com/watch?v=deadlink0000',
      query: 'classic youtube', kind: 'metadata', year: 2008, limit: 4, timeoutMs: 5000,
    }));
  const attempts = metadata?.result?.attempts || metadata?.attempts || [];
  record('data', 'metadata fallback records multi-source waterfall attempts',
    attempts.length >= 1 && attempts.some((entry) => /wayback|memento|youtube-live|local-bundle/.test(entry.provider)),
    attempts.map((entry) => `${entry.provider}:${entry.status}`).join(' ') || 'no attempts');
}

async function testPlayerInteractions(page) {
  await page.goto(WATCH_URL, { waitUntil: 'domcontentloaded', timeout: TIMEOUT });
  await page.waitForSelector('#timetravel-root .tt-era-player-bar', { timeout: TIMEOUT });
  await page.waitForTimeout(5000);
  const before = await page.evaluate(() => {
    const bar = document.querySelector('#timetravel-root .tt-era-player-bar');
    const player = bar?.closest('#movie_player') || document.querySelector('#timetravel-root #movie_player');
    const video = player?.querySelector('video');
    const controlCount = bar?.querySelectorAll('[data-tt-player-control]').length || 0;
    const names = bar ? [...bar.querySelectorAll('[data-tt-player-control]')].map((node) => node.dataset.ttPlayerControl) : [];
    const required = ['play', 'scrubber', 'time', 'mute', 'volume', 'fullscreen'];
    return {
      barExists: !!bar, videoExists: !!video, controlCount, names,
      requiredPresent: required.every((name) => names.includes(name)),
      bufferNode: !!bar?.querySelector('.tt-era-buffered'),
      timeText: bar?.querySelector('.tt-era-time')?.textContent || '',
    };
  });
  record('player', 'era player bar mounted over native <video>', before.barExists && before.videoExists,
    `bar=${before.barExists} video=${before.videoExists}`);
  record('player', 'player exposes required era controls', before.requiredPresent,
    `${before.controlCount} controls: ${before.names.join(', ')}`);
  record('player', 'buffered-progress node present', before.bufferNode, String(before.bufferNode));
  record('player', 'timecode rendered as m:ss / m:ss', /\d+:\d{2}\s*\/\s*\d+:\d{2}/.test(before.timeText), before.timeText);

  // Click play and verify the bound <video> state changes.
  const playState = await page.evaluate(async () => {
    const bar = document.querySelector('#timetravel-root .tt-era-player-bar');
    const video = bar?.closest('#movie_player')?.querySelector('video') || document.querySelector('#timetravel-root video');
    const play = bar?.querySelector('[data-tt-player-control="play"]');
    if (!video || !play) return { ok: false };
    const wasPaused = video.paused;
    play.click();
    await new Promise((resolve) => setTimeout(resolve, 600));
    return { ok: video.paused !== wasPaused, wasPaused, nowPaused: video.paused };
  });
  record('player', 'play/pause control bound to <video>', playState.ok,
    `${playState.wasPaused} -> ${playState.nowPaused}`);

  // Volume slider + mute.
  const volumeState = await page.evaluate(async () => {
    const bar = document.querySelector('#timetravel-root .tt-era-player-bar');
    const video = bar?.closest('#movie_player')?.querySelector('video') || document.querySelector('#timetravel-root video');
    const slider = bar?.querySelector('[data-tt-player-control="volume"]');
    const mute = bar?.querySelector('[data-tt-player-control="mute"]');
    if (!video || !slider || !mute) return { volumeOk: false, muteOk: false };
    slider.value = '30';
    slider.dispatchEvent(new Event('input', { bubbles: true }));
    await new Promise((resolve) => setTimeout(resolve, 150));
    const volumeOk = Math.abs(video.volume - 0.3) < 0.02;
    const muteBefore = video.muted;
    mute.click();
    await new Promise((resolve) => setTimeout(resolve, 150));
    return { volumeOk, volume: video.volume, muteOk: video.muted !== muteBefore, muted: video.muted };
  });
  record('player', 'volume slider bound to <video.volume>', volumeState.volumeOk, `volume=${volumeState.volume}`);
  record('player', 'mute control bound to <video.muted>', volumeState.muteOk, `muted=${volumeState.muted}`);

  // Seek via pointerdown on the scrubber.
  const seekState = await page.evaluate(async () => {
    const bar = document.querySelector('#timetravel-root .tt-era-player-bar');
    const player = bar?.closest('#movie_player') || document.querySelector('#timetravel-root #movie_player');
    const video = player?.querySelector('video');
    const track = bar?.querySelector('[data-tt-player-control="scrubber"]');
    if (!video || !track || !(Number(video.duration) > 0)) return { ok: false, reason: 'no duration' };
    const rect = track.getBoundingClientRect();
    const before = video.currentTime;
    const x = rect.left + rect.width * 0.5;
    track.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, clientX: x, clientY: rect.top + rect.height / 2 }));
    await new Promise((resolve) => setTimeout(resolve, 250));
    return { ok: Math.abs(video.currentTime - before) > 0.2, before, after: video.currentTime };
  });
  record('player', 'scrubber seeks native <video>', seekState.ok,
    seekState.reason || `${seekState.before?.toFixed(2)} -> ${seekState.after?.toFixed(2)}`);

  // Fullscreen control increments the cross-world observable counter.
  const fullscreenState = await page.evaluate(async () => {
    const bar = document.querySelector('#timetravel-root .tt-era-player-bar');
    const player = bar?.closest('#movie_player') || document.querySelector('#timetravel-root #movie_player');
    const fullscreen = bar?.querySelector('[data-tt-player-control="fullscreen"]');
    if (!player || !fullscreen) return { ok: false };
    const before = Number(player.dataset.ttFullscreenCalls || 0);
    fullscreen.click();
    await new Promise((resolve) => setTimeout(resolve, 200));
    if (document.fullscreenElement && document.exitFullscreen) document.exitFullscreen().catch(() => {});
    return { ok: Number(player.dataset.ttFullscreenCalls || 0) > before, before };
  });
  record('player', 'fullscreen control bound to player', fullscreenState.ok, `calls before=${fullscreenState.before}`);
}

/* -------------------------------------------------------------------- main */

async function main() {
  const userDataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'tt-converge-inspect-'));
  const context = await chromium.launchPersistentContext(userDataDir, {
    headless: true,
    channel: 'chromium',
    viewport: { width: 1440, height: 1000 },
    locale: 'en-US',
    timezoneId: 'UTC',
    args: [
      `--disable-extensions-except=${ROOT.replace(/\\/g, '/')}`,
      `--load-extension=${ROOT.replace(/\\/g, '/')}`,
      '--no-first-run', '--no-default-browser-check', '--mute-audio',
      '--autoplay-policy=no-user-gesture-required', '--disable-features=Translate,MediaRouter',
    ],
  });
  let serviceWorker = context.serviceWorkers()[0] || null;
  if (!serviceWorker) serviceWorker = await context.waitForEvent('serviceworker', { timeout: 10000 }).catch(() => null);
  const page = context.pages()[0] || (await context.newPage());
  page.setDefaultTimeout(TIMEOUT);
  page.on('pageerror', (error) => uncaught.push(String(error.message || error)));
  page.on('console', (message) => {
    if (message.type() !== 'error') return;
    const text = String(message.text()).slice(0, 300);
    // Count genuine JS errors only. YouTube emits thousands of unrelated
    // network/consent errors in headless mode; extension asset security notices
    // are reported separately from uncaught exceptions (pageerror events).
    if (/Uncaught|TypeError|ReferenceError|SyntaxError|\[Timetravel\]/i.test(text)) consoleErrors.push(text);
  });

  try {
    await auditAssetManifest();
    await serviceWorker.evaluate((value) => chrome.storage.local.set(value), {
      year: 2005, era: '2007', playerEra: 'gloss', enabled: true,
      eraFilterEnabled: false, classicScrubberEnabled: true,
    });
    await runEraWalk(page, serviceWorker);
    await testFallbackWaterfall(serviceWorker);
    await testPlayerInteractions(page);
  } catch (error) {
    record('assets', 'inspector completed without fatal error', false, String(error.stack || error).slice(0, 400));
  } finally {
    await context.close().catch(() => {});
  }

  record('player', 'zero uncaught console errors', uncaught.length === 0,
    uncaught.length ? uncaught.slice(0, 4).join(' | ') : '0 uncaught');

  const byCategory = {};
  for (const result of results) {
    byCategory[result.category] ||= { pass: 0, fail: 0 };
    byCategory[result.category][result.ok ? 'pass' : 'fail'] += 1;
  }
  const allPass = results.length > 0 && results.every((result) => result.ok);
  const lines = [
    '# Timetravel YouTube Convergence Audit',
    '',
    `- Generated: ${new Date().toISOString()}`,
    `- Root: ${ROOT}`,
    `- Checks: ${results.length}`,
    `- Genuine JS console errors (informational): ${consoleErrors.length}`,
    '',
    '## Summary',
    '',
    '| Category | Pass | Fail |',
    '| --- | ---: | ---: |',
  ];
  for (const [category, counts] of Object.entries(byCategory)) {
    lines.push(`| ${category} | ${counts.pass} | ${counts.fail} |`);
  }
  lines.push('', '## Checks', '');
  for (const result of results) {
    lines.push(`- ${result.ok ? 'PASS' : 'FAIL'} **[${result.category}]** ${result.name}${result.detail ? ` — ${result.detail}` : ''}`);
  }
  if (uncaught.length) {
    lines.push('', '## Uncaught errors', '');
    for (const error of uncaught.slice(0, 20)) lines.push(`- ${error}`);
  }
  lines.push('', `STATUS: ${allPass ? 'ALL_PASS' : 'FAIL'}`, '');
  await fs.writeFile(REPORT, lines.join('\n'), 'utf8');
  console.log(`\n${allPass ? 'ALL_PASS' : 'FAIL'} — ${results.length} checks — ${REPORT}`);
  process.exitCode = allPass ? 0 : 1;
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
