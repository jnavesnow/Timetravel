/* Timetravel raw-slot injector.
 *
 * The baked Wayback DOM is the page. This file never builds historical markup:
 * it mounts assets/sites/site_templates.js and writes live values only into
 * nodes the baker tagged with data-tt-slot. No Wayback/CDX or external fetch is
 * performed here; every asset URL is resolved from chrome.runtime.getURL().
 */
(() => {
  'use strict';

  const NS = 'TIMETRAVEL_RAW_SLOTS';
  const BROKEN_IMAGE_SVG = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16"><rect width="16" height="16" fill="#f1f1f1"/>' +
    '<text x="8" y="12" text-anchor="middle" font-family="Arial" font-size="10" fill="#999">?</text></svg>',
  )}`;
  const BEFORE_RE = /(?:^|\s)before:\d{4}-01-01(?=\s|$)/gi;

  let mountKey = '';
  let root = null;
  let template = null;
  let config = { year: 2007, eraFilterEnabled: false, enabled: true };
  let preservedNodes = null;
  let lastReport = null;

  const templates = () => window.TimetravelSiteTemplates || {};
  const domain = () => location.hostname.replace(/^(www|m)\./, '').toLowerCase();

  function pageKind() {
    if (/\/watch(?:[?#]|$)/.test(location.pathname)) return 'watch';
    if (/\/results(?:[?#]|$)/.test(location.pathname)) return 'results';
    if (/\/search(?:[?#]|$)/.test(location.pathname) || new URL(location.href).searchParams.has('q')) return 'search';
    if (/\/(?:profile|post)(?:[?#]|$)/.test(location.pathname)) return location.pathname.split('/')[1];
    return 'home';
  }

  function templateFor(year, page) {
    const byYear = templates()[domain()] || {};
    const requested = Number(year) || 2007;
    const pages = [page, 'home'].filter(Boolean).filter((value, index, list) => list.indexOf(value) === index);
    if (pages.some((candidate) => byYear[requested]?.[candidate])) {
      const selected = pages.find((candidate) => byYear[requested]?.[candidate]);
      return { year: requested, page: selected, ...byYear[requested][selected] };
    }
    const years = Object.keys(byYear).map(Number).sort((a, b) => Math.abs(a - requested) - Math.abs(b - requested));
    for (const candidate of years) {
      const selected = pages.find((value) => byYear[candidate]?.[value]);
      if (selected) return { year: candidate, page: selected, ...byYear[candidate][selected] };
    }
    return null;
  }

  function available(year, page) {
    return !!templateFor(year, page || pageKind());
  }

  function runtimeUrl(localPath) {
    const clean = String(localPath || '').replace(/^chrome-extension:\/\/[^/]+\//, '');
    try { return chrome.runtime.getURL(clean); } catch { return clean; }
  }

  function resolveAssetAttributes(host) {
    for (const node of [host, ...host.querySelectorAll('[src], [href]')]) {
      for (const attribute of ['src', 'href']) {
        const value = node.getAttribute?.(attribute);
        if (!value?.startsWith('tt-asset:')) continue;
        node.setAttribute(attribute, runtimeUrl(value.slice('tt-asset:'.length)));
      }
    }
    for (const node of [host, ...host.querySelectorAll('[style]')]) {
      const style = node.getAttribute?.('style');
      if (style?.includes('tt-asset:')) {
        node.setAttribute('style', style.replace(/tt-asset:([^\s)"']+)/g, (match, asset) => runtimeUrl(asset)));
      }
    }
    for (const style of host.querySelectorAll('style')) {
      if (!style.textContent.includes('tt-asset:')) continue;
      style.textContent = style.textContent.replace(/tt-asset:([^\s)"']+)/g, (match, asset) => runtimeUrl(asset));
    }
  }

  function protectImages(host) {
    for (const image of host.querySelectorAll('img')) {
      if (image.dataset.ttRawFallback) continue;
      image.addEventListener('error', () => {
        image.dataset.ttRawFallback = '1';
        image.removeAttribute('srcset');
        image.src = BROKEN_IMAGE_SVG;
      }, { once: true });
      if (image.complete && image.naturalWidth === 0 && image.getAttribute('src')) {
        image.dataset.ttRawFallback = '1';
        image.src = BROKEN_IMAGE_SVG;
      }
    }
  }

  function applyBodyAttributes(host, attributes = {}) {
    const style = host.style;
    const map = {
      bgcolor: 'backgroundColor', background: 'background', text: 'color',
      topmargin: 'marginTop', marginheight: 'marginTop', leftmargin: 'marginLeft',
    };
    for (const [key, value] of Object.entries(attributes || {})) {
      host.setAttribute(`data-tt-archived-${key}`, value);
      const property = map[key.toLowerCase()];
      if (property) style[property] = value;
    }
  }

  function captureLivePlayer() {
    const candidates = [
      ...document.querySelectorAll('#movie_player, .html5-video-player, video'),
    ].filter((node) => !root?.contains(node));
    const player = candidates[0];
    if (!player) return null;
    const parent = player.parentNode;
    if (!parent) return null;
    return { node: player, parent, next: player.nextSibling };
  }

  function restorePlayer() {
    if (!preservedNodes?.parent) return;
    const { node, parent, next } = preservedNodes;
    if (node.parentNode !== parent) {
      if (next?.parentNode === parent) parent.insertBefore(node, next);
      else parent.appendChild(node);
    }
  }

  function playerFrame() {
    const width = Number(config.year) <= 2008 ? 640 : 854;
    return { width: `${width}px`, videoSize: `${width}x480`, trayHeight: '34' };
  }

  function applyPlayerFrame(slot, player) {
    if (!slot) return false;
    // The archived watch snapshot keeps only the historical Flash host. Restore
    // the strict era picture frame on that existing node. Everything changed
    // here is inside a tagged slot.
    const frame = playerFrame();
    slot.dataset.ttVideoSize = frame.videoSize;
    slot.dataset.ttTrayHeight = frame.trayHeight;
    slot.style.setProperty('width', frame.width, 'important');
    slot.style.setProperty('height', '514px', 'important'); // video + 34px tray
    slot.style.setProperty('box-sizing', 'border-box', 'important');
    slot.style.setProperty('overflow', 'hidden', 'important');
    slot.style.setProperty('background', '#000', 'important');
    for (const child of slot.children) {
      if (child !== player) child.style.setProperty('display', 'none', 'important');
    }
    return true;
  }

  function playerSlot() {
    return root?.querySelector('[data-tt-slot~="player"], [data-tt-slot~="primaryMedia"]') || null;
  }

  function placePlayer() {
    // YouTube can create the player a moment after the raw DOM is mounted.
    // Capture it lazily so the archived host still receives the strict frame.
    if (!preservedNodes?.node) preservedNodes = captureLivePlayer();
    if (!preservedNodes?.node) return false;
    const slot = playerSlot();
    if (!applyPlayerFrame(slot, preservedNodes.node)) return false;
    slot.appendChild(preservedNodes.node);
    return true;
  }

  /** Called by the legacy player watcher when YouTube creates #movie_player
   *  after the raw template has mounted. Works whether the player is still in
   *  the live page or has already been moved into the archived slot. */
  function ensurePlayer() {
    const slot = playerSlot();
    const player = slot?.querySelector('#movie_player, .html5-video-player, video') ||
      captureLivePlayer()?.node;
    if (!slot || !player) return false;
    if (!preservedNodes?.node && !root?.contains(player)) {
      preservedNodes = { node: player, parent: player.parentNode, next: player.nextSibling };
    }
    applyPlayerFrame(slot, player);
    if (!slot.contains(player)) slot.appendChild(player);
    return true;
  }

  function lockedUrl(raw, year, filterEnabled) {
    if (!filterEnabled) return raw;
    try {
      const url = new URL(raw, location.href);
      const host = url.hostname.replace(/^www\./, '');
      const isSearch = host === 'google.com' &&
        (url.pathname === '/search' || (url.pathname === '/' && url.searchParams.has('q')));
      if (!isSearch) return raw;
      const current = String(url.searchParams.get('q') || '').replace(BEFORE_RE, '').trim();
      url.searchParams.set('q', `${current} before:${Number(year) + 1}-01-01`.trim());
      url.searchParams.delete('tbs');
      const base = url.toString();
      return `${base}${base.includes('?') ? '&' : '?'}tbs=cdr:1,cd_min:1/1/1995,cd_max:12/31/${year}`;
    } catch { return raw; }
  }

  function currentSearchLocked(nextConfig) {
    if (!nextConfig.eraFilterEnabled || domain() !== 'google.com' || !/\/search/.test(location.pathname)) return;
    const locked = lockedUrl(location.href, nextConfig.year, true);
    if (locked !== location.href) {
      try { history.replaceState(history.state, '', locked); } catch { /* no-op */ }
    }
  }

  function wireNavigation(nextConfig) {
    if (root?.dataset.ttRawWired) {
      root.dataset.ttRawConfig = `${nextConfig.year}|${nextConfig.eraFilterEnabled}`;
      return;
    }
    root.dataset.ttRawWired = '1';
    root.dataset.ttRawConfig = `${nextConfig.year}|${nextConfig.eraFilterEnabled}`;
    root.addEventListener('submit', (event) => {
      const form = event.target;
      if (!(form instanceof HTMLFormElement)) return;
      const input = form.querySelector('input[name="q"], input[name="search_query"]');
      if (!input) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      const target = new URL(form.action || 'https://www.google.com/search', location.href);
      target.searchParams.set(domain() === 'google.com' ? 'q' : 'search_query', input.value || '');
      location.assign(lockedUrl(target.toString(), nextConfig.year, nextConfig.eraFilterEnabled));
    }, true);
    root.addEventListener('click', (event) => {
      const anchor = event.target.closest?.('a[href]');
      if (!anchor) return;
      const href = anchor.getAttribute('href');
      if (!href || href.startsWith('#') || /^(https?:)?\/\//i.test(href)) return;
      event.preventDefault();
      const locked = lockedUrl(new URL(href, location.href).toString(), nextConfig.year, nextConfig.eraFilterEnabled);
      location.assign(locked);
    }, true);
  }

  function restoreOriginal() {
    document.documentElement.classList.remove('tt-raw-active');
    document.body?.classList.remove('tt-raw-active');
    delete document.documentElement.dataset.ttRawTemplate;
    restorePlayer();
    if (root?.isConnected) root.remove();
    root = null;
    mountKey = '';
    template = null;
    lastReport = null;
  }

  function mount({ ctx = {}, config: nextConfig = config } = {}) {
    config = nextConfig;
    const year = Number(ctx.year || nextConfig.year) || 2007;
    const page = ctx.page || pageKind();
    const selected = templateFor(year, page);
    if (!selected) return false;
    const key = `${domain()}|${year}|${page}|${selected.sha256}`;
    if (mountKey === key && root?.isConnected) return true;
    if (mountKey) restoreOriginal();
    if (!document.body) return false;

    preservedNodes = captureLivePlayer();
    root = document.getElementById('timetravel-root') || document.createElement('div');
    root.id = 'timetravel-root';
    root.innerHTML = '';
    document.body.prepend(root);
    root.className = 'tt-raw-template';
    root.innerHTML = `${selected.styles || ''}\n${selected.html || ''}`;
    applyBodyAttributes(root, selected.bodyAttributes);
    resolveAssetAttributes(root);
    protectImages(root);

    document.documentElement.classList.add('tt-raw-active');
    document.body.classList.add('tt-raw-active');
    document.documentElement.dataset.ttRawTemplate = '1';
    document.documentElement.dataset.ttSite = domain();
    document.documentElement.dataset.ttYear = String(year);
    document.documentElement.dataset.ttPage = page;
    root.dataset.ttSite = domain();
    root.dataset.ttYear = String(year);
    root.dataset.ttPage = page;
    root.dataset.ttTemplateYear = String(selected.year);
    root.dataset.ttTemplateSha = selected.sha256;

    const playerPlaced = placePlayer();
    wireNavigation(nextConfig);
    currentSearchLocked(nextConfig);
    mountKey = key;
    template = selected;
    lastReport = {
      schema: 1,
      domain: domain(),
      year,
      page,
      template: {
        path: selected.templatePath,
        sha256: selected.sha256,
        timestamp: selected.timestamp,
        provenance: selected.provenance,
      },
      slots: selected.slots.map((slot) => ({ ...slot })),
      injected: {},
      missing: [],
      playerPlaced,
    };
    return true;
  }

  function resolveSource(ctx, source) {
    if (!source) return undefined;
    const direct = {
      query: ctx.query || new URL(location.href).searchParams.get('q') || '',
      nav: ctx.nav || ['Web', 'Images', 'Videos', 'Maps', 'News', 'Shopping'],
      results: ctx.results || [],
      feed: ctx.feed || [],
      related: ctx.related || [],
      comments: ctx.comments || [],
      pagination: ctx.pagination || [],
      logo: ctx.logo?.(),
      player: ctx.player,
    };
    if (Object.prototype.hasOwnProperty.call(direct, source)) return direct[source];
    return source.split('.').reduce((value, key) => value?.[key], ctx);
  }

  function nodesFor(id) {
    if (!root) return [];
    return [...root.querySelectorAll(`[data-tt-slot~="${id}"]`)];
  }

  function valueFor(item, field) {
    if (!item) return '';
    if (item[field] != null) return String(item[field]);
    if (field === 'title') return String(item.title || item.name || '');
    if (field === 'text' || field === 'snippet') return String(item.snippet || item.text || item.description || '');
    if (field === 'display') return String(item.display || item.url || '');
    if (field === 'url') return String(item.url || item.href || '');
    return '';
  }

  function applyFields(clone, item, fields) {
    for (const [field, selector] of Object.entries(fields || {})) {
      const target = clone.querySelector(selector);
      if (!target) continue;
      if (field === 'url' && target.matches('a[href]') && item?.url) target.setAttribute('href', item.url);
      else target.textContent = valueFor(item, field);
    }
    if (!Object.keys(fields || {}).length) clone.textContent = valueFor(item, 'title');
  }

  function fillList(slot, items, report) {
    const container = nodesFor(slot.id)[0];
    if (!container) return 0;
    const existing = [...container.querySelectorAll(`[data-tt-slot-item~="${slot.id}"]`)];
    const templateItem = existing[0] || container.firstElementChild;
    if (!templateItem || !items.length) {
      for (const node of existing) container.appendChild(node);
      return 0;
    }
    const limit = slot.id === 'results' ? 10 : slot.id === 'comments' ? 8 : 12;
    const source = items.slice(0, limit);
    for (const node of existing) node.remove();
    const fragment = document.createDocumentFragment();
    for (const item of source) {
      const clone = templateItem.cloneNode(true);
      applyFields(clone, item, slot.fields);
      fragment.appendChild(clone);
    }
    container.appendChild(fragment);
    report[slot.id] = source.length;
    return source.length;
  }

  function inject({ ctx = {}, config: nextConfig = config } = {}) {
    if (!mountKey || !root?.isConnected || !template) return null;
    config = nextConfig;
    const report = lastReport.injected;
    const missing = lastReport.missing = [];
    for (const slot of template.slots || []) {
      if (slot.status !== 'tagged') {
        if (slot.id === 'searchForm' || slot.id === 'searchInput' || slot.id === 'title' || slot.id === 'feedItems') {
          missing.push(slot.id);
        }
        continue;
      }
      const nodes = nodesFor(slot.id);
      if (!nodes.length) continue;
      const source = resolveSource(ctx, slot.liveSource);
      switch (slot.mode) {
        case 'value': {
          const value = source == null ? '' : String(source);
          for (const node of nodes) if ('value' in node) node.value = value;
          report[slot.id] = value.length;
          break;
        }
        case 'text': {
          const value = source == null ? '' : String(source);
          for (const node of nodes) node.textContent = value;
          report[slot.id] = value.length;
          break;
        }
        case 'links': {
          if (!Array.isArray(source)) break;
          const anchors = nodes.flatMap((node) => node.matches('a') ? [node] : [...node.querySelectorAll('a')]);
          source.slice(0, anchors.length).forEach((item, index) => {
            const anchor = anchors[index];
            const label = typeof item === 'string' ? item : (item.title || item.label || '');
            if (label) anchor.textContent = label;
            if (item?.url) anchor.setAttribute('href', item.url);
          });
          report[slot.id] = Math.min(source.length, anchors.length);
          break;
        }
        case 'form': {
          for (const node of nodes) {
            if (!(node instanceof HTMLFormElement)) continue;
            if (domain() === 'google.com') node.action = 'https://www.google.com/search';
            const input = node.querySelector('input[name="q"], input[name="search_query"]');
            if (input) input.value = String(ctx.query || new URL(location.href).searchParams.get('q') || '');
          }
          report[slot.id] = nodes.length;
          break;
        }
        case 'list': {
          fillList(slot, Array.isArray(source) ? source : [], report);
          break;
        }
        case 'preserveLiveNode': {
          report[slot.id] = placePlayer() ? 1 : 0;
          break;
        }
        default:
          report[slot.id] = nodes.length;
      }
    }
    currentSearchLocked(nextConfig);
    lastReport.at = new Date().toISOString();
    if (root) root.dataset.ttRawReport = JSON.stringify(lastReport);
    return lastReport;
  }

  function reexamine({ ctx = {}, config: nextConfig = config } = {}) {
    if (!mountKey) return null;
    return inject({ ctx, config: nextConfig });
  }

  window.TimetravelRawSlots = {
    NS,
    available,
    pageKind,
    mount,
    inject,
    ensurePlayer,
    reexamine,
    report: () => lastReport,
    unmount: restoreOriginal,
    lockedUrl,
  };
})();
