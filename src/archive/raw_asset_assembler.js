/* Timetravel raw Wayback asset assembly + local replay cache.
 *
 * Rewrites raw `id_` capture HTML/CSS/images/frames to absolute raw asset URLs,
 * preferring deterministic bundled fixtures over the network. Pure and injectable
 * so the extension background and Node verification use the exact same code. */
(function (global) {
  'use strict';

  const router = global.TimetravelArchiveRouter;
  const SAFE_SCHEMES = /^(?:data|javascript|mailto|about|blob|tel|sms|#)/i;
  const ATTRIBUTE_RE = /\b(src|href|data-src|poster|action|background|srcset|cite|manifest|longdesc)\s*=\s*(["'])([\s\S]*?)\2/gi;
  const STYLE_RE = /<style\b[^>]*>([\s\S]*?)<\/style>/gi;
  const CSS_URL_RE = /url\(\s*(["']?)([^)'"]+)\1\s*\)/gi;
  const CSS_IMPORT_RE = /@import\s+(["'])([^"']+)\1/gi;
  const FRAME_RE = /<(iframe|frame)\b/gi;

  function absoluteUrl(url, base) {
    try { return new URL(String(url), base || 'https://example.invalid/').toString(); }
    catch (_) { return String(url); }
  }

  function isSpecialUrl(value) {
    const text = String(value || '').trim();
    return !text || SAFE_SCHEMES.test(text) || text.startsWith('tt-asset:');
  }

  function lookupMap(map, url) {
    if (!map) return null;
    if (Object.prototype.hasOwnProperty.call(map, url)) return map[url];
    try {
      const parsed = new URL(url);
      const keys = [parsed.pathname, `${parsed.hostname}${parsed.pathname}`, parsed.href];
      for (const key of keys) {
        if (Object.prototype.hasOwnProperty.call(map, key)) return map[key];
      }
    } catch (_) { /* keep string-only lookup */ }
    for (const [key, value] of Object.entries(map)) {
      if (String(key).startsWith('*') && url.endsWith(String(key).slice(1))) return value;
      if (url.includes(String(key))) return value;
    }
    return null;
  }

  function toExtensionPath(localPath, context) {
    if (!localPath) return null;
    if (typeof context.toExtensionUrl === 'function') return context.toExtensionUrl(localPath);
    if (context.extensionBase && !/^[a-z]+:\/\//i.test(localPath)) {
      return String(context.extensionBase).replace(/\/$/, '') + '/' + String(localPath).replace(/^\.\//, '');
    }
    return localPath;
  }

  function rawAssetUrl(resolved, context) {
    if (context.timestamp && router && typeof router.buildWaybackRawUrl === 'function') {
      return router.buildWaybackRawUrl({
        url: resolved,
        timestamp: context.timestamp,
        mode: context.rawMode || 'id_',
        baseUrl: context.baseUrl || resolved,
      });
    }
    return resolved;
  }

  function rewriteUrl(value, context, kind) {
    const original = String(value == null ? '' : value).trim();
    if (isSpecialUrl(original)) return original;
    const resolved = absoluteUrl(original, context.sourceUrl || context.originalUrl || context.baseUrl);
    const fixturePath = lookupMap(context.fixtureMap, resolved) || lookupMap(context.cacheMap, resolved);
    if (fixturePath) {
      const localUrl = toExtensionPath(fixturePath, context);
      const entry = { original, resolved, rewritten: localUrl, kind, source: 'fixture', localPath: fixturePath };
      context.assets.push(entry);
      if (kind === 'frame') context.frames.push(entry);
      return localUrl;
    }
    const rewritten = rawAssetUrl(resolved, context);
    context.assets.push({ original, resolved, rewritten, kind, source: 'raw-wayback' });
    if (kind === 'frame') context.frames.push(context.assets[context.assets.length - 1]);
    return rewritten;
  }

  function rewriteSrcsetValue(value, context) {
    return String(value).split(',')
      .map((part) => {
        const trimmed = part.trim();
        if (!trimmed) return part;
        const pieces = trimmed.split(/\s+/);
        pieces[0] = rewriteUrl(pieces[0], context, 'image');
        return pieces.join(' ');
      })
      .join(', ');
  }

  function rewriteCss(css, context) {
    let output = String(css || '');
    output = output.replace(CSS_URL_RE, (match, quote, url) => {
      const rewritten = rewriteUrl(url, context, 'css');
      const delimiter = quote || '';
      return `url(${delimiter}${rewritten}${delimiter})`;
    });
    output = output.replace(CSS_IMPORT_RE, (match, quote, url) => `@import ${quote}${rewriteUrl(url, context, 'css')}${quote}`);
    return output;
  }

  function rewriteHtml(html, context) {
    let output = String(html || '');
    output = output.replace(ATTRIBUTE_RE, (match, attribute, quote, value, offset) => {
      const lower = attribute.toLowerCase();
      const before = output.slice(0, offset);
      const lastOpen = Math.max(before.lastIndexOf('<iframe'), before.lastIndexOf('<frame'));
      const lastClose = Math.max(before.lastIndexOf('</iframe>'), before.lastIndexOf('</frame>'));
      const kind = lastOpen > lastClose && lower === 'src' ? 'frame' : lower;
      const rewritten = lower === 'srcset' ? rewriteSrcsetValue(value, context) : rewriteUrl(value, context, kind);
      if (rewritten === value) return match;
      return `${attribute}=${quote}${rewritten}${quote}`;
    });
    output = output.replace(STYLE_RE, (match, css) => match.replace(css, rewriteCss(css, context)));
    return output;
  }

  function createReplayCache(fixtureManifest, root) {
    const map = {};
    const base = String(root || '').replace(/\/$/, '');
    for (const entry of (fixtureManifest && fixtureManifest.assets) || []) {
      if (!entry || !entry.url) continue;
      const path = entry.localPath || entry.path || entry.file;
      if (!path) continue;
      map[entry.url] = base ? `${base}/${String(path).replace(/^\.\//, '')}` : path;
      if (entry.aliases) {
        for (const alias of entry.aliases) map[alias] = map[entry.url];
      }
    }
    return { map, resolve: (url) => lookupMap(map, url) };
  }

  function assembleRawCapture(input) {
    const options = input || {};
    const context = {
      sourceUrl: options.sourceUrl || options.originalUrl || 'https://www.youtube.com/',
      originalUrl: options.originalUrl || options.sourceUrl,
      baseUrl: options.baseUrl || options.sourceUrl,
      timestamp: String(options.timestamp || '').replace(/\D/g, ''),
      rawMode: options.rawMode || 'id_',
      fixtureMap: options.fixtureMap || (options.replayCache && options.replayCache.map) || {},
      cacheMap: options.cacheMap || {},
      extensionBase: options.extensionBase || null,
      toExtensionUrl: options.toExtensionUrl || null,
      assets: [],
      frames: [],
    };
    const html = rewriteHtml(options.html || '', context);
    return {
      ok: true,
      provider: options.provider || 'wayback',
      originalUrl: context.originalUrl,
      timestamp: context.timestamp || null,
      rawUrl: options.rawUrl || (router && context.timestamp
        ? router.buildWaybackRawUrl({ url: context.originalUrl, timestamp: context.timestamp, mode: context.rawMode })
        : null),
      html,
      assets: context.assets,
      frames: context.frames,
      cacheHits: context.assets.filter((asset) => asset.source === 'fixture'),
      rewrittenCount: context.assets.length,
    };
  }

  function sanitizeHtml(html) {
    let output = String(html || '');
    output = output.replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '');
    output = output.replace(/\son[a-z]+\s*=\s*(["'])[^"']*\1/gi, '');
    output = output.replace(/\son[a-z]+\s*=\s*[^\s>]+/gi, '');
    return output;
  }

  const api = {
    absoluteUrl,
    isSpecialUrl,
    lookupMap,
    rewriteUrl,
    rewriteSrcsetValue,
    rewriteCss,
    rewriteHtml,
    createReplayCache,
    assembleRawCapture,
    sanitizeHtml,
  };

  global.TimetravelRawAssetAssembler = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
