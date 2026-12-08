#!/usr/bin/env node
/**
 * Timetravel self-compiling multi-site ground-truth baker.
 *
 * Reads sites_manifest.json and, for each enabled domain/year/page:
 *   1. queries Wayback CDX with limit=60,
 *   2. fetches raw id_ snapshots and harvests linked assets,
 *   3. keeps the exact SHA-256 majority per logical asset slot,
 *   4. screenshots the raw archived id_ page in headless Chromium,
 *   5. writes palette/layout fingerprints under build/ground_truth_db/,
 *   6. honours user-dropped <page>_ref.user.png as highest-priority truth,
 *   7. promotes the same wayback-id_ page into a slot-annotated raw template,
 *   8. emits assets/sites/site_assets.js and site_templates.js for zero-network
 *      runtime rendering.
 *
 * Usage:
 *   node scripts/bake_sites.mjs
 *   node scripts/bake_sites.mjs --domain google.com --year 2007
 *   node scripts/bake_sites.mjs --templates-only --force
 *   node scripts/bake_sites.mjs --no-screenshots
 */

import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { PNG } from 'pngjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const MANIFEST_PATH = path.join(ROOT, 'sites_manifest.json');
const ASSETS_ROOT = path.join(ROOT, 'assets', 'sites');
const DB_ROOT = path.join(ROOT, 'build', 'ground_truth_db');
const UA = 'Mozilla/5.0 (compatible; TimetravelSiteBaker/1.0; +https://web.archive.org)';
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const sha256 = (buffer) => crypto.createHash('sha256').update(buffer).digest('hex');
const shortHash = (value) => String(value || '').replace(/[^a-z0-9]/gi, '').slice(0, 12) || 'none';

const argv = process.argv.slice(2);
const flag = (name) => argv.includes(`--${name}`);
const option = (name) => {
  const index = argv.indexOf(`--${name}`);
  return index >= 0 ? argv[index + 1] : null;
};
const ONLY_DOMAIN = option('domain');
const ONLY_YEAR = Number(option('year')) || null;
const ONLY_PAGES = option('pages')?.split(',').map((value) => value.trim()).filter(Boolean) || null;
const SKIP_SCREENSHOTS = flag('no-screenshots');
const FORCE = flag('force');
const TEMPLATES_ONLY = flag('templates-only');

const manifest = JSON.parse(await fs.readFile(MANIFEST_PATH, 'utf8'));
const years = ONLY_YEAR ? [ONLY_YEAR] : manifest.years;
const sites = manifest.sites.filter((site) =>
  site.enabled && (!ONLY_DOMAIN || site.domain === ONLY_DOMAIN));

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
          await sleep(800 * attempt);
          continue;
        }
        return { ok: false, status: response.status, error: lastError.message, url: response.url };
      }
      const body = Buffer.from(await response.arrayBuffer());
      return { ok: true, status: response.status, url: response.url, body: binary ? body : body.toString('utf8') };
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

function originalBase(archiveUrl) {
  const value = String(archiveUrl);
  const wrapped = value.match(/^https?:\/\/web\.archive\.org\/web\/\d{14}[a-z_]*\/(https?:\/\/.+)$/i);
  if (wrapped) return wrapped[1];
  return value.replace(/\/web\/\d{14}(?:[a-z_]+)?\//i, '/');
}

function absolutise(ref, base) {
  if (!ref) return null;
  const clean = ref.trim().replace(/^["']|["']$/g, '').replace(/&amp;/g, '&');
  if (/^data:/i.test(clean)) return null;
  if (/^https?:\/\//i.test(clean)) {
    if (/web\.archive\.org\/web\/\d{14}/i.test(clean)) return originalBase(clean);
    return clean.split('#')[0];
  }
  if (clean.startsWith('//')) return `https:${clean.split('#')[0]}`;
  try { return new URL(clean, originalBase(base)).toString().split('#')[0]; } catch { return null; }
}

function extensionFor(url, mime = '') {
  const fromUrl = (url.split('?')[0].match(/\.(png|jpe?g|gif|svg|ico|webp|css|woff2?|ttf)$/i) || [])[1];
  if (fromUrl) return `.${fromUrl.toLowerCase().replace('jpeg', 'jpg')}`;
  if (/svg/i.test(mime)) return '.svg';
  if (/png/i.test(mime)) return '.png';
  if (/jpeg/i.test(mime)) return '.jpg';
  if (/gif/i.test(mime)) return '.gif';
  if (/webp/i.test(mime)) return '.webp';
  if (/css/i.test(mime)) return '.css';
  return '.png';
}

function detectMime(url, buffer) {
  const head = buffer.subarray(0, 512).toString('utf8');
  const bytes = buffer.subarray(0, 8);
  if (bytes.subarray(0, 6).toString('ascii').startsWith('GIF87a') ||
      bytes.subarray(0, 6).toString('ascii').startsWith('GIF89a')) return 'image/gif';
  if (bytes.subarray(0, 4).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47]))) return 'image/png';
  if (bytes[0] === 0xff && bytes[1] === 0xd8) return 'image/jpeg';
  if (bytes.subarray(0, 4).toString('ascii') === 'RIFF' && bytes.subarray(8, 12).toString('ascii') === 'WEBP') return 'image/webp';
  if (/<svg[\s>]/i.test(head)) return 'image/svg+xml';
  if (/^\s*(?:<!doctype html|<html|wayback machine)/i.test(head)) return 'text/html';
  if (/\.css(?:\?|$)/i.test(url) && /[{}]/.test(head)) return 'text/css';
  return null;
}

function validAsset(url, buffer) {
  if (!buffer?.length) return false;
  const head = buffer.subarray(0, 400).toString('utf8').toLowerCase();
  if (head.includes('<!doctype html') || head.includes('<html') || head.includes('wayback machine')) return false;
  const mime = detectMime(url, buffer);
  return !!mime && mime !== 'text/html';
}

async function cdxSnapshots({ url, year, limit }) {
  const params = new URLSearchParams({
    url,
    output: 'json',
    filter: 'statuscode:200',
    filter: 'mimetype:text/html',
    fl: 'timestamp,original,digest,statuscode,mimetype',
    collapse: 'digest',
    limit: String(limit),
    from: `${year}0101000000`,
    to: `${year}1231235959`,
  });
  const result = await request(`${manifest.wayback.cdx}?${params}`, { tries: 3, timeout: 40000 });
  if (!result.ok) {
    log('FALLBACK', `${year} ${url} CDX failed: ${result.error}`);
    return [];
  }
  try {
    const json = JSON.parse(result.body);
    const rows = Array.isArray(json) && Array.isArray(json[0]) ? json.slice(1) : [];
    const mapped = rows.map((row) => ({
      timestamp: String(row[0]), original: String(row[1]), digest: String(row[2] || ''),
    })).filter((row) => /^\d{14}$/.test(row.timestamp));
    log('CDX', `${year} ${url}: ${mapped.length}/${limit} snapshots`);
    return mapped;
  } catch {
    log('FALLBACK', `${year} ${url} CDX returned non-JSON`);
    return [];
  }
}

function sampledRows(rows, count) {
  if (!rows.length) return [];
  const picked = new Set();
  for (let index = 0; index < count; index += 1) {
    picked.add(Math.round((index * (rows.length - 1)) / Math.max(1, count - 1)));
  }
  return [...picked].map((index) => rows[index]);
}

async function mapWithConcurrency(items, limit, worker) {
  const output = new Array(items.length);
  let cursor = 0;
  await Promise.all(Array.from({ length: Math.min(limit, Math.max(1, items.length)) }, async () => {
    while (cursor < items.length) {
      const index = cursor;
      cursor += 1;
      output[index] = await worker(items[index], index);
    }
  }));
  return output;
}

function extractAssetUrls(html, base) {
  const urls = new Set();
  const patterns = [
    /<img[^>]+src=["']([^"']+)["']/gi,
    /<link[^>]+href=["']([^"']+\.(?:css|png|gif|svg|ico|webp)[^"']*)["']/gi,
    /<script[^>]+src=["']([^"']+\.(?:css|png|gif|svg|ico|webp)[^"']*)["']/gi,
    /url\(["']?([^)'"]+\.(?:png|gif|jpe?g|svg|webp|css)[^)'"]*)["']?\)/gi,
  ];
  for (const pattern of patterns) {
    for (const match of html.matchAll(pattern)) {
      const url = absolutise(match[1], base);
      if (url && !/web\.archive\.org/i.test(url)) urls.add(url);
    }
  }
  return [...urls];
}

function slotName(url) {
  let tail = url.split('?')[0].split('/').pop() || 'asset';
  tail = tail.replace(/-?vfl[_A-Za-z0-9-]+/gi, '').replace(/_vfl[A-Za-z0-9_-]+/gi, '');
  tail = tail.replace(/_yts\d+/gi, '').replace(/[?&].*$/, '');
  tail = tail.replace(/-[a-f0-9]{8,}(?=\.)/gi, '');
  const lower = tail.toLowerCase();
  if (/logo|wordmark/.test(lower) && lower.includes('google')) return 'logo_main';
  if (/logo|wordmark/.test(lower)) return 'logo_main';
  if (/button|btn/.test(lower)) return 'button';
  if (/spinner|progress/.test(lower)) return 'progress';
  if (/bg|background|gradient/.test(lower)) return 'background';
  if (/\.css$/i.test(lower)) return 'stylesheet';
  return tail.replace(/[^A-Za-z0-9._-]/g, '_').replace(/\.[^.]+$/, '').slice(0, 40) || 'asset';
}

/* ---------------------------------------------------------------------------
 * Raw template compilation. The archived DOM stays authoritative: the baker
 * only neutralises scripts, rewrites asset URLs to extension-local paths, and
 * annotates existing nodes with data-tt-slot attributes. No era shell is built.
 * ------------------------------------------------------------------------- */

const TRANSPARENT_GIF = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==';

function uniqueTokens(value) {
  return [...new Set(String(value || '').split(',').map((item) => item.trim()).filter(Boolean))];
}

function slotDefinitions(site, page) {
  const byId = new Map();
  const add = (id, selector, mode, liveSource, itemSelector = '') => {
    const current = byId.get(id) || { id, selector: '', mode, liveSource, itemSelector: '' };
    const tokens = [...uniqueTokens(current.selector), ...uniqueTokens(selector)];
    current.selector = tokens.join(', ');
    current.itemSelector = [...uniqueTokens(current.itemSelector), ...uniqueTokens(itemSelector)].join(', ');
    byId.set(id, current);
  };

  add('searchForm', "form[action='/search'], form[role='search'], form", 'form', 'query');
  add('searchInput', "input[name='q'], input[name='search_query'], input[id='search']", 'value', 'query');
  add('topNav', "#nav, .nav, nav, table a[class='q']", 'links', 'nav');
  add('masthead', '#masthead, header, .masthead, ytd-masthead', 'container', '');
  add('logo', `#logo, img[alt='Google'], img[alt='YouTube'], a > img[src*='logo']`, 'asset', 'logo');
  // Archived watch pages often keep only the player host container after their
  // historical Flash script is neutralised; tag that existing DOM region too.
  const playerHosts = '#movie_player, .html5-video-player, video, embed, object, #playerDiv';
  add('player', playerHosts, 'preserveLiveNode', 'player');
  add('primaryMedia', playerHosts, 'preserveLiveNode', 'player');
  add('title', '#video_title, #title, h1, .title', 'text', 'info.title');
  add('description', '#eow-description, #description, .description', 'text', 'info.description');
  add('feedItems', '#results, #search, #feed, .vEntry, .hpSVidEntry, ytd-rich-grid-renderer',
    'list', 'feed', '.vEntry, .hpSVidEntry, .g, .tF2Cxc, ytd-rich-item-renderer');
  add('results', '#search, #rso, #results, .srg', 'list', 'results',
    '.g, .tF2Cxc, .MjjYud, .v7W49e, .vEntry');
  add('sidebar', '#rhs, #related, #exRelatedDiv, aside, .related', 'list', 'related',
    '.related-item, .vEntry, .g');
  add('comments', '#commentsDiv, #comments, .comments', 'list', 'comments',
    '.commentEntry, .comment');
  add('pagination', '#navcnt, .pagination', 'links', 'pagination');

  const aliases = {
    masthead: 'masthead', logo: 'logo', searchForm: 'searchForm', searchInput: 'searchInput',
    results: 'results', player: 'player', pagination: 'pagination',
  };
  for (const [key, selector] of Object.entries(page.selectors || {})) {
    if (key === 'result') {
      add('results', '', 'list', 'results', selector);
      add('feedItems', '', 'list', 'feed', selector);
    } else {
      const id = aliases[key];
      if (id) add(id, selector, byId.get(id)?.mode || 'container', byId.get(id)?.liveSource || '');
    }
  }
  return [...byId.values()].filter((slot) => slot.selector || slot.itemSelector);
}

function slotFields(id) {
  if (id === 'results') return {
    title: 'h3, [role="heading"], a', url: 'a[href]', display: '.TbwUpd, cite, [data-url]', snippet: '.st, .aCOpRe, .VwiC3b',
  };
  if (id === 'feedItems') return {
    title: 'h3, a, .title, .vEntryTitle', url: 'a[href]', display: '.metadata, .views, .g', snippet: '.description, .snippet',
  };
  if (id === 'comments') return { title: '.user, a', text: '.comment, .content, .body', url: 'a[href]' };
  return { title: 'h3, a, .title', url: 'a[href]', display: '.metadata, .g, cite', snippet: '.snippet, .description, .st' };
}

function assetLookup(assets) {
  const byUrl = new Map();
  for (const asset of assets || []) {
    for (const url of [...(asset.urls || []), asset.sourceUrl].filter(Boolean)) byUrl.set(url, asset);
  }
  return byUrl;
}

function localAssetPath(url, { assets, page, site, year }) {
  const original = absolutise(url, page.url) || String(url || '');
  const lookup = assetLookup(assets);
  const direct = lookup.get(original) || lookup.get(String(url || ''));
  if (direct?.file) return direct.file;
  const slot = slotName(original);
  const bySlot = (assets || []).find((asset) => asset.slot === slot ||
    asset.file?.startsWith(`assets/sites/${site.domain}/${year}/${slot}_`));
  return bySlot?.file || null;
}

function neutraliseHistoricalHtml(html) {
  return String(html || '')
    .replace(/<script\b[^>]*>[\s\S]*?<\/script\s*>/gi, '')
    .replace(/\son[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '')
    .replace(/(\bhref\s*=\s*["'])javascript:[^"']*(["'])/gi, '$1#$2');
}

function rewriteTemplateAssets(html, context) {
  let output = String(html || '');
  const localSrc = (prefix, quote, value) => {
    const local = localAssetPath(value, context);
    return `${prefix}${quote}${local ? `tt-asset:${local}` : TRANSPARENT_GIF}${quote}`;
  };
  output = output.replace(/(\bsrc\s*=\s*)(["'])([^"']*)\2/gi, (match, prefix, quote, value) =>
    localSrc(prefix, quote, value));
  output = output.replace(/(\bsrc\s*=\s*)([^\s"'>][^\s>]*)/gi, (match, prefix, value) =>
    localSrc(prefix, '', value));
  output = output.replace(/<link\b[^>]*>/gi, (tag) => {
    if (!/rel\s*=\s*["']?(?:stylesheet|icon|shortcut icon)/i.test(tag)) return tag;
    const localHref = (prefix, quote, value) => {
      const local = localAssetPath(value, context);
      return `${prefix}${quote}${local ? `tt-asset:${local}` : 'data:text/css,'}${quote}`;
    };
    let next = tag.replace(/(\bhref\s*=\s*)(["'])([^"']*)\2/i, (match, prefix, quote, value) =>
      localHref(prefix, quote, value));
    next = next.replace(/(\bhref\s*=\s*)([^\s"'>][^\s>]*)/i, (match, prefix, value) =>
      localHref(prefix, '', value));
    return next;
  });
  output = output.replace(/url\((["']?)([^)'"]+)\1\)/gi, (match, quote, value) => {
    const local = localAssetPath(value, context);
    return `url(${quote}${local ? `tt-asset:${local}` : TRANSPARENT_GIF}${quote})`;
  });
  return output;
}

async function annotateTemplate(browser, html, definitions) {
  const tab = await browser.newPage();
  try {
    await tab.route('**/*', (route) => route.fulfill({ status: 200, contentType: 'text/plain', body: '' }));
    await tab.setContent(html, { waitUntil: 'domcontentloaded' });
    return await tab.evaluate((defs) => {
      const report = [];
      for (const def of defs) {
        const nodes = [];
        for (const selector of String(def.selector || '').split(',').map((value) => value.trim()).filter(Boolean)) {
          try { nodes.push(...document.querySelectorAll(selector)); } catch { /* invalid legacy selector */ }
        }
        const unique = [...new Set(nodes)];
        for (const node of unique) {
          const ids = String(node.dataset.ttSlot || '').split(' ').filter(Boolean);
          if (!ids.includes(def.id)) ids.push(def.id);
          node.dataset.ttSlot = ids.join(' ');
        }
        const items = [];
        if (def.itemSelector) {
          for (const container of unique) {
            for (const selector of String(def.itemSelector).split(',').map((value) => value.trim()).filter(Boolean)) {
              try { items.push(...container.querySelectorAll(selector)); } catch { /* ignore */ }
            }
          }
        }
        const uniqueItems = [...new Set(items)];
        for (const node of uniqueItems) {
          const ids = String(node.dataset.ttSlotItem || '').split(' ').filter(Boolean);
          if (!ids.includes(def.id)) ids.push(def.id);
          node.dataset.ttSlotItem = ids.join(' ');
        }
        report.push({
          id: def.id,
          selector: def.selector,
          itemSelector: def.itemSelector,
          mode: def.mode,
          liveSource: def.liveSource,
          fields: def.mode === 'list' ? (def.fields || {}) : undefined,
          matchCount: unique.length,
          itemCount: uniqueItems.length,
          status: unique.length ? 'tagged' : 'missing',
        });
      }
      const bodyAttributes = {};
      for (const attribute of document.body?.attributes || []) bodyAttributes[attribute.name] = attribute.value;
      return {
        html: document.body?.innerHTML || '',
        styles: [...document.head.querySelectorAll('style')].map((node) => node.outerHTML).join('\n'),
        bodyAttributes,
        slots: report,
      };
    }, definitions.map((def) => ({ ...def, fields: slotFields(def.id) })));
  } finally {
    await tab.close();
  }
}

async function bakeTemplates({ browser, site, year, record }) {
  const templateDir = path.join(ASSETS_ROOT, site.domain, String(year), 'templates');
  await fs.mkdir(templateDir, { recursive: true });
  const entries = {};
  for (const page of site.pages) {
    const pageInfo = record.pages?.[page.id];
    if (!pageInfo || pageInfo.provenance !== 'wayback-id_' || !pageInfo.timestamp) continue;
    const snapshotPath = path.join(DB_ROOT, site.domain, String(year), 'snapshots', page.id,
      `${pageInfo.timestamp}.html`);
    let source;
    try { source = await fs.readFile(snapshotPath, 'utf8'); } catch { continue; }
    if (!/<html|<!doctype/i.test(source.slice(0, 2000))) continue;
    const definitions = slotDefinitions(site, page);
    // Annotate the archived DOM before rewriting URLs so asset-bearing
    // selectors still see the original Wayback-era src/href values.
    const annotated = await annotateTemplate(browser, neutraliseHistoricalHtml(source), definitions);
    annotated.html = rewriteTemplateAssets(annotated.html, { assets: record.assets || [], page, site, year });
    for (const slot of annotated.slots) {
      if (slot.mode === 'list') slot.fields = slot.fields || slotFields(slot.id);
      else delete slot.fields;
    }
    const htmlPath = path.join(templateDir, `${page.id}.html`);
    const specPath = path.join(templateDir, `${page.id}.slots.json`);
    await fs.writeFile(htmlPath, annotated.html);
    const spec = {
      schema: 2,
      domain: site.domain,
      year,
      page: page.id,
      template: {
        path: path.relative(ROOT, htmlPath).replace(/\\/g, '/'),
        sha256: sha256(annotated.html),
        timestamp: pageInfo.timestamp,
        archiveUrl: pageInfo.archiveUrl || null,
        provenance: 'wayback-id_',
        styles: annotated.styles,
        bodyAttributes: annotated.bodyAttributes,
      },
      slots: annotated.slots,
    };
    await fs.writeFile(specPath, `${JSON.stringify(spec, null, 2)}\n`);
    entries[page.id] = {
      templatePath: spec.template.path,
      slotSpecPath: path.relative(ROOT, specPath).replace(/\\/g, '/'),
      sha256: spec.template.sha256,
      timestamp: spec.template.timestamp,
      archiveUrl: spec.template.archiveUrl,
      provenance: 'wayback-id_',
    };
    log('TEMPLATE', `${site.domain}/${year}/${page.id}: ${entries[page.id].templatePath} ` +
      `(${annotated.slots.filter((slot) => slot.status === 'tagged').length}/${annotated.slots.length} slots tagged)`);
  }
  return entries;
}

async function templatesComplete(site, year, record) {
  if (!record?.pages) return false;
  const templateDir = path.join(ASSETS_ROOT, site.domain, String(year), 'templates');
  const checks = await Promise.all(site.pages.map(async (page) => {
    const info = record.pages[page.id];
    if (!info || info.provenance !== 'wayback-id_' || !info.timestamp) return true;
    const html = await fs.access(path.join(templateDir, `${page.id}.html`)).then(() => true, () => false);
    const spec = await fs.access(path.join(templateDir, `${page.id}.slots.json`)).then(() => true, () => false);
    return html && spec;
  }));
  return checks.every(Boolean);
}

async function collectTemplatesFromDisk() {
  const collected = {};
  for (const site of manifest.sites.filter((entry) => entry.enabled)) {
    for (const year of manifest.years) {
      const templateDir = path.join(ASSETS_ROOT, site.domain, String(year), 'templates');
      for (const page of site.pages) {
        const htmlPath = path.join(templateDir, `${page.id}.html`);
        const specPath = path.join(templateDir, `${page.id}.slots.json`);
        try {
          const [html, specText] = await Promise.all([fs.readFile(htmlPath, 'utf8'), fs.readFile(specPath, 'utf8')]);
          const spec = JSON.parse(specText);
          if (spec.provenance && spec.provenance !== 'wayback-id_') continue;
          collected[site.domain] ||= {};
          collected[site.domain][year] ||= {};
          collected[site.domain][year][page.id] = {
            templatePath: spec.template.path,
            slotSpecPath: path.relative(ROOT, specPath).replace(/\\/g, '/'),
            sha256: sha256(html),
            timestamp: spec.template.timestamp,
            archiveUrl: spec.template.archiveUrl,
            provenance: 'wayback-id_',
            styles: spec.template.styles || '',
            bodyAttributes: spec.template.bodyAttributes || {},
            html,
            slots: spec.slots || [],
          };
        } catch { /* no template for this page/year */ }
      }
    }
  }
  return collected;
}

async function writeSiteTemplatesIndex(templates) {
  const body = `/* Generated by scripts/bake_sites.mjs — do not edit by hand. */\n` +
    `window.TimetravelSiteTemplates = ${JSON.stringify(templates, null, 2)};\n`;
  await fs.writeFile(path.join(ASSETS_ROOT, 'site_templates.js'), body);
  const pages = Object.values(templates).reduce((sum, years) =>
    sum + Object.values(years).reduce((count, entries) => count + Object.keys(entries).length, 0), 0);
  log('DONE', `runtime raw-template index (${pages} pages) -> assets/sites/site_templates.js`);
}

async function harvestAssets({ site, year, snapshots, htmlSources }) {
  const candidates = new Map();
  for (const source of htmlSources) {
    for (const url of extractAssetUrls(source.html, source.archiveUrl)) {
      const slot = slotName(url);
      if (!candidates.has(slot)) candidates.set(slot, { slot, urls: [] });
      if (!candidates.get(slot).urls.includes(url)) candidates.get(slot).urls.push(url);
    }
  }
  // Logos first, then stylesheets, then a bounded set of visual assets.
  const ordered = [...candidates.values()].sort((a, b) => {
    const rank = (slot) => /^logo/.test(slot) ? 0 : slot === 'stylesheet' ? 1
      : /button|background|progress/.test(slot) ? 2 : 3;
    return rank(a.slot) - rank(b.slot) || a.slot.localeCompare(b.slot);
  }).slice(0, Number(manifest.assetSnapshotsPerSlot || 8));

  const stamps = sampledRows(snapshots, 4).map((row) => row.timestamp);
  const outDir = path.join(ASSETS_ROOT, site.domain, String(year));
  await fs.mkdir(outDir, { recursive: true });

  const results = await mapWithConcurrency(ordered, 3, async (candidate) => {
    const jobs = [];
    for (const url of candidate.urls.slice(0, 2)) {
      for (const timestamp of stamps) {
        jobs.push({ url, timestamp, archiveUrl: rawUrl(timestamp, url), preferred: url === candidate.urls[0] });
      }
    }
    const downloaded = await mapWithConcurrency(jobs.slice(0, 8), 3, async (job) => {
      const result = await request(job.archiveUrl, { tries: 2, timeout: 25000, binary: true });
      if (!result.ok || !validAsset(job.url, result.body)) return null;
      return { ...job, buffer: result.body, hash: sha256(result.body), mime: detectMime(job.url, result.body) };
    });
    const eligible = downloaded.filter(Boolean);
    if (!eligible.length) return null;
    const groups = new Map();
    for (const item of eligible) {
      const group = groups.get(item.hash) || {
        hash: item.hash, count: 0, preferredCount: 0, bytes: item.buffer.length,
        mime: item.mime, url: item.url, archiveUrl: item.archiveUrl, timestamp: item.timestamp,
      };
      group.count += 1;
      if (item.preferred) group.preferredCount += 1;
      groups.set(item.hash, group);
    }
    const winner = [...groups.values()].sort((a, b) =>
      b.count - a.count || b.preferredCount - a.preferredCount || b.bytes - a.bytes)[0];
    const ext = extensionFor(winner.url, winner.mime);
    const filename = `${candidate.slot}_${shortHash(winner.hash)}${ext}`;
    await fs.writeFile(path.join(outDir, filename), eligible.find((item) => item.hash === winner.hash).buffer);
    log('ASSET', `${site.domain}/${year} ${candidate.slot} ${filename} (majority ${winner.count}/${eligible.length})`);
    return {
      slot: candidate.slot,
      file: `assets/sites/${site.domain}/${year}/${filename}`,
      sha256: winner.hash,
      majorityCount: winner.count,
      sampled: eligible.length,
      mime: winner.mime,
      urls: candidate.urls,
      sourceUrl: winner.url,
      archiveUrl: winner.archiveUrl,
      distribution: [...groups.values()].sort((a, b) => b.count - a.count)
        .map(({ hash, count, mime }) => ({ hash, count, mime })),
    };
  });
  return results.filter(Boolean);
}

function pngPalette(buffer, colors = 8) {
  try {
    const png = PNG.sync.read(buffer);
    const counts = new Map();
    for (let index = 0; index < png.data.length; index += 4 * 17) {
      const r = Math.round(png.data[index] / 16) * 16;
      const g = Math.round(png.data[index + 1] / 16) * 16;
      const b = Math.round(png.data[index + 2] / 16) * 16;
      const key = `${r},${g},${b}`;
      counts.set(key, (counts.get(key) || 0) + 1);
    }
    const total = [...counts.values()].reduce((sum, value) => sum + value, 0) || 1;
    return [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, colors).map(([rgb, count]) => {
      const [r, g, b] = rgb.split(',').map(Number);
      return { rgb, hex: `#${[r, g, b].map((value) => value.toString(16).padStart(2, '0')).join('')}`, ratio: count / total };
    });
  } catch {
    return [];
  }
}

async function readFingerprintFromPng(buffer) {
  const palette = pngPalette(buffer);
  return {
    palette,
    mastheadHeight: null,
    logoRect: null,
    columnLayout: { columns: null, widths: [], source: 'image-only' },
    derivedFromImageOnly: true,
  };
}

async function fingerprintPage(page, selectors) {
  return page.evaluate((pageSelectors) => {
    const rect = (value) => {
      if (!value) return null;
      const box = value.getBoundingClientRect();
      return { x: Math.round(box.x), y: Math.round(box.y), width: Math.round(box.width), height: Math.round(box.height) };
    };
    const first = (list) => {
      for (const selector of String(list || '').split(',').map((value) => value.trim()).filter(Boolean)) {
        const node = document.querySelector(selector);
        if (node) return node;
      }
      return null;
    };
    const masthead = first(pageSelectors.masthead);
    const logo = first(pageSelectors.logo);
    const main = first(pageSelectors.results || pageSelectors.player || pageSelectors.searchForm || 'main');
    const children = main ? [...main.children].filter((node) => {
      const box = node.getBoundingClientRect();
      return box.width > 40 && box.height > 20;
    }).slice(0, 6).map((node) => rect(node)) : [];
    return {
      title: document.title || '',
      mastheadHeight: rect(masthead)?.height || null,
      logoRect: rect(logo),
      columnLayout: {
        columns: children.length,
        widths: children.map((box) => box.width),
        source: 'dom',
      },
      bodyBackground: getComputedStyle(document.body || document.documentElement).backgroundColor || '',
    };
  }, selectors);
}

function userGroundTruthFiles(yearDir, pageId) {
  return [
    `${pageId}_ref.user.png`,
    `${pageId}_user_ref.png`,
    `user_${pageId}.png`,
  ];
}

async function captureScreenshots({ browser, site, year, snapshots, pageDir, page }) {
  const yearDir = path.join(DB_ROOT, site.domain, String(year));
  await fs.mkdir(pageDir, { recursive: true });
  const output = path.join(yearDir, `${page.id}_ref.png`);
  let usedUser = false;
  for (const filename of userGroundTruthFiles(yearDir, page.id)) {
    const userPath = path.join(yearDir, filename);
    try {
      const buffer = await fs.readFile(userPath);
      await fs.writeFile(output, buffer);
      usedUser = true;
      log('GROUND-TRUTH', `${site.domain}/${year}/${page.id}: using user drop ${filename}`);
      break;
    } catch { /* no user drop */ }
  }
  if (usedUser) {
    const buffer = await fs.readFile(output);
    return {
      path: path.relative(ROOT, output).replace(/\\/g, '/'),
      sha256: sha256(buffer),
      width: PNG.sync.read(buffer).width,
      height: PNG.sync.read(buffer).height,
      provenance: 'user-drop',
      archiveUrl: null,
      timestamp: null,
      fingerprint: await readFingerprintFromPng(buffer),
    };
  }

  const chosen = sampledRows(snapshots, 4);
  const context = await browser.newContext({
    viewport: manifest.viewport,
    locale: 'en-US',
    colorScheme: 'light',
    deviceScaleFactor: 1,
  });
  const tab = await context.newPage();
  let lastError = '';
  try {
    for (const { timestamp } of chosen) {
      const archiveUrl = rawUrl(timestamp, page.url);
      try {
        const response = await tab.goto(archiveUrl, { waitUntil: 'domcontentloaded', timeout: 25000 });
        if (!response || response.status() >= 400) throw new Error(`HTTP ${response?.status() || 0}`);
        await tab.waitForTimeout(900);
        const title = await tab.title().catch(() => '');
        if (/wayback machine|error|not found/i.test(title) && !/youtube|google/i.test(title)) {
          throw new Error(`archive error page: ${title}`);
        }
        const fingerprintDom = await fingerprintPage(tab, page.selectors || {});
        const buffer = await tab.screenshot({ animations: 'disabled' });
        const stats = pngPalette(buffer, 4);
        if (!stats.length || (stats[0]?.ratio || 0) > 0.995) throw new Error('blank screenshot');
        await fs.writeFile(output, buffer);
        const png = PNG.sync.read(buffer);
        log('GROUND-TRUTH', `${site.domain}/${year}/${page.id}: ${path.relative(ROOT, output).replace(/\\/g, '/')} (${png.width}x${png.height}, ${timestamp})`);
        return {
          path: path.relative(ROOT, output).replace(/\\/g, '/'),
          sha256: sha256(buffer),
          width: png.width,
          height: png.height,
          provenance: 'wayback-id_',
          archiveUrl,
          timestamp,
          fingerprint: { ...fingerprintDom, palette: stats },
        };
      } catch (error) {
        lastError = error.message;
      }
    }
  } finally {
    await context.close();
  }
  throw new Error(`no archived screenshot (${lastError || 'unreachable'})`);
}

function tokenScreenshot(year, site, page) {
  const dark = year >= 2011;
  const accent = site.domain === 'google.com'
    ? (year <= 2009 ? '#4285f4' : '#1a73e8')
    : (year <= 2007 ? '#cc0000' : '#cc181e');
  const title = site.domain === 'google.com' ? 'Google' : 'YouTube';
  return `<!doctype html><html><head><meta charset="utf-8"><style>
    *{box-sizing:border-box}html,body{margin:0;height:100%;font:${year <= 2011 ? '13px Arial,Helvetica,sans-serif' : '14px Roboto,Arial,sans-serif'};background:${dark ? '#212121' : '#ffffff'};color:${dark ? '#eee' : '#111'}}
    header{height:${year <= 2011 ? 60 : 64}px;border-bottom:1px solid ${dark ? '#3c3c3c' : '#e5e5e5'};display:flex;align-items:center;padding:0 40px;font-size:28px;font-weight:700;color:${accent};background:${dark ? '#212121' : '#f8f8f8'}}
    main{width:960px;margin:48px auto}.card{height:64px;border-bottom:1px solid ${dark ? '#3c3c3c' : '#eee'};padding:14px 0}.link{color:${dark ? '#8ab4f8' : '#1a0dab'};font-size:18px;text-decoration:underline}.url{color:#008000;font-size:13px;margin-top:4px}.snippet{margin-top:4px;color:${dark ? '#aaa' : '#444'}}
    .logo{letter-spacing:-1px}.buttons{display:flex;gap:8px;margin-top:24px}.buttons span{border:1px solid #ccc;background:#f1f1f1;padding:7px 14px;border-radius:2px;color:#222}
  </style></head><body><header><span class="logo">${title}</span></header><main>
  ${page.id === 'home' ? `<h1>${title} ${year}</h1><div class="buttons"><span>${site.domain === 'google.com' ? 'Google Search' : 'Browse'}</span><span>${site.domain === 'google.com' ? "I'm Feeling Lucky" : 'Search'}</span></div>` : ''}
  ${Array.from({ length: 10 }, (_, index) => `<div class="card"><div class="link">Archived result ${index + 1} — ${title} ${year}</div><div class="url">https://web.archive.org/${year}/</div><div class="snippet">Time-locked reference snapshot for ${page.id}.</div></div>`).join('')}
  </main></body></html>`;
}

async function ensureTokenScreenshot({ browser, site, year, page, yearDir, reason }) {
  const output = path.join(yearDir, `${page.id}_ref.png`);
  const context = await browser.newContext({ viewport: manifest.viewport, colorScheme: 'light' });
  const tab = await context.newPage();
  await tab.setContent(tokenScreenshot(year, site, page), { waitUntil: 'load' });
  const buffer = await tab.screenshot({ animations: 'disabled' });
  await context.close();
  await fs.writeFile(output, buffer);
  log('FALLBACK', `${site.domain}/${year}/${page.id}: token reference (${reason})`);
  return {
    path: path.relative(ROOT, output).replace(/\\/g, '/'),
    sha256: sha256(buffer),
    width: PNG.sync.read(buffer).width,
    height: PNG.sync.read(buffer).height,
    provenance: 'token-recreation',
    archiveUrl: null,
    timestamp: null,
    reason,
    fingerprint: await readFingerprintFromPng(buffer),
  };
}

async function writeSiteAssetsIndex(assetIndex) {
  const bySite = {};
  for (const entry of assetIndex) {
    bySite[entry.domain] ||= {};
    bySite[entry.domain][entry.year] ||= {};
    bySite[entry.domain][entry.year][entry.slot] = {
      path: entry.file,
      sha256: entry.sha256,
      majorityCount: entry.majorityCount,
    };
  }
  const body = `/* Generated by scripts/bake_sites.mjs — do not edit by hand. */\n` +
    `window.TimetravelSiteAssets = ${JSON.stringify(bySite, null, 2)};\n`;
  await fs.writeFile(path.join(ASSETS_ROOT, 'site_assets.js'), body);
  log('DONE', `runtime site asset index -> assets/sites/site_assets.js`);
}

async function main() {
  log('INFO', `Baking ${sites.length} site(s) × ${years.length} year(s) from ${manifest.sites.length} configured domains`);
  await fs.mkdir(DB_ROOT, { recursive: true });
  await fs.mkdir(ASSETS_ROOT, { recursive: true });
  const browser = (TEMPLATES_ONLY || !SKIP_SCREENSHOTS) ? await chromium.launch({ headless: true }) : null;
  const index = [];
  const fingerprints = {};
  try {
    for (const site of sites) {
      for (const year of years) {
        const yearDir = path.join(DB_ROOT, site.domain, String(year));
        const fingerprintPath = path.join(yearDir, 'fingerprint.json');
        await fs.mkdir(yearDir, { recursive: true });
        const allPages = site.pages;
        const pagesToBake = ONLY_PAGES ? allPages.filter((page) => ONLY_PAGES.includes(page.id)) : allPages;
        let existing = null;
        try { existing = JSON.parse(await fs.readFile(fingerprintPath, 'utf8')); } catch { /* rebuild */ }
        if (TEMPLATES_ONLY && !existing) {
          log('FALLBACK', `${site.domain}/${year}: no fingerprint to compile templates from`);
          continue;
        }
        if (!FORCE && existing && pagesToBake.length) {
          const complete = (await Promise.all(pagesToBake.map(async (page) => {
            const referencePath = existing.pages?.[page.id]?.path;
            if (!referencePath) return false;
            return fs.access(path.join(ROOT, referencePath)).then(() => true, () => false);
          }))).every(Boolean);
          const templatesReady = await templatesComplete(site, year, existing);
          if (complete && templatesReady) {
            index.push(...(existing.assets || []));
            fingerprints[`${site.domain}/${year}`] = existing;
            log('SKIP', `${site.domain}/${year} ${pagesToBake.map((page) => page.id).join(',')} already baked (use --force)`);
            continue;
          }
          log('INFO', `${site.domain}/${year}: recompiling missing raw templates`);
        }

        let snapshots = [];
        let allRows = [];
        let htmlSources = [];
        if (!TEMPLATES_ONLY) {
          snapshots = (await Promise.all(pagesToBake.map(async (page) => ({
            page,
            rows: await cdxSnapshots({ url: page.cdxUrl || page.url, year, limit: manifest.snapshotLimit }),
          }))));
          allRows = [...new Map(snapshots.flatMap(({ rows }) => rows)
            .map((row) => [`${row.timestamp}|${row.original}`, row])).values()];
          for (const { page, rows } of snapshots) {
            for (const row of sampledRows(rows, 6)) {
              const archiveUrl = rawUrl(row.timestamp, page.url);
              const result = await request(archiveUrl, { tries: 2, timeout: 35000, binary: true });
              const html = result.ok ? result.body.toString('utf8') : '';
              if (!result.ok || !/<html|<!doctype/i.test(html.slice(0, 2000))) continue;
              const pageDir = path.join(yearDir, 'snapshots', page.id);
              await fs.mkdir(pageDir, { recursive: true });
              await fs.writeFile(path.join(pageDir, `${row.timestamp}.html`), result.body);
              htmlSources.push({ page, timestamp: row.timestamp, archiveUrl, html });
            }
          }
          log('INFO', `${site.domain}/${year}: ${htmlSources.length} raw id_ pages, ${allRows.length} CDX rows`);
        }
        let assets = existing?.assets || [];
        if (!TEMPLATES_ONLY && htmlSources.length) {
          assets = await harvestAssets({ site, year, snapshots: allRows, htmlSources });
        }
        const pages = { ...(existing?.pages || {}) };
        if (!TEMPLATES_ONLY && !SKIP_SCREENSHOTS) {
          for (const page of pagesToBake) {
            const pageRows = snapshots.find((item) => item.page.id === page.id)?.rows || allRows;
            if (pageRows.length) {
              try {
                pages[page.id] = await captureScreenshots({ browser, site, year, snapshots: pageRows, pageDir: yearDir, page });
              } catch (error) {
                pages[page.id] = await ensureTokenScreenshot({ browser, site, year, page, yearDir, reason: error.message });
              }
            } else {
              pages[page.id] = await ensureTokenScreenshot({ browser, site, year, page, yearDir, reason: 'no CDX snapshots' });
            }
          }
        }
        const mergedAssets = [...(existing?.assets || []), ...assets]
          .filter((asset, position, list) => list.findIndex((item) => item.slot === asset.slot) === position);
        const templates = await bakeTemplates({ browser, site, year, record: { ...(existing || {}), pages, assets: mergedAssets } });
        const record = {
          domain: site.domain,
          year,
          generatedAt: new Date().toISOString(),
          snapshotLimit: manifest.snapshotLimit,
          deduplication: 'exact-sha256-majority',
          slotTemplateSchema: 2,
          pages,
          assets: mergedAssets,
          templates,
        };
        await fs.writeFile(fingerprintPath, `${JSON.stringify(record, null, 2)}\n`);
        index.push(...mergedAssets.map((asset) => ({ ...asset, domain: site.domain, year })));
        fingerprints[`${site.domain}/${year}`] = record;
      }
    }
  } finally {
    if (browser) await browser.close();
  }
  // Rebuild the complete index from every on-disk fingerprint. Filtered runs
  // (--year / --pages) must never drop assets or fingerprints baked earlier.
  const completeIndex = [];
  const completeFingerprints = {};
  const allEnabledSites = manifest.sites.filter((site) => site.enabled);
  for (const site of allEnabledSites) {
    for (const year of manifest.years) {
      const file = path.join(DB_ROOT, site.domain, String(year), 'fingerprint.json');
      try {
        const record = JSON.parse(await fs.readFile(file, 'utf8'));
        completeFingerprints[`${site.domain}/${year}`] = record;
        completeIndex.push(...(record.assets || []).map((asset) => ({ ...asset, domain: site.domain, year })));
      } catch { /* this site/year has not been baked yet */ }
    }
  }
  await writeSiteAssetsIndex(completeIndex);
  const templates = await collectTemplatesFromDisk();
  await writeSiteTemplatesIndex(templates);
  const dbIndex = {
    schema: 2,
    generatedAt: new Date().toISOString(),
    manifest: 'sites_manifest.json',
    viewport: manifest.viewport,
    userDropNames: ['<page>_ref.user.png', '<page>_user_ref.png', 'user_<page>.png'],
    siteAssetsScript: manifest.output.siteAssetsScript,
    siteTemplatesScript: manifest.output.siteTemplatesScript,
    sites: allEnabledSites,
    years: manifest.years,
    fingerprints: completeFingerprints,
  };
  await fs.writeFile(path.join(DB_ROOT, 'index.json'), `${JSON.stringify(dbIndex, null, 2)}\n`);
  const ways = Object.values(completeFingerprints).flatMap((entry) => Object.values(entry.pages || {}))
    .reduce((counts, entry) => { counts[entry.provenance] = (counts[entry.provenance] || 0) + 1; return counts; }, {});
  await fs.writeFile(path.join(DB_ROOT, 'bake_log.txt'), logLines.join('\n') + '\n');
  log('DONE', `ground truth: ${Object.values(ways).reduce((sum, value) => sum + value, 0)} screenshots (${Object.entries(ways).map(([key, value]) => `${key}=${value}`).join(', ')})`);
  log('DONE', `ground-truth index -> build/ground_truth_db/index.json`);
}

await main();
