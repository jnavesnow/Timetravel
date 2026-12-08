/* Timetravel multi-archive routing core.
 *
 * Pure, injectable routing: no module imports, no direct chrome APIs and no
 * implicit network access. The same file is usable as a classic content script,
 * a service-worker importScripts() dependency, and a CommonJS module in tests.
 */
(function (global) {
  'use strict';

  const RETRIABLE_STATUS = new Set([403, 408, 425, 429, 500, 502, 503, 504]);
  const DEFAULT_TIMEOUT_MS = 8000;
  const DEFAULT_ORDER = ['wayback', 'archive_today', 'ghostarchive', 'mementoweb'];

  const presetsApi = global.TimetravelPresets;
  const presets = presetsApi && presetsApi.getPresets
    ? presetsApi.getPresets()
    : { defaultProviderOrder: DEFAULT_ORDER, providers: [] };

  function getProvider(id) {
    return presets.providers.find((provider) =>
      provider.id === id || (provider.aliases || []).includes(id)) || null;
  }

  function fillTemplate(template, values) {
    let result = String(template || '');
    for (const [key, value] of Object.entries(values || {})) {
      result = result.split(`{${key}}`).join(String(value));
    }
    return result;
  }

  function absoluteUrl(url, base) {
    try { return new URL(String(url), base || 'https://example.invalid/').toString(); }
    catch (_) { return String(url); }
  }

  function dateParts(date) {
    const raw = String(date || '').trim();
    const year = raw.match(/\b(19|20)\d{2}\b/);
    const day = raw.match(/^\d{4}-\d{2}-\d{2}$/);
    if (!year) return null;
    return {
      year: Number(year[0]),
      startDate: day ? `${raw.replace(/-/g, '')}000000` : `${year[0]}0101000000`,
      endDate: day ? `${raw.replace(/-/g, '')}235959` : `${year[0]}1231235959`,
    };
  }

  function targetTimestamp(date) {
    const parts = dateParts(date);
    if (!parts) return null;
    return `${parts.startDate.slice(0, 14)}`;
  }

  function buildWaybackCdxUrl(input) {
    const options = input || {};
    const provider = getProvider('wayback') || {};
    const endpoint = options.endpoint || provider.cdxEndpoint || 'https://web.archive.org/cdx/search/cdx';
    const fields = options.fields || provider.cdxFields || ['timestamp', 'original', 'mimetype', 'statuscode', 'digest', 'length'];
    const parts = dateParts(options.date);
    const params = new URLSearchParams({
      url: String(options.url || ''),
      output: 'json',
      filter: 'statuscode:200',
      collapse: 'digest',
      fl: fields.join(','),
    });
    if (parts) {
      params.set('from', parts.startDate);
      params.set('to', parts.endDate);
    }
    return `${endpoint}?${params.toString()}`;
  }

  function buildWaybackRawUrl(input) {
    const options = input || {};
    const provider = getProvider('wayback') || {};
    const timestamp = String(options.timestamp || '').replace(/\D/g, '') || '00000000000000';
    const mode = options.mode || (provider.rawModes && provider.rawModes[0]) || 'id_';
    const template = options.template || provider.rawTemplate || 'https://web.archive.org/web/{timestamp}id_/{url}';
    const url = absoluteUrl(options.url, options.baseUrl);
    return fillTemplate(template, { timestamp, mode, url })
      .replace(`/${timestamp}${mode === 'id_' ? '' : mode}/`, `/${timestamp}${mode}/`);
  }

  function buildWaybackPlaybackUrl(input) {
    const options = input || {};
    const provider = getProvider('wayback') || {};
    const template = options.template || provider.playbackTemplate || 'https://web.archive.org/web/{timestamp}/{url}';
    return fillTemplate(template, {
      timestamp: String(options.timestamp || '').replace(/\D/g, '') || '00000000000000',
      url: absoluteUrl(options.url, options.baseUrl),
    });
  }

  function buildArchiveTodayUrl(input) {
    const options = input || {};
    const provider = getProvider('archive_today') || {};
    const endpoints = options.endpoints || provider.endpoints || ['https://archive.ph/{url}'];
    const alias = options.alias;
    const list = alias ? endpoints.filter((endpoint) => endpoint.includes(String(alias).replace('archive.', 'archive.'))) : endpoints;
    const source = list[0] || endpoints[0];
    return fillTemplate(source, { url: absoluteUrl(options.url, options.baseUrl), timestamp: options.timestamp || '' });
  }

  function buildGhostarchiveUrl(input) {
    const options = input || {};
    const provider = getProvider('ghostarchive') || {};
    const template = options.template || (provider.endpoints && provider.endpoints[0]) || 'https://ghostarchive.org/archive/{url}';
    return fillTemplate(template, { url: absoluteUrl(options.url, options.baseUrl), timestamp: options.timestamp || '' });
  }

  function buildMementoTimeGateUrl(input) {
    const options = input || {};
    const provider = getProvider('mementoweb') || {};
    const template = options.template || provider.timeGate || 'https://timetravel.mementoweb.org/timegate/{url}';
    const url = fillTemplate(template, { url: absoluteUrl(options.url, options.baseUrl) });
    if (!options.date) return url;
    const parsed = dateParts(options.date);
    return parsed
      ? `${url}${url.includes('?') ? '&' : '?'}datetime=${encodeURIComponent(`${parsed.year}-01-01T00:00:00Z`)}`
      : url;
  }

  function buildMementoTimeMapUrl(input) {
    const options = input || {};
    const provider = getProvider('mementoweb') || {};
    const template = options.template || provider.timeMap || 'https://timetravel.mementoweb.org/timemap/link/{url}';
    return fillTemplate(template, { url: absoluteUrl(options.url, options.baseUrl) });
  }

  function parseCdxResponse(payload) {
    let rows = [];
    if (Array.isArray(payload)) rows = payload;
    else if (payload && Array.isArray(payload.rows)) rows = payload.rows;
    else if (typeof payload === 'string') {
      const text = payload.trim();
      if (!text) return [];
      if (text.startsWith('[')) {
        try { return parseCdxResponse(JSON.parse(text)); }
        catch (_) { /* fall through to CDX text format */ }
      }
      rows = text.split(/\r?\n/).map((line) => line.split(/\s+/));
    }
    if (!rows.length) return [];
    const header = rows[0].map((cell) => String(cell).toLowerCase());
    const hasHeader = header.includes('timestamp');
    const dataRows = hasHeader ? rows.slice(1) : rows;
    const fields = hasHeader ? header : ['timestamp', 'original', 'mimetype', 'statuscode', 'digest', 'length'];
    return dataRows
      .filter((row) => row && row.length)
      .map((row) => {
        const entry = {};
        fields.forEach((field, index) => { entry[field] = row[index] || ''; });
        entry.statuscode = Number(entry.statuscode) || 200;
        return entry;
      })
      .filter((entry) => /^\d{14}$/.test(entry.timestamp));
  }

  function parseTimestampMs(value) {
    const digits = String(value || '').replace(/\D/g, '');
    if (digits.length < 4) return null;
    const padded = digits.slice(0, 14).padEnd(14, '0');
    const year = Number(padded.slice(0, 4));
    if (year < 1900 || year > 2100) return null;
    const ms = Date.UTC(
      year,
      Number(padded.slice(4, 6)) - 1,
      Number(padded.slice(6, 8)) || 1,
      Number(padded.slice(8, 10)),
      Number(padded.slice(10, 12)),
      Number(padded.slice(12, 14)),
    );
    return Number.isFinite(ms) ? ms : null;
  }

  function timestampDistance(timestamp, date) {
    const targetMs = parseTimestampMs(targetTimestamp(date));
    const captureMs = parseTimestampMs(timestamp);
    if (targetMs == null || captureMs == null) return 0;
    return Math.abs(captureMs - targetMs);
  }

  function pickBestCapture(captures, date) {
    const list = (captures || []).filter((entry) => entry && entry.timestamp);
    if (!list.length) return null;
    return list.slice().sort((a, b) => {
      const byDate = timestampDistance(a.timestamp, date) - timestampDistance(b.timestamp, date);
      if (byDate) return byDate;
      return String(b.timestamp).localeCompare(String(a.timestamp));
    })[0];
  }

  function parseMementoLinks(payload) {
    let text = '';
    if (typeof payload === 'string') text = payload;
    else if (payload && typeof payload.text === 'string') text = payload.text;
    else if (payload && typeof payload.body === 'string') text = payload.body;
    else if (payload && typeof payload.toString === 'function') text = payload.toString();
    const links = [];
    const re = /<([^>]+)>\s*;\s*([^<\n]+)/g;
    let match;
    while ((match = re.exec(text))) {
      const url = match[1].trim();
      const attributes = match[2];
      const relMatch = attributes.match(/rel\s*=\s*"?([^";]+)"?/i);
      const dateMatch = attributes.match(/datetime\s*=\s*"?([^";]+)"?/i);
      const rel = relMatch ? relMatch[1].trim().toLowerCase() : '';
      if (!rel.includes('memento') && !rel.includes('timegate') && !rel.includes('original')) continue;
      links.push({ url, rel, datetime: dateMatch ? dateMatch[1].trim() : null });
    }
    return links;
  }

  function pickMemento(links, date) {
    const candidates = (links || []).filter((link) => link.rel.includes('memento') && link.url);
    if (!candidates.length) return null;
    const year = dateParts(date)?.year;
    if (year) {
      const inYear = candidates.find((link) => String(link.datetime || '').startsWith(String(year)));
      if (inYear) return inYear;
    }
    return candidates[0];
  }

  function normaliseProviders(input) {
    if (Array.isArray(input)) return input.map((entry) => typeof entry === 'string' ? entry : entry && entry.id).filter(Boolean);
    if (input && typeof input === 'object') {
      return Object.keys(input).filter((key) => input[key] !== false);
    }
    return (presets.defaultProviderOrder || DEFAULT_ORDER).slice();
  }

  function buildLookupPlan(options) {
    const ordered = normaliseProviders(options && options.providers);
    const plan = [];
    for (const id of ordered) {
      const provider = getProvider(id);
      if (!provider) continue;
      if (provider.enabled === false) continue;
      if (options && options.providerToggles && options.providerToggles[provider.id] === false) continue;
      const common = {
        provider: provider.id,
        label: provider.label,
        url: options && options.url,
        date: options && options.date,
      };
      if (provider.id === 'wayback') {
        plan.push({
          ...common,
          kind: 'cdx',
          url: buildWaybackCdxUrl({ url: common.url, date: common.date }),
          rawTemplate: provider.rawTemplate,
        });
      } else if (provider.id === 'archive_today') {
        for (const endpoint of provider.endpoints || []) {
          plan.push({
            ...common,
            kind: 'page',
            alias: endpoint.includes('archive.is') ? 'archive.is' : endpoint.includes('archive.today') ? 'archive.today' : 'archive.ph',
            url: fillTemplate(endpoint, { url: common.url }),
          });
        }
      } else if (provider.id === 'ghostarchive') {
        for (const endpoint of provider.endpoints || []) {
          plan.push({ ...common, kind: 'page', url: fillTemplate(endpoint, { url: common.url }) });
        }
      } else if (provider.id === 'mementoweb') {
        plan.push({ ...common, kind: 'timegate', url: buildMementoTimeGateUrl(common) });
        plan.push({ ...common, kind: 'timemap', url: buildMementoTimeMapUrl(common) });
      }
    }
    return plan;
  }

  function lookupFixture(fixtures, url) {
    if (!fixtures) return null;
    const entries = Array.isArray(fixtures.responses)
      ? fixtures.responses
      : Object.entries(fixtures.responses || {}).map(([match, response]) => ({ match, response }));
    for (const entry of entries) {
      const match = entry && (entry.match || entry.pattern);
      if (!match) continue;
      const matched = match instanceof RegExp
        ? match.test(url)
        : String(match).startsWith('/') && String(match).endsWith('/')
          ? new RegExp(String(match).slice(1, -1)).test(url)
          : url.includes(String(match));
      if (matched) {
        return typeof entry.response === 'function' ? entry.response(url) : entry.response;
      }
    }
    const direct = fixtures[url] || (fixtures.byUrl && fixtures.byUrl[url]);
    return direct || null;
  }

  function normaliseResponse(response, url, source) {
    if (response == null) return null;
    if (typeof response === 'string') {
      return { ok: true, status: 200, text: response, headers: {}, url, source };
    }
    const status = Number(response.status ?? 200);
    const textValue = response.text;
    const jsonValue = response.json;
    return {
      ok: response.ok !== undefined ? !!response.ok : status >= 200 && status < 300,
      status,
      url: response.url || url,
      source: response.source || source,
      headers: normaliseHeaders(response.headers),
      text: typeof textValue === 'function' ? textValue : String(textValue ?? ''),
      json: typeof jsonValue === 'function' ? jsonValue : jsonValue,
      raw: response,
    };
  }

  function normaliseHeaders(headers) {
    const result = {};
    if (!headers) return result;
    if (typeof headers.forEach === 'function') {
      headers.forEach((value, key) => { result[String(key).toLowerCase()] = value; });
      return result;
    }
    for (const [key, value] of Object.entries(headers)) result[String(key).toLowerCase()] = value;
    return result;
  }

  async function responseText(response) {
    if (!response) return '';
    if (typeof response.text === 'function') return await response.text();
    return String(response.text ?? '');
  }

  async function responseJson(response) {
    if (!response) return null;
    if (typeof response.json === 'function') return await response.json();
    if (response.json != null) return response.json;
    const text = await responseText(response);
    try { return JSON.parse(text); }
    catch (_) { return null; }
  }

  async function request(url, options, attempt) {
    const fixture = lookupFixture(options.fixtures, url);
    if (fixture !== null && fixture !== undefined) {
      const normalised = normaliseResponse(fixture, url, 'fixture');
      attempt.source = 'fixture';
      attempt.status = normalised.status;
      attempt.ok = normalised.ok;
      return normalised;
    }
    if (options.offline) {
      attempt.source = 'offline';
      attempt.status = 0;
      attempt.ok = false;
      attempt.error = 'offline: no matching fixture';
      return null;
    }
    const fetcher = options.fetcher || (typeof global.fetch === 'function' ? global.fetch : null);
    if (!fetcher) {
      attempt.source = 'none';
      attempt.ok = false;
      attempt.error = 'no fetcher available';
      return null;
    }
    const timeout = Number(options.timeoutMs || DEFAULT_TIMEOUT_MS);
    let timer = null;
    let controller = null;
    if (typeof AbortController === 'function') {
      controller = new AbortController();
      timer = setTimeout(() => controller.abort(), timeout);
    }
    try {
      const fetched = await fetcher(url, controller ? { signal: controller.signal } : undefined);
      const normalised = normaliseResponse(fetched, url, 'live');
      attempt.source = 'live';
      attempt.status = normalised.status;
      attempt.ok = normalised.ok;
      return normalised;
    } catch (error) {
      attempt.source = 'live';
      attempt.ok = false;
      attempt.status = 0;
      attempt.error = error && error.message ? error.message : String(error);
      return null;
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  function recordAttempt(attempts, step, response, extra) {
    attempts.push({
      provider: step.provider,
      kind: step.kind,
      url: step.url,
      ok: !!(response && response.ok),
      status: response ? response.status : 0,
      source: response ? response.source : 'none',
      ...(extra || {}),
    });
  }

  async function resolveCapture(options) {
    const input = options || {};
    const attempts = [];
    const plan = input.plan || buildLookupPlan(input);

    for (const step of plan) {
      const response = await request(step.url, input, {
        provider: step.provider,
        kind: step.kind,
        url: step.url,
      });
      recordAttempt(attempts, step, response);
      if (!response || !response.ok || RETRIABLE_STATUS.has(response.status)) continue;

      if (step.kind === 'cdx') {
        const payload = response.json && typeof response.json === 'function'
          ? await responseJson(response)
          : await responseText(response);
        const captures = parseCdxResponse(payload);
        const capture = pickBestCapture(captures, input.date);
        if (!capture) {
          attempts[attempts.length - 1].error = 'CDX returned no usable capture';
          continue;
        }
        const rawUrl = buildWaybackRawUrl({ url: capture.original || input.url, timestamp: capture.timestamp, baseUrl: input.baseUrl });
        let html = null;
        let htmlSource = 'not-requested';
        if (input.fetchRawHtml !== false) {
          const rawResponse = await request(rawUrl, input, { provider: 'wayback', kind: 'raw', url: rawUrl });
          recordAttempt(attempts, { provider: 'wayback', kind: 'raw', url: rawUrl }, rawResponse);
          if (rawResponse && rawResponse.ok && !RETRIABLE_STATUS.has(rawResponse.status)) {
            html = await responseText(rawResponse);
            htmlSource = rawResponse.source;
          }
        }
        const fixtureHtml = input.fixtures && input.fixtures.html && (input.fixtures.html[rawUrl] || input.fixtures.html[capture.original]);
        if (!html && fixtureHtml) { html = fixtureHtml; htmlSource = 'fixture'; }
        return {
          ok: true,
          provider: 'wayback',
          originalUrl: capture.original || input.url,
          timestamp: capture.timestamp,
          captureUrl: buildWaybackPlaybackUrl({ url: capture.original || input.url, timestamp: capture.timestamp }),
          rawUrl,
          html,
          htmlSource,
          source: htmlSource === 'live' ? 'live' : htmlSource === 'fixture' ? 'fixture' : response.source,
          attempts,
        };
      }

      if (step.kind === 'page') {
        const html = await responseText(response);
        return {
          ok: true,
          provider: step.provider,
          originalUrl: input.url,
          timestamp: null,
          captureUrl: response.url || step.url,
          rawUrl: response.url || step.url,
          html,
          source: response.source,
          attempts,
        };
      }

      if (step.kind === 'timegate' || step.kind === 'timemap') {
        const body = await responseText(response);
        const headerLinks = parseMementoLinks(response.headers && (response.headers.link || response.headers.Link));
        const links = parseMementoLinks(body).concat(headerLinks);
        const memento = pickMemento(links, input.date);
        if (!memento) {
          attempts[attempts.length - 1].error = 'Memento response contained no memento relation';
          continue;
        }
        return {
          ok: true,
          provider: 'mementoweb',
          originalUrl: input.url,
          timestamp: memento.datetime || null,
          captureUrl: memento.url,
          rawUrl: memento.url,
          html: null,
          source: response.source,
          memento,
          attempts,
        };
      }
    }

    return {
      ok: false,
      provider: null,
      originalUrl: input.url,
      attempts,
      errors: attempts.filter((attempt) => attempt.error || (!attempt.ok && !attempt.status)).map((attempt) => attempt.error || `${attempt.provider}:${attempt.status}`),
    };
  }

  const api = {
    DEFAULT_ORDER,
    RETRIABLE_STATUS,
    absoluteUrl,
    fillTemplate,
    dateParts,
    targetTimestamp,
    buildLookupPlan,
    buildWaybackCdxUrl,
    buildWaybackRawUrl,
    buildWaybackPlaybackUrl,
    buildArchiveTodayUrl,
    buildGhostarchiveUrl,
    buildMementoTimeGateUrl,
    buildMementoTimeMapUrl,
    parseCdxResponse,
    pickBestCapture,
    parseMementoLinks,
    pickMemento,
    resolveCapture,
  };

  global.TimetravelArchiveRouter = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
