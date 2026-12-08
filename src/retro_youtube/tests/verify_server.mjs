/* Verification for the multi-era retro YouTube server.
 *
 * Runs while server.mjs is up. It checks every era's Wayback id_ markup,
 * every harvested local asset, both feed modes, live DOM slot binding, and
 * real HTML5 playback. The original 2005 assertions are preserved verbatim.
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { ERAS, YEARS, MODES, PLAYER_SKINS, skinFor } from '../content-pipe/eras.mjs';

const ROOT = path.resolve(fileURLToPath(new URL('..', import.meta.url)));
const BASE = process.env.RETRO_BASE || 'http://127.0.0.1:8787';
const WATCH_ID = 'jNQXAC9IVRw';
const checks = [];
const errors = [];

function check(name, ok, detail = '') {
  checks.push({ name, ok, detail });
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${detail ? ` — ${detail}` : ''}`);
  if (!ok) errors.push(name);
}

async function http(url) {
  const response = await fetch(`${BASE}${url}`, { signal: AbortSignal.timeout(30000) });
  return { status: response.status, body: await response.text() };
}

async function json(url) {
  return JSON.parse((await http(url)).body);
}

function rgb(hex) {
  const value = String(hex || '').replace('#', '');
  return `rgb(${parseInt(value.slice(0, 2), 16)}, ${parseInt(value.slice(2, 4), 16)}, ${parseInt(value.slice(4, 6), 16)})`;
}

async function main() {
  const erasApi = await json('/api/eras');
  check('/api/eras lists every era', erasApi.years?.length === YEARS.length && YEARS.every((year) => erasApi.years.includes(year)), (erasApi.years || []).join(', '));
  check('/api/eras lists both feed modes', MODES.every((mode) => erasApi.modes?.includes(mode)), (erasApi.modes || []).join(', '));
  check('/api/eras exposes asset counts', erasApi.eras?.length === YEARS.length && erasApi.eras.every((era) => era.assetCount > 0 && era.fileCount > 0),
    erasApi.eras?.map((era) => `${era.year}:${era.assetCount}`).join(' '));
  check('/api/eras exposes four player skin eras', PLAYER_SKINS.length === 4 && erasApi.playerSkins?.length === 4,
    PLAYER_SKINS.map((skin) => skin.label).join(' | '));

  const manifests = new Map();
  for (const year of YEARS) {
    manifests.set(year, JSON.parse(await fs.readFile(path.join(ROOT, `public/assets/${year}/manifest.json`), 'utf8')));
    for (const mode of MODES) {
      const home = await http(`/?year=${year}&mode=${mode}`);
      const watch = await http(`/watch?v=${WATCH_ID}&year=${year}&mode=${mode}`);
      check(`${year}/${mode}: home + watch return HTTP 200`, home.status === 200 && watch.status === 200, `${home.status}/${watch.status}`);
      check(`${year}/${mode}: replayed pages carry era + mode`,
        new RegExp(`data-tt-year="${year}"`).test(home.body) && new RegExp(`data-tt-mode="${mode}"`).test(watch.body)
        && new RegExp(`slots_${year}\\.js`).test(home.body) && new RegExp(`retro_player_${year}\\.css`).test(watch.body));
    }

    const manifest = manifests.get(year);
    const home = await http(`/?year=${year}&mode=live`);
    const watch = await http(`/watch?v=${WATCH_ID}&year=${year}&mode=live`);
    const era = ERAS.find((item) => item.year === year);
    const firstEntry = era.year === 2005 ? 'moduleEntry' : era.year === 2011 ? 'video-list-item' : era.year === 2009 ? 'video-entry' : era.year === 2006 ? 'moduleEntry' : 'vEntry';
    check(`${year}: keeps the archived ${firstEntry} DOM structure`, home.body.includes(`class="${firstEntry}`) || home.body.includes(`class="${firstEntry} `), firstEntry);
    if (year === 2005) {
      check('homepage is the exact 2005 table layout', /<table width="800"/.test(home.body) && /Today's Featured Videos/.test(home.body));
      check('watch page keeps archived 2005 title element', /<h1 id="video_title"/.test(watch.body));
    } else {
      check(`${year}: watch page keeps a raw archived title element`,
        /<h1[^>]*id="video_title"|<h1[^>]*id="watch-headline-title"|<div[^>]*id="watch-vid-title"|<div[^>]*id="watch-player/.test(watch.body));
    }

    const localRefs = new Set([...`${home.body}\n${watch.body}`.matchAll(/(?:src|href)="(\/(?:assets|js|api)\/[^"]+)"/gi)].map((m) => m[1]));
    const badRefs = [];
    for (const ref of localRefs) {
      const response = await fetch(`${BASE}${ref}`, { redirect: 'manual', signal: AbortSignal.timeout(30000) });
      if (response.status >= 400 && !ref.startsWith('/api/stream')) badRefs.push(`${ref} => ${response.status}`);
    }
    check(`${year}: all ${localRefs.size} rendered local src/href references resolve`, badRefs.length === 0, badRefs.slice(0, 5).join(', '));

    const assetNames = (await fs.readdir(path.join(ROOT, `public/assets/${year}`))).filter((name) => name !== 'manifest.json');
    const badAssets = [];
    for (const name of assetNames) {
      const response = await fetch(`${BASE}/assets/${year}/${encodeURIComponent(name)}`, { signal: AbortSignal.timeout(30000) });
      if (response.status !== 200) badAssets.push(`${name} => ${response.status}`);
    }
    check(`${year}: all ${assetNames.length} files under /assets/${year} return 200`, badAssets.length === 0, badAssets.slice(0, 5).join(', '));
    check(`${year}: all ${manifest.assets.length} harvested assets have provenance`,
      manifest.assets.length > 0 && manifest.assets.every((entry) => entry.archiveUrl && entry.sha256 && entry.file),
      `${manifest.assets.length} assets, ${manifest.failures.length} documented fallbacks`);
    check(`${year}: home and watch templates are documented in the manifest`, manifest.pages?.length === 2
      && manifest.pages.every((page) => page.archiveUrl && page.timestamp && /(id_|cached)/.test(`${page.fetchMode}${page.archiveUrl}`)),
      manifest.pages?.map((page) => `${page.id}@${page.timestamp}`).join(', '));

    for (const mode of MODES) {
      const feed = await json(`/api/feed?year=${year}&mode=${mode}`);
      const watchData = await json(`/api/watch?v=${WATCH_ID}&year=${year}&mode=${mode}`);
      check(`${year}/${mode}: backend pipes a populated feed`, feed.videos.length > 0, `${feed.videos.length} videos, source ${feed.source}`);
      check(`${year}/${mode}: backend pipes watch metadata/comments/related`,
        Boolean(watchData.video?.title) && watchData.comments.length > 0 && watchData.related.length > 0,
        `${watchData.comments.length} comments, ${watchData.related.length} related`);
      if (mode === 'period') check(`${year}/period: uses the archive-era feed`, feed.source === `archive-${year}-wayback-id_`, feed.source);
    }
  }

  const browser = await chromium.launch({ headless: true });
  try {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await context.newPage();
    const localFailures = [];
    page.on('requestfailed', (request) => {
      if (/^http:\/\/127\.0\.0\.1/.test(request.url()) || /web\.archive\.org/.test(request.url())) {
        localFailures.push(`${request.url()} ${request.failure()?.errorText}`);
      }
    });
    page.on('response', (response) => {
      if (response.url().startsWith(BASE) && response.status() >= 400) localFailures.push(`${response.url()} => ${response.status()}`);
    });

    for (const era of ERAS) {
      const year = era.year;
      const feed = await json(`/api/feed?year=${year}&mode=live`);
      const watchData = await json(`/api/watch?v=${WATCH_ID}&year=${year}&mode=live`);
      await page.goto(`${BASE}/?year=${year}&mode=live`, { waitUntil: 'load' });
      await page.waitForFunction(() => document.documentElement.dataset.ttBound === 'home', null, { timeout: 15000 });
      await page.waitForFunction(() => [...document.images].every((img) => img.complete), null, { timeout: 20000 }).catch(() => {});
      const homeState = await page.evaluate(() => ({
        bound: document.documentElement.dataset.ttBound,
        year: document.documentElement.dataset.ttYear,
        mode: document.documentElement.dataset.ttMode,
        text: document.body.textContent.replace(/\s+/g, ' '),
        tags: document.querySelectorAll('a[href^="/results?search="]').length,
        userLinks: document.querySelectorAll('a[href^="/profile?user="], a[href^="/user/"]').length,
        broken: [...document.images].filter((img) => !img.complete || img.naturalWidth === 0).map((img) => img.src),
        tableWidth: document.querySelector('table[width="800"]')?.getBoundingClientRect().width || 0,
      }));
      check(`${year}: homepage slot binder ran in Chromium`, homeState.bound === 'home' && homeState.year === String(year) && homeState.mode === 'live');
      const missingTitles = feed.videos.filter((video) => !homeState.text.includes(String(video.title).replace(/\s+/g, ' ')));
      check(`${year}: featured cards are pipe-bound`, missingTitles.length === 0, `${feed.videos.length - missingTitles.length}/${feed.videos.length} titles in DOM`);
      // 2005/2006 archived homepages have a Recent Tags module; later layouts
      // replaced it with wider channel/user boxes, so assert the slot that era
      // actually contains instead of inventing a tag cloud that never existed.
      const wantsTags = year <= 2006;
      check(`${year}: ${wantsTags ? 'tag cloud + ' : ''}channel boxes are pipe-bound`,
        (!wantsTags || homeState.tags > 15) && homeState.userLinks >= 5,
        `${homeState.tags} tags, ${homeState.userLinks} channel links`);
      check(`${year}: homepage has zero broken images`, homeState.broken.length === 0, homeState.broken.slice(0, 3).join(', '));
      if (year === 2005) check('homepage keeps 800px era layout', Math.abs(homeState.tableWidth - 800) <= 2, `${homeState.tableWidth}px`);
      await page.screenshot({ path: path.join(ROOT, `build/verify_${year}_home.png`), fullPage: true });

      await page.goto(`${BASE}/watch?v=${WATCH_ID}&year=${year}&mode=live`, { waitUntil: 'load' });
      await page.waitForFunction(() => document.documentElement.dataset.ttBound === 'watch', null, { timeout: 15000 });
      await page.waitForFunction(() => document.querySelector('#playerDiv')?.dataset.ttPlayerReady === '1', null, { timeout: 15000 });
      await page.waitForFunction(() => [...document.images].every((img) => img.complete), null, { timeout: 20000 }).catch(() => {});
      const watchState = await page.evaluate(() => {
        const player = document.querySelector('#playerDiv');
        const video = document.querySelector('#tt-video');
        const box = player?.getBoundingClientRect();
        return {
          bound: document.documentElement.dataset.ttBound,
          text: document.body.textContent.replace(/\s+/g, ' '),
          playerReady: player?.dataset.ttPlayerReady === '1',
          playerSkin: player?.dataset.ttPlayerSkin,
          playerBox: box ? { width: box.width, height: box.height } : null,
          controls: ['#tt-play', '#tt-seek', '#tt-time', '#tt-mute', '#tt-volume', '#tt-fullscreen']
            .filter((selector) => document.querySelector(selector)).length,
          extraControls: ['#tt-quality', '#tt-cc', '#tt-wide'].filter((selector) => document.querySelector(selector)),
          quality: document.querySelector('#tt-quality')?.getAttribute('data-quality') || '',
          seekBackground: getComputedStyle(document.querySelector('#tt-seek')).backgroundImage,
          videoSrc: video?.getAttribute('src') || '',
          broken: [...document.images].filter((img) => !img.complete || img.naturalWidth === 0).map((img) => img.src),
        };
      });
      check(`${year}: watch slot binder ran in Chromium`, watchState.bound === 'watch');
      check(`${year}: watch title is pipe-bound`, watchState.text.includes(String(watchData.video.title).replace(/\s+/g, ' ')), watchData.video.title);
      check(`${year}: comments are pipe-bound`, watchData.comments.some((comment) => watchState.text.includes(String(comment.text).replace(/\s+/g, ' '))), `${watchState.text.length} chars bound`);
      check(`${year}: related rail is pipe-bound`, watchData.related.some((item) => watchState.text.includes(String(item.title).replace(/\s+/g, ' '))));
      check(`${year}: player uses the era skin at exact size`,
        watchState.playerReady && watchState.playerSkin === skinFor(year).id
        && watchState.playerBox?.width === era.player.width && watchState.playerBox?.height === era.player.height,
        `${watchState.playerBox?.width}x${watchState.playerBox?.height} ${watchState.playerSkin}`);
      const expectedExtras = era.player.controls.filter((control) => ['quality', 'cc', 'wide'].includes(control));
      check(`${year}: player has the era transport set`,
        watchState.controls === 6 && expectedExtras.length === watchState.extraControls.length,
        `${watchState.controls}/6 base + ${watchState.extraControls.length}/${expectedExtras.length} era controls`);
      check(`${year}: scrub bar uses the era progress colour`,
        watchState.seekBackground.includes(rgb(skinFor(year).progress)), watchState.seekBackground.slice(0, 100));
      if (expectedExtras.includes('quality')) {
        check(`${year}: quality badge is active`, watchState.quality === (year === 2008 ? 'HQ' : 'HD'), watchState.quality);
      }
      check(`${year}: player points at the era stream endpoint`, watchState.videoSrc.startsWith(`/api/stream?id=`), watchState.videoSrc);
      check(`${year}: watch page has zero broken images`, watchState.broken.length === 0, watchState.broken.slice(0, 3).join(', '));
      await page.screenshot({ path: path.join(ROOT, `build/verify_${year}_watch.png`), fullPage: true });

      await page.click('#tt-play');
      await page.waitForTimeout(400);
      check(`${year}: play button drives the HTML5 video`, await page.evaluate(() => !document.querySelector('#tt-video').paused));
      await page.click('#tt-mute');
      check(`${year}: mute button drives the HTML5 video`, await page.evaluate(() => document.querySelector('#tt-video').muted));
      if (year === 2005) {
        check('classic player rendered at 450x370', watchState.playerBox?.width === 450 && watchState.playerBox?.height === 370, JSON.stringify(watchState.playerBox));
        check('classic player has full transport set', watchState.controls === 6, `${watchState.controls}/6 controls`);
        check('scrub bar uses red classic progress', /rgb\(204, 24, 30\)/.test(watchState.seekBackground), watchState.seekBackground.slice(0, 90));
        check('player points at piped stream endpoint', watchState.videoSrc.startsWith('/api/stream?id='), watchState.videoSrc);
      }
      if (expectedExtras.includes('quality')) {
        await page.click('#tt-quality');
        check(`${year}: quality badge is interactive`, await page.evaluate(() => Boolean(document.querySelector('#playerDiv').getAttribute('data-tt-quality'))));
      }
      if (expectedExtras.includes('cc')) {
        await page.click('#tt-cc');
        check(`${year}: CC button toggles caption state`, await page.evaluate(() => document.querySelector('#playerDiv').getAttribute('data-tt-captions') === 'on'));
      }
      if (expectedExtras.includes('wide')) {
        await page.click('#tt-wide');
        check(`${year}: Wide button expands the player`, await page.evaluate(() => document.querySelector('#playerDiv').classList.contains('tt-wide-mode')));
      }
      await page.evaluate(() => {
        const seek = document.querySelector('#tt-seek');
        seek.value = '500';
        seek.dispatchEvent(new Event('input', { bubbles: true }));
        const volume = document.querySelector('#tt-volume');
        volume.value = '35';
        volume.dispatchEvent(new Event('input', { bubbles: true }));
      });
      const mediaState = await page.evaluate(() => {
        const video = document.querySelector('#tt-video');
        return { seek: Number(document.querySelector('#tt-seek').value), volume: video.volume, muted: video.muted };
      });
      check(`${year}: seek and volume drive the media element`, mediaState.seek === 500 && Math.abs(mediaState.volume - 0.35) < 0.02 && !mediaState.muted,
        JSON.stringify(mediaState));
    }

    check('no failed local requests in Chromium', localFailures.length === 0, localFailures.slice(0, 5).join(', '));
  } finally {
    await browser.close();
  }

  await fs.writeFile(path.join(ROOT, 'build/verify_report.json'), `${JSON.stringify({
    base: BASE, years: YEARS, modes: MODES, checks, errors,
  }, null, 2)}\n`);
  console.log(`\n${checks.length - errors.length}/${checks.length} checks passed`);
  if (errors.length) process.exitCode = 1;
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
