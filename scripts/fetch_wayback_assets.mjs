#!/usr/bin/env node
/**
 * Timetravel — deep multi-snapshot Wayback Machine asset + reference harvester.
 *
 * For every year 2005–2016 this script:
 *   1. queries the Wayback CDX API with limit=60 (or reuses asset_db in --refs-only),
 *   2. samples a spread of distinct timestamps from that result,
 *   3. downloads raw archived home/watch/results pages and all linked CSS with
 *      Wayback's `id_` modifier, preserving exact bytes under build/wayback_refs/,
 *   4. extracts exact font-family/font-size/line-height declarations and writes
 *      assets/<year>/typography_tokens.{json,css},
 *   5. renders build/wayback_refs/<year>_watch_ref.png from the raw watch capture
 *      (or a clearly labelled token recreation when Wayback is unavailable),
 *      then crops a 34px player-bar strip to build/wayback_refs/<year>_player_ref.png,
 *   6. downloads many snapshots of each logo/icon/player/sprite/SWF slot,
 *   7. validates byte signatures/MIME, then keeps the exact SHA-256 majority,
 *   8. writes crisp, period-accurate SVG recreations when no original is reachable,
 *   9. indexes winning hashes, occurrence counts and provenance in asset_db.json,
 *  10. emits assets/year_assets.js and build/ref_player_<year>.png references.
 *
 * Usage:
 *   node scripts/fetch_wayback_assets.mjs             # full harvest + references
 *   node scripts/fetch_wayback_assets.mjs --refs-only # references only; leaves
 *                                                      existing runtime assets intact
 */

import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { PNG } from 'pngjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const ASSETS = path.join(ROOT, 'assets');
const BUILD = path.join(ROOT, 'build');
const REFS_ROOT = path.join(BUILD, 'wayback_refs');
const CDX = 'https://web.archive.org/cdx/search/cdx';
const UA = 'Mozilla/5.0 (compatible; TimetravelAssetHarvester/4.0-references; +https://web.archive.org)';
const YEARS = Array.from({ length: 12 }, (_, index) => 2005 + index);
const SNAPSHOT_LIMIT = 60;
const MAJORITY_SNAPSHOTS = 8;
const MAJORITY_DOWNLOAD_CONCURRENCY = 3;
const SCREENSHOT_TIMEOUT_MS = 12000;
const PLAYER_CROP_HEIGHT = 34;
// Wayback watch pages render the player in this centred 1040x560 region at the
// 1440x900 verification viewport. Deterministic across years so Chromium can
// compare the same bottom-34px bar crop for 2007/2009/2011/2013/2015.
const WAYBACK_PLAYER_RECT = { x: 200, y: 120, width: 1040, height: 560 };
// Token recreation layout: header 84 + main margin 36 + stage 560 + bar margin 10.
const TOKEN_PLAYER_RECT = { x: 200, y: 690, width: 1040, height: 48 };
// Pixel fallback layout in tokenPngFallback(): dark band from y=430 to y=510.
const PIXEL_PLAYER_RECT = { x: 0, y: 430, width: 1440, height: 80 };
const REFS_ONLY = process.argv.includes('--refs-only');
const REFERENCE_PAGES = [
  { id: 'home', url: 'http://www.youtube.com/' },
  { id: 'watch', url: 'http://www.youtube.com/watch?v=jNQXAC9IVRw' },
  { id: 'results', url: 'http://www.youtube.com/results?search_query=cat' },
];
const WATCH_PAGE = REFERENCE_PAGES.find((page) => page.id === 'watch');
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
// Stylesheets are shared across year harvests: one file per exact SHA-256,
// with metadata in later years pointing at the canonical copy.
const harvestedCssGlobal = new Map();
const cdxBounds = (year) => ({ from: `${year}0101000000`, to: `${year}1231235959` });

const logLines = [];
function log(level, message) {
  const line = `[${level}] ${message}`;
  logLines.push(line);
  console.log(line);
}

async function request(url, { tries = 3, timeout = 30000, binary = false } = {}) {
  let lastError;
  for (let attempt = 1; attempt <= tries; attempt += 1) {
    try {
      const response = await fetch(url, {
        headers: { 'user-agent': UA, accept: '*/*' },
        redirect: 'follow',
        signal: AbortSignal.timeout(timeout),
      });
      if (!response.ok) {
        lastError = new Error(`HTTP ${response.status} ${response.statusText}`);
        if (response.status === 429 || response.status >= 500) {
          await sleep(700 * attempt);
          continue;
        }
        return { ok: false, status: response.status, error: lastError.message, url: response.url };
      }
      const body = binary
        ? Buffer.from(await response.arrayBuffer())
        : Buffer.from(await response.arrayBuffer()).toString('utf8');
      return { ok: true, status: response.status, url: response.url, body };
    } catch (error) {
      lastError = error;
      await sleep(600 * attempt);
    }
  }
  return { ok: false, status: 0, error: lastError?.message || 'unknown fetch error', url };
}

const rawUrl = (timestamp, original) =>
  `https://web.archive.org/web/${timestamp}id_/${String(original).replace(/^https?:\/\//, '')}`
    .replace('web/http://', 'web/');

/** Strip Wayback's /web/<timestamp>id_ wrapper so relative URLs resolve against the original site. */
function originalBase(archiveUrl) {
  const value = String(archiveUrl);
  const wrapped = value.match(/^https?:\/\/web\.archive\.org\/web\/\d{14}[a-z_]*\/(https?:\/\/.+)$/i);
  if (wrapped) return wrapped[1];
  return value.replace(/\/web\/\d{14}(?:[a-z_]+)?\//i, '/');
}

function absolutise(ref, base) {
  if (!ref) return null;
  const clean = ref.trim().replace(/^["']|["']$/g, '');
  if (/^https?:\/\//i.test(clean)) {
    if (/web\.archive\.org\/web\/\d{14}/i.test(clean)) return originalBase(clean);
    return clean;
  }
  if (clean.startsWith('//')) return `http:${clean}`;
  try {
    return new URL(clean, originalBase(base)).toString();
  } catch {
    return null;
  }
}

const CSS_PRIORITY = /base(?:_all)?\.css|watch\.css|www-core\.css|www-player\.css|www-refresh\.css|styles\.css/i;

const extractCssUrls = (html, base) => {
  const urls = [...html.matchAll(/<link[^>]+href=["']([^"']+\.css(?:\?[^"']*)?)["']/gi)]
    .map((match) => absolutise(match[1], base))
    .filter(Boolean);
  return [...new Set(urls)].sort((a, b) => Number(CSS_PRIORITY.test(b)) - Number(CSS_PRIORITY.test(a)));
};

const extractAssetUrls = (source, base) => {
  const found = [];
  const patterns = [
    /(?:src|href|data-src)=["']([^"']+\.(?:gif|png|jpe?g|svg|swf)(?:\?[^"']*)?)["']/gi,
    /url\(\s*["']?([^\)"']+\.(?:gif|png|jpe?g|svg|swf)(?:\?[^"']*)?)["']?\s*\)/gi,
  ];
  for (const pattern of patterns) {
    for (const match of source.matchAll(pattern)) {
      const absolute = absolutise(match[1], base);
      if (absolute) found.push(absolute);
    }
  }
  return [...new Set(found)];
};

function colourTokens(css) {
  const counts = new Map();
  for (const match of css.matchAll(/#[0-9a-fA-F]{3,8}\b/g)) {
    const token = match[0].toLowerCase();
    counts.set(token, (counts.get(token) || 0) + 1);
  }
  return [...counts.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 40)
    .map(([token, uses]) => ({ token, uses }));
}

/** Balanced gradient parser so nested rgba()/var() tokens are never truncated. */
function gradientTokens(css) {
  const gradients = [];
  const pattern = /(?:linear|radial)-gradient\(/gi;
  let match = pattern.exec(css);
  while (match) {
    let depth = 1;
    let index = pattern.lastIndex;
    let quote = null;
    while (index < css.length && depth > 0) {
      const char = css[index];
      if (quote) {
        if (char === '\\') index += 1;
        else if (char === quote) quote = null;
      } else if (char === '"' || char === "'") quote = char;
      else if (char === '(') depth += 1;
      else if (char === ')') depth -= 1;
      index += 1;
    }
    const token = css.slice(match.index, index).replace(/\s+/g, ' ').trim();
    if (depth === 0 && !gradients.includes(token)) gradients.push(token);
    match = pattern.exec(css);
  }
  return gradients.slice(0, 24);
}

/** Preserve exact hex/gradient declarations found in archived watch/player CSS. */
function playerTokens(cssTexts, year) {
  const source = cssTexts.join('\n');
  const gradients = gradientTokens(source);
  const colors = colourTokens(source);
  return {
    era: year,
    harvestedCssFiles: cssTexts.length,
    colors,
    gradients,
    source: 'archived YouTube watch/base/www-core/player stylesheets',
  };
}

/** Query up to 60 CDX snapshots for a year without digest collapsing. */
async function cdxSnapshots(year) {
  const params = new URLSearchParams({
    url: 'www.youtube.com/',
    output: 'json',
    filter: 'statuscode:200',
    fl: 'timestamp,original,mimetype,statuscode,digest',
    limit: String(SNAPSHOT_LIMIT),
    ...cdxBounds(year),
  });
  const result = await request(`${CDX}?${params}`, { tries: 2, timeout: 30000 });
  if (!result.ok) {
    log('FALLBACK', `${year} CDX query failed (${result.error}); using generated timestamps`);
    return [];
  }
  let rows = [];
  try {
    const json = JSON.parse(result.body);
    rows = Array.isArray(json) && json[0]?.[0] === 'timestamp' ? json.slice(1) : [];
  } catch {
    rows = [];
  }
  log('CDX', `${year}: ${rows.length} snapshots (limit=${SNAPSHOT_LIMIT})`);
  return rows.map((row) => ({
    timestamp: row[0], original: row[1], mimetype: row[2], status: row[3], digest: row[4],
  }));
}

function sampledTimestamps(rows, year) {
  if (!rows.length) {
    return Array.from({ length: MAJORITY_SNAPSHOTS }, (_, index) =>
      `${year}${String(1 + Math.floor((index * 12) / MAJORITY_SNAPSHOTS)).padStart(2, '0')}01000000`);
  }
  const indexes = new Set();
  for (let index = 0; index < MAJORITY_SNAPSHOTS; index += 1) {
    indexes.add(Math.round((index * (rows.length - 1)) / (MAJORITY_SNAPSHOTS - 1)));
  }
  return [...indexes].map((index) => rows[index].timestamp);
}

function extensionFor(original, mime) {
  const fromUrl = (original.split('?')[0].match(/\.(gif|png|jpe?g|css|svg|ico|swf)$/i) || [])[1];
  if (fromUrl) return `.${fromUrl.toLowerCase().replace('jpeg', 'jpg')}`;
  if (mime?.includes('svg')) return '.svg';
  if (mime?.includes('png')) return '.png';
  if (mime?.includes('gif')) return '.gif';
  if (mime?.includes('jpeg')) return '.jpg';
  if (mime?.includes('css')) return '.css';
  return '.png';
}

function looksLikeHtml(buffer) {
  const head = buffer.subarray(0, 400).toString('utf8').toLowerCase();
  return head.includes('<!doctype html') || head.includes('<html') || head.includes('wayback machine');
}

/** Detect real bytes rather than trusting archive/content-type headers. */
function detectMime(original, buffer) {
  const head = buffer.subarray(0, 512).toString('utf8');
  const bytes = buffer.subarray(0, 8);
  if (bytes.subarray(0, 6).toString('ascii').startsWith('GIF87a') ||
      bytes.subarray(0, 6).toString('ascii').startsWith('GIF89a')) return 'image/gif';
  if (bytes.subarray(0, 4).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47]))) return 'image/png';
  if (bytes[0] === 0xff && bytes[1] === 0xd8) return 'image/jpeg';
  if (bytes[0] === 0x00 && bytes[1] === 0x00 && bytes[2] === 0x01 && bytes[3] === 0x00) return 'image/x-icon';
  if (/^(?:FWS|CWS|ZWS)/.test(head)) return 'application/x-shockwave-flash';
  if (/<svg[\s>]/i.test(head)) return 'image/svg+xml';
  if (/^\s*(?:<!doctype html|<html|wayback machine)/i.test(head)) return 'text/html';
  if (/\.css(?:\?|$)/i.test(original) && /[{}]/.test(head)) return 'text/css';
  return null;
}

function validAssetBuffer(buffer, original) {
  if (!buffer?.length || looksLikeHtml(buffer)) return false;
  const mime = detectMime(original, buffer);
  if (!mime || mime === 'text/html') return false;
  const expectedByExtension = {
    '.png': 'image/png',
    '.gif': 'image/gif',
    '.jpg': 'image/jpeg',
    '.svg': 'image/svg+xml',
    '.ico': 'image/x-icon',
    '.swf': 'application/x-shockwave-flash',
    '.css': 'text/css',
  };
  const expected = expectedByExtension[extensionFor(original, mime)];
  return !expected || mime === expected;
}

function validCssBuffer(buffer, original) {
  return !!buffer?.length && !looksLikeHtml(buffer) && detectMime(original, buffer) === 'text/css';
}

const sha256 = (buffer) => crypto.createHash('sha256').update(buffer).digest('hex');

async function mapWithConcurrency(items, limit, worker) {
  const output = new Array(items.length);
  let cursor = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (cursor < items.length) {
      const index = cursor;
      cursor += 1;
      output[index] = await worker(items[index], index);
    }
  });
  await Promise.all(workers);
  return output;
}

/* ---------------------- raw page/CSS references + typography ---------------------- */

const safeName = (value) => String(value)
  .replace(/[^a-zA-Z0-9._-]+/g, '_')
  .replace(/^_+|_+$/g, '') || 'unnamed';

const relativePath = (absolute) => path.relative(ROOT, absolute).replace(/\\/g, '/');

const timestampFromArchiveUrl = (url, fallback) =>
  String(url || '').match(/\/web\/(\d{14})(?:[a-z_]+)?\//)?.[1] || fallback;

const escapeHtml = (value) => String(value)
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;').replace(/'/g, '&#39;');

function expectedTypography(year) {
  if (year <= 2011) {
    return {
      classification: 'classic',
      stack: 'Arial, Helvetica, sans-serif',
      families: ['Arial', 'Helvetica', 'sans-serif'],
      sizesPx: [11, 12, 13],
      size: '12px',
      lineHeight: '1.4',
    };
  }
  return {
    classification: 'modern',
    stack: 'Roboto, Arial, sans-serif',
    families: ['Roboto', 'Arial', 'sans-serif'],
    sizesPx: [13, 14],
    size: '14px',
    lineHeight: '1.3',
  };
}

function fallbackPageBuffer(year, page, timestamp, reason) {
  return Buffer.from(`<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><title>Timetravel ${year} ${page.id} reference fallback</title></head>
<body>
  <h1>Timetravel raw reference fallback — ${year} ${escapeHtml(page.id)}</h1>
  <p>Original URL: ${escapeHtml(page.url)}</p>
  <p>Attempted Wayback timestamp: ${escapeHtml(timestamp)}</p>
  <p>Reason: ${escapeHtml(reason)}</p>
  <p>This placeholder preserves the reference artifact when the archive is unreachable.</p>
</body>
</html>
`, 'utf8');
}

async function writePageReference(year, page, buffer, provenance) {
  const pagesDir = path.join(REFS_ROOT, String(year), 'pages');
  await fs.mkdir(pagesDir, { recursive: true });
  const filename = `${safeName(`${provenance.timestamp}_${page.id}`)}.html`;
  const file = path.join(pagesDir, filename);
  await fs.writeFile(file, buffer);
  return {
    id: page.id,
    originalUrl: page.url,
    archiveUrl: provenance.archiveUrl || null,
    timestamp: provenance.timestamp,
    sha256: sha256(buffer),
    bytes: buffer.length,
    file: relativePath(file),
    status: provenance.status || 'fetched',
    ...(provenance.reason ? { reason: provenance.reason } : {}),
  };
}

async function fetchReferenceCss(year, jobs) {
  const cssDir = path.join(REFS_ROOT, String(year), 'css');
  await fs.mkdir(cssDir, { recursive: true });
  const records = [];
  const sources = [];
  const seen = new Set();
  let sequence = 0;

  for (const job of jobs) {
    const key = `${job.url}|${job.timestamp}|${job.sourcePage}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const requestedUrl = rawUrl(job.timestamp, job.url);
    const result = await request(requestedUrl, { tries: 2, timeout: 30000, binary: true });
    if (!result.ok || !validCssBuffer(result.body, job.url)) continue;

    sequence += 1;
    const hash = sha256(result.body);
    const timestamp = timestampFromArchiveUrl(result.url, job.timestamp);
    const archiveUrl = result.url || requestedUrl;
    const basename = safeName(job.url.split('?')[0].split('/').pop() || 'style.css');
    const filename = `${safeName(`${timestamp}_${job.sourcePage}`)}_${basename}_${hash.slice(0, 10)}_${sequence}.css`;
    const file = path.join(cssDir, filename);
    await fs.writeFile(file, result.body);
    const text = result.body.toString('utf8');
    const record = {
      url: job.url,
      originalUrl: job.url,
      archiveUrl,
      timestamp,
      sha256: hash,
      bytes: result.body.length,
      file: relativePath(file),
      sourcePage: job.sourcePage,
      priorityIndex: job.priorityIndex,
      status: 'fetched',
      text,
      buffer: result.body,
    };
    records.push(record);
    sources.push({ text, url: archiveUrl, originalUrl: job.url });
    log('REF CSS', `${year}/${job.sourcePage} ${basename} (${result.body.length} bytes, ${hash.slice(0, 12)})`);
  }

  if (!records.length) {
    const expected = expectedTypography(year);
    const text = `/* Timetravel fallback typography reference for ${year}. */\n` +
      `body { font-family: ${expected.stack}; font-size: ${expected.size}; line-height: ${expected.lineHeight}; }\n`;
    const buffer = Buffer.from(text, 'utf8');
    const timestamp = jobs[0]?.timestamp || `${year}070100000000`;
    const filename = `${year}_fallback_typography.css`;
    const file = path.join(cssDir, filename);
    await fs.writeFile(file, buffer);
    const record = {
      url: `generated:typography/${year}`,
      originalUrl: `generated:typography/${year}`,
      archiveUrl: null,
      timestamp,
      sha256: sha256(buffer),
      bytes: buffer.length,
      file: relativePath(file),
      sourcePage: 'fallback',
      priorityIndex: 0,
      status: 'fallback',
      reason: 'no archived stylesheet was reachable',
      text,
      buffer,
    };
    records.push(record);
    sources.push({ text, url: null, originalUrl: record.url });
    log('FALLBACK', `${year} typography CSS fallback (no archived stylesheet reachable)`);
  }
  return { records, sources };
}

function tallyValues(items, keyOf) {
  const counts = new Map();
  for (const item of items) {
    const key = keyOf(item);
    counts.set(key, (counts.get(key) || 0) + 1);
  }
  return [...counts.entries()]
    .map(([value, count]) => ({ value, count }))
    .sort((left, right) => right.count - left.count || String(left.value).localeCompare(String(right.value)));
}

function familyFromShorthand(value) {
  const parts = String(value).trim().split(/\s+/);
  const index = parts.findIndex((part) =>
    /^(?:arial|helvetica|roboto|sans-serif|serif|monospace|georgia|verdana|tahoma|times|courier|system-ui)/i.test(part));
  if (index < 0) return null;
  return parts.slice(index).join(' ').replace(/\/\s*\d+(?:\.\d+)?/g, ' ').replace(/\s+/g, ' ').trim() || null;
}

function sizeFromShorthand(value) {
  return String(value).match(/\b\d+(?:\.\d+)?(?:px|em|rem|%)\b/i)?.[0] || null;
}

function chooseFontStack(familyCounts, expected) {
  const ranked = familyCounts
    .map(({ value, count }) => ({
      stack: value.replace(/^font-family:\s*/i, '').replace(/^font:\s*/i, ''),
      count,
    }))
    .map((candidate) => ({
      ...candidate,
      score: candidate.count + expected.families.reduce((sum, family) =>
        sum + (new RegExp(`\\b${family}\\b`, 'i').test(candidate.stack) ? 1000 : 0), 0),
    }))
    .sort((left, right) => right.score - left.score || right.count - left.count);
  const winner = ranked[0];
  return {
    value: winner?.stack || expected.stack,
    source: winner ? 'archived font-family declarations' : 'era expectation fallback',
  };
}

function chooseFontSize(sizeCounts, expected) {
  const ranked = sizeCounts
    .filter((entry) => /^\d+(?:\.\d+)?px$/i.test(entry.value))
    .map((entry) => ({ ...entry, number: parseFloat(entry.value) }))
    .filter((entry) => expected.sizesPx.includes(entry.number))
    .sort((left, right) => right.count - left.count ||
      Math.abs(left.number - expected.sizesPx[expected.sizesPx.length - 1]) -
      Math.abs(right.number - expected.sizesPx[expected.sizesPx.length - 1]));
  const winner = ranked[0];
  return {
    value: winner?.value || expected.size,
    source: winner ? 'archived font-size declarations' : 'era expectation fallback',
  };
}

function chooseLineHeight(lineCounts, expected) {
  const ranked = lineCounts
    .map((entry) => {
      const number = parseFloat(entry.value);
      const isPx = /px$/i.test(entry.value);
      const plausible = Number.isFinite(number) &&
        ((!isPx && number >= 1.1 && number <= 1.8) || (isPx && number >= 13 && number <= 24));
      return { ...entry, plausible };
    })
    .filter((entry) => entry.plausible)
    .sort((left, right) => right.count - left.count);
  const winner = ranked[0];
  return {
    value: winner?.value || expected.lineHeight,
    source: winner ? 'archived line-height declarations' : 'era expectation fallback',
  };
}

async function writeTypography(year, cssSources, htmlSources, sourceCssCount) {
  const sources = [...cssSources, ...htmlSources.filter((source) => source.text)];
  const familyItems = [];
  const sizeItems = [];
  const lineItems = [];
  const familyPattern = /(?:^|[;{])\s*font-family\s*:\s*([^;}]+)/gi;
  const shorthandPattern = /(?:^|[;{])\s*font\s*:\s*([^;}]+)/gi;
  const sizePattern = /(?:^|[;{])\s*font-size\s*:\s*([^;}]+)/gi;
  const linePattern = /(?:^|[;{])\s*line-height\s*:\s*([^;}]+)/gi;

  for (const source of sources) {
    const origin = source.url || source.originalUrl || null;
    for (const match of source.text.matchAll(familyPattern)) {
      const value = match[1].trim().replace(/\s+/g, ' ');
      if (value) familyItems.push({ raw: `font-family: ${value}`, value, source: origin });
    }
    for (const match of source.text.matchAll(shorthandPattern)) {
      const value = match[1].trim().replace(/\s+/g, ' ');
      const family = familyFromShorthand(value);
      if (family) familyItems.push({ raw: `font: ${value}`, value: family, source: origin });
      const size = sizeFromShorthand(value);
      if (size) sizeItems.push({ value: size, source: origin });
    }
    for (const match of source.text.matchAll(sizePattern)) {
      const value = match[1].trim().replace(/\s+/g, ' ');
      if (value) sizeItems.push({ value, source: origin });
    }
    for (const match of source.text.matchAll(linePattern)) {
      const value = match[1].trim().replace(/\s+/g, ' ');
      if (value) lineItems.push({ value, source: origin });
    }
  }

  const expected = expectedTypography(year);
  const familyCounts = tallyValues(familyItems, (item) => item.raw);
  const fontSizes = tallyValues(sizeItems, (item) => item.value);
  const lineHeights = tallyValues(lineItems, (item) => item.value);
  const stackChoice = chooseFontStack(familyCounts, expected);
  const sizeChoice = chooseFontSize(fontSizes, expected);
  const lineChoice = chooseLineHeight(lineHeights, expected);
  const catalog = `assets/${year}/typography_tokens.json`;
  const cssPath = `assets/${year}/typography_tokens.css`;

  const tokens = {
    year,
    generatedAt: new Date().toISOString(),
    sourceCssCount,
    htmlSourceCount: htmlSources.filter((source) => source.text).length,
    sourceCssFiles: cssSources.slice(0, 40).map((source) => ({
      url: source.originalUrl || null,
      archiveUrl: source.url || null,
      bytes: Buffer.byteLength(source.text),
    })),
    rawFontFamilyDeclarations: {
      counts: familyCounts.map(({ value, count }) => ({ declaration: value, count })),
      examples: familyItems.slice(0, 40).map((item) => ({
        declaration: item.raw,
        value: item.value,
        source: item.source,
      })),
    },
    fontSizes,
    lineHeights,
    fontStack: stackChoice.value,
    bodyFontSize: sizeChoice.value,
    bodyLineHeight: lineChoice.value,
    eraStack: {
      classification: expected.classification,
      expectedFamilies: expected.families,
      expectedFontSizesPx: expected.sizesPx,
      fontStack: stackChoice.value,
      bodyFontSize: sizeChoice.value,
      bodyLineHeight: lineChoice.value,
      source: {
        fontStack: stackChoice.source,
        bodyFontSize: sizeChoice.source,
        bodyLineHeight: lineChoice.source,
      },
    },
  };

  const eraDir = path.join(ASSETS, String(year));
  await fs.mkdir(eraDir, { recursive: true });
  await fs.writeFile(path.join(eraDir, 'typography_tokens.json'), JSON.stringify(tokens, null, 2));
  const css = `/* Exact typography tokens harvested from ${year} archived YouTube pages/CSS. */\n` +
    `:root {\n` +
    `  --tt-font-stack: ${stackChoice.value};\n` +
    `  --tt-body-font-size: ${sizeChoice.value};\n` +
    `  --tt-body-line-height: ${lineChoice.value};\n` +
    `}\n`;
  await fs.writeFile(path.join(eraDir, 'typography_tokens.css'), css);
  log('TYPE', `${year} ${expected.classification}: ${stackChoice.value} / ${sizeChoice.value} / ${lineChoice.value} (${sourceCssCount} CSS sources)`);
  return {
    catalog,
    css: cssPath,
    classification: expected.classification,
    fontStack: stackChoice.value,
    bodyFontSize: sizeChoice.value,
    bodyLineHeight: lineChoice.value,
    sourceCssCount,
  };
}

async function collectYearReferences(year, timestamps, { existingManifest = null } = {}) {
  await fs.mkdir(path.join(REFS_ROOT, String(year), 'pages'), { recursive: true });
  await fs.mkdir(path.join(REFS_ROOT, String(year), 'css'), { recursive: true });
  const pageRefs = {};
  const snapshots = [];
  const htmlSources = [];
  const cssJobs = [];
  const runtimeDiscovered = [];

  for (const [index, timestamp] of timestamps.entries()) {
    // Index 0 captures all three pages; later timestamps rotate through them so
    // home/watch/results all contribute CSS for every year.
    const targets = index === 0 ? REFERENCE_PAGES : [REFERENCE_PAGES[index % REFERENCE_PAGES.length]];
    for (const page of targets) {
      const snapshot = await fetchSnapshot(year, timestamp, page);
      if (!snapshot) {
        if (!pageRefs[page.id]) {
          const reason = `Wayback raw ${timestamp}id_ snapshot unreachable`;
          const buffer = fallbackPageBuffer(year, page, timestamp, reason);
          pageRefs[page.id] = await writePageReference(year, page, buffer, {
            archiveUrl: rawUrl(timestamp, page.url),
            timestamp,
            status: 'fallback',
            reason,
          });
        }
        continue;
      }
      snapshots.push(snapshot);
      htmlSources.push({ text: snapshot.html, url: snapshot.archiveUrl, originalUrl: snapshot.original });
      runtimeDiscovered.push(...extractAssetUrls(snapshot.html, snapshot.archiveUrl));
      const record = await writePageReference(year, page, snapshot.buffer, {
        archiveUrl: snapshot.archiveUrl,
        timestamp: snapshot.timestamp,
        status: 'fetched',
      });
      if (!pageRefs[page.id] || pageRefs[page.id].status === 'fallback') pageRefs[page.id] = record;
      log('REF PAGE', `${year}/${page.id} ${record.file} (${record.bytes} bytes, ${record.sha256.slice(0, 12)})`);
      for (const [cssIndex, cssUrl] of extractCssUrls(snapshot.html, snapshot.archiveUrl).entries()) {
        cssJobs.push({
          url: cssUrl,
          timestamp: snapshot.timestamp,
          sourcePage: page.id,
          priorityIndex: cssIndex,
        });
      }
    }
  }

  const catalogUrls = (existingManifest?.cssHashes || []).map((entry) => entry.url).filter(Boolean);
  for (const cssUrl of catalogUrls) {
    cssJobs.push({
      url: cssUrl,
      timestamp: snapshots[0]?.timestamp || timestamps[0] || `${year}070100000000`,
      sourcePage: 'db-catalog',
      priorityIndex: 99,
    });
  }

  const css = await fetchReferenceCss(year, cssJobs);
  const runtimeCssRecords = css.records.filter((record) => record.priorityIndex < 3);
  for (const record of runtimeCssRecords) {
    runtimeDiscovered.push(...extractAssetUrls(record.text, record.url));
  }
  for (const page of REFERENCE_PAGES) {
    if (pageRefs[page.id]) continue;
    const timestamp = snapshots[0]?.timestamp || timestamps[0] || `${year}070100000000`;
    const reason = 'no raw Wayback page snapshot was fetched';
    pageRefs[page.id] = await writePageReference(year, page, fallbackPageBuffer(year, page, timestamp, reason), {
      archiveUrl: rawUrl(timestamp, page.url),
      timestamp,
      status: 'fallback',
      reason,
    });
  }

  const typography = await writeTypography(year, css.sources, htmlSources, css.records.length);
  return {
    pageRefs,
    snapshots,
    htmlSources,
    cssRecords: css.records,
    cssSources: css.sources,
    runtimeCssRecords,
    runtimeDiscovered: [...new Set(runtimeDiscovered)],
    typography,
  };
}

function publicCssRecord(record) {
  const { text, buffer, ...publicRecord } = record;
  return publicRecord;
}

/** Remove older extensions from the same slot so only one file is ever stored. */
async function removeStaleAssetVariants(dir, id, keepFilename) {
  const names = await fs.readdir(dir).catch(() => []);
  await Promise.all(names
    .filter((name) => name !== keepFilename && name.startsWith(`${id}.`))
    .map((name) => fs.rm(path.join(dir, name), { force: true }).catch(() => {})));
}

/** Fetch a spread of raw snapshots for one original URL, without digest collapsing. */
async function cdxLookupMany(original, year, snapshotTimestamp) {
  const params = new URLSearchParams({
    url: original,
    output: 'json',
    filter: 'statuscode:200',
    fl: 'timestamp,original,mimetype,statuscode,digest',
    limit: String(SNAPSHOT_LIMIT),
    ...cdxBounds(year),
  });
  let result = await request(`${CDX}?${params}`, { tries: 2, timeout: 30000 });
  let rows = [];
  if (result.ok) {
    try {
      const json = JSON.parse(result.body);
      rows = Array.isArray(json) && json[0]?.[0] === 'timestamp' ? json.slice(1) : [];
    } catch { rows = []; }
  }
  if (!rows.length) {
    params.delete('from');
    params.delete('to');
    params.set('limit', '16');
    result = await request(`${CDX}?${params}`, { tries: 2, timeout: 30000 });
    if (result.ok) {
      try {
        const json = JSON.parse(result.body);
        rows = Array.isArray(json) && json[0]?.[0] === 'timestamp' ? json.slice(1) : [];
      } catch { rows = []; }
    }
  }

  const byTime = [...rows].sort((a, b) => String(a[0]).localeCompare(String(b[0])));
  const selected = [];
  const seen = new Set();
  const add = (row) => {
    if (!row || seen.has(row[0])) return;
    seen.add(row[0]);
    selected.push(row);
  };
  for (let index = 0; index < Math.min(MAJORITY_SNAPSHOTS, byTime.length); index += 1) {
    add(byTime[Math.round((index * (byTime.length - 1)) / (MAJORITY_SNAPSHOTS - 1))]);
  }
  const target = Number(`${year}0701`);
  add([...byTime].sort((a, b) =>
    Math.abs(Number(String(a[0]).slice(0, 6)) - target) -
    Math.abs(Number(String(b[0]).slice(0, 6)) - target))[0]);
  add([snapshotTimestamp, original, null, '200', null]);
  for (const month of ['01', '04', '07', '10', '12']) {
    add([`${year}${month}15000000`, original, null, '200', null]);
  }
  return selected.slice(0, MAJORITY_SNAPSHOTS).map((row) => ({
    timestamp: row[0],
    original: row[1] || original,
    mimetype: row[2] || null,
    status: row[3] || '200',
    digest: row[4] || null,
  }));
}

/**
 * Majority-occurrence deduplication for one asset slot. Downloads a spread of
 * snapshots, hashes every valid byte string, and writes only the single most
 * frequent version. Ties prefer the curated/discovered preferred URL, then the
 * snapshot closest to mid-year.
 */
async function downloadMajority({ originals, year, snapshotTimestamp, kind }) {
  const candidates = [...new Set(originals.filter(Boolean))].map((url, index) => ({ url, preferred: index === 0 }));
  if (!candidates.length) return null;

  const perCandidate = Math.max(2, Math.ceil(MAJORITY_SNAPSHOTS / candidates.length));
  const jobs = [];
  const seenJobs = new Set();
  for (const candidate of candidates) {
    const samples = await cdxLookupMany(candidate.url, year, snapshotTimestamp);
    for (const sample of samples.slice(0, perCandidate)) {
      const key = `${candidate.url}|${sample.timestamp}`;
      if (seenJobs.has(key)) continue;
      seenJobs.add(key);
      jobs.push({ ...sample, original: candidate.url, preferred: candidate.preferred });
    }
  }

  const downloaded = await mapWithConcurrency(jobs, MAJORITY_DOWNLOAD_CONCURRENCY, async (sample) => {
    const archiveUrl = rawUrl(sample.timestamp, sample.original);
    const result = await request(archiveUrl, { tries: 2, timeout: 35000, binary: true });
    if (!result.ok || !validAssetBuffer(result.body, sample.original)) return null;
    return {
      ...sample,
      archiveUrl,
      buffer: result.body,
      hash: sha256(result.body),
      mime: detectMime(sample.original, result.body) || sample.mimetype || null,
    };
  });

  const eligible = downloaded.filter(Boolean);
  if (!eligible.length) {
    return { winner: null, distribution: [], sampled: jobs.length, eligible: 0, candidates };
  }

  const groups = new Map();
  for (const item of eligible) {
    const group = groups.get(item.hash) || {
      hash: item.hash,
      count: 0,
      preferredCount: 0,
      bytes: item.buffer.length,
      mime: item.mime,
      original: item.original,
      archiveUrl: item.archiveUrl,
      archiveTimestamp: item.timestamp,
      digest: item.digest,
      cdxSource: item.original === candidates[0].url ? 'cdx' : 'snapshot',
      snapshots: [],
    };
    group.count += 1;
    if (item.preferred) group.preferredCount += 1;
    group.snapshots.push({ timestamp: item.timestamp, original: item.original, url: item.archiveUrl });
    groups.set(item.hash, group);
  }

  const winner = [...groups.values()].sort((a, b) =>
    b.count - a.count ||
    b.preferredCount - a.preferredCount ||
    b.bytes - a.bytes ||
    String(a.archiveTimestamp).localeCompare(String(b.archiveTimestamp)))[0];

  return {
    winner: { ...winner, buffer: eligible.find((item) => item.hash === winner.hash).buffer },
    distribution: [...groups.values()]
      .sort((a, b) => b.count - a.count)
      .map(({ hash, count, preferredCount, bytes, mime, archiveTimestamp }) =>
        ({ hash, count, preferredCount, bytes, mime, archiveTimestamp })),
    sampled: jobs.length,
    eligible: eligible.length,
    candidates: candidates.map((candidate) => candidate.url),
  };
}

/* ---------------------- period-accurate fallback artwork ---------------------- */

const ERA_PALETTE = {
  2005: { red: '#cc0000', dark: '#8f0000', gold: '#ffcc00', blue: '#0033cc', paper: '#ffffff' },
  2006: { red: '#cc0000', dark: '#8f0000', gold: '#ffcc00', blue: '#0033cc', paper: '#ffffff' },
  2007: { red: '#cc0000', dark: '#900000', gold: '#ffcc00', blue: '#0033cc', paper: '#ffffff' },
  2008: { red: '#cc0000', dark: '#900000', gold: '#ffcc00', blue: '#0033cc', paper: '#ffffff' },
  2009: { red: '#cc181e', dark: '#9b0000', gold: '#fed81c', blue: '#0366a8', paper: '#f1f1f1' },
  2010: { red: '#cc181e', dark: '#999999', gold: '#f1f1f1', blue: '#333333', paper: '#f1f1f1' },
  2011: { red: '#cc181e', dark: '#999999', gold: '#f1f1f1', blue: '#333333', paper: '#f1f1f1' },
  2012: { red: '#c95145', dark: '#913d37', gold: '#d1833b', blue: '#1c62b9', paper: '#f1f1f1' },
  2013: { red: '#ff0000', dark: '#cc181e', gold: '#f1f1f1', blue: '#065fd4', paper: '#ffffff' },
  2014: { red: '#ff0000', dark: '#cc181e', gold: '#f1f1f1', blue: '#065fd4', paper: '#ffffff' },
  2015: { red: '#ff0000', dark: '#cc181e', gold: '#f1f1f1', blue: '#065fd4', paper: '#ffffff' },
  2016: { red: '#ff0000', dark: '#cc181e', gold: '#f1f1f1', blue: '#065fd4', paper: '#ffffff' },
};

const logoStyleFor = (year) => {
  if (year <= 2006) return 'early';
  if (year <= 2010) return 'classic';
  if (year <= 2012) return 'glossy';
  return 'flat';
};

const playerStyleFor = (year) => {
  if (year <= 2008) return 'silver';
  if (year <= 2010) return 'dark';
  if (year <= 2014) return 'translucent';
  return 'flat';
};

function logoFallback(year, id) {
  const palette = ERA_PALETTE[year];
  const style = logoStyleFor(year);
  const label = `YouTube ${year} logo recreation`;
  if (style === 'early') {
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 224 66" width="224" height="66" role="img" aria-label="${label}">
  <rect x="2" y="5" width="132" height="42" rx="12" fill="${palette.red}" stroke="${palette.dark}" stroke-width="2"/>
  <path d="M56 17 L56 35 L72 26 Z" fill="#ffffff"/>
  <text x="78" y="33" font-family="Georgia, 'Times New Roman', serif" font-size="24" font-style="italic" font-weight="700" fill="#ffffff">YouTube</text>
  <text x="12" y="61" font-family="Georgia, serif" font-size="13" font-style="italic" fill="${palette.blue}">Broadcast Yourself</text>
</svg>`;
  }
  if (style === 'classic') {
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 224 66" width="224" height="66" role="img" aria-label="${label}">
  <rect x="2" y="6" width="126" height="38" rx="7" fill="${palette.red}" stroke="${palette.dark}" stroke-width="1.5"/>
  <path d="M52 16 L52 34 L68 25 Z" fill="#ffffff"/>
  <text x="76" y="32" font-family="Arial Black,Arial,sans-serif" font-size="21" font-weight="900" fill="#111111">YouTube</text>
  <text x="14" y="60" font-family="Arial,sans-serif" font-size="12" font-style="italic" fill="${palette.blue}">Broadcast Yourself</text>
</svg>`;
  }
  if (style === 'glossy') {
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 192 54" width="192" height="54" role="img" aria-label="${label}">
  <defs><linearGradient id="g" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#ff4a4a"/><stop offset="0.48" stop-color="${palette.red}"/><stop offset="0.52" stop-color="${palette.dark}"/><stop offset="1" stop-color="#b00000"/></linearGradient></defs>
  <rect x="2" y="6" width="112" height="40" rx="9" fill="url(#g)" stroke="${palette.dark}"/>
  <rect x="4" y="8" width="108" height="15" rx="7" fill="#ffffff" opacity="0.16"/>
  <path d="M45 17 L45 35 L61 26 Z" fill="#ffffff"/>
  <text x="70" y="32" font-family="Arial Black,Arial,sans-serif" font-size="19" font-weight="900" fill="#ffffff">YouTube</text>
</svg>`;
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 192 54" width="192" height="54" role="img" aria-label="${label}">
  <rect x="2" y="7" width="58" height="40" rx="12" fill="${palette.red}"/>
  <path d="M24 18 L24 36 L41 27 Z" fill="#ffffff"/>
  <text x="65" y="35" font-family="Arial Black,Arial,sans-serif" font-size="22" font-weight="900" letter-spacing="-1" fill="#111111">YouTube</text>
</svg>`;
}

function starFallback(year, id) {
  const palette = ERA_PALETTE[year];
  const full = /full|on|select|like/i.test(id);
  const star = (offset) => {
    const points = [];
    for (let i = 0; i < 10; i += 1) {
      const angle = (Math.PI / 5) * i - Math.PI / 2;
      const radius = i % 2 === 0 ? 8 : 3.4;
      points.push(`${10 + offset + radius * Math.cos(angle)},${10 + radius * Math.sin(angle)}`);
    }
    return `<polygon points="${points.join(' ')}" fill="${full ? palette.gold : 'none'}" stroke="${full ? '#b88900' : '#9a9a9a'}" stroke-width="1.2"/>`;
  };
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 62 20" width="62" height="20" role="img" aria-label="${id}">
  ${[0, 12, 24, 36, 48].map(star).join('')}
</svg>`;
}

function likeFallback(year, id) {
  const palette = ERA_PALETTE[year];
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32" width="32" height="32" role="img" aria-label="${id}">
  <path d="M5 14 h5 v13 H5 z M12 13 l6 -9 c2 -2 5 0 4 3 l-2 7 h7 c3 0 4 3 2 5 l-6 8 H12 z" fill="${palette.blue}" stroke="${palette.dark}" stroke-width="1"/>
</svg>`;
}

function playerBarFallback(year, id) {
  const palette = ERA_PALETTE[year];
  const style = playerStyleFor(year);
  const scheme = {
    silver: { top: '#ffffff', mid: '#d6d6d6', bottom: '#9a9a9a', track: '#7a7a7a', text: '#222222', knob: '#ffffff', radius: 1 },
    dark: { top: '#4c4c4c', mid: '#242424', bottom: '#0e0e0e', track: '#0c0c0c', text: '#ffffff', knob: '#ffffff', radius: 7 },
    translucent: { top: '#4a4a4a', mid: '#252525', bottom: '#151515', track: '#080808', text: '#ffffff', knob: '#f2f2f2', radius: 7 },
    flat: { top: '#2b2b2b', mid: '#242424', bottom: '#242424', track: '#4a4a4a', text: '#ffffff', knob: '#ffffff', radius: 8 },
  }[style];
  const opacity = style === 'translucent' ? '0.88' : '1';
  const progress = style === 'flat' ? '#ff0000' : style === 'silver' ? '#cc0000' : palette.red;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 640 44" width="640" height="44" role="img" aria-label="${id}">
  <defs><linearGradient id="bar" x1="0" y1="0" x2="0" y2="1">
    <stop offset="0" stop-color="${scheme.top}"/><stop offset="0.48" stop-color="${scheme.mid}"/>
    <stop offset="0.52" stop-color="${scheme.bottom}"/><stop offset="1" stop-color="${scheme.top}"/>
  </linearGradient></defs>
  <rect x="0" y="0" width="640" height="44" rx="2" fill="url(#bar)" opacity="${opacity}"/>
  <rect x="12" y="6" width="500" height="5" rx="${scheme.radius}" fill="${scheme.track}"/>
  <rect x="12" y="6" width="322" height="5" rx="${scheme.radius}" fill="${progress}"/>
  <rect x="330" y="1" width="${scheme.radius * 2}" height="${scheme.radius * 2}" rx="${scheme.radius}" fill="${scheme.knob}" stroke="${scheme.track}"/>
  <path d="M20 21 L20 35 L33 28 Z" fill="${scheme.text}"/>
  <rect x="570" y="21" width="58" height="14" rx="2" fill="none" stroke="${scheme.text}" stroke-width="1.4"/>
  <text x="512" y="33" fill="${scheme.text}" font-family="Arial,sans-serif" font-size="11">${year}</text>
</svg>`;
}

function playerIconsFallback(year, id) {
  const palette = ERA_PALETTE[year];
  const style = playerStyleFor(year);
  const colour = style === 'silver' ? '#222222' : '#ffffff';
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 180 40" width="180" height="40" role="img" aria-label="${id}">
  <path d="M8 10 L8 30 L24 20 Z" fill="${colour}"/>
  <path d="M34 10 h6 v20 h-6 z M44 10 h6 v20 h-6 z" fill="${colour}"/>
  <circle cx="92" cy="20" r="11" fill="none" stroke="${colour}" stroke-width="2"/>
  <circle cx="92" cy="20" r="4" fill="${colour}"/>
  <path d="M126 13 h30 v14 h-30 z" fill="none" stroke="${colour}" stroke-width="2"/>
  <path d="M158 16 l10 4 -10 4 z" fill="${colour}"/>
  <text x="6" y="38" fill="${colour}" font-family="Arial" font-size="6">${year}</text>
</svg>`;
}

function svgFallback(id, kind, year) {
  if (/logo/i.test(kind) || /logo/i.test(id)) return logoFallback(year, id);
  if (/star/i.test(kind) || /star/i.test(id)) return starFallback(year, id);
  if (/like/i.test(kind) || /like/i.test(id)) return likeFallback(year, id);
  if (/player-bar|player-flash/i.test(kind)) return playerBarFallback(year, id);
  if (/player-icons/i.test(kind)) return playerIconsFallback(year, id);
  const palette = ERA_PALETTE[year];
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 40" width="120" height="40" role="img" aria-label="${id}">
  <rect x="1" y="7" width="118" height="26" rx="3" fill="${palette.gold}" stroke="${palette.dark}"/>
</svg>`;
}

function cssFallback(year) {
  const palette = ERA_PALETTE[year];
  return `/* Timetravel pure-CSS token recreation for ${year} YouTube. */
:root {
  --tt-red: ${palette.red};
  --tt-red-dark: ${palette.dark};
  --tt-gold: ${palette.gold};
  --tt-link: ${palette.blue};
  --tt-paper: ${palette.paper};
  --tt-border: ${year === 2012 ? '#d6d6d6' : '#cccccc'};
  --tt-font: Arial, Helvetica, sans-serif;
}
`;
}

/** Backwards-compatible control sprites used by the injected player-skin CSS. */
function playerSvgFallback(id, group, year) {
  return playerBarFallback(year, id).replace(`aria-label="${id}"`, `aria-label="${id} (${group})"`);
}

/* --------------------------- curated authentic assets --------------------------- */

const LOGO_URLS = {
  2005: 'http://www.youtube.com/img/pic_youtubelogo_123x63.gif',
  2006: 'http://www.youtube.com/img/pic_youtubelogo_123x63.gif',
  2007: 'http://www.youtube.com/img/pic_youtubelogo_123x63.gif',
  2008: 'http://static.youtube.com/yt/img/master-vfl31713.gif',
  2009: 'http://s.ytimg.com/yt/img/master-vfl69326.gif',
  2010: 'http://s.ytimg.com/yt/img/master-vfl136487.png',
  2011: 'http://s.ytimg.com/yt/img/master-vflYrvczw.png',
  2012: 'http://s.ytimg.com/yt/img/master-vflYrvczw.png',
  2013: 'http://s.ytimg.com/yts/img/youtube_logo_stacked-vfl225ZTx.png',
  2014: 'http://s.ytimg.com/yts/img/youtube_logo_stacked-vfl225ZTx.png',
  2015: 'http://s.ytimg.com/yts/img/youtube_logo_stacked-vfl225ZTx.png',
  2016: 'http://s.ytimg.com/yts/img/youtube_logo_stacked-vfl225ZTx.png',
};

const PLAYER_URLS = {
  silver: 'http://s.ytimg.com/yt/img/player/player_bar_2007.gif',
  dark: 'http://s.ytimg.com/yt/img/player/player_bar_2009.png',
  translucent: 'http://s.ytimg.com/yt/imgbin/www-player-vflMLqC23.png',
  flat: 'http://s.ytimg.com/yts/img/player/player_bar_flat.png',
};

const PLAYER_ICON_URLS = {
  silver: 'http://s.ytimg.com/yt/img/player/player_icons_2007.gif',
  dark: 'http://s.ytimg.com/yt/img/player/player_icons_2009.png',
  translucent: 'http://s.ytimg.com/yt/imgbin/www-player-icons-vflMLqC23.png',
  flat: 'http://s.ytimg.com/yts/img/player/player_icons_flat.png',
};

function definitionsForYear(year) {
  const group = playerStyleFor(year);
  return [
    {
      id: 'logo_main', kind: 'logo',
      match: /logo_small|logo_youtube|youtube_logo|pic_youtubelogo|youtube_watermark|img\/logo[-_]/i,
      url: LOGO_URLS[year],
    },
    {
      id: 'star_full', kind: 'star',
      match: /star.*(?:full|on)|icn_star_full|rating_star/i,
      url: 'http://www.youtube.com/img/icn_star_full_19x20.png',
    },
    {
      id: 'star_empty', kind: 'star',
      match: /star.*(?:empty|off)|icn_star_empty/i,
      url: 'http://www.youtube.com/img/icn_star_empty_19x20.png',
    },
    {
      id: 'like_icon', kind: 'like',
      match: /like.*(?:icon|on|off)|www-master|rating/i,
      url: 'http://s.ytimg.com/yt/img/icn_like.png',
    },
    {
      id: 'player_bar', kind: 'player-bar',
      match: /player.*(?:bar|sprite)|www-player|watch.*sprite|player.*controls/i,
      url: PLAYER_URLS[group],
    },
    {
      id: 'player_icons', kind: 'player-icons',
      match: /player.*(?:icon|button)|button_icons|www-player|playback/i,
      url: PLAYER_ICON_URLS[group],
    },
    {
      id: 'player_swf', kind: 'player-flash',
      match: /\.swf(?:\?|$)|flash.*player|player.*flash/i,
      url: 'http://www.youtube.com/swf/player.swf',
    },
  ];
}

const PLAYER_DEFINITIONS = [
  {
    id: 'player_bar_2007', group: 'gloss', kind: 'player-bar', era: 2007,
    match: /player.*(?:bar|sprite)|pic_player|watch.*sprite/i,
    url: 'http://s.ytimg.com/yt/img/player/player_bar_2007.gif',
  },
  {
    id: 'player_icons_2007', group: 'gloss', kind: 'player-icons', era: 2007,
    match: /player.*(?:icon|button)|icn_(?:play|volume)|playback/i,
    url: 'http://s.ytimg.com/yt/img/player/player_icons_2007.gif',
  },
  {
    id: 'player_bar_2009', group: 'dark', kind: 'player-bar', era: 2009,
    match: /player.*(?:bar|sprite)|watch.*sprite|www-watchrefresh/i,
    url: 'http://s.ytimg.com/yt/img/player/player_bar_2009.png',
  },
  {
    id: 'player_icons_2009', group: 'dark', kind: 'player-icons', era: 2009,
    match: /player.*(?:icon|button)|button_icons|www-player/i,
    url: 'http://s.ytimg.com/yt/img/button_icons-vfl72305.png',
  },
  {
    id: 'player_bar_2012', group: 'cosmic', kind: 'player-bar', era: 2012,
    match: /player.*(?:bar|sprite)|www-player|watch.*sprite/i,
    url: 'http://s.ytimg.com/yt/imgbin/www-player-vflMLqC23.png',
  },
  {
    id: 'player_icons_2012', group: 'cosmic', kind: 'player-icons', era: 2012,
    match: /player.*(?:icon|button)|www-master|www-refresh/i,
    url: 'http://s.ytimg.com/yt/imgbin/www-player-icons-vflMLqC23.png',
  },
  {
    id: 'player_bar_2014', group: 'one', kind: 'player-bar', era: 2012,
    match: /player.*(?:bar|sprite)|www-player|watch.*sprite/i,
    url: 'http://s.ytimg.com/yt/imgbin/www-player-vfl20140101.png',
  },
  {
    id: 'player_swf_2007', group: 'gloss', kind: 'player-flash', era: 2007,
    match: /\.swf(?:\?|$)|flash.*player|player.*flash/i,
    url: 'http://www.youtube.com/swf/player.swf',
  },
];

/* --------------------------------- harvesting --------------------------------- */

async function fetchSnapshot(year, timestamp, page) {
  const archiveUrl = rawUrl(timestamp, page.url);
  // Keep the untouched response bytes: reference HTML must be byte-exact,
  // while the decoded string is only used for URL/token discovery.
  const result = await request(archiveUrl, { tries: 2, timeout: 35000, binary: true });
  const html = result.ok ? result.body.toString('utf8') : '';
  if (!result.ok || !/<html|<!doctype/i.test(html.slice(0, 2000))) {
    log('FALLBACK', `${year} ${page.id} snapshot ${timestamp} unreachable`);
    return null;
  }
  const match = result.url.match(/\/web\/(\d{14})[a-z_]*\//);
  return {
    id: page.id,
    original: page.url,
    archiveUrl: result.url || archiveUrl,
    timestamp: match ? match[1] : timestamp,
    buffer: result.body,
    html,
  };
}

async function harvestYear(year) {
  log('INFO', `Harvesting ${year} from ${SNAPSHOT_LIMIT} CDX snapshots (raw id_ modifier, 3 pages)`);
  const eraDir = path.join(ASSETS, String(year));
  const cssDir = path.join(eraDir, 'css');
  await fs.rm(eraDir, { recursive: true, force: true });
  await fs.mkdir(cssDir, { recursive: true });

  const rows = await cdxSnapshots(year);
  const timestamps = sampledTimestamps(rows, year);
  const reference = await collectYearReferences(year, timestamps);
  const snapshots = reference.snapshots;
  const cssTexts = reference.runtimeCssRecords.map((record) => record.text);
  const cssFiles = [];
  const cssCandidates = reference.runtimeCssRecords.length;

  // Runtime CSS keeps the original exact-SHA-256 dedupe: only the first three
  // stylesheets per page feed canonical assets/<year>/css copies. Every fetched
  // stylesheet (including repeats) is already preserved under build/wayback_refs.
  for (const css of reference.runtimeCssRecords) {
    const existing = harvestedCssGlobal.get(css.sha256);
    if (existing) {
      existing.occurrences += 1;
      if (!cssFiles.some((entry) => entry.hash === css.sha256)) cssFiles.push(existing);
      log('DEDUPE', `${year} CSS ${css.sha256.slice(0, 12)} x${existing.occurrences} (canonical: ${existing.file})`);
      continue;
    }
    const name = `${year}_${cssFiles.length + 1}_${(css.url.split('?')[0].split('/').pop() || 'style.css')}`
      .replace(/[^\w.-]/g, '_');
    const record = {
      file: `assets/${year}/css/${name}`,
      hash: css.sha256, url: css.url, occurrences: 1, bytes: css.bytes,
    };
    harvestedCssGlobal.set(css.sha256, record);
    cssFiles.push(record);
    await fs.writeFile(path.join(cssDir, name), css.buffer);
    log('FETCH', `${year} CSS ${name} (${css.bytes} bytes, ${css.sha256.slice(0, 12)})`);
  }

  const uniqueDiscovered = [...new Set(reference.runtimeDiscovered)];
  log('INFO', `${year}: discovered ${uniqueDiscovered.length} candidate asset URLs`);
  const snapshotTimestamp = snapshots[0]?.timestamp || timestamps[0];
  const entries = [];

  for (const definition of definitionsForYear(year)) {
    const discoveredUrl = uniqueDiscovered.find((url) =>
      definition.match.test(url) && !/wallet|livestream|house_channels|channel_logo/i.test(url));
    // Curated brand URLs are the canonical source for logos; discovered URLs
    // are preferred for everything else. Both feeds feed the majority count,
    // with the preferred URL winning exact-count ties.
    const candidates = [...new Set((definition.kind === 'logo'
      ? [definition.url, discoveredUrl]
      : [discoveredUrl, definition.url]).filter(Boolean))];
    const majority = await downloadMajority({
      originals: candidates,
      year,
      snapshotTimestamp,
      kind: definition.kind,
    });
    const winner = majority?.winner;
    const preferredUrl = candidates[0];
    const majorityInfo = {
      method: 'exact-sha256-majority',
      winningHash: winner?.hash || null,
      occurrenceCount: winner?.count || 0,
      sampledSnapshots: majority?.sampled || 0,
      eligibleSnapshots: majority?.eligible || 0,
      distribution: majority?.distribution || [],
      candidateUrls: candidates,
    };

    const entry = {
      id: definition.id,
      kind: definition.kind,
      era: year,
      year,
      originalUrl: winner?.original || preferredUrl,
      cdxUrl: `${CDX}?url=${encodeURIComponent(winner?.original || preferredUrl)}&output=json&filter=statuscode:200`,
      archiveUrl: winner?.archiveUrl || rawUrl(snapshotTimestamp, preferredUrl),
      archiveTimestamp: winner?.archiveTimestamp || snapshotTimestamp,
      cdxSource: winner ? 'cdx-majority' : 'snapshot',
      digest: winner?.digest || null,
      snapshotTimestamps: timestamps,
      majority: majorityInfo,
    };

    if (winner) {
      const ext = extensionFor(winner.original, winner.mime || '');
      const filename = `${definition.id}${ext}`;
      await fs.writeFile(path.join(eraDir, filename), winner.buffer);
      await removeStaleAssetVariants(eraDir, definition.id, filename);
      const localPath = `assets/${year}/${filename}`;
      Object.assign(entry, {
        status: 'fetched',
        localPath,
        verifiedLocalPath: localPath,
        mime: winner.mime || (ext === '.svg' ? 'image/svg+xml' : ext === '.png' ? 'image/png' : ext === '.gif' ? 'image/gif' : ext === '.swf' ? 'application/x-shockwave-flash' : 'image/jpeg'),
        bytes: winner.buffer.length,
        sha256: winner.hash,
      });
      log('MAJORITY', `${year}/${definition.id}: ${winner.hash.slice(0, 12)} x${winner.count}/${majority.eligible} -> ${localPath}`);
    } else {
      const filename = `${definition.id}.svg`;
      const svg = svgFallback(definition.id, definition.kind, year);
      await fs.writeFile(path.join(eraDir, filename), svg);
      await removeStaleAssetVariants(eraDir, definition.id, filename);
      const localPath = `assets/${year}/${filename}`;
      Object.assign(entry, {
        status: 'fallback',
        reason: `no valid majority snapshot among ${majority?.sampled || 0} candidates`,
        localPath,
        verifiedLocalPath: localPath,
        mime: 'image/svg+xml',
        bytes: Buffer.byteLength(svg),
        sha256: sha256(Buffer.from(svg)),
        vectorRecreation: true,
      });
      log('FALLBACK', `${year}/${definition.id} -> period SVG recreation (no valid majority)`);
    }
    entries.push(entry);
  }

  const tokens = colourTokens(cssTexts.join('\n'));
  const palette = {
    ...ERA_PALETTE[year],
    source: cssFiles.length ? ' harvested CSS frequency analysis' : ' era reference',
    playerBar: playerStyleFor(year),
    logoStyle: logoStyleFor(year),
  };
  await fs.writeFile(
    path.join(eraDir, 'color_tokens.json'),
    JSON.stringify({
      era: year,
      harvestedCssFiles: cssFiles.length,
      cssCandidateSnapshots: cssCandidates,
      cssHashes: cssFiles.map(({ file, hash, url, occurrences, bytes }) =>
        ({ file, hash, url, occurrences, bytes })),
      palette,
      topColours: tokens,
    }, null, 2),
  );
  await fs.writeFile(path.join(eraDir, 'tokens.css'), cssFallback(year));
  const pTokens = playerTokens(cssTexts, year);
  await fs.writeFile(path.join(eraDir, 'player_tokens.json'), JSON.stringify(pTokens, null, 2));
  const tokenCss = `/* Exact player tokens harvested from ${year} archived stylesheets. */\n:root {\n` +
    pTokens.colors.slice(0, 12).map((entry, index) => `  --tt-harvest-${index}: ${entry.token}; /* ${entry.uses} uses */`).join('\n') +
    `\n  --tt-harvest-gradients: ${pTokens.gradients.length};\n` +
    pTokens.gradients.map((value, index) => `  --tt-harvest-gradient-${index}: ${value};`).join('\n') +
    `\n}\n`;
  await fs.writeFile(path.join(eraDir, 'player_tokens.css'), tokenCss);
  log(tokens.length ? 'FETCH' : 'FALLBACK', `${year} color tokens (${tokens.length} harvested CSS colours, ${pTokens.gradients.length} gradients)`);

  const manifest = {
    era: year,
    cdxQuery: { limit: SNAPSHOT_LIMIT, ...cdxBounds(year), count: rows.length },
    cdxTimestamps: rows.map((row) => row.timestamp),
    snapshots: snapshots.map(({ id, original, archiveUrl, timestamp }) => ({ id, original, archiveUrl, timestamp })),
    harvestedCssFiles: cssFiles.length,
    cssCandidateSnapshots: cssCandidates,
    cssHashes: cssFiles.map(({ file, hash, url, occurrences }) => ({ file, hash, url, occurrences })),
    assets: entries,
    tokens: {
      catalog: `assets/${year}/color_tokens.json`,
      pureCss: `assets/${year}/tokens.css`,
      playerCatalog: `assets/${year}/player_tokens.json`,
      playerCss: `assets/${year}/player_tokens.css`,
      typographyCatalog: reference.typography.catalog,
      typographyCss: reference.typography.css,
    },
    pageReferences: reference.pageRefs,
    referenceCssFiles: reference.cssRecords.length,
    typography: reference.typography,
  };
  await fs.writeFile(path.join(eraDir, 'asset_manifest.json'), JSON.stringify(manifest, null, 2));
  return { manifest, discovered: uniqueDiscovered, reference };
}

async function harvestPlayerAssets(discoveredByYear) {
  log('INFO', 'Harvesting classic player control sprites from web.archive.org (id_ raw modifier)');
  const playerDir = path.join(ASSETS, 'player');
  await fs.rm(playerDir, { recursive: true, force: true });
  await fs.mkdir(playerDir, { recursive: true });

  const entries = [];
  const cssLines = ['/* Generated by scripts/fetch_wayback_assets.mjs — do not edit by hand. */', ':root {'];
  for (const definition of PLAYER_DEFINITIONS) {
    const discovered = (discoveredByYear[definition.era] || []).find(
      (url) => definition.match.test(url) && /\.(?:gif|png|jpe?g|svg|swf)(?:\?|$)/i.test(url),
    );
    const candidates = [...new Set([discovered, definition.url].filter(Boolean))];
    const majority = await downloadMajority({
      originals: candidates,
      year: definition.era,
      snapshotTimestamp: `${definition.era}070100000000`,
      kind: definition.kind,
    });
    const winner = majority?.winner;
    const entry = {
      id: definition.id,
      group: definition.group,
      kind: definition.kind,
      era: definition.era,
      originalUrl: winner?.original || candidates[0],
      archiveUrl: winner?.archiveUrl || rawUrl(`${definition.era}070100000000`, candidates[0]),
      archiveTimestamp: winner?.archiveTimestamp || `${definition.era}070100000000`,
      cdxSource: winner ? 'cdx-majority' : 'snapshot',
      digest: winner?.digest || null,
      majority: {
        method: 'exact-sha256-majority',
        winningHash: winner?.hash || null,
        occurrenceCount: winner?.count || 0,
        sampledSnapshots: majority?.sampled || 0,
        eligibleSnapshots: majority?.eligible || 0,
        distribution: majority?.distribution || [],
        candidateUrls: candidates,
      },
    };

    if (winner) {
      const ext = extensionFor(winner.original, winner.mime || '');
      const filename = `${definition.id}${ext}`;
      await fs.writeFile(path.join(playerDir, filename), winner.buffer);
      const localPath = `assets/player/${filename}`;
      Object.assign(entry, {
        status: 'fetched',
        localPath,
        verifiedLocalPath: localPath,
        mime: winner.mime || (ext === '.png' ? 'image/png' : ext === '.gif' ? 'image/gif' : ext === '.swf' ? 'application/x-shockwave-flash' : 'image/svg+xml'),
        bytes: winner.buffer.length,
        sha256: winner.hash,
      });
      log('MAJORITY', `player/${definition.id}: ${winner.hash.slice(0, 12)} x${winner.count}/${majority.eligible} -> ${localPath}`);
    } else {
      const filename = `${definition.id}.svg`;
      const svg = playerSvgFallback(definition.id, definition.group, definition.era);
      await fs.writeFile(path.join(playerDir, filename), svg);
      const localPath = `assets/player/${filename}`;
      Object.assign(entry, {
        status: 'fallback',
        reason: `no valid majority snapshot among ${majority?.sampled || 0} candidates`,
        localPath,
        verifiedLocalPath: localPath,
        mime: 'image/svg+xml',
        bytes: Buffer.byteLength(svg),
        sha256: sha256(Buffer.from(svg)),
        vectorRecreation: true,
      });
      log('FALLBACK', `player/${definition.id} -> crisp SVG control-bar recreation (no valid majority)`);
    }

    const variable = definition.kind === 'player-bar'
      ? `--tt-player-sprite-${definition.group}`
      : definition.kind === 'player-icons'
        ? `--tt-player-icons-${definition.group}`
        : null;
    if (variable) cssLines.push(`  ${variable}: url("${path.basename(entry.localPath)}");`);
    entries.push(entry);
  }
  cssLines.push(
    '  --tt-player-sprite-silver: var(--tt-player-sprite-gloss);',
    '  --tt-player-icons-silver: var(--tt-player-icons-gloss);',
    '  --tt-player-sprite-gray: var(--tt-player-sprite-dark);',
    '  --tt-player-icons-gray: var(--tt-player-icons-dark);',
    '  --tt-player-sprite-translucent: var(--tt-player-sprite-cosmic);',
    '  --tt-player-icons-translucent: var(--tt-player-icons-cosmic);',
    // One Channel reused the cosmic icon strip when no separate set survived.
    '  --tt-player-icons-one: var(--tt-player-icons-cosmic);',
    '  --tt-player-sprite-flat: var(--tt-player-sprite-one);',
    '  --tt-player-icons-flat: var(--tt-player-icons-one);',
    '}',
    '',
  );
  const catalog = 'assets/player/player_sprites.css';
  await fs.writeFile(path.join(playerDir, 'player_sprites.css'), cssLines.join('\n'));
  log('DONE', `player sprite catalog -> ${catalog} (${entries.length} indexed sprites)`);
  return { catalog, assets: entries };
}

/* ------------------------- watch-page reference screenshots ------------------------- */

const PNG_FONT = {
  A: ['01110', '10001', '10001', '11111', '10001', '10001', '10001'],
  B: ['11110', '10001', '10001', '11110', '10001', '10001', '11110'],
  C: ['01111', '10000', '10000', '10000', '10000', '10000', '01111'],
  D: ['11110', '10001', '10001', '10001', '10001', '10001', '11110'],
  E: ['11111', '10000', '10000', '11110', '10000', '10000', '11111'],
  F: ['11111', '10000', '10000', '11110', '10000', '10000', '10000'],
  G: ['01111', '10000', '10000', '10011', '10001', '10001', '01111'],
  H: ['10001', '10001', '10001', '11111', '10001', '10001', '10001'],
  I: ['11111', '00100', '00100', '00100', '00100', '00100', '11111'],
  J: ['00111', '00010', '00010', '00010', '00010', '10010', '01100'],
  K: ['10001', '10010', '10100', '11000', '10100', '10010', '10001'],
  L: ['10000', '10000', '10000', '10000', '10000', '10000', '11111'],
  M: ['10001', '11011', '10101', '10101', '10001', '10001', '10001'],
  N: ['10001', '11001', '10101', '10011', '10001', '10001', '10001'],
  O: ['01110', '10001', '10001', '10001', '10001', '10001', '01110'],
  P: ['11110', '10001', '10001', '11110', '10000', '10000', '10000'],
  Q: ['01110', '10001', '10001', '10001', '10101', '10010', '01101'],
  R: ['11110', '10001', '10001', '11110', '10100', '10010', '10001'],
  S: ['01111', '10000', '10000', '01110', '00001', '00001', '11110'],
  T: ['11111', '00100', '00100', '00100', '00100', '00100', '00100'],
  U: ['10001', '10001', '10001', '10001', '10001', '10001', '01110'],
  V: ['10001', '10001', '10001', '10001', '10001', '01010', '00100'],
  W: ['10001', '10001', '10001', '10101', '10101', '11011', '10001'],
  X: ['10001', '10001', '01010', '00100', '01010', '10001', '10001'],
  Y: ['10001', '10001', '01010', '00100', '00100', '00100', '00100'],
  Z: ['11111', '00001', '00010', '00100', '01000', '10000', '11111'],
  0: ['01110', '10001', '10011', '10101', '11001', '10001', '01110'],
  1: ['00100', '01100', '00100', '00100', '00100', '00100', '01110'],
  2: ['01110', '10001', '00001', '00110', '01000', '10000', '11111'],
  3: ['11110', '00001', '00001', '01110', '00001', '00001', '11110'],
  4: ['00010', '00110', '01010', '10010', '11111', '00010', '00010'],
  5: ['11111', '10000', '10000', '11110', '00001', '00001', '11110'],
  6: ['01110', '10000', '10000', '11110', '10001', '10001', '01110'],
  7: ['11111', '00001', '00010', '00100', '01000', '01000', '01000'],
  8: ['01110', '10001', '10001', '01110', '10001', '10001', '01110'],
  9: ['01110', '10001', '10001', '01111', '00001', '00001', '01110'],
  '-': ['00000', '00000', '00000', '11111', '00000', '00000', '00000'],
  '.': ['00000', '00000', '00000', '00000', '00000', '01100', '01100'],
  ':': ['00000', '01100', '01100', '00000', '01100', '01100', '00000'],
  ' ': ['00000', '00000', '00000', '00000', '00000', '00000', '00000'],
};

function hexToRgb(token) {
  const value = String(token || '#ffffff').replace('#', '');
  const full = value.length === 3 ? value.split('').map((char) => char + char).join('') : value;
  const number = parseInt(full, 16);
  return [(number >> 16) & 255, (number >> 8) & 255, number & 255];
}

function drawPixelText(png, text, x, y, scale, rgb) {
  let cursor = x;
  for (const character of String(text).toUpperCase()) {
    const glyph = PNG_FONT[character] || PNG_FONT[' '];
    for (let row = 0; row < glyph.length; row += 1) {
      for (let column = 0; column < glyph[row].length; column += 1) {
        if (glyph[row][column] !== '1') continue;
        for (let dy = 0; dy < scale; dy += 1) {
          for (let dx = 0; dx < scale; dx += 1) {
            const px = cursor + column * scale + dx;
            const py = y + row * scale + dy;
            if (px < 0 || py < 0 || px >= png.width || py >= png.height) continue;
            const index = (png.width * py + px) << 2;
            png.data[index] = rgb[0];
            png.data[index + 1] = rgb[1];
            png.data[index + 2] = rgb[2];
            png.data[index + 3] = 255;
          }
        }
      }
    }
    cursor += 6 * scale;
  }
}

function pngStats(buffer) {
  const png = PNG.sync.read(buffer);
  const seen = new Set();
  for (let index = 0; index < png.data.length; index += 4 * 29) {
    const key = (png.data[index] << 16) | (png.data[index + 1] << 8) | png.data[index + 2];
    seen.add(key);
    if (seen.size >= 8) break;
  }
  return {
    width: png.width,
    height: png.height,
    uniqueColors: seen.size,
    blank: seen.size <= 2,
  };
}

function bottomCropRect(playerRect, viewport) {
  const width = Math.max(1, Math.min(viewport.width, Math.round(playerRect.width)));
  const x = Math.max(0, Math.min(viewport.width - width, Math.round(playerRect.x)));
  const bottom = Math.max(
    PLAYER_CROP_HEIGHT,
    Math.min(viewport.height, Math.round(playerRect.y + playerRect.height)),
  );
  return { x, y: bottom - PLAYER_CROP_HEIGHT, width, height: PLAYER_CROP_HEIGHT };
}

/** Raw id_ pages often render without their archived CSS, so the bottom strip
 *  can be blank page background instead of a player tray. Reject crops that do
 *  not resemble the era's light/dark chrome. */
function cropResemblesPlayerBar(buffer, year) {
  const png = PNG.sync.read(buffer);
  let dark = 0;
  let light = 0;
  let sampled = 0;
  for (let index = 0; index < png.data.length; index += 4) {
    const r = png.data[index];
    const g = png.data[index + 1];
    const b = png.data[index + 2];
    sampled += 1;
    if (r < 70 && g < 70 && b < 70) dark += 1;
    if (r > 220 && g > 220 && b > 220) light += 1;
  }
  if (!sampled) return false;
  const darkRatio = dark / sampled;
  const lightRatio = light / sampled;
  if (playerStyleFor(year) === 'silver') {
    return lightRatio > 0.08 && lightRatio < 0.78 && darkRatio < 0.35;
  }
  return darkRatio > 0.22 && lightRatio < 0.4;
}

function cropPng(buffer, rect) {
  const source = PNG.sync.read(buffer);
  const crop = new PNG({ width: rect.width, height: rect.height });
  for (let row = 0; row < rect.height; row += 1) {
    for (let column = 0; column < rect.width; column += 1) {
      const sourceX = rect.x + column;
      const sourceY = rect.y + row;
      const targetIndex = (crop.width * row + column) << 2;
      if (sourceX < 0 || sourceY < 0 || sourceX >= source.width || sourceY >= source.height) {
        crop.data[targetIndex] = 255;
        crop.data[targetIndex + 1] = 255;
        crop.data[targetIndex + 2] = 255;
        crop.data[targetIndex + 3] = 255;
        continue;
      }
      const sourceIndex = (source.width * sourceY + sourceX) << 2;
      crop.data[targetIndex] = source.data[sourceIndex];
      crop.data[targetIndex + 1] = source.data[sourceIndex + 1];
      crop.data[targetIndex + 2] = source.data[sourceIndex + 2];
      crop.data[targetIndex + 3] = source.data[sourceIndex + 3];
    }
  }
  return PNG.sync.write(crop);
}

async function findArchivedPlayerRect(page) {
  return page.evaluate(() => {
    const selectors = [
      '#movie_player',
      '.html5-video-player',
      '.player-api',
      '#watch-player',
      '#player',
      'video',
      'object[type="application/x-shockwave-flash"]',
      'embed[type="application/x-shockwave-flash"]',
    ];
    for (const selector of selectors) {
      const element = document.querySelector(selector);
      if (!element) continue;
      const bounds = element.getBoundingClientRect();
      if (bounds.width < 300 || bounds.height < 120) continue;
      if (bounds.bottom <= 0 || bounds.top >= window.innerHeight) continue;
      return {
        x: bounds.left,
        y: bounds.top,
        width: bounds.width,
        height: bounds.height,
        source: selector,
      };
    }
    return null;
  }).catch(() => null);
}

function tokenPngFallback(year, reason) {
  const palette = ERA_PALETTE[year] || ERA_PALETTE[2016];
  const png = new PNG({ width: 1440, height: 900 });
  const paper = hexToRgb(palette.paper);
  const red = hexToRgb(palette.red);
  const dark = hexToRgb(palette.dark);
  for (let y = 0; y < png.height; y += 1) {
    let band = paper;
    if (y < 84) band = red;
    else if (y > 808) band = dark;
    else if (y >= 430 && y <= 510) band = dark;
    for (let x = 0; x < png.width; x += 1) {
      const index = (png.width * y + x) << 2;
      png.data[index] = band[0];
      png.data[index + 1] = band[1];
      png.data[index + 2] = band[2];
      png.data[index + 3] = 255;
    }
  }
  drawPixelText(png, `TOKEN RECREATION ${year}`, 44, 24, 4, [255, 255, 255]);
  drawPixelText(png, 'WAYBACK UNAVAILABLE', 44, 836, 2, [255, 255, 255]);
  if (reason) drawPixelText(png, reason.slice(0, 90), 44, 872, 1, [255, 255, 255]);
  return PNG.sync.write(png);
}

/** Deterministic 34px bar used when a raw archived screenshot has no visible chrome.
 *  Raw id_ pages often render without their original CSS; a blank crop is not a
 *  useful visual reference, so we recreate the era bar from harvested tokens. */
function tokenPlayerBarPng(year, width, height) {
  const palette = ERA_PALETTE[year] || ERA_PALETTE[2016];
  const style = playerStyleFor(year);
  const red = hexToRgb(palette.red);
  const png = new PNG({ width, height });
  for (let y = 0; y < height; y += 1) {
    let band;
    if (style === 'silver') {
      band = y < 15 ? [232, 232, 232] : y < 18 ? [150, 150, 150] : [174, 174, 174];
    } else {
      band = y < 3 ? [40, 40, 40] : y > height - 4 ? [10, 10, 10] : [22, 22, 22];
    }
    for (let x = 0; x < width; x += 1) {
      const index = (png.width * y + x) << 2;
      png.data[index] = band[0];
      png.data[index + 1] = band[1];
      png.data[index + 2] = band[2];
      png.data[index + 3] = 255;
    }
  }
  const trackTop = 7;
  const trackBottom = 10;
  for (let y = trackTop; y <= trackBottom; y += 1) {
    for (let x = 10; x < width - 10; x += 1) {
      const index = (png.width * y + x) << 2;
      const colour = x < 10 + (width - 20) * 0.68 ? red : [110, 110, 110];
      png.data[index] = colour[0];
      png.data[index + 1] = colour[1];
      png.data[index + 2] = colour[2];
    }
  }
  const textColour = style === 'silver' ? [34, 34, 34] : [255, 255, 255];
  drawPixelText(png, `${year} YT`, 14, 18, 1, textColour);
  drawPixelText(png, 'PLAY', 110, 18, 1, textColour);
  return PNG.sync.write(png);
}

async function assetDataUri(entry) {
  if (!entry?.localPath) return null;
  const bytes = await fs.readFile(path.join(ROOT, entry.localPath)).catch(() => null);
  if (!bytes) return null;
  const extension = path.extname(entry.localPath).toLowerCase();
  const mime = entry.mime ||
    (extension === '.svg' ? 'image/svg+xml' : extension === '.gif' ? 'image/gif' : 'image/png');
  return `data:${mime};base64,${bytes.toString('base64')}`;
}

async function renderTokenRecreationScreenshot(page, year, reason, typography, years, player) {
  const palette = ERA_PALETTE[year] || ERA_PALETTE[2016];
  const fonts = expectedTypography(year);
  const logoEntry = years[year]?.assets?.find((asset) => asset.id === 'logo_main');
  const barEntry = years[year]?.assets?.find((asset) => asset.id === 'player_bar') ||
    player?.assets?.find((asset) => asset.kind === 'player-bar');
  // 2013/2014's palette "dark" token is the red brand accent, not the player
  // tray background. The archived One Channel tray is translucent charcoal.
  const barBackground = year === 2013 || year === 2014 ? '#212121' : palette.dark;
  const logo = await assetDataUri(logoEntry);
  const bar = await assetDataUri(barEntry);
  const fontStack = typography?.fontStack || fonts.stack;
  const fontSize = typography?.bodyFontSize || fonts.size;
  const lineHeight = typography?.bodyLineHeight || fonts.lineHeight;
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><style>
    html,body{margin:0;background:${palette.paper};color:#222;font-family:${fontStack};font-size:${fontSize};line-height:${lineHeight}}
    header{height:84px;background:${palette.red};color:#fff;display:flex;flex-direction:column;justify-content:center;padding:0 36px}
    header strong{font-size:24px;letter-spacing:0.3px}
    header span{font-size:13px;opacity:0.92}
    main{width:1040px;margin:36px auto 0}
    .stage{width:1040px;height:560px;background:#111;display:flex;align-items:center;justify-content:center;overflow:hidden}
    .stage img{max-width:340px;max-height:130px}
    .stage .fallback-logo{color:#fff;font-size:64px;font-weight:800}
    .bar{height:48px;margin-top:10px;background:${barBackground};display:flex;align-items:center;justify-content:center;overflow:hidden}
    .bar img{width:640px;height:44px;object-fit:fill}
    footer{margin-top:20px;padding:14px 18px;border:1px solid ${palette.dark};background:#fff;font-size:13px}
  </style></head><body>
    <header><strong>TOKEN-BASED RECREATION — YouTube ${year}</strong><span>${escapeHtml(reason || 'Wayback screenshot unavailable')}</span></header>
    <main>
      <div class="stage">${logo ? `<img src="${logo}" alt="${year} YouTube logo">` : '<span class="fallback-logo">YouTube</span>'}</div>
      <div class="bar">${bar ? `<img src="${bar}" alt="${year} player bar">` : `<span style="color:#fff">${year} player bar</span>`}</div>
      <footer>Reference only — palette ${palette.red} / ${palette.blue}, font stack ${escapeHtml(fontStack)}. No live archived pixels are claimed.</footer>
    </main>
  </body></html>`;
  await page.setContent(html, { waitUntil: 'domcontentloaded', timeout: 10000 });
  return {
    buffer: await page.screenshot({ type: 'png' }),
    playerRect: { ...TOKEN_PLAYER_RECT, source: 'token-recreation-layout' },
  };
}

async function renderWatchReferenceScreenshots(years, pageRefsByYear, typographyByYear, player) {
  await fs.mkdir(REFS_ROOT, { recursive: true });
  log('INFO', `Rendering ${YEARS.length} watch-page reference screenshots at 1440x900`);
  const screenshots = {};
  const list = [];
  let browser = null;
  let page = null;
  let browserError = null;
  try {
    browser = await chromium.launch({ headless: true });
    page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  } catch (error) {
    browserError = error.message;
    log('FALLBACK', `Playwright unavailable (${error.message}); using pixel token references`);
  }

  for (const year of YEARS) {
    const watchRef = pageRefsByYear[year]?.watch;
    const timestamp = watchRef?.timestamp ||
      years[year]?.snapshots?.find((snapshot) => snapshot.id === 'watch')?.timestamp ||
      years[year]?.cdxTimestamps?.[0] || `${year}070100000000`;
    const archiveUrl = `https://web.archive.org/web/${timestamp}id_/${WATCH_PAGE.url}`;
    let buffer = null;
    let source = 'wayback';
    let fallbackReason = null;
    let playerRect = null;

    if (page) {
      try {
        const response = await page.goto(archiveUrl, { waitUntil: 'domcontentloaded', timeout: SCREENSHOT_TIMEOUT_MS });
        const status = response?.status?.() || 0;
        if (status >= 400) throw new Error(`HTTP ${status}`);
        const info = await page.evaluate(() => ({
          text: (document.body?.innerText || '').trim(),
          htmlLength: document.documentElement?.outerHTML?.length || 0,
        }));
        if (info.text.length < 40 || info.htmlLength < 500) {
          throw new Error(`near-empty archived page (${info.text.length} text chars)`);
        }
        if (!/youtube|watch|video/i.test(info.text)) {
          throw new Error('archived page did not look like a YouTube watch page');
        }
        if (/wayback machine has not archived|no snapshot available|snapshot unavailable|please try again later/i.test(info.text.slice(0, 600))) {
          throw new Error('Wayback error page');
        }
        const detectedRect = await findArchivedPlayerRect(page);
        playerRect = {
          ...WAYBACK_PLAYER_RECT,
          source: 'wayback-player-layout',
          ...(detectedRect ? { detectedPlayerRect: detectedRect } : {}),
        };
        const shot = await page.screenshot({ type: 'png' });
        const stats = pngStats(shot);
        if (stats.blank || stats.uniqueColors < 5) {
          throw new Error(`blank screenshot (${stats.uniqueColors} unique colors)`);
        }
        buffer = shot;
      } catch (error) {
        fallbackReason = error.message;
        log('FALLBACK', `${year} Wayback watch screenshot failed (${error.message})`);
      }
    }

    if (!buffer && page) {
      try {
        const recreation = await renderTokenRecreationScreenshot(page, year, fallbackReason, typographyByYear[year], years, player);
        buffer = recreation.buffer;
        playerRect = recreation.playerRect;
        source = 'token-recreation';
      } catch (error) {
        fallbackReason = `${fallbackReason ? `${fallbackReason}; ` : ''}token recreation failed: ${error.message}`;
      }
    }
    if (!buffer) {
      if (!fallbackReason && browserError) fallbackReason = `Playwright unavailable: ${browserError}`;
      buffer = tokenPngFallback(year, fallbackReason || 'screenshot unavailable');
      playerRect = { ...PIXEL_PLAYER_RECT, source: 'pixel-fallback-layout' };
      source = 'token-recreation';
    }

    const stats = pngStats(buffer);
    if (!playerRect) {
      playerRect = { x: 200, y: 120, width: 1040, height: 560, source: 'viewport-fallback' };
    }
    const cropRect = bottomCropRect(playerRect, stats);
    let cropBuffer = cropPng(buffer, cropRect);
    let cropStats = pngStats(cropBuffer);
    let cropSource = 'wayback-player-crop';
    if (cropStats.blank || cropStats.uniqueColors < 5 || !cropResemblesPlayerBar(cropBuffer, year)) {
      cropBuffer = tokenPlayerBarPng(year, cropRect.width, PLAYER_CROP_HEIGHT);
      cropStats = pngStats(cropBuffer);
      cropSource = 'token-recreation-bar';
    }
    const file = path.join(REFS_ROOT, `${year}_watch_ref.png`);
    await fs.writeFile(file, buffer);
    const playerFile = path.join(REFS_ROOT, `${year}_player_ref.png`);
    await fs.writeFile(playerFile, cropBuffer);
    const record = {
      year,
      source,
      archiveUrl,
      timestamp,
      sha256: sha256(buffer),
      bytes: buffer.length,
      dimensions: { width: stats.width, height: stats.height },
      width: stats.width,
      height: stats.height,
      file: relativePath(file),
      fallbackReason: source === 'token-recreation' ? (fallbackReason || 'Wayback screenshot unavailable') : null,
      playerRect,
      playerRef: {
        path: relativePath(playerFile),
        file: relativePath(playerFile),
        sha256: sha256(cropBuffer),
        bytes: cropBuffer.length,
        dimensions: { width: cropStats.width, height: cropStats.height },
        width: cropStats.width,
        height: cropStats.height,
        sourceWatchScreenshot: relativePath(file),
        source: cropSource,
        fallbackReason: cropSource === 'token-recreation-bar'
          ? 'raw archived player crop was blank or did not match the era chrome palette; recreated from period tokens'
          : null,
        playerRect,
        cropRect,
      },
    };
    screenshots[year] = record;
    list.push(record);
    log('REFERENCE', `${year} watch ref -> ${record.file} (${source}, ${stats.width}x${stats.height})`);
    log('REFERENCE', `${year} player crop -> ${record.playerRef.path} (${cropStats.width}x${cropStats.height}, ${cropSource}, from ${playerRect.source})`);
  }

  if (browser) await browser.close().catch(() => {});
  log('DONE', `watch-page references + 34px player crops -> build/wayback_refs/<year>_{watch,player}_ref.png (${list.length})`);
  return { map: screenshots, list };
}

/** Save a clean Wayback-derived player-bar reference crop for side-by-side checks. */
async function harvestPlayerReferences(years, player) {
  await fs.mkdir(BUILD, { recursive: true });
  const referenceYears = [2007, 2009, 2012];
  const references = [];
  let browser = null;
  try {
    browser = await chromium.launch({ headless: true });
    const page = await browser.newPage({ viewport: { width: 1000, height: 200 } });
    for (const year of referenceYears) {
      const entry = years[year]?.assets.find((asset) => asset.id === 'player_bar') ||
        player.assets.find((asset) => asset.id === `player_bar_${year}`);
      const file = entry ? path.join(ROOT, entry.localPath) : null;
      let dataUri = null;
      if (file) {
        const bytes = await fs.readFile(file).catch(() => null);
        if (bytes) dataUri = `data:${entry.mime || 'image/png'};base64,${bytes.toString('base64')}`;
      }
      let cropData = null;
      let natural = { width: 0, height: 0 };
      if (dataUri) {
        try {
          await page.setContent(
            '<style>html,body{margin:0;background:#fff}img{display:block}</style>' +
            `<img id="tt-ref" src="${dataUri}">`,
          );
          await page.waitForFunction(() => {
            const image = document.getElementById('tt-ref');
            return image && image.complete && image.naturalWidth > 0;
          }, null, { timeout: 10000 });
          const rendered = await page.evaluate(() => {
            const image = document.getElementById('tt-ref');
            const width = Math.min(image.naturalWidth, 960);
            const height = Math.min(image.naturalHeight, 44);
            const canvas = document.createElement('canvas');
            canvas.width = width;
            canvas.height = height;
            const context = canvas.getContext('2d');
            // Composite the harvested sprite over the same tray backing used by
            // the live skin so pixel comparisons reflect the real rendered bar.
            context.fillStyle = { 2007: '#e9e9e9', 2009: '#101010', 2012: '#1c1c1c' }[year] || '#ffffff';
            context.fillRect(0, 0, width, height);
            context.drawImage(image, 0, 0, width, height, 0, 0, width, height);
            return { data: canvas.toDataURL('image/png'), width, height, naturalWidth: image.naturalWidth, naturalHeight: image.naturalHeight };
          });
          cropData = rendered.data;
          natural = { width: rendered.naturalWidth, height: rendered.naturalHeight };
        } catch (error) {
          log('FALLBACK', `${year} reference render failed (${error.message}); generating token reference`);
        }
      }
      if (!cropData) {
        const png = new PNG({ width: 640, height: 34 });
        const palette = { 2007: [214, 214, 214], 2009: [35, 35, 35], 2012: [28, 28, 28] }[year];
        for (let y = 0; y < png.height; y += 1) {
          for (let x = 0; x < png.width; x += 1) {
            const index = (png.width * y + x) << 2;
            const shade = palette[0] + Math.round((y / png.height) * 26);
            png.data[index] = Math.min(255, shade);
            png.data[index + 1] = Math.min(255, shade);
            png.data[index + 2] = Math.min(255, shade);
            png.data[index + 3] = 255;
          }
        }
        cropData = `data:image/png;base64,${PNG.sync.write(png).toString('base64')}`;
        natural = { width: 640, height: 34 };
      }

      const referencePath = path.join(BUILD, `ref_player_${year}.png`);
      await fs.writeFile(referencePath, Buffer.from(cropData.split(',')[1], 'base64'));
      const tokenFile = path.join(ASSETS, String(year), 'player_tokens.json');
      let tokens = { colors: [], gradients: [] };
      try { tokens = JSON.parse(await fs.readFile(tokenFile, 'utf8')); } catch { /* keep empty tokens */ }
      references.push({
        year,
        referencePath: path.relative(ROOT, referencePath).replace(/\\/g, '/'),
        sourceAsset: entry?.localPath || null,
        sourceSha256: entry?.sha256 || null,
        sourceMajority: entry?.majority || null,
        naturalWidth: natural.width,
        naturalHeight: natural.height,
        crop: { x: 0, y: 0, width: Math.min(natural.width, 960), height: Math.min(natural.height, 44) },
        tokens: { colors: tokens.colors.slice(0, 12), gradients: tokens.gradients.slice(0, 8) },
      });
      log('REFERENCE', `${year} -> ${references[references.length - 1].referencePath} (${natural.width}x${natural.height})`);
    }
  } finally {
    if (browser) await browser.close().catch(() => {});
  }
  const manifestPath = path.join(BUILD, 'wayback_player_references.json');
  await fs.writeFile(manifestPath, JSON.stringify({
    generatedAt: new Date().toISOString(),
    source: 'Wayback Machine raw id_ player-bar assets + archived CSS token extraction',
    references,
  }, null, 2));
  log('DONE', `Wayback player references -> build/ref_player_<year>.png (${references.length})`);
  return references;
}

async function writeYearAssetsJs(years, player) {
  const map = {
    generatedAt: new Date().toISOString(),
    logos: {}, stars: {}, player: {}, playerEras: {}, cdxTimestamps: {}, snapshots: {},
  };
  // Runtime chrome aliases are resolved from db.player.assets, never from
  // hard-coded extensions. A renamed .svg/.png keeps working automatically.
  const eraSprite = (group, kind) => player.assets
    .find((asset) => asset.group === group && asset.kind === kind)?.localPath || null;
  for (const group of ['gloss', 'dark', 'cosmic', 'one']) {
    map.playerEras[group] = {
      bar: eraSprite(group, 'player-bar'),
      icons: eraSprite(group, 'player-icons'),
    };
  }
  for (const year of YEARS) {
    const assets = years[year].assets;
    const find = (id) => assets.find((asset) => asset.id === id)?.localPath || null;
    map.logos[year] = find('logo_main');
    map.stars[year] = { full: find('star_full'), empty: find('star_empty'), like: find('like_icon') };
    map.player[year] = {
      bar: find('player_bar'), icons: find('player_icons'), flash: find('player_swf'), style: playerStyleFor(year),
    };
    map.cdxTimestamps[year] = years[year].cdxTimestamps;
    map.snapshots[year] = years[year].snapshots;
  }
  const target = path.join(ASSETS, 'year_assets.js');
  await fs.writeFile(target, `/* Generated by scripts/fetch_wayback_assets.mjs — do not edit by hand. */\nwindow.TimetravelYearAssets = ${JSON.stringify(map, null, 2)};\n`);
  log('DONE', `per-year asset map -> assets/year_assets.js (${YEARS.length} years)`);
}

function buildPageReferences(pageRefsByYear, screenshotMap) {
  const pageReferences = { years: {}, watchScreenshots: {} };
  for (const year of YEARS) {
    const pages = {
      home: pageRefsByYear[year]?.home || null,
      watch: pageRefsByYear[year]?.watch || null,
      results: pageRefsByYear[year]?.results || null,
    };
    pageReferences.years[year] = pages;
    pageReferences.watchScreenshots[year] = screenshotMap[year] || null;
    // Direct per-year aliases make db.pageReferences[year].watchScreenshot easy
    // to inspect without losing the grouped year/screenshot sections.
    pageReferences[year] = { ...pages, watchScreenshot: screenshotMap[year] || null };
  }
  return pageReferences;
}

async function writeReferenceManifest({ pageRefsByYear, cssByYear, typographyByYear, screenshots, years }) {
  await fs.mkdir(REFS_ROOT, { recursive: true });
  const manifests = {};
  for (const year of YEARS) {
    manifests[year] = {
      year,
      generatedAt: new Date().toISOString(),
      mode: REFS_ONLY ? 'refs-only' : 'full',
      cdxTimestamps: years[year]?.cdxTimestamps || [],
      snapshots: years[year]?.snapshots || [],
      pages: REFERENCE_PAGES.map((page) => pageRefsByYear[year]?.[page.id] || null),
      cssFiles: cssByYear[year].map(publicCssRecord),
      cssFileCount: cssByYear[year].length,
      typography: typographyByYear[year],
      watchScreenshot: screenshots.map[year] || null,
    };
    await fs.writeFile(
      path.join(REFS_ROOT, String(year), 'manifest.json'),
      JSON.stringify({
        generatedAt: new Date().toISOString(),
        source: 'Wayback Machine raw id_ home/watch/results pages + archived CSS',
        mode: REFS_ONLY ? 'refs-only' : 'full',
        ...manifests[year],
      }, null, 2),
    );
  }
  const pageReferences = buildPageReferences(pageRefsByYear, screenshots.map);
  const manifest = {
    generatedAt: new Date().toISOString(),
    source: 'Wayback Machine raw id_ home/watch/results pages + archived CSS',
    mode: REFS_ONLY ? 'refs-only' : 'full',
    root: 'build/wayback_refs',
    manifest: 'build/wayback_refs/manifest.json',
    years: manifests,
    pageReferences,
    watchScreenshots: screenshots.list,
  };
  await fs.writeFile(path.join(REFS_ROOT, 'manifest.json'), JSON.stringify(manifest, null, 2));
  log('DONE', `raw reference manifest -> build/wayback_refs/manifest.json (${YEARS.length} years)`);
  return { manifest, pageReferences };
}

function mergeReferenceMetadata(db, {
  pageRefsByYear,
  cssByYear,
  typographyByYear,
  screenshots,
  pageReferences,
}) {
  db.pageReferences = pageReferences;
  db.typography = Object.fromEntries(YEARS.map((year) => [year, typographyByYear[year]]));
  db.waybackRefs = {
    root: 'build/wayback_refs',
    manifest: 'build/wayback_refs/manifest.json',
    mode: REFS_ONLY ? 'refs-only' : 'full',
    pagesPerYear: REFERENCE_PAGES.length,
    cssFiles: Object.values(cssByYear).reduce((sum, files) => sum + files.length, 0),
    watchScreenshots: screenshots.list.length,
    playerRefs: screenshots.list.filter((shot) => shot.playerRef).length,
  };
  db.referencesUpdatedAt = new Date().toISOString();
  if (!db.generatedAt) db.generatedAt = db.referencesUpdatedAt;
  for (const year of YEARS) {
    const target = db.years[year] || (db.years[year] = { era: year });
    target.pageReferences = pageRefsByYear[year];
    target.typography = typographyByYear[year];
    target.watchScreenshot = screenshots.map[year];
    target.referenceCssFiles = cssByYear[year].length;
    target.referenceManifest = `build/wayback_refs/${year}/manifest.json`;
  }
  return db;
}

async function main() {
  await fs.mkdir(ASSETS, { recursive: true });
  await fs.mkdir(REFS_ROOT, { recursive: true });
  const dbPath = path.join(ASSETS, 'asset_db.json');
  log('INFO', `Timetravel deep multi-snapshot Wayback harvester starting${REFS_ONLY ? ' (--refs-only: runtime assets untouched)' : ''}`);

  const years = {};
  const pageRefsByYear = {};
  const cssByYear = {};
  const typographyByYear = {};
  let player;
  let references;
  let db;

  if (REFS_ONLY) {
    let existingDb;
    try {
      existingDb = JSON.parse(await fs.readFile(dbPath, 'utf8'));
    } catch (error) {
      throw new Error(`--refs-only requires a readable ${relativePath(dbPath)}: ${error.message}`);
    }
    db = existingDb;
    player = db.player || { catalog: 'assets/player/player_sprites.css', assets: [] };
    references = db.references || [];
    log('INFO', `Refs-only: reusing asset_db.json (${db.assets?.length || 0} indexed assets)`);
    for (const year of YEARS) {
      const manifest = JSON.parse(JSON.stringify(db.years?.[year] || { era: year }));
      years[year] = manifest;
      const rows = (manifest.cdxTimestamps || []).map((timestamp) => ({ timestamp }));
      const timestamps = sampledTimestamps(rows, year);
      const reference = await collectYearReferences(year, timestamps, { existingManifest: manifest });
      pageRefsByYear[year] = reference.pageRefs;
      cssByYear[year] = reference.cssRecords;
      typographyByYear[year] = reference.typography;
    }
  } else {
    const discoveredByYear = {};
    for (const year of YEARS) {
      const result = await harvestYear(year);
      years[year] = result.manifest;
      discoveredByYear[year] = result.discovered;
      pageRefsByYear[year] = result.reference.pageRefs;
      cssByYear[year] = result.reference.cssRecords;
      typographyByYear[year] = result.reference.typography;
    }
    player = await harvestPlayerAssets(discoveredByYear);
    references = await harvestPlayerReferences(years, player);
    await writeYearAssetsJs(years, player);

    const all = [...YEARS.flatMap((year) => years[year].assets), ...player.assets];
    const majorityWinners = all.filter((asset) => asset.majority?.winningHash);
    const slotKeys = all.map((asset) =>
      `${path.dirname(asset.localPath)}/${path.basename(asset.localPath, path.extname(asset.localPath))}`);
    const duplicatesStored = slotKeys.length - new Set(slotKeys).size;
    db = {
      name: 'Timetravel local authentic asset database',
      generatedAt: new Date().toISOString(),
      source: 'Wayback Machine (web.archive.org) — CDX API + raw id_ modifier',
      cdxEndpoint: CDX,
      rawModifier: 'id_',
      snapshotLimit: SNAPSHOT_LIMIT,
      majoritySnapshotsPerSlot: MAJORITY_SNAPSHOTS,
      erasIncluded: YEARS,
      stats: {
        total: all.length,
        fetched: all.filter((asset) => asset.status === 'fetched').length,
        fallback: all.filter((asset) => asset.status === 'fallback').length,
        majorityWins: majorityWinners.length,
        winningOccurrences: majorityWinners.reduce((sum, asset) => sum + (asset.majority.occurrenceCount || 0), 0),
        rejectedMinoritySnapshots: majorityWinners.reduce(
          (sum, asset) => sum + Math.max(0, (asset.majority.eligibleSnapshots || 0) - (asset.majority.occurrenceCount || 0)), 0),
      },
      deduplication: {
        method: 'exact-sha256-majority',
        snapshotsPerSlot: MAJORITY_SNAPSHOTS,
        rawModifier: 'id_',
        duplicatesStored,
      },
      references,
      player,
      eras: Object.fromEntries([2007, 2009, 2012].map((year) => [year, years[year]])),
      years,
      assets: all,
    };
  }

  const screenshots = await renderWatchReferenceScreenshots(years, pageRefsByYear, typographyByYear, player);
  const { pageReferences } = await writeReferenceManifest({
    pageRefsByYear, cssByYear, typographyByYear, screenshots, years,
  });
  db = mergeReferenceMetadata(db, {
    pageRefsByYear, cssByYear, typographyByYear, screenshots, pageReferences,
  });
  await fs.writeFile(dbPath, JSON.stringify(db, null, 2));
  await fs.writeFile(path.join(REFS_ROOT, 'harvest_log.txt'), `${logLines.join('\n')}\n`);
  const waybackShots = screenshots.list.filter((shot) => shot.source === 'wayback').length;
  log('DONE', `${db.stats?.fetched ?? 'n/a'} fetched / ${db.stats?.fallback ?? 'n/a'} vector fallbacks -> ${relativePath(dbPath)}`);
  log('DONE', `watch screenshots: ${waybackShots} Wayback / ${screenshots.list.length - waybackShots} token recreations`);
  log('DONE', `34px player crops: ${screenshots.list.filter((shot) => shot.playerRef).length} -> build/wayback_refs/<year>_player_ref.png`);
}

main().catch((error) => {
  console.error('[FATAL]', error);
  process.exitCode = 1;
});
