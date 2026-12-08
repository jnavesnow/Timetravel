/* Timetravel multi-site router — non-YouTube pre-baked adapters.
 * Google runs entirely from baked assets and DOM text; there is no runtime
 * Wayback CDX request and no extension-side network fetch.
 */
(() => {
  'use strict';

  const host = location.hostname.replace(/^www\./, '').toLowerCase();
  if (host !== 'google.com') return;

  const NS = 'TIMETRAVEL';
  const DEFAULTS = {
    year: 2007, era: '2007', playerEra: 'gloss', enabled: true,
    eraFilterEnabled: false, classicScrubberEnabled: true, rawTemplatesEnabled: false,
    captureDate: '2007-01-01',
    archiveProviders: { wayback: true, archive_today: true, ghostarchive: true, mementoweb: true },
    viewport: { selection: 'auto-era', width: 1024, height: 768 },
    compareModeEnabled: false,
    compareMode: 'side-by-side',
    compareTarget: '',
  };
  const BROKEN_IMAGE_SVG = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16"><rect width="16" height="16" fill="#f1f1f1"/>' +
    '<text x="8" y="12" text-anchor="middle" font-family="Arial" font-size="10" fill="#4285f4">G</text></svg>',
  )}`;

  let config = { ...DEFAULTS };
  let root = null;
  let signature = '';
  let observer = null;
  let bodyObserver = null;
  let rerenderQueued = false;

  const h = (value) => String(value ?? '')
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');

  function normalize(next) {
    const merged = { ...DEFAULTS, ...(next || {}) };
    const year = Math.min(2016, Math.max(2005, Math.round(Number(merged.year || merged.era) || 2007)));
    return { ...merged, year, enabled: merged.enabled !== false };
  }

  function pageType() {
    return /\/search(?:[?#]|$)/.test(location.pathname) || new URL(location.href).searchParams.has('q')
      ? 'search' : 'home';
  }

  function textOf(node) {
    if (!node) return '';
    return String(node.innerText || node.textContent || '').replace(/\s+/g, ' ').trim();
  }

  /** Resilient extractor: several generations of Google result markup, then a
   *  generic h3/anchor fallback. Re-examine re-runs this without any fetch. */
  function extractResults() {
    const found = [];
    const seen = new Set();
    const add = (node) => {
      if (!node || seen.has(node)) return;
      seen.add(node);
      const heading = node.querySelector('h3, [role="heading"]') || (node.matches('h3') ? node : null);
      const anchor = heading?.closest('a') ||
        node.querySelector('a[href^="http"], a[href^="/url?q="]') ||
        (node.matches('a') ? node : null);
      if (!anchor) return;
      let url = anchor.getAttribute('href') || '';
      try {
        const parsed = new URL(url, location.href);
        if (parsed.hostname.endsWith('google.com') && parsed.pathname === '/url') {
          url = parsed.searchParams.get('q') || parsed.searchParams.get('url') || url;
        } else {
          url = parsed.toString();
        }
      } catch { /* keep raw href */ }
      if (!/^https?:\/\//.test(url) || seen.has(url)) return;
      const title = textOf(heading || anchor);
      if (!title) return;
      const container = heading?.parentElement?.parentElement || node;
      const allText = textOf(container);
      let display = '';
      const urlLine = container.querySelector('a[href] cite, [data-url], .TbwUpd, .BYM4Od, .VuuXrf');
      if (urlLine) display = textOf(urlLine);
      if (!display) {
        const match = allText.match(/(https?:\/\/[^ ]+?)(?:\s|$)/);
        display = match ? match[1] : new URL(url).hostname.replace(/^www\./, '');
      }
      const snippet = textOf(container.querySelector('.st, .aCOpRe, .IsZvec, [data-sncf], .VwiC3b')) ||
        allText.replace(title, '').replace(display, '').trim().slice(0, 240);
      seen.add(url);
      found.push({ title, url, display: display.slice(0, 110), snippet: snippet.slice(0, 320) });
    };
    for (const selector of ['#rso .g', '#rso .tF2Cxc', '#search .g', '.MjjYud', '.v7W49e', '[data-tt-result]']) {
      for (const node of document.querySelectorAll(selector)) add(node);
      if (found.length >= 10) break;
    }
    if (!found.length) {
      for (const heading of document.querySelectorAll('h3')) add(heading.closest('.g, .tF2Cxc, .MjjYud') || heading);
    }
    return found.slice(0, 10);
  }

  function applyClasses() {
    const active = !!config.enabled;
    document.documentElement.classList.toggle('tt-google-active', active);
    document.documentElement.setAttribute('data-tt-site', active ? 'google' : 'off');
    document.documentElement.setAttribute('data-tt-year', String(config.year));
    if (document.body) {
      document.body.classList.toggle('tt-google-active', active);
      document.body.classList.toggle('tt-active', active);
    }
  }

  function ensureRoot() {
    if (root?.isConnected) return root;
    if (!document.body) {
      // document_start injects before <body> exists. Watch for it the same way
      // the YouTube orchestrator does, then repaint once the shell can mount.
      if (!bodyObserver) {
        bodyObserver = new MutationObserver(() => {
          if (!document.body) return;
          bodyObserver.disconnect();
          bodyObserver = null;
          render({ force: true });
        });
        bodyObserver.observe(document.documentElement, { childList: true });
      }
      return null;
    }
    root = document.getElementById('timetravel-root');
    if (!root) {
      root = document.createElement('div');
      root.id = 'timetravel-root';
      document.body.prepend(root);
    }
    return root;
  }

  function protectImages() {
    const images = root?.querySelectorAll('img') || [];
    for (const image of images) {
      if (image.dataset.ttGoogleFallback) continue;
      image.addEventListener('error', () => {
        image.dataset.ttGoogleFallback = '1';
        image.removeAttribute('srcset');
        image.src = BROKEN_IMAGE_SVG;
      }, { once: true });
      if (image.complete && image.naturalWidth === 0) {
        image.dataset.ttGoogleFallback = '1';
        image.src = BROKEN_IMAGE_SVG;
      }
    }
  }

  function context() {
    const url = new URL(location.href);
    return {
      year: config.year,
      enabled: config.enabled,
      filterEnabled: !!config.eraFilterEnabled,
      page: pageType(),
      query: url.searchParams.get('q') || '',
      results: extractResults(),
      config,
    };
  }

  function render({ force = false } = {}) {
    applyClasses();
    if (!config.enabled) {
      window.TimetravelRawSlots?.unmount();
      if (root) root.innerHTML = '';
      signature = '';
      return;
    }
    const host = ensureRoot();
    if (!host) return;
    const ctx = context();
    const nextSignature = `${config.rawTemplatesEnabled ? 'raw' : 'legacy'}|${ctx.year}|${ctx.page}|${ctx.query}|` +
      `${ctx.filterEnabled}|${JSON.stringify(ctx.results)}|${location.href}`;
    if (!force && nextSignature === signature) return;

    if (config.rawTemplatesEnabled && window.TimetravelRawSlots?.available(ctx.year, ctx.page)) {
      const mounted = window.TimetravelRawSlots.mount({ ctx, config });
      if (mounted) {
        const report = window.TimetravelRawSlots.inject({ ctx, config });
        signature = nextSignature;
        window.postMessage({ type: 'TIMETRAVEL_CONFIG', source: NS, config, rawSlots: report }, '*');
        return;
      }
    } else {
      window.TimetravelRawSlots?.unmount();
    }

    const adapter = window.TimetravelSiteAdapters?.['google.com'];
    if (!adapter) return;
    host.innerHTML = adapter.render(ctx);
    protectImages();
    adapter.install(ctx);
    signature = nextSignature;
    window.postMessage({ type: 'TIMETRAVEL_CONFIG', source: NS, config }, '*');
  }

  function scheduleRender(force = false) {
    if (rerenderQueued) return;
    rerenderQueued = true;
    const run = () => { rerenderQueued = false; render({ force }); };
    if (typeof requestAnimationFrame === 'function') requestAnimationFrame(run);
    else setTimeout(run, 0);
  }

  function observe() {
    if (observer || !document.documentElement) return;
    observer = new MutationObserver(() => scheduleRender());
    observer.observe(document.documentElement, { childList: true, subtree: true });
  }

  // Page-world verification hook: a DOM event can request a re-examine without
  // calling into the isolated content-script world directly.
  document.addEventListener('TIMETRAVEL_REEXAMINE_REQUEST', () => render({ force: true }));

  chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (message?.type === 'TIMETRAVEL_REEXAMINE') {
      render({ force: true });
      const ctx = context();
      const rawReport = config.rawTemplatesEnabled
        ? window.TimetravelRawSlots?.reexamine({ ctx, config }) : null;
      sendResponse?.({
        ok: !!config.enabled, domain: 'google.com', year: config.year,
        results: extractResults().length, rawReport,
        fixSpec: rawReport ? { domain: 'google.com', ...rawReport } : null,
      });
      return true;
    }
    if (message?.type !== 'TIMETRAVEL_CONFIG' || !message.config) return;
    config = normalize({ ...config, ...message.config });
    scheduleRender(true);
  });

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local' && area !== 'sync') return;
    let changed = false;
    const patch = {};
    for (const key of Object.keys(DEFAULTS)) {
      if (changes[key] && 'newValue' in changes[key]) { patch[key] = changes[key].newValue; changed = true; }
    }
    if (!changed) return;
    config = normalize({ ...config, ...patch });
    scheduleRender(true);
  });

  applyClasses();
  render();
  observe();
  (async () => {
    try {
      const stored = await chrome.storage.local.get(Object.keys(DEFAULTS));
      config = normalize({ ...config, ...stored });
    } catch { /* synchronous defaults remain */ }
    render({ force: true });
  })();

  window.TimetravelSiteRouter = {
    domain: 'google.com',
    extractResults,
    reexamine: () => render({ force: true }),
    config: () => ({ ...config }),
  };
})();
