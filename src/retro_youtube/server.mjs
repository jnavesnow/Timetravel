/* Local retro YouTube server: exact Wayback id_ markup for every era + live Piped data.
 *
 * Run: node src/retro_youtube/server.mjs
 * Env: PORT (default 8787), PIPED_INSTANCES (comma-separated override)
 *
 * Routes:
 *   /?year=2005|2006|2007|2008|2009|2011&mode=live|period
 *   /watch?v=<id>&year=...&mode=...
 *   /api/feed?year=...&mode=...      /api/watch?v=...&year=...&mode=...
 *   /api/eras                        /api/health /api/stream /api/thumbnail
 */
import http from 'node:http';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { getHome, getWatch, getStreamUrl, getThumbnailUrl, health } from './content-pipe/piped_backend.mjs';
import { ERAS, YEARS, MODES, PLAYER_SKINS, eraFor, skinFor, normalizeYear, normalizeMode } from './content-pipe/eras.mjs';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC = path.join(ROOT, 'public');
const TEMPLATES = path.join(ROOT, 'templates');
const PORT = Number(process.env.PORT || 8787);
const DEFAULT_ID = 'jNQXAC9IVRw';

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.gif': 'image/gif',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.svg': 'image/svg+xml',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
};

const thumbnailCache = new Map();
const eraCache = new Map();

function send(res, status, body, headers = {}) {
  res.writeHead(status, {
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    ...headers,
  });
  res.end(body);
}

function sendJson(res, status, value) {
  send(res, status, JSON.stringify(value), { 'Content-Type': MIME['.json'] });
}

function escapeForScript(value) {
  return JSON.stringify(value).replace(/</g, '\\u003c').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');
}

function pageParams(url) {
  return {
    year: normalizeYear(url.searchParams.get('year')),
    mode: normalizeMode(url.searchParams.get('mode')),
  };
}

/* Neutralize dead archival scripts/handlers in the rendered copy only. The
 * saved templates keep every table, div, class and inline style untouched. */
function neutralizeArchiveScripts(html, year) {
  return html
    .replace(/<script\b[^>]*>[\s\S]*?<\/script\s*>/gi, '')
    .replace(/\son(?:load|click|mouseover|mouseout|submit|change|focus|blur|scroll|error)\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '')
    // Long-dead thumbnail hosts become a local period still so no <img> 404s.
    .replace(/<img\b[^>]*>/gi, (tag) => tag.replace(/\bsrc\s*=\s*"https?:\/\/[^"]*"/i, `src="/assets/${year}/fallback_still.jpg"`));
}

function playerMarkup(videoId, poster, era) {
  const controls = era.player.controls;
  const quality = controls.includes('quality')
    ? `<button type="button" id="tt-quality" class="tt-quality" title="Video quality">${era.year === 2008 ? 'HQ' : 'HD'}</button>` : '';
  const cc = controls.includes('cc') ? `<button type="button" id="tt-cc" class="tt-btn tt-cc" title="Closed captions">CC</button>` : '';
  const wide = controls.includes('wide') ? `<button type="button" id="tt-wide" class="tt-btn tt-wide" title="Wide playback">Wide</button>` : '';
  return `<div id="playerDiv" class="tt-classic-player" data-video-id="${videoId}" data-tt-year="${era.year}" data-tt-skin="${skinFor(era.year).id}">
  <div class="tt-player-screen">
    <video id="tt-video" width="${era.player.stageWidth}" height="${era.player.stageHeight}" preload="metadata" poster="${poster}" src="/api/stream?id=${encodeURIComponent(videoId)}&year=${era.year}"></video>
    <div id="tt-click-layer" class="tt-click-layer" title="Click to play / pause"></div>
  </div>
  <div class="tt-transport" role="toolbar" aria-label="Classic video controls">
    <button type="button" id="tt-play" class="tt-btn tt-play" title="Play / Pause">&#9654;</button>
    <input type="range" id="tt-seek" class="tt-seek" min="0" max="1000" value="0" aria-label="Seek" />
    <span id="tt-time" class="tt-time">0:00 / 0:00</span>
    <button type="button" id="tt-mute" class="tt-btn tt-mute" title="Mute">MUTE</button>
    <input type="range" id="tt-volume" class="tt-volume" min="0" max="100" value="80" aria-label="Volume" />
    ${quality}${cc}${wide}
    <button type="button" id="tt-fullscreen" class="tt-btn tt-full" title="Full screen">Full screen</button>
  </div>
</div>`;
}

/* Replace only the archived player slot with the classic HTML5 player. */
function replacePlayerSlot(html, player, era) {
  if (era.year === 2005) {
    const swf = /<div id="playerDiv">[\s\S]*?fo\.write\(\s*["']playerDiv["']\s*\);[\s\S]*?<\/script\s*>/i;
    if (swf.test(html)) return html.replace(swf, player);
  }
  const ids = ['playerDiv', 'watch-player-div', 'watch-player', 'movie_player'];
  for (const id of ids) {
    const opening = html.match(new RegExp(`<div\\b[^>]*\\bid=["']${id}["'][^>]*>`, 'i'));
    if (!opening) continue;
    const start = opening.index;
    let depth = 1;
    const tag = /<\/?div\b/gi;
    tag.lastIndex = start + opening[0].length;
    let match;
    let end = start + opening[0].length;
    while ((match = tag.exec(html))) {
      depth += match[0][1] === '/' ? -1 : 1;
      if (depth === 0) { end = tag.lastIndex; break; }
    }
    return html.slice(0, start) + player + html.slice(end);
  }
  return /\<\/body\s*>/i.test(html) ? html.replace(/<\/body\s*>/i, `${player}\n</body>`) : `${html}\n${player}`;
}

function injectRenderRuntime(html, payload, source, params) {
  const era = eraFor(params.year);
  const skin = skinFor(params.year);
  const bootstrap = `<script id="tt-piped-bootstrap">window.TT_PIPED=${escapeForScript({ ...payload, year: era.year, mode: params.mode, skin: skin.id })};</script>\n`
    + `<script src="/js/slots_${era.year}.js"></script>\n`
    + `<script src="/js/classic_player.js"></script>\n`;
  const withCss = html.replace('</head>', `<link rel="stylesheet" href="/assets/${era.year}/retro_player_${era.year}.css">\n</head>`);
  const withHtmlAttr = /<html\b([^>]*)>/i.test(withCss)
    ? withCss.replace(/<html\b([^>]*)>/i, `<html$1 data-tt-year="${era.year}" data-tt-mode="${params.mode}" data-tt-player-skin="${skin.id}">`)
    : `<html data-tt-year="${era.year}" data-tt-mode="${params.mode}" data-tt-player-skin="${skin.id}">${withCss}</html>`;
  const withBodyAttr = /<body([^>]*)>/i.test(withHtmlAttr)
    ? withHtmlAttr.replace(/<body([^>]*)>/i, `<body$1 data-tt-piped-source="${String(source).replace(/"/g, '&quot;')}" data-tt-year="${era.year}" data-tt-mode="${params.mode}">`)
    : withHtmlAttr.replace(/<\/html>/i, `<body data-tt-piped-source="${String(source).replace(/"/g, '&quot;')}" data-tt-year="${era.year}" data-tt-mode="${params.mode}"></body>\n</html>`);
  if (/<\/body\s*>/i.test(withBodyAttr)) return withBodyAttr.replace(/<\/body\s*>/i, `${bootstrap}</body>`);
  return `${withBodyAttr}\n${bootstrap}`;
}

async function renderHome(params) {
  const era = eraFor(params.year);
  const data = await getHome(params);
  let html = await fsp.readFile(path.join(TEMPLATES, `youtube_${era.layout}_raw.html`), 'latin1');
  html = neutralizeArchiveScripts(html, era.year);
  return injectRenderRuntime(html, { page: 'home', ...data }, data.source, params);
}

async function renderWatch(id, params) {
  const era = eraFor(params.year);
  const data = await getWatch(id, params);
  let html = await fsp.readFile(path.join(TEMPLATES, `watch_${era.layout}_raw.html`), 'latin1');
  const videoId = data.video.id || id || DEFAULT_ID;
  const player = playerMarkup(videoId, `/api/thumbnail?id=${encodeURIComponent(videoId)}&year=${era.year}`, era);
  html = replacePlayerSlot(html, player, era);
  html = neutralizeArchiveScripts(html, era.year);
  return injectRenderRuntime(html, { page: 'watch', ...data }, data.source, params);
}

async function staticFile(res, relative) {
  const cleaned = path.normalize(decodeURIComponent(relative)).replace(/^([/\\]|\.\.[/\\])+/, '');
  const file = path.join(PUBLIC, cleaned);
  if (!file.startsWith(PUBLIC)) return send(res, 403, 'Forbidden');
  try {
    const stats = await fsp.stat(file);
    if (!stats.isFile()) throw new Error('not a file');
    const body = await fsp.readFile(file);
    send(res, 200, body, { 'Content-Type': MIME[path.extname(file).toLowerCase()] || 'application/octet-stream' });
  } catch {
    send(res, 404, 'Not found', { 'Content-Type': 'text/plain; charset=utf-8' });
  }
}

async function proxyThumbnail(res, id, params) {
  const era = eraFor(params.year);
  try {
    const { url } = await getThumbnailUrl(id, params);
    const hit = thumbnailCache.get(url);
    if (hit) return send(res, 200, hit.body, { 'Content-Type': hit.type, 'Cache-Control': 'public, max-age=3600' });
    if (url.startsWith('/assets/')) {
      const local = path.join(PUBLIC, url.replace(/^\//, ''));
      if (fs.existsSync(local)) return staticFile(res, url.replace(/^\//, ''));
    }
    if (!/^https?:\/\//i.test(url)) throw new Error('archived thumbnail unavailable');
    const response = await fetch(url, {
      headers: { 'User-Agent': 'Mozilla/5.0 (compatible; TimetravelRetroThumb/1.0)' },
      signal: AbortSignal.timeout(6000),
    });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const body = Buffer.from(await response.arrayBuffer());
    const type = response.headers.get('content-type') || 'image/jpeg';
    if (!/^image\//.test(type)) throw new Error('not an image');
    thumbnailCache.set(url, { body, type });
    send(res, 200, body, { 'Content-Type': type, 'Cache-Control': 'public, max-age=3600' });
  } catch {
    await staticFile(res, `assets/${era.year}/thumb_placeholder.gif`);
  }
}

async function erasPayload() {
  if (eraCache.has('all')) return eraCache.get('all');
  const eras = await Promise.all(ERAS.map(async (era) => {
    const year = era.year;
    let manifest = { assets: [], pages: [], failures: [] };
    try {
      manifest = JSON.parse(await fsp.readFile(path.join(PUBLIC, 'assets', String(year), 'manifest.json'), 'utf8'));
    } catch { /* an era without a harvested manifest still reports its runtime */ }
    const files = await fsp.readdir(path.join(PUBLIC, 'assets', String(year))).catch(() => []);
    return {
      year,
      label: era.label,
      layout: era.layout,
      modes: MODES,
      playerSkin: era.skin,
      skinId: skinFor(year).id,
      player: era.player,
      assetCount: manifest.assets.length,
      fileCount: files.filter((name) => name !== 'manifest.json').length,
      harvestedAssets: manifest.assets.length,
      documentedFallbacks: (manifest.failures || []).length,
      templates: {
        home: `templates/youtube_${year}_raw.html`,
        watch: `templates/watch_${year}_raw.html`,
      },
      pages: (manifest.pages || []).map((page) => ({
        id: page.id,
        timestamp: page.timestamp,
        archiveUrl: page.archiveUrl,
        fetchMode: page.fetchMode,
        neighborYearFallback: Boolean(page.neighborYearFallback),
      })),
    };
  }));
  const payload = {
    ok: true,
    years: YEARS,
    modes: MODES,
    eras,
    playerSkins: PLAYER_SKINS,
    note: 'Six exact Wayback id_ layouts; 2010/2012 inherit the neighboring player skin.',
  };
  eraCache.set('all', payload);
  return payload;
}

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
    const pathname = url.pathname;
    const params = pageParams(url);
    if (pathname === '/' || pathname === '/index.html') {
      return send(res, 200, await renderHome(params), { 'Content-Type': MIME['.html'] });
    }
    if (pathname === '/watch') {
      return send(res, 200, await renderWatch(url.searchParams.get('v') || DEFAULT_ID, params), { 'Content-Type': MIME['.html'] });
    }
    if (pathname === '/api/feed') return sendJson(res, 200, await getHome(params));
    if (pathname === '/api/watch') return sendJson(res, 200, await getWatch(url.searchParams.get('v') || DEFAULT_ID, params));
    if (pathname === '/api/eras') return sendJson(res, 200, await erasPayload());
    if (pathname === '/api/health') return sendJson(res, 200, { ...health(), years: YEARS, modes: MODES });
    if (pathname === '/api/stream') {
      const { url: streamUrl } = await getStreamUrl(url.searchParams.get('id') || DEFAULT_ID, params);
      if (streamUrl.startsWith('/')) return staticFile(res, streamUrl.replace(/^\//, ''));
      res.writeHead(302, { Location: streamUrl, 'Cache-Control': 'no-store' });
      return res.end();
    }
    if (pathname === '/api/thumbnail') return proxyThumbnail(res, url.searchParams.get('id') || DEFAULT_ID, params);
    if (pathname.startsWith('/assets/') || pathname.startsWith('/js/')) return staticFile(res, pathname.replace(/^\//, ''));
    send(res, 404, 'Not found', { 'Content-Type': 'text/plain; charset=utf-8' });
  } catch (error) {
    console.error('[ERROR]', error);
    sendJson(res, 500, { error: String(error?.message || error) });
  }
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(`Retro YouTube multi-era server: http://127.0.0.1:${PORT}/`);
  console.log(`Eras: ${YEARS.join(', ')} (modes: ${MODES.join(', ')})`);
  console.log(`Watch page: http://127.0.0.1:${PORT}/watch?v=${DEFAULT_ID}&year=2007`);
});
