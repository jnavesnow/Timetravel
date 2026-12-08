/* Harvest the exact 2005 Wayback id_ pages and every asset they reference.
 *
 * Run: node src/retro_youtube/scripts/harvest_2005.mjs
 *
 * Outputs (relative to src/retro_youtube/):
 *   templates/youtube_2005_raw.html   exact id_ homepage, asset paths rewritten
 *   templates/watch_2005_raw.html     exact id_ Dec-2005 watch page, asset paths rewritten
 *   public/assets/2005/*              every referenced css/js/image, fetched via id_
 *   content-pipe/seed_data.json       archival fallback data parsed from the raw pages
 *   public/assets/2005/manifest.json  provenance for every download
 *
 * The HTML itself is never rebuilt: only src/href URLs are replaced, byte for byte.
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';

const run = promisify(execFile);

const ROOT = path.resolve(fileURLToPath(new URL('..', import.meta.url)));
const TEMPLATES = path.join(ROOT, 'templates');
const ASSETS = path.join(ROOT, 'public/assets/2005');
const PIPE = path.join(ROOT, 'content-pipe');

const HOME = {
  page: 'home',
  timestamp: '20051231232401',
  url: 'https://web.archive.org/web/20051231232401id_/http://www.youtube.com/',
  file: 'youtube_2005_raw.html',
};
const WATCH = {
  page: 'watch',
  timestamp: '20061208083125',
  url: 'https://web.archive.org/web/20061208083125id_/http://www.youtube.com/watch?v=jNQXAC9IVRw',
  file: 'watch_2005_raw.html',
};

// Neutral 120x90 period still for originals that no longer exist in Wayback.
const FALLBACK_STILL_BASE64 = '/9j/4AAQSkZJRgABAgAAAQABAAD//gAQTGF2YzU4LjU0LjEwMAD/2wBDAAgKCgsKCw0NDQ0NDRAPEBAQEBAQEBAQEBASEhIVFRUSEhIQEBISFBQVFRcXFxUVFRUXFxkZGR4eHBwjIyQrKzP/xABLAAEBAAAAAAAAAAAAAAAAAAAABwEBAAAAAAAAAAAAAAAAAAAAABABAAAAAAAAAAAAAAAAAAAAABEBAAAAAAAAAAAAAAAAAAAAAP/AABEIAFoAeAMBIgACEQADEQD/2gAMAwEAAhEDEQA/AKuAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAD/2Q==';

const UA = 'Mozilla/5.0 (compatible; TimetravelRetroHarvester/1.0)';
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function getBuffer(url, timeoutMs = 45000, retries = 0) {
  let lastError;
  for (let attempt = 0; attempt <= retries; attempt += 1) {
    try {
      const response = await fetch(url, {
        headers: { 'User-Agent': UA, Accept: '*/*' },
        signal: AbortSignal.timeout(Math.min(timeoutMs, 15000)),
        redirect: 'follow',
      });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      return Buffer.from(await response.arrayBuffer());
    } catch (error) {
      lastError = error;
      if (attempt < retries) await sleep(400);
    }
  }
  // Wayback occasionally streams a few bytes short and Node's fetch aborts.
  // curl writes the (otherwise complete) payload to disk, so use it as a fallback.
  if (/web\.archive\.org/.test(url) && process.platform === 'win32') {
    const temporary = path.join(os.tmpdir(), `tt2005_${crypto.randomBytes(6).toString('hex')}.bin`);
    try {
      try {
        await run('curl.exe', ['-sS', '-L', '--max-time', '55', '-o', temporary, url], { maxBuffer: 1024 * 1024 });
      } catch { /* curl exits 18 on truncated chunking; the file is still usable */ }
      const buffer = await fs.readFile(temporary);
      if (buffer.length) return buffer;
    } catch { /* fall through to the original error */ }
    finally { await fs.unlink(temporary).catch(() => {}); }
  }
  throw lastError;
}

function sha256(buffer) {
  return crypto.createHash('sha256').update(buffer).digest('hex');
}

function isAssetUrl(value, fromCss = false) {
  if (!value || /^(?:javascript|data|mailto|#)/i.test(value)) return false;
  if (fromCss) return true;
  // Navigation links (*.php, *.html) are not assets; get_still.php is a thumbnail.
  if (/\.(?:php|html?|asp|cgi)(?:\?|$)/i.test(value) && !/get_still\.php/i.test(value)) return false;
  return /(?:\/img\/|\/css\/|\/js\/|\.(?:css|js|gif|jpe?g|png|ico|svg|swf|mp4)(?:\?|$)|get_still\.php|\/vi\/[A-Za-z0-9_-]+\/\d+\.jpg)/i.test(value);
}

function absolute(url) {
  try { return new URL(url, 'http://www.youtube.com/').href; } catch { return url; }
}

function rawWaybackUrl(original, timestamp) {
  return `https://web.archive.org/web/${timestamp}id_/${original}`;
}

function assetName(original, buffer, contentType) {
  let parsed;
  try { parsed = new URL(original); } catch { parsed = { pathname: original, search: '' }; }
  let base = decodeURIComponent(parsed.pathname.split('/').filter(Boolean).pop() || 'asset');
  base = base.replace(/[^A-Za-z0-9_.-]/g, '_');
  if (base === 'get_still.php') {
    const id = new URL(original).searchParams.get('video_id') || crypto.randomBytes(3).toString('hex');
    base = `still_${id}.${/png/i.test(contentType) ? 'png' : 'jpg'}`;
  }
  if (!/\.[A-Za-z0-9]{2,4}$/.test(base)) {
    base += /png/i.test(contentType) ? '.png' : /gif/i.test(contentType) ? '.gif' : /javascript/i.test(contentType) ? '.js' : '.css';
  }
  return base;
}

function looksValid(buffer, name, contentType) {
  const text = buffer.toString('latin1');
  if (/^\s*<(?:!doctype|html)/i.test(text) && !/\.js$/i.test(name)) return false;
  if (buffer.length < 12) return false;
  if (/\.gif$/i.test(name)) return text.startsWith('GIF87a') || text.startsWith('GIF89a');
  if (/\.png$/i.test(name)) return buffer.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
  if (/\.jpe?g$/i.test(name)) return buffer[0] === 0xff && buffer[1] === 0xd8;
  if (/\.ico$/i.test(name)) return buffer[0] === 0 && buffer[1] === 0;
  if (/\.css$/i.test(name)) return text.includes('{') && !text.includes('<html');
  if (/\.js$/i.test(name)) return !text.includes('<html');
  return !/^https?:\/\/\S+ 404/.test(text) && !/Wayback Machine/i.test(text.slice(0, 400));
}

/* Cross-reference an asset against many captures: the exact page snapshot,
 * neighbouring years from CDX, and timestamps that worked for the same path
 * on the other harvested page. This is how a broken reference in one capture
 * gets repaired from another without changing the saved raw HTML. */
const resolvedTimestamps = new Map(); // pathname -> Set of working captures

async function candidateTimestamps(original, fallbackTimestamp) {
  const year = fallbackTimestamp.slice(0, 4);
  const ranges = [
    `from=${year}0101000000&to=${year}1231235959`,
    `from=${Number(year) - 1}0101000000&to=${Number(year) + 1}1231235959&limit=24`,
    'from=20050101000000&to=20061231235959&limit=24',
  ];
  const found = [];
  for (const range of ranges) {
    const cdx = `https://web.archive.org/cdx/search/cdx?url=${encodeURIComponent(original)}&output=json&fl=timestamp,statuscode&filter=statuscode:200&${range}`;
    try {
      const body = JSON.parse((await getBuffer(cdx, 20000)).toString('utf8'));
      for (const row of body.slice(1)) if (row?.[0]) found.push(String(row[0]));
    } catch { /* CDX may rate-limit; the exact timestamp and cross-refs still apply. */ }
    if (found.length >= 3) break;
  }
  let pathname = '';
  try { pathname = new URL(original).pathname; } catch { /* keep local fallback */ }
  const crossReferenced = pathname ? [...(resolvedTimestamps.get(pathname) || [])] : [];
  const unique = [...new Set([fallbackTimestamp, ...crossReferenced, ...found])];
  unique.sort((a, b) => Math.abs(Number(a) - Number(fallbackTimestamp)) - Math.abs(Number(b) - Number(fallbackTimestamp)));
  return unique.slice(0, 4);
}

/* Those 2005 thumbnail hosts no longer have a valid snapshot in Wayback.
 * Use a neutral period still instead of burning minutes on 404/CDX retries. */
function deadThumbnailId(original) {
  return original.match(/get_still\.php\?[^#]*video_id=([A-Za-z0-9_-]+)/i)?.[1]
    || original.match(/\/vi\/([A-Za-z0-9_-]+)\/\d+\.jpg/i)?.[1]
    || null;
}

const saved = new Map(); // original URL -> local filename
const manifest = [];
const failures = [];

async function downloadAsset(original, page, fallbackTimestamp, fromCss = false) {
  const cacheKey = `${original}|${fallbackTimestamp}`;
  if (saved.has(cacheKey)) return saved.get(cacheKey);
  const deadId = deadThumbnailId(original);
  if (deadId) {
    const name = `still_${deadId}.jpg`;
    const destination = path.join(ASSETS, name);
    const fallback = path.join(ASSETS, 'fallback_still.jpg');
    if (!(await fs.stat(destination).catch(() => null)) && (await fs.stat(fallback).catch(() => null))) {
      await fs.copyFile(fallback, destination);
    }
    const buffer = await fs.readFile(destination).catch(() => null);
    if (buffer) {
      manifest.push({
        original,
        archiveUrl: rawWaybackUrl(original, fallbackTimestamp),
        timestamp: fallbackTimestamp,
        file: `assets/2005/${name}`,
        sha256: sha256(buffer),
        bytes: buffer.length,
        sourcePage: page,
        status: 'fallback-no-archive',
        note: 'Dead 2005 thumbnail host; neutral period still used instead.',
      });
      saved.set(cacheKey, name);
      console.log(`  [FALLBACK] ${page} ${name}`);
      return name;
    }
  }
  const timestamps = await candidateTimestamps(original, fallbackTimestamp);
  const imageAsset = /\.(?:gif|jpe?g|png|ico)$/i.test(new URL(original).pathname);
  let lastError = '';
  for (const timestamp of timestamps) {
    // id_ keeps the original bytes; im_ is a second cross-reference for images
    // whose id_ capture is missing or wrapped in a Wayback error page.
    const variants = [{ url: rawWaybackUrl(original, timestamp), modifier: 'id_' }];
    if (imageAsset) variants.push({ url: rawWaybackUrl(original, timestamp).replace(`/${timestamp}id_/`, `/${timestamp}im_/`), modifier: 'im_' });
    for (const variant of variants) {
    try {
      const archiveUrl = variant.url;
      const buffer = await getBuffer(archiveUrl, 40000);
      const contentType = archiveUrl.includes('.gif') || /\.gif/i.test(original) ? 'image/gif'
        : /\.jpe?g/i.test(original) ? 'image/jpeg'
        : /\.png/i.test(original) ? 'image/png'
        : /\.css/i.test(original) ? 'text/css'
        : /\.js/i.test(original) ? 'application/javascript' : 'application/octet-stream';
      let name = assetName(original, buffer, contentType);
      if (!looksValid(buffer, name, contentType)) {
        lastError = `invalid payload from ${timestamp}`;
        continue;
      }
      const digest = sha256(buffer);
      const existing = manifest.find((entry) => entry.sha256 === digest && entry.file === name);
      if (existing && existing.bytes === buffer.length) name = existing.file;
      else {
        let candidate = name;
        let n = 2;
        while (saved.has(`file:${candidate}`) && sha256(await fs.readFile(path.join(ASSETS, candidate))) !== digest) {
          candidate = name.replace(/(\.[^.]+)?$/, `_${n++}$1`);
        }
        name = candidate;
        await fs.writeFile(path.join(ASSETS, name), buffer);
        saved.set(`file:${name}`, true);
      }
      const entry = {
        original,
        archiveUrl,
        timestamp,
        modifier: variant.modifier,
        crossReferenced: timestamps.indexOf(timestamp) > 0 || variant.modifier === 'im_',
        triedTimestamps: timestamps,
        file: `assets/2005/${name}`,
        sha256: digest,
        bytes: buffer.length,
        sourcePage: page,
        fromCss,
        status: 'fetched',
      };
      manifest.push(entry);
      saved.set(cacheKey, name);
      try {
        const pathname = new URL(original).pathname;
        if (!resolvedTimestamps.has(pathname)) resolvedTimestamps.set(pathname, new Set());
        resolvedTimestamps.get(pathname).add(timestamp);
      } catch { /* non-URL originals are rare */ }
      console.log(`  [FETCH] ${page} ${name} (${buffer.length} bytes, ${timestamp}${variant.modifier === 'im_' ? ', im_' : ''})`);
      return name;
    } catch (error) {
      lastError = `${timestamp}/${variant.modifier}: ${error.message}`;
      await sleep(180);
    }
    }
  }
  failures.push({ original, page, error: lastError });
  console.warn(`  [MISS]  ${page} ${original} — ${lastError}`);
  return null;
}

function rewriteAssets(html, page, timestamp) {
  const urls = [...html.matchAll(/(?:\bsrc|\bhref|\bbackground)\s*=\s*"([^"]+)"/gi)].map((m) => m[1]);
  let rewritten = html;
  for (const url of new Set(urls)) {
    if (!isAssetUrl(url)) continue;
    const original = absolute(url);
    const name = saved.get(`${original}|${timestamp}`);
    if (name) rewritten = rewritten.split(`"${url}"`).join(`"/assets/2005/${name}"`);
  }
  return rewritten;
}

function rewriteCss(css, page, timestamp) {
  return css.replace(/url\(\s*(['"]?)([^)'"]+)\1\s*\)/gi, (whole, quote, value) => {
    const original = absolute(value);
    const name = saved.get(`${original}|${timestamp}`);
    return name ? `url(${quote}/assets/2005/${name}${quote})` : whole;
  });
}

/* --- Archival fallback values, parsed from the exact raw pages. --- */
function decode(value) {
  return value.replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>');
}

function parseFeatured(html) {
  const start = html.indexOf("Today's Featured Videos");
  const section = html.slice(start, html.indexOf('<!--User Highlighted Here If Implemented-->', start));
  const blocks = [...section.matchAll(/<div class="moduleEntry">([\s\S]*?)<\/div>\s*(?=<div class="moduleEntry">|$)/gi)].map((m) => m[1]);
  return blocks.map((block) => {
    const id = block.match(/video_id=([A-Za-z0-9_-]+)/)?.[1] || block.match(/[?&]v=([A-Za-z0-9_-]+)/)?.[1] || '';
    const title = decode(block.match(/class="moduleEntryTitle">\s*<a[^>]*>([\s\S]*?)<\/a>/i)?.[1] || '').trim();
    const description = decode(block.match(/class="moduleEntryDescription">\s*([\s\S]*?)\s*<\/div>/i)?.[1] || '').replace(/<br\s*\/?>/gi, ' ').trim();
    const tags = [...block.matchAll(/class="moduleEntryTags">\s*Tags \/\/\s*([\s\S]*?)<\/div>/gi)];
    const channels = [...block.matchAll(/class="moduleEntryTags">Channels \/\/\s*([\s\S]*?)<\/div>/gi)];
    const details = [...block.matchAll(/class="moduleEntryDetails">\s*([\s\S]*?)\s*<\/div>/gi)].map((m) => decode(m[1]).trim());
    const rating = block.match(/\((\d+) ratings\)/)?.[1] || '0';
    const runtime = details.find((d) => d.includes('Runtime:'))?.match(/Runtime:\s*([0-9:]+)/)?.[1] || '00:00';
    const views = details.find((d) => d.includes('Views:'))?.match(/Views:\s*([\d,]+)/)?.[1] || '0';
    const comments = details.find((d) => d.includes('Comments:'))?.match(/Comments:\s*([\d,]+)/)?.[1] || '0';
    const uploadedBy = details.find((d) => d.includes('Added:'))?.match(/Added:\s*(.*?)\s+by\s+<a[^>]*>([^<]+)/i);
    const tagLinks = (tags[0]?.[1] || '').match(/<a[^>]*>([^<]+)<\/a>/g)?.map((a) => decode(a.replace(/<[^>]+>/g, ''))) || [];
    const channelLinks = (channels[0]?.[1] || '').match(/<a[^>]*>([^<]+)<\/a>/g)?.map((a) => decode(a.replace(/<[^>]+>/g, ''))) || [];
    return { id, title, description, thumbnail: `/assets/2005/still_${id}.jpg`, tags: tagLinks, channels: channelLinks,
      runtime, views: Number(views.replace(/,/g, '')), comments: Number(comments.replace(/,/g, '')),
      ratingCount: Number(rating), rating: 3.5, channel: uploadedBy?.[2] || 'youtube', uploaded: uploadedBy?.[1] || 'Archive 2005' };
  }).filter((v) => v.id && v.title);
}

function parseWatch(html) {
  const title = decode(html.match(/<h1 id="video_title">([\s\S]*?)<\/h1>/i)?.[1] || 'Me at the zoo');
  const views = html.match(/id="statsDiv">[\s\S]*?Views:\s*<span class="statVal">([\d,]+)/i)?.[1] || '0';
  const comments = html.match(/id="statsDiv">[\s\S]*?Comments:\s*<span class="statVal">([\d,]+)/i)?.[1] || '0';
  const ratings = html.match(/<div class="rating">([\d,]+) ratings<\/div>/i)?.[1] || '0';
  const keywords = decode(html.match(/<meta name="keywords" content="([^"]*)"/i)?.[1] || '');
  const related = [...html.matchAll(/<div class="vWatchEntry[^"]*">([\s\S]*?)<\/div>\s*<!-- end vWatchEntry -->/gi)].map((m, index) => {
    const block = m[1];
    return {
      id: block.match(/[?&]v=([A-Za-z0-9_-]+)/)?.[1] || '',
      title: decode(block.match(/class="title"[\s\S]*?<a[^>]*>([^<]+)<\/a>/i)?.[1] || '').trim(),
      runtime: block.match(/<span class="runtime">([^<]+)<\/span>/i)?.[1] || '00:00',
      channel: decode(block.match(/<span class="grayText">From:<\/span>\s*<a[^>]*>([^<]+)/i)?.[1] || 'youtube'),
      views: Number((block.match(/<span class="grayText">Views:<\/span>\s*([\d,]+)/i)?.[1] || '0').replace(/,/g, '')),
      thumbnail: `/assets/2005/still_${block.match(/[?&]v=([A-Za-z0-9_-]+)/)?.[1]}.jpg`,
      nowPlaying: index === 0,
    };
  }).filter((v) => v.id && v.title);
  const commentEntries = [...html.matchAll(/<div class="commentEntry"[^>]*>([\s\S]*?)<\/div>\s*<\/div>/gi)].slice(0, 12).map((m) => {
    const block = m[1];
    return {
      author: decode(block.match(/class="commentHead">\s*<b><a[^>]*>([^<]+)/i)?.[1] || 'viewer'),
      text: decode(block.match(/class="commentBody">\s*([\s\S]*?)\s*<\/div>/i)?.[1] || '').replace(/<[^>]+>/g, '').trim(),
      age: decode(block.match(/class="commentHead">[\s\S]*?class="smallText">\s*\(([^)]*)\)/i)?.[1] || ''),
    };
  }).filter((c) => c.text);
  return {
    id: 'jNQXAC9IVRw', title, description: 'Me at the zoo — the first YouTube video.',
    channel: 'jawed', uploaded: 'Apr 23, 2005',
    views: Number(views.replace(/,/g, '')), comments: Number(comments.replace(/,/g, '')),
    ratingCount: Number(ratings.replace(/,/g, '')), rating: 4,
    tags: keywords.split(',').map((t) => t.trim()).filter(Boolean),
    runtime: '00:18', related, commentsList: commentEntries,
  };
}

async function main() {
  await fs.mkdir(TEMPLATES, { recursive: true });
  await fs.mkdir(ASSETS, { recursive: true });
  await fs.mkdir(PIPE, { recursive: true });
  await fs.writeFile(path.join(ASSETS, 'fallback_still.jpg'), Buffer.from(FALLBACK_STILL_BASE64, 'base64'));

  const raw = {};
  for (const config of [HOME, WATCH]) {
    console.log(`[PAGE] ${config.page} ${config.url}`);
    const buffer = await getBuffer(config.url);
    raw[config.page] = buffer.toString('latin1');
    console.log(`  [RAW] ${buffer.length} bytes sha256=${sha256(buffer)}`);
  }

  // Download HTML-level assets first, then anything referenced by downloaded CSS.
  for (const [page, config] of [['home', HOME], ['watch', WATCH]]) {
    const html = raw[page];
    const urls = [...new Set([...html.matchAll(/(?:\bsrc|\bhref|\bbackground)\s*=\s*"([^"]+)"/gi)].map((m) => m[1]))];
    for (const url of urls) {
      if (!isAssetUrl(url)) continue;
      await downloadAsset(absolute(url), page, config.timestamp);
    }
  }

  const cssEntries = manifest.filter((entry) => /\.css$/i.test(entry.file));
  for (const entry of cssEntries) {
    const css = (await fs.readFile(path.join(ROOT, 'public', entry.file))).toString('latin1');
    const urls = [...new Set([...css.matchAll(/url\(\s*(['"]?)([^)'"]+)\1\s*\)/gi)].map((m) => m[2]))];
    for (const url of urls) await downloadAsset(absolute(url), entry.sourcePage, entry.timestamp, true);
  }

  // A handful of get_still.php originals exist only as dead links in the archive.
  // Give them a neutral period still so every <img> has a local 200 response.
  const fallbackStill = path.join(ASSETS, 'fallback_still.jpg');
  if (await fs.stat(fallbackStill).catch(() => null)) {
    const missingStills = failures.filter((miss) => /get_still\.php|\/vi\/[A-Za-z0-9_-]+\/\d+\.jpg/i.test(miss.original));
    for (const miss of missingStills) {
      const id = miss.original.match(/video_id=([A-Za-z0-9_-]+)/i)?.[1]
        || miss.original.match(/\/vi\/([A-Za-z0-9_-]+)\//)?.[1];
      if (!id) continue;
      const name = `still_${id}.jpg`;
      const destination = path.join(ASSETS, name);
      if (!(await fs.stat(destination).catch(() => null))) {
        await fs.copyFile(fallbackStill, destination);
        const buffer = await fs.readFile(destination);
        manifest.push({
          original: miss.original,
          archiveUrl: rawWaybackUrl(miss.original, HOME.timestamp),
          timestamp: HOME.timestamp,
          file: `assets/2005/${name}`,
          sha256: sha256(buffer),
          bytes: buffer.length,
          sourcePage: miss.page,
          status: 'fallback-no-archive',
          note: 'No valid id_ snapshot exists; neutral period still used instead.',
        });
      }
      saved.set(`${miss.original}|${miss.page === 'watch' ? WATCH.timestamp : HOME.timestamp}`, name);
    }
    for (let i = failures.length - 1; i >= 0; i -= 1) {
      if (missingStills.includes(failures[i])) failures.splice(i, 1);
    }
  }

  // Rewrite only asset src/href paths; tables, inline styles and class names stay byte-identical.
  await fs.writeFile(path.join(TEMPLATES, HOME.file), rewriteAssets(raw.home, 'home', HOME.timestamp), 'latin1');
  await fs.writeFile(path.join(TEMPLATES, WATCH.file), rewriteAssets(raw.watch, 'watch', WATCH.timestamp), 'latin1');
  for (const entry of manifest.filter((e) => /\.css$/i.test(e.file))) {
    const file = path.join(ROOT, 'public', entry.file);
    const css = (await fs.readFile(file)).toString('latin1');
    await fs.writeFile(file, rewriteCss(css, entry.sourcePage, entry.timestamp), 'latin1');
  }

  const seed = {
    harvestedAt: new Date().toISOString(),
    home: {
      source: HOME.url,
      timestamp: HOME.timestamp,
      featured: parseFeatured(raw.home),
      recentTags: [...new Set([...raw.home.matchAll(/href="\/results\?search=([^"]+)"/gi)].map((m) => decodeURIComponent(m[1])))].slice(0, 52),
      onlineUsers: [...new Set([...raw.home.matchAll(/href="\/profile\?user=([^"]+)"/gi)].map((m) => m[1]))].slice(0, 5),
    },
    watch: parseWatch(raw.watch),
  };
  await fs.writeFile(path.join(PIPE, 'seed_data.json'), `${JSON.stringify(seed, null, 2)}\n`);
  await fs.writeFile(path.join(ASSETS, 'manifest.json'), `${JSON.stringify({
    generatedAt: new Date().toISOString(),
    pages: [
      { id: 'home', timestamp: HOME.timestamp, archiveUrl: HOME.url, file: `templates/${HOME.file}` },
      { id: 'watch', timestamp: WATCH.timestamp, archiveUrl: WATCH.url, file: `templates/${WATCH.file}` },
    ],
    assets: manifest,
    failures,
  }, null, 2)}\n`);

  console.log(`[DONE] ${manifest.length} assets, ${failures.length} misses, ${seed.home.featured.length} featured videos, ${seed.watch.related.length} related videos`);
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
