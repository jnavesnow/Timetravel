/* Generalized Wayback id_ harvester for every retro YouTube era.
 *
 * Run: node src/retro_youtube/scripts/harvest_eras.mjs [--years 2005,2006,...]
 *      node src/retro_youtube/scripts/harvest_eras.mjs --offline   (local cache only)
 *
 * For each era it selects an unmodified Wayback `id_` home and watch capture,
 * harvests every CSS/image the raw documents reference, converges duplicate
 * versions by majority SHA-256 across the capture's year and its neighbours,
 * writes only asset paths into the saved HTML (never tables/divs/classes/styles),
 * and records full provenance in public/assets/<year>/manifest.json.
 *
 * The exact 2005 harvest is preserved unless --force is passed.
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(fileURLToPath(new URL('..', import.meta.url)));
const PROJECT = path.resolve(ROOT, '../..');
const REFS = path.join(PROJECT, 'build/wayback_refs');
const TEMPLATES = path.join(ROOT, 'templates');
const PIPE = path.join(ROOT, 'content-pipe');

const DEFAULT_YEARS = [2005, 2006, 2007, 2008, 2009, 2011];
const WATCH_ID = 'jNQXAC9IVRw';
const UA = 'Mozilla/5.0 (compatible; TimetravelRetroHarvester/2.0)';
const FALLBACK_STILL = Buffer.from('/9j/4AAQSkZJRgABAgAAAQABAAD//gAQTGF2YzU4LjU0LjEwMAD/2wBDAAgKCgsKCw0NDQ0NDRAPEBAQEBAQEBAQEBASEhIVFRUSEhIQEBISFBQVFRcXFxUVFRUXFxkZGR4eHBwjIyQrKzP/xABLAAEBAAAAAAAAAAAAAAAAAAAABwEBAAAAAAAAAAAAAAAAAAAAABABAAAAAAAAAAAAAAAAAAAAABEBAAAAAAAAAAAAAAAAAAAAAP/AABEIAFoAeAMBIgACEQADEQD/2gAMAwEAAhEDEQA/AKuAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAD/2Q==', 'base64');
const EMPTY_CSS = Buffer.from('/* Wayback id_ snapshot unavailable; era markup preserved verbatim. */\n', 'utf8');

const argv = process.argv.slice(2);
const flag = (name) => argv.includes(name);
const value = (name, fallback) => {
  const index = argv.indexOf(name);
  return index >= 0 && argv[index + 1] ? argv[index + 1] : fallback;
};
const OFFLINE = flag('--offline');
const FORCE = flag('--force');
const SAMPLES = Math.max(1, Math.min(4, Number(value('--samples', '3'))));
const LIMIT = Math.max(1, Math.min(8, Number(value('--concurrency', '4'))));
const YEARS = value('--years', DEFAULT_YEARS.join(',')).split(',').map((n) => Number(n.trim())).filter(Boolean);

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const sha256 = (buffer) => crypto.createHash('sha256').update(buffer).digest('hex');

async function getBuffer(url, timeoutMs = 20000, retries = 1) {
  let lastError;
  for (let attempt = 0; attempt <= retries; attempt += 1) {
    try {
      const response = await fetch(url, {
        headers: { 'User-Agent': UA, Accept: '*/*' },
        signal: AbortSignal.timeout(Math.min(timeoutMs, 20000)),
        redirect: 'follow',
      });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      return Buffer.from(await response.arrayBuffer());
    } catch (error) {
      lastError = error;
      if (attempt < retries) await sleep(250 + attempt * 350);
    }
  }
  throw lastError;
}

async function mapLimit(items, limit, worker) {
  const results = new Array(items.length);
  let cursor = 0;
  const runners = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (cursor < items.length) {
      const index = cursor;
      cursor += 1;
      results[index] = await worker(items[index], index);
    }
  });
  await Promise.all(runners);
  return results;
}

function rawWaybackUrl(original, timestamp, modifier = 'id_') {
  return `https://web.archive.org/web/${timestamp}${modifier}/${original}`;
}

function absolute(value) {
  try { return new URL(value, 'http://www.youtube.com/').href; } catch { return value; }
}

function decode(value) {
  return String(value || '')
    .replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;/g, "'")
    .replace(/&#x27;/gi, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>');
}

function stripTags(value) {
  return decode(String(value || '').replace(/<[^>]*>/g, ' ')).replace(/\s+/g, ' ').trim();
}

/* ---------- raw capture selection (live id_ first, local id_ cache second) ---------- */

async function yearManifest(year) {
  try { return JSON.parse(await fs.readFile(path.join(REFS, String(year), 'manifest.json'), 'utf8')); }
  catch { return { snapshots: [] }; }
}

async function selectSnapshots(year) {
  const pagesDir = path.join(REFS, String(year), 'pages');
  const names = await fs.readdir(pagesDir).catch(() => []);
  const manifest = await yearManifest(year);
  const chosen = {};
  for (const kind of ['home', 'watch']) {
    const candidates = names.filter((name) => name.endsWith(`_${kind}.html`));
    const inYear = candidates.filter((name) => name.startsWith(String(year)));
    const pool = (inYear.length ? inYear : candidates).sort();
    if (!pool.length) throw new Error(`no cached ${kind} snapshot for ${year}`);
    const file = pool[0];
    const timestamp = file.slice(0, 14);
    const snapshot = (manifest.snapshots || []).find((item) => item.timestamp === timestamp && (item.id === kind || item.original?.includes(kind === 'watch' ? 'watch?' : 'youtube.com/')))
      || (manifest.snapshots || []).find((item) => item.timestamp === timestamp);
    const original = kind === 'home' ? 'http://www.youtube.com/' : `http://www.youtube.com/watch?v=${WATCH_ID}`;
    chosen[kind] = {
      id: kind,
      timestamp,
      original,
      archiveUrl: snapshot?.archiveUrl || rawWaybackUrl(original, timestamp),
      cacheFile: path.join(pagesDir, file),
    };
  }
  return chosen;
}

async function loadRawPage(snapshot, year) {
  const cached = await fs.readFile(snapshot.cacheFile, 'latin1');
  const usable = (buffer) => {
    const text = buffer.toString('latin1');
    return text.length > 1000 && /<html|<!doctype/i.test(text) && !/Wayback Machine has not archived/i.test(text);
  };
  if (!OFFLINE) {
    try {
      const buffer = await getBuffer(snapshot.archiveUrl, 30000);
      if (usable(buffer)) {
        return { html: buffer.toString('latin1'), fetchMode: 'live-id_', sha256: sha256(buffer), bytes: buffer.length };
      }
    } catch { /* fall through to the exact id_ bytes already stored in build/ */ }
  }
  return {
    html: cached,
    fetchMode: 'cached-id_',
    sha256: sha256(Buffer.from(cached, 'latin1')),
    bytes: Buffer.byteLength(cached, 'latin1'),
  };
}

/* ---------- asset discovery, majority convergence and local rewrite ---------- */

const ASSET_EXT = /\.(?:css|gif|jpe?g|png|ico|svg|webp)(\?|$)/i;
const SKIP_EXT = /\.(?:php|html?|asp|cgi)(?:\?|$)/i;

function isAssetUrl(value, fromCss = false) {
  if (!value || /^(?:javascript|data|mailto|#)/i.test(value)) return false;
  if (fromCss) return true;
  if (SKIP_EXT.test(value) && !/get_still\.php/i.test(value)) return false;
  return ASSET_EXT.test(value) || /get_still\.php|\/vi\/[A-Za-z0-9_-]+\/\d+\.jpg/i.test(value);
}

function htmlAssetUrls(html) {
  const found = [];
  for (const match of html.matchAll(/(?:\bsrc|\bhref|\bbackground|data-thumb)\s*=\s*"([^"]+)"/gi)) found.push(match[1]);
  for (const match of html.matchAll(/url\(\s*(['"]?)([^)'"]+)\1\s*\)/gi)) found.push(match[2]);
  return [...new Set(found)].filter((url) => isAssetUrl(url));
}

function cssAssetUrls(css) {
  const found = [];
  for (const match of css.matchAll(/url\(\s*(['"]?)([^)'"]+)\1\s*\)/gi)) found.push(match[2]);
  for (const match of css.matchAll(/@import\s+(?:url\(\s*)?(['"])([^'"]+)\1/gi)) found.push(match[2]);
  return [...new Set(found)].filter((url) => isAssetUrl(url, true));
}

async function cdxCandidates(original, year, pageTimestamp) {
  if (OFFLINE) return [pageTimestamp].filter(Boolean);
  const center = `${year}0701000000`;
  const ranges = [
    `from=${year}0101000000&to=${year}1231235959&limit=12`,
    `from=${Number(year) - 1}0101000000&to=${Number(year) + 1}1231235959&limit=12`,
  ];
  const found = new Set();
  for (const range of ranges) {
    const cdx = `https://web.archive.org/cdx/search/cdx?url=${encodeURIComponent(original)}&output=json&fl=timestamp,statuscode&filter=statuscode:200&collapse=digest&${range}`;
    try {
      const body = JSON.parse((await getBuffer(cdx, 20000)).toString('utf8'));
      for (const row of body.slice(1)) if (/^\d{14}$/.test(String(row?.[0] || ''))) found.add(String(row[0]));
    } catch { /* rate limits and missing captures: page timestamp still applies */ }
    if (found.size >= SAMPLES) break;
  }
  const ordered = [...found].sort((a, b) => Math.abs(Number(a) - Number(center)) - Math.abs(Number(b) - Number(center)));
  return [...new Set([pageTimestamp, ...ordered].filter(Boolean))].slice(0, SAMPLES + 1);
}

function looksValid(buffer, name) {
  const text = buffer.toString('latin1');
  if (buffer.length < 8) return false;
  if (/^\s*<(?:!doctype|html)/i.test(text) && !/\.js$/i.test(name)) return false;
  if (/\.gif$/i.test(name)) return text.startsWith('GIF87a') || text.startsWith('GIF89a');
  if (/\.png$/i.test(name)) return buffer.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
  if (/\.jpe?g$/i.test(name)) return buffer[0] === 0xff && buffer[1] === 0xd8;
  if (/\.ico$/i.test(name)) return buffer[0] === 0 && buffer[1] === 0;
  if (/\.css$/i.test(name)) return text.includes('{') && !text.includes('<html');
  return !/Wayback Machine/i.test(text.slice(0, 300));
}

function assetName(original, contentType) {
  let parsed;
  try { parsed = new URL(original); } catch { parsed = { pathname: original, search: '' }; }
  let base = decodeURIComponent(parsed.pathname.split('/').filter(Boolean).pop() || 'asset');
  if (base === 'get_still.php') {
    const id = new URL(original).searchParams.get('video_id') || crypto.randomBytes(3).toString('hex');
    base = `still_${id}.jpg`;
  }
  base = base.replace(/[^A-Za-z0-9_.-]/g, '_');
  if (!/\.[A-Za-z0-9]{2,4}$/.test(base)) {
    base += /png/i.test(contentType) ? '.png' : /gif/i.test(contentType) ? '.gif' : /css/i.test(contentType) ? '.css' : /jpe?g/i.test(contentType) ? '.jpg' : '.asset';
  }
  return base;
}

function contentTypeFor(original) {
  return /\.css(?:\?|$)/i.test(original) ? 'text/css'
    : /\.gif(?:\?|$)/i.test(original) ? 'image/gif'
      : /\.jpe?g(?:\?|$)/i.test(original) ? 'image/jpeg'
        : /\.png(?:\?|$)/i.test(original) ? 'image/png'
          : /\.ico(?:\?|$)/i.test(original) ? 'image/x-icon' : 'application/octet-stream';
}

async function localCssCandidate(original, year) {
  const base = assetName(original, 'text/css');
  const dir = path.join(REFS, String(year), 'css');
  const files = await fs.readdir(dir).catch(() => []);
  const match = files.filter((file) => file.endsWith(`_${base}`) || file.includes(`_${base.replace(/\.css$/, '')}_`)).sort();
  if (!match.length) return null;
  const buffer = await fs.readFile(path.join(dir, match[0]));
  const timestamp = match[0].slice(0, 14);
  return { buffer, timestamp, archiveUrl: rawWaybackUrl(original, timestamp), modifier: 'id_', provenance: 'local-wayback-id_-css-cache' };
}

async function writeAsset(dir, name, buffer, claims) {
  let candidate = name;
  let n = 2;
  while (claims.has(candidate)) {
    candidate = name.replace(/(\.[^.]+)?$/, `_${n++}$1`);
  }
  await fs.writeFile(path.join(dir, candidate), buffer);
  claims.set(candidate, sha256(buffer));
  return candidate;
}

async function harvestAsset(original, context) {
  const { year, page, pageTimestamp, dir, saved, manifest, failures, claims, fallbackStill } = context;
  const key = absolute(original);
  if (saved.has(key)) return saved.get(key);

  const timestamps = await cdxCandidates(key, year, pageTimestamp);
  const image = /\.(?:gif|jpe?g|png|ico|svg|webp)(?:\?|$)/i.test(key) || /get_still\.php|\/vi\//i.test(key);
  const versions = [];
  for (const timestamp of timestamps) {
    const variants = image
      ? [{ url: rawWaybackUrl(key, timestamp), modifier: 'id_' }, { url: rawWaybackUrl(key, timestamp, 'im_'), modifier: 'im_' }]
      : [{ url: rawWaybackUrl(key, timestamp), modifier: 'id_' }];
    for (const variant of variants) {
      try {
        const buffer = await getBuffer(variant.url, 25000);
        const candidateName = assetName(key, contentTypeFor(key));
        if (!looksValid(buffer, candidateName)) throw new Error('invalid archive payload');
        versions.push({ buffer, digest: sha256(buffer), timestamp, archiveUrl: variant.url, modifier: variant.modifier });
        break; // id_ worked; im_ is only a cross-reference for the same timestamp
      } catch { /* try the next capture / modifier */ }
    }
    if (versions.length >= SAMPLES) break;
  }

  // Majority SHA-256 wins; a single valid capture is still better than a fallback.
  const groups = new Map();
  for (const version of versions) {
    if (!groups.has(version.digest)) groups.set(version.digest, []);
    groups.get(version.digest).push(version);
  }
  const ranked = [...groups.entries()].sort((a, b) => b[1].length - a[1].length
    || Math.abs(Number(a[1][0].timestamp) - Number(year) * 100000000000)
       - Math.abs(Number(b[1][0].timestamp) - Number(year) * 100000000000));
  const winner = ranked[0]?.[1]?.[0];

  let entry;
  if (winner) {
    const name = await writeAsset(dir, assetName(key, contentTypeFor(key)), winner.buffer, claims);
    entry = {
      original: key,
      archiveUrl: winner.archiveUrl,
      timestamp: winner.timestamp,
      modifier: winner.modifier,
      file: `assets/${year}/${name}`,
      sha256: winner.digest,
      bytes: winner.buffer.length,
      sourcePage: page,
      status: 'fetched',
      provenance: winner.modifier === 'im_' ? 'wayback-im_' : 'wayback-id_',
      neighborYearFallback: winner.timestamp.slice(0, 4) !== String(year),
      crossReferenced: versions.length > 1,
      timestampsTried: timestamps,
      occurrenceCount: groups.get(winner.digest).length,
      hashDistribution: Object.fromEntries([...groups.entries()].map(([digest, list]) => [digest.slice(0, 12), list.length])),
    };
  } else {
    const cached = /\.css(?:\?|$)/i.test(key) ? await localCssCandidate(key, year) : null;
    const name = assetName(key, contentTypeFor(key));
    if (cached) {
      const savedName = await writeAsset(dir, name, cached.buffer, claims);
      entry = {
        original: key, archiveUrl: cached.archiveUrl, timestamp: cached.timestamp, modifier: cached.modifier,
        file: `assets/${year}/${savedName}`, sha256: sha256(cached.buffer), bytes: cached.buffer.length,
        sourcePage: page, status: 'cached', provenance: cached.provenance,
        neighborYearFallback: cached.timestamp.slice(0, 4) !== String(year),
        crossReferenced: false, timestampsTried: timestamps, occurrenceCount: 1,
        hashDistribution: { [sha256(cached.buffer).slice(0, 12)]: 1 },
      };
    } else if (image || !/\.css(?:\?|$)/i.test(key)) {
      const savedName = await writeAsset(dir, name, fallbackStill, claims);
      entry = {
        original: key, archiveUrl: rawWaybackUrl(key, pageTimestamp), timestamp: pageTimestamp, modifier: 'id_',
        file: `assets/${year}/${savedName}`, sha256: sha256(fallbackStill), bytes: fallbackStill.length,
        sourcePage: page, status: 'fallback-no-archive', provenance: 'neutral-period-still',
        neighborYearFallback: false, crossReferenced: false, timestampsTried: timestamps, occurrenceCount: 1,
        hashDistribution: { [sha256(fallbackStill).slice(0, 12)]: 1 },
        note: 'No valid id_/im_ snapshot; neutral period still keeps the era page image-complete.',
      };
    } else {
      const savedName = await writeAsset(dir, name, EMPTY_CSS, claims);
      entry = {
        original: key, archiveUrl: rawWaybackUrl(key, pageTimestamp), timestamp: pageTimestamp, modifier: 'id_',
        file: `assets/${year}/${savedName}`, sha256: sha256(EMPTY_CSS), bytes: EMPTY_CSS.length,
        sourcePage: page, status: 'fallback-no-archive', provenance: 'empty-era-stylesheet',
        neighborYearFallback: false, crossReferenced: false, timestampsTried: timestamps, occurrenceCount: 1,
        hashDistribution: { [sha256(EMPTY_CSS).slice(0, 12)]: 1 },
      };
    }
    failures.push({ original: key, page, error: 'no valid Wayback id_ capture', resolvedAs: entry.status });
  }
  manifest.assets.push(entry);
  saved.set(key, entry.file.split('/').pop());
  console.log(`  [${entry.status}] ${year} ${entry.file.split('/').pop()} — ${entry.provenance}${entry.neighborYearFallback ? ' (neighbor-year)' : ''}`);
  return saved.get(key);
}

function rewriteHtml(html, year, saved) {
  let rewritten = html;
  const urls = [...new Set([...html.matchAll(/(?:\bsrc|\bhref|\bbackground|data-thumb)\s*=\s*"([^"]+)"/gi)].map((m) => m[1]))];
  for (const url of urls) {
    const file = saved.get(absolute(url));
    if (file) rewritten = rewritten.split(`"${url}"`).join(`"/assets/${year}/${file}"`);
  }
  rewritten = rewritten.replace(/url\(\s*(['"]?)([^)'"]+)\1\s*\)/gi, (whole, quote, value) => {
    const file = saved.get(absolute(value));
    return file ? `url(${quote}/assets/${year}/${file}${quote})` : whole;
  });
  return rewritten;
}

function rewriteCss(css, year, saved) {
  return css.replace(/url\(\s*(['"]?)([^)'"]+)\1\s*\)/gi, (whole, quote, value) => {
    const file = saved.get(absolute(value));
    return file ? `url(${quote}/assets/${year}/${file}${quote})` : whole;
  }).replace(/@import\s+(['"])([^'"]+)\1/gi, (whole, quote, value) => {
    const file = saved.get(absolute(value));
    return file ? `@import ${quote}/assets/${year}/${file}${quote}` : whole;
  });
}

/* ---------- archival fallback data, parsed from the exact raw pages ---------- */

function parseYearSeed(year, homeHtml, watchHtml, pages, base) {
  const ids = [...new Set([...homeHtml.matchAll(/[?&]v=([A-Za-z0-9_-]{6,})/g)].map((m) => m[1]))];
  const featured = (ids.length ? ids.slice(0, 10) : base.home.featured.map((v) => v.id)).map((id, index) => {
    const source = base.home.featured[index % base.home.featured.length] || {};
    const match = homeHtml.match(new RegExp(`<a[^>]+href="[^"]*v=${id}"[^>]*>([\\s\\S]{0,400}?)</a>`, 'i'));
    return {
      ...source,
      id,
      title: stripTags(match?.[1]) || source.title || `Video ${id}`,
      thumbnail: `/assets/${year}/still_${id}.jpg`,
      index,
    };
  });
  const tags = [...new Set([...homeHtml.matchAll(/href="\/results\?search=([^"]+)"/gi)].map((m) => decodeURIComponent(m[1])))].slice(0, 52);
  const users = [...new Set([...homeHtml.matchAll(/href="\/profile\?user=([^"]+)"/gi)].map((m) => m[1]))].slice(0, 5);

  const title = stripTags(watchHtml.match(/<h1 id="video_title"[^>]*>([\s\S]*?)<\/h1>/i)?.[1]
    || watchHtml.match(/<h1[^>]*class="[^"]*(?:title|watch-title)[^"]*"[^>]*>([\s\S]*?)<\/h1>/i)?.[1]
    || '') || base.watch.title;
  const views = Number((watchHtml.match(/Views:\s*<span class="statVal">([\d,]+)/i)?.[1] || base.watch.views).toString().replace(/,/g, '')) || 0;
  const commentsCount = Number((watchHtml.match(/Comments:\s*<span class="statVal">([\d,]+)/i)?.[1] || base.watch.comments).toString().replace(/,/g, '')) || 0;
  const ratingCount = Number((watchHtml.match(/<div class="rating">([\d,]+) ratings/i)?.[1] || base.watch.ratingCount).toString().replace(/,/g, '')) || 0;
  const relatedIds = [...new Set([...watchHtml.matchAll(/[?&]v=([A-Za-z0-9_-]{6,})/g)].map((m) => m[1]))].filter((id) => id !== WATCH_ID);
  const related = (relatedIds.length ? relatedIds.slice(0, 20) : base.watch.related.map((v) => v.id)).map((id, index) => {
    const source = base.watch.related[index % base.watch.related.length] || {};
    return { ...source, id, thumbnail: `/assets/${year}/still_${id}.jpg`, index };
  });
  const commentBlocks = [...watchHtml.matchAll(/<div[^>]*class="[^"]*(?:commentEntry|watch-comment-entry|comment-text|comment-body)[^"]*"[^>]*>([\s\S]{0,1200}?)<\/div>/gi)].map((m) => stripTags(m[1])).filter((text) => text.length > 8);
  const commentsList = (commentBlocks.length ? commentBlocks.slice(0, 10) : base.watch.commentsList.map((c) => c.text)).map((text, index) => ({
    author: base.watch.commentsList[index % base.watch.commentsList.length]?.author || 'viewer',
    text,
    age: base.watch.commentsList[index % base.watch.commentsList.length]?.age || '',
  }));

  return {
    harvestedAt: new Date().toISOString(),
    year,
    home: {
      source: pages.home.archiveUrl,
      timestamp: pages.home.timestamp,
      fetchMode: pages.home.fetchMode,
      featured,
      recentTags: tags.length ? tags : base.home.recentTags,
      onlineUsers: users.length ? users : base.home.onlineUsers,
    },
    watch: {
      ...base.watch,
      source: pages.watch.archiveUrl,
      timestamp: pages.watch.timestamp,
      fetchMode: pages.watch.fetchMode,
      id: WATCH_ID,
      title,
      views,
      comments: commentsCount,
      ratingCount,
      related,
      commentsList,
    },
  };
}

/* ---------- per-year driver ---------- */

async function harvestYear(year) {
  const dir = path.join(ROOT, 'public/assets', String(year));
  const targetHome = path.join(TEMPLATES, `youtube_${year}_raw.html`);
  const targetWatch = path.join(TEMPLATES, `watch_${year}_raw.html`);
  const manifestPath = path.join(dir, 'manifest.json');
  const seedPath = path.join(PIPE, `seed_data_${year}.json`);

  if (!FORCE && year === 2005) {
    const exists = await Promise.all([fs.stat(targetHome).catch(() => null), fs.stat(targetWatch).catch(() => null), fs.stat(manifestPath).catch(() => null)]);
    if (exists.every(Boolean)) {
      console.log(`[PRESERVE] 2005 exact harvest retained (${JSON.parse(await fs.readFile(manifestPath, 'utf8')).assets.length} assets)`);
      return;
    }
  }
  console.log(`[YEAR ${year}] selecting Wayback id_ captures`);
  await fs.mkdir(dir, { recursive: true });
  await fs.mkdir(TEMPLATES, { recursive: true });
  await fs.mkdir(PIPE, { recursive: true });
  await fs.writeFile(path.join(dir, 'fallback_still.jpg'), FALLBACK_STILL).catch(() => {});

  const pages = await selectSnapshots(year);
  const raw = {};
  const pageProvenance = {};
  for (const kind of ['home', 'watch']) {
    const loaded = await loadRawPage(pages[kind], year);
    raw[kind] = loaded.html;
    pageProvenance[kind] = {
      id: kind,
      original: pages[kind].original,
      archiveUrl: pages[kind].archiveUrl,
      timestamp: pages[kind].timestamp,
      fetchMode: loaded.fetchMode,
      sha256: loaded.sha256,
      bytes: loaded.bytes,
      neighborYearFallback: pages[kind].timestamp.slice(0, 4) !== String(year),
      file: `templates/${kind === 'home' ? `youtube_${year}` : `watch_${year}`}_raw.html`,
    };
    console.log(`  [PAGE] ${kind} ${pages[kind].timestamp} ${loaded.fetchMode} (${loaded.bytes} bytes)`);
  }

  const manifest = {
    generatedAt: new Date().toISOString(),
    year,
    source: 'Wayback Machine id_ raw captures with neighbor-year CDX fallback',
    mode: OFFLINE ? 'offline-cache' : 'live-cdx+id_',
    pages: Object.values(pageProvenance),
    assets: [],
    failures: [],
  };
  const saved = new Map();
  const claims = new Map();
  const urls = [...new Set([...htmlAssetUrls(raw.home), ...htmlAssetUrls(raw.watch)])];
  console.log(`  [DISCOVER] ${urls.length} referenced CSS/image URLs`);
  await mapLimit(urls, LIMIT, (url) => harvestAsset(url, {
    year, page: 'home+watch', pageTimestamp: pages.home.timestamp, dir, saved, manifest,
    failures: manifest.failures, claims, fallbackStill: FALLBACK_STILL,
  }));

  // Follow url()/@import chains inside harvested CSS until no new asset appears.
  for (let pass = 0; pass < 2; pass += 1) {
    const cssFiles = manifest.assets.filter((entry) => /\.css$/i.test(entry.file));
    const nested = [];
    for (const entry of cssFiles) {
      const css = await fs.readFile(path.join(ROOT, 'public', entry.file), 'latin1');
      for (const url of cssAssetUrls(css)) if (!saved.has(absolute(url))) nested.push({ url, page: entry.sourcePage });
    }
    if (!nested.length) break;
    console.log(`  [CSS-NESTED] pass ${pass + 1}: ${nested.length} URLs`);
    await mapLimit(nested, LIMIT, ({ url, page }) => harvestAsset(url, {
      year, page, pageTimestamp: pages.home.timestamp, dir, saved, manifest,
      failures: manifest.failures, claims, fallbackStill: FALLBACK_STILL,
    }));
  }

  await fs.writeFile(targetHome, rewriteHtml(raw.home, year, saved), 'latin1');
  await fs.writeFile(targetWatch, rewriteHtml(raw.watch, year, saved), 'latin1');
  for (const entry of manifest.assets.filter((item) => /\.css$/i.test(item.file))) {
    const file = path.join(ROOT, 'public', entry.file);
    const css = await fs.readFile(file, 'latin1');
    await fs.writeFile(file, rewriteCss(css, year, saved), 'latin1');
  }

  const base = JSON.parse(await fs.readFile(path.join(PIPE, 'seed_data.json'), 'utf8'));
  const seed = parseYearSeed(year, raw.home, raw.watch, pageProvenance, base);
  await fs.writeFile(seedPath, `${JSON.stringify(seed, null, 2)}\n`);
  manifest.seed = { file: `content-pipe/seed_data_${year}.json`, featured: seed.home.featured.length, related: seed.watch.related.length };
  await fs.writeFile(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
  console.log(`[DONE ${year}] ${manifest.assets.length} assets, ${manifest.failures.length} documented fallbacks, ${seed.home.featured.length} featured, ${seed.watch.related.length} related`);
}

async function main() {
  for (const year of YEARS) await harvestYear(year);
  for (const year of YEARS) {
    if (year === 2005) continue;
    const manifest = JSON.parse(await fs.readFile(path.join(ROOT, 'public/assets', String(year), 'manifest.json'), 'utf8'));
    console.log(`[SUMMARY] ${year}: ${manifest.assets.length} assets, ${manifest.pages.filter((p) => p.neighborYearFallback).length} neighbor-year page fallback(s)`);
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
