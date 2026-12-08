/* Timetravel YouTube multi-source fallback resolver (UMD / classic script).
 * Loaded by the MV3 service worker with importScripts and require()-able by the
 * Node Inspector. No chrome APIs and no implicit network calls live in here. */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.TimetravelYoutubeFallback = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const CDX_ENDPOINT = 'https://web.archive.org/cdx/search/cdx';
  const MEMENTO_TIMEMAP = 'https://timetravel.mementoweb.org/timemap/link/';
  const RETRIABLE = new Set([403, 408, 425, 429, 500, 502, 503, 504]);
  const YEARS = [2005, 2006, 2007, 2008, 2009, 2010, 2011, 2012, 2013, 2014, 2015, 2016];

  function cera(year) {
    if (Number(year) <= 2007) return 2005;
    if (Number(year) <= 2010) return 2008;
    if (Number(year) <= 2012) return 2011;
    return 2013;
  }

  function buildCdxUrl(original, year) {
    const from = `${year}0101000000`;
    const to = `${year}1231235959`;
    const query = new URLSearchParams({
      url: String(original),
      output: 'json',
      filter: 'statuscode:200',
      collapse: 'digest',
      fl: 'timestamp,original,statuscode,mimetype,digest',
      from,
      to,
      limit: '20',
    });
    return `${CDX_ENDPOINT}?${query.toString()}`;
  }

  function buildWaybackRawUrl(timestamp, original) {
    return `https://web.archive.org/web/${timestamp}id_/${String(original).replace(/^[a-z]+:\/\//i, '')}`;
  }

  function buildMementoTimeMap(original) {
    return `${MEMENTO_TIMEMAP}${String(original).replace(/^[a-z]+:\/\//i, '')}`;
  }

  function originalFromArchived(url) {
    try {
      const parsed = new URL(String(url));
      const marker = parsed.pathname.match(/^\/web\/(\d+)([a-z_]+)\/(.+)$/i);
      if (!marker) return String(url);
      const original = decodeURIComponent(marker[3]).replace(/\?$/, '');
      return /^https?:\/\//i.test(original) ? original : `https://${original}`;
    } catch (_) {
      return String(url);
    }
  }

  function parseCdx(text) {
    const source = String(text || '').trim();
    if (!source) return [];
    try {
      const value = JSON.parse(source);
      if (Array.isArray(value)) {
        const [header, ...rows] = value;
        if (!Array.isArray(header) || !rows.length) return [];
        return rows.filter((row) => Array.isArray(row)).map((row) => {
          const record = {};
          header.forEach((key, index) => { record[key] = row[index]; });
          return normalizeCapture(record);
        }).filter(Boolean);
      }
      if (Array.isArray(value.rows)) return value.rows.map(normalizeCapture).filter(Boolean);
    } catch (_) { /* fall through to whitespace-delimited CDX */ }
    return source.split(/\r?\n/).map((line) => {
      const fields = line.trim().split(/\s+/);
      if (fields.length < 2) return null;
      return normalizeCapture({
        timestamp: fields[0], original: fields[1], statuscode: fields[2] || '200',
        mimetype: fields[3] || '', digest: fields[4] || '',
      });
    }).filter(Boolean);
  }

  function normalizeCapture(capture) {
    if (!capture || !/^\d{8,14}$/.test(String(capture.timestamp || ''))) return null;
    return {
      timestamp: String(capture.timestamp),
      original: String(capture.original || ''),
      status: Number(capture.statuscode || capture.status || 200),
      mime: String(capture.mimetype || capture.mime || ''),
      digest: String(capture.digest || ''),
    };
  }

  function captureScore(timestamp, year) {
    const target = new Date(Date.UTC(Number(year), 0, 1));
    const stamp = `${String(timestamp).padEnd(14, '0')}`;
    const when = new Date(Date.UTC(
      Number(stamp.slice(0, 4)), Number(stamp.slice(4, 6)) - 1, Number(stamp.slice(6, 8)),
      Number(stamp.slice(8, 10)) || 0, Number(stamp.slice(10, 12)) || 0, Number(stamp.slice(12, 14)) || 0,
    ));
    return Math.abs(when.getTime() - target.getTime());
  }

  function pickBestCapture(captures, year) {
    const valid = (captures || []).filter((capture) => capture && capture.status === 200);
    if (!valid.length) return null;
    return valid.slice().sort((left, right) => {
      const delta = captureScore(left.timestamp, year) - captureScore(right.timestamp, year);
      return delta !== 0 ? delta : right.timestamp.localeCompare(left.timestamp);
    })[0];
  }

  function parseMemento(text) {
    const matches = String(text || '').match(/<[^>]*>|\S+/g) || [];
    const mementos = [];
    for (const segment of matches) {
      const url = (segment.match(/<([^<>]+)>\s*;\s*rel="?memento"?/i) || [])[1] ||
        (segment.match(/<([^<>]+)>\s*;\s*[^;]*rel="?memento"?/i) || [])[1];
      const stamp = (segment.match(/datetime="?([^";]+)"?/i) || [])[1];
      if (url) mementos.push({ url: url.replace(/^<|>$/g, ''), timestamp: stamp || '' });
    }
    return mementos;
  }

  function pickBestMemento(mementos, year) {
    const valid = (mementos || []).filter((item) => item.url);
    if (!valid.length) return null;
    return valid.slice().sort((left, right) =>
      captureScore(left.timestamp || `${year}0101000000`, year) -
      captureScore(right.timestamp || `${year}0101000000`, year))[0];
  }

  function localAssetFor(url, year, kind) {
    const era = cera(year);
    if (kind === 'thumbnail' || /ytimg\.com|\/vi\/[A-Za-z0-9_-]{11}\//i.test(String(url))) {
      return `assets/yt_${era}/fallback_thumb.svg`;
    }
    return `assets/yt_${era}/logo_main.gif`;
  }

  function extractJsonAssignment(html, name) {
    const source = String(html || '');
    const marker = new RegExp(`(?:var\\s+|window\\.${name}\\s*=\\s*|["']${name}["']\\s*:\\s*)${name}\\s*=\\s*`);
    const direct = source.match(marker);
    let start = direct ? direct.index + direct[0].length : -1;
    if (start < 0) {
      const alternate = source.match(new RegExp(`(?:window\\.)?${name}\\s*=\\s*`));
      if (!alternate) return null;
      start = alternate.index + alternate[0].length;
    }
    const open = source.indexOf('{', start);
    if (open < 0) return null;
    let depth = 0;
    let quote = '';
    for (let index = open; index < source.length; index += 1) {
      const char = source[index];
      if (quote) {
        if (char === '\\') { index += 1; continue; }
        if (char === quote) quote = '';
        continue;
      }
      if (char === '"' || char === "'") { quote = char; continue; }
      if (char === '{') depth += 1;
      else if (char === '}') {
        depth -= 1;
        if (!depth) {
          try { return JSON.parse(source.slice(open, index + 1)); } catch (_) { return null; }
        }
      }
    }
    return null;
  }

  function videosFromData(data, limit) {
    const found = [];
    const seen = new WeakSet();
    const stack = [data];
    while (stack.length && found.length < limit * 4) {
      const node = stack.pop();
      if (!node || typeof node !== 'object' || seen.has(node)) continue;
      seen.add(node);
      const source = node.videoRenderer || node.gridVideoRenderer || node.compactVideoRenderer || node.lockupViewModel;
      if (source) {
        const id = source.videoId || source.contentId || (source.videoId || '');
        const title = typeof source.title === 'string' ? source.title :
          (source.title?.runs || []).map((run) => run.text || '').join('') || source.title?.simpleText || '';
        if (id && title) found.push({ id, title });
      }
      for (const value of Object.values(node)) if (value && typeof value === 'object') stack.push(value);
    }
    const unique = [];
    const ids = new Set();
    for (const video of found) {
      if (ids.has(video.id)) continue;
      ids.add(video.id);
      unique.push(video);
      if (unique.length >= limit) break;
    }
    return unique;
  }

  function text(value) {
    if (value == null) return '';
    if (typeof value === 'string' || typeof value === 'number') return String(value);
    if (value.simpleText != null) return text(value.simpleText);
    if (Array.isArray(value.runs)) return value.runs.map((run) => run.text || '').join('');
    return '';
  }

  /** Fetch helper with timeout that returns {ok,status,text,url}. */
  async function httpGet(url, fetchImpl, timeoutMs) {
    const doFetch = fetchImpl || (typeof fetch === 'function' ? fetch : null);
    if (!doFetch) return { ok: false, status: 0, text: '', error: 'no fetch implementation' };
    try {
      const response = await doFetch(url, {
        signal: AbortSignal.timeout(timeoutMs || 6000),
        headers: { accept: 'application/json,text/html,*/*' },
      });
      const body = await response.text();
      return { ok: response.ok, status: response.status, text: body, url: response.url || url };
    } catch (error) {
      return { ok: false, status: 0, text: '', error: String(error?.message || error) };
    }
  }

  /** Walk local bundle -> Wayback CDX -> Memento -> live YouTube search. */
  async function resolveFallback(options) {
    const input = options || {};
    const url = String(input.url || '');
    const year = Number(input.year) || 2007;
    const kind = input.kind || 'metadata';
    const fetchImpl = input.fetchImpl;
    const timeoutMs = Number(input.timeoutMs) || 6000;
    const attempts = [];
    const record = (provider, kindOf, status, source, extra) => {
      attempts.push({ provider, kind: kindOf, status, source, ...(extra || {}) });
    };

    // Hop 1: bundled fixture / converged asset. This is intentionally first so
    // the extension renders complete content even with no network at all.
    const localPath = localAssetFor(url, year, kind);
    if (input.fixtures && input.fixtures[url]) {
      record('local-bundle', 'fixture', 200, 'fixture', { localPath: input.fixtures[url] });
      return { ok: true, result: { source: 'fixture', localPath: input.fixtures[url], url, year }, attempts };
    }
    if (kind === 'thumbnail') {
      record('local-bundle', 'thumbnail', 200, 'local', { localPath });
      return { ok: true, result: { source: 'local-bundle', localPath, url, year, recoveredFrom: originalFromArchived(url) }, attempts };
    }

    // Hop 2: Wayback CDX, nearest capture to the selected year.
    if (input.providers?.wayback !== false && url) {
      const original = originalFromArchived(url);
      const cdxUrl = buildCdxUrl(original, year);
      const response = await httpGet(cdxUrl, fetchImpl, timeoutMs);
      const captures = response.ok ? parseCdx(response.text) : [];
      const best = pickBestCapture(captures, year);
      if (response.ok && best) {
        const rawUrl = buildWaybackRawUrl(best.timestamp, best.original || original);
        record('wayback', 'cdx', response.status, 'live', { rawUrl, timestamp: best.timestamp });
        return { ok: true, result: { source: 'wayback', url: rawUrl, timestamp: best.timestamp, original }, attempts };
      }
      record('wayback', 'cdx', response.status, response.ok ? 'live' : 'failed',
        { error: response.error || (response.ok ? 'no usable capture' : `HTTP ${response.status}`) });
    }

    // Hop 3: Memento TimeMap / TimeGate.
    if (input.providers?.mementoweb !== false && url) {
      const original = originalFromArchived(url);
      const response = await httpGet(buildMementoTimeMap(original), fetchImpl, timeoutMs);
      const best = pickBestMemento(parseMemento(response.text), year);
      if (response.ok && best) {
        record('mementoweb', 'timemap', response.status, 'live', { url: best.url, timestamp: best.timestamp });
        return { ok: true, result: { source: 'mementoweb', url: best.url, timestamp: best.timestamp, original }, attempts };
      }
      record('mementoweb', 'timemap', response.status, response.ok ? 'live' : 'failed',
        { error: response.error || (response.ok ? 'no memento relation' : `HTTP ${response.status}`) });
    }

    // Hop 4: live YouTube search equivalent for metadata/search cards.
    if ((kind === 'search' || kind === 'metadata' || kind === 'feed') && url) {
      const query = (input.query || text(url).slice(0, 120) || 'classic youtube').trim();
      const searchUrl = `https://www.youtube.com/results?search_query=${encodeURIComponent(query)}`;
      const response = await httpGet(searchUrl, fetchImpl, timeoutMs);
      const data = response.ok ? extractJsonAssignment(response.text, 'ytInitialData') : null;
      const videos = data ? videosFromData(data, Number(input.limit) || 12) : [];
      if (videos.length) {
        record('youtube-live', 'search', response.status, 'live', { videos: videos.length, searchUrl });
        return {
          ok: true,
          result: { source: 'youtube-live-search', url: searchUrl, videos, query },
          attempts,
        };
      }
      record('youtube-live', 'search', response.status, response.ok ? 'live' : 'failed',
        { error: response.error || (response.ok ? 'no video renderers' : `HTTP ${response.status}`) });
    }

    return { ok: false, result: null, attempts };
  }

  return {
    CDX_ENDPOINT, MEMENTO_TIMEMAP, RETRIABLE, YEARS,
    cera, buildCdxUrl, buildWaybackRawUrl, buildMementoTimeMap, originalFromArchived,
    parseCdx, pickBestCapture, parseMemento, pickBestMemento, localAssetFor,
    extractJsonAssignment, videosFromData, resolveFallback,
  };
});
