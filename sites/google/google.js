/* Timetravel flagship Google Search era adapter.
 * Fully pre-baked runtime: logos/styles come from assets/sites/site_assets.js;
 * no Wayback CDX or other network request is made by this adapter.
 */
(() => {
  'use strict';

  const CHANNEL = 'TIMETRAVEL_SITE_GOOGLE';
  const h = (value) => String(value ?? '')
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');

  const siteAssets = () => window.TimetravelSiteAssets?.['google.com'] || {};
  const runtimeUrl = (localPath, fallback = '') => {
    if (!localPath) return fallback;
    try { return chrome.runtime.getURL(String(localPath).replace(/^chrome-extension:\/\/[^/]+\//, '')); }
    catch { return fallback; }
  };

  function logoAsset(year) {
    const byYear = siteAssets();
    const years = Object.keys(byYear).map(Number).sort((a, b) => Math.abs(a - year) - Math.abs(b - year));
    for (const candidate of years) {
      const entry = byYear[candidate]?.logo_main;
      if (entry?.path) return { ...entry, sourceYear: candidate };
    }
    return null;
  }

  function eraKind(year) {
    if (year <= 2009) return 'classic';
    if (year <= 2012) return 'bright';
    if (year <= 2014) return 'flat';
    return 'product';
  }

  function logoMarkup(year, page) {
    const asset = logoAsset(year);
    const kind = eraKind(year);
    const label = h(`Google ${year}`);
    if (asset?.path) {
      return `<a class="ttg-logo ttg-logo-${kind}" href="/" data-tt-action="ttg-nav" data-tt-logo ` +
        `aria-label="${label}"><img src="${h(runtimeUrl(asset.path))}" alt="${label}" data-tt-ground-truth-asset />` +
        `<span class="ttg-logo-text" aria-hidden="true">${h('Google')}</span></a>`;
    }
    const letters = [...'Google'].map((letter, index) =>
      `<span class="ttg-letter ttg-letter-${index + 1}">${letter}</span>`).join('');
    return `<a class="ttg-logo ttg-logo-${kind} ttg-logo-text-only" href="/" data-tt-action="ttg-nav" ` +
      `data-tt-logo aria-label="${label}">${letters}</a>`;
  }

  function navMarkup(year) {
    const tabs = ['Web', 'Images', 'Videos', 'Maps', 'News', 'Shopping'];
    return `<nav class="ttg-nav" data-tt-nav aria-label="Google products">` +
      tabs.map((tab, index) => `<a href="https://www.google.com/${tab === 'Web' ? '' : `${tab.toLowerCase()}/`}" ` +
        `data-tt-action="ttg-nav" class="${index === 0 ? 'ttg-nav-current' : ''}">${tab}</a>`).join('') +
      `</nav>`;
  }

  function searchForm(year, query, compact) {
    return `<form class="ttg-search ${compact ? 'ttg-search-compact' : ''}" data-tt-action="ttg-search" ` +
      `action="https://www.google.com/search" method="get" role="search">` +
      `<input class="ttg-search-input" data-tt-search-input type="text" name="q" value="${h(query || '')}" ` +
      `autocomplete="off" aria-label="Search Google" />` +
      `<button class="ttg-search-button" data-tt-search-button type="submit" aria-label="Google Search">` +
      `${year <= 2009 ? 'Google Search' : ''}<span class="ttg-search-icon" aria-hidden="true"></span></button>` +
      `</form>`;
  }

  function resultMarkup(results, year) {
    const items = (results || []).slice(0, 10);
    if (!items.length) return '';
    return `<div class="ttg-results" data-tt-results>` + items.map((item, index) => {
      const title = item.title || `Archived result ${index + 1}`;
      const url = item.url || `https://web.archive.org/web/${year}/`;
      const display = item.display || url.replace(/^https?:\/\//, '').split('/')[0];
      const snippet = item.snippet || `Time-locked Google reference result from ${year}.`;
      return `<div class="ttg-result" data-tt-result data-index="${index}">` +
        `<h3><a href="${h(url)}" data-tt-action="ttg-result">${h(title)}</a></h3>` +
        `<div class="ttg-result-url">${h(display)}</div>` +
        `<div class="ttg-snippet">${h(snippet)}</div></div>`;
    }).join('') + `</div>`;
  }

  function paginationMarkup(year) {
    const pages = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
    return `<div class="ttg-pagination" data-tt-pagination aria-label="Search result pages">` +
      pages.map((page) => page === 10
        ? `<a href="https://www.google.com/search?q=${encodeURIComponent('website history')}&start=90" ` +
          `data-tt-action="ttg-nav">Gooooogle</a>`
        : `<a href="https://www.google.com/search?q=${encodeURIComponent('website history')}&start=${(page - 1) * 10}" ` +
          `data-tt-action="ttg-nav">${page}</a>`).join('') +
      `</div>`;
  }

  function render(context) {
    const year = Number(context.year) || 2007;
    const query = String(context.query || '');
    const kind = eraKind(year);
    const search = context.page === 'search';
    const root = document.getElementById('timetravel-root');
    if (!root) return '';
    root.dataset.ttSite = 'google';
    root.dataset.ttPage = context.page || 'home';
    return `<div class="ttg-shell ttg-${kind} ${search ? 'ttg-results-page' : 'ttg-home-page'}" ` +
      `data-tt-site="google" data-tt-page="${h(context.page || 'home')}" data-tt-year="${year}" ` +
      `data-tt-era-kind="${kind}">` +
      `<header class="ttg-masthead" data-tt-masthead>` +
      `<div class="ttg-masthead-top">${navMarkup(year)}` +
      `<div class="ttg-account"><a href="https://accounts.google.com/ServiceLogin?service=google" ` +
      `data-tt-action="ttg-external">Sign in</a></div></div>` +
      `<div class="ttg-brand-row">${search ? logoMarkup(year, 'search') + searchForm(year, query, true) : ''}</div>` +
      `</header>` +
      `<main class="ttg-main">` +
      (search
        ? `<div class="ttg-result-layout"><div class="ttg-result-column">` +
          `<div class="ttg-result-count">About ${1000 + year} results</div>` +
          `${resultMarkup(context.results, year)}${paginationMarkup(year)}</div>` +
          `<aside class="ttg-sidebar"><h3>Search time</h3><p>${year} and earlier</p>` +
          `<p class="ttg-filter-state">${context.filterEnabled ? 'Time filter on' : 'Time filter off'}</p></aside></div>`
        : `<div class="ttg-home-center">${logoMarkup(year, 'home')}${searchForm(year, '', false)}` +
          `<div class="ttg-home-buttons"><button type="button" data-tt-action="ttg-lucky">I'm Feeling Lucky</button>` +
          `<span>Google offered in: <a href="#" data-tt-action="ttg-external">English</a></span></div></div>`) +
      `</main>` +
      `<footer class="ttg-footer"><span>Google</span><a href="#" data-tt-action="ttg-external">Advertising</a>` +
      `<a href="#" data-tt-action="ttg-external">Business</a><span>Timetravel ${year}</span></footer>` +
      `</div>`;
  }

  const BEFORE_RE = /(?:^|\s)before:\d{4}-01-01(?=\s|$)/gi;

  function timeLockedUrl(raw, year, filterEnabled) {
    if (!filterEnabled) return raw;
    try {
      const url = new URL(raw, location.href);
      const host = url.hostname.replace(/^www\./, '');
      const isSearch = host === 'google.com' &&
        (url.pathname === '/search' || url.pathname === '/' && url.searchParams.has('q'));
      if (!isSearch) return raw;
      const current = String(url.searchParams.get('q') || '').replace(BEFORE_RE, '').trim();
      const nextYear = Number(year) + 1;
      url.searchParams.set('q', `${current} before:${nextYear}-01-01`.trim());
      url.searchParams.delete('tbs');
      const base = url.toString();
      const separator = base.includes('?') ? '&' : '?';
      // Literal tbs range so the time lock survives Google's own search form
      // rewrites and is auditable as one exact string in the source.
      return `${base}${separator}tbs=cdr:1,cd_min:1/1/1995,cd_max:12/31/${year}`;
    } catch { return raw; }
  }

  function currentSearchLocked(year, filterEnabled) {
    if (!filterEnabled || !/google\.[^/]+\/search/i.test(location.href)) return;
    const locked = timeLockedUrl(location.href, year, true);
    if (locked !== location.href) {
      try { history.replaceState(history.state, '', locked); } catch { /* no-op */ }
    }
  }

  function install(context) {
    const root = document.getElementById('timetravel-root');
    if (!root) return;
    const year = Number(context.year) || 2007;
    const filterEnabled = !!context.filterEnabled;

    if (!root.dataset.ttGoogleWired) {
      root.dataset.ttGoogleWired = '1';
      root.addEventListener('submit', (event) => {
        const form = event.target.closest('[data-tt-action="ttg-search"]');
        if (!form) return;
        event.preventDefault();
        const input = form.querySelector('input[name="q"]');
        const query = input?.value || '';
        const target = new URL('https://www.google.com/search');
        target.searchParams.set('q', query);
        location.assign(timeLockedUrl(target.toString(), year, filterEnabled));
      }, true);
      root.addEventListener('click', (event) => {
        const lucky = event.target.closest('[data-tt-action="ttg-lucky"]');
        if (lucky) {
          event.preventDefault();
          const input = root.querySelector('[data-tt-search-input]');
          const target = new URL('https://www.google.com/search');
          target.searchParams.set('q', input?.value || 'feeling lucky');
          target.searchParams.set('btnI', 'I');
          location.assign(timeLockedUrl(target.toString(), year, filterEnabled));
          return;
        }
        const nav = event.target.closest('[data-tt-action="ttg-nav"]');
        if (nav) {
          const href = nav.getAttribute('href');
          if (href && href.startsWith('/')) { event.preventDefault(); location.assign(href); }
        }
      }, true);
    }

    // Capture-phase handlers also cover modern Google forms still present in
    // the DOM before the era shell takes over, and any result link clicked
    // outside the overlay.
    if (!document.documentElement.dataset.ttGoogleFilterWired) {
      document.documentElement.dataset.ttGoogleFilterWired = '1';
      document.addEventListener('submit', (event) => {
        const form = event.target;
        if (!(form instanceof HTMLFormElement) || form.closest('#timetravel-root')) return;
        if (!form.querySelector('input[name="q"]')) return;
        const target = new URL(form.action || 'https://www.google.com/search', location.href);
        const input = new FormData(form);
        target.searchParams.set('q', String(input.get('q') || ''));
        const locked = timeLockedUrl(target.toString(), year, filterEnabled);
        if (locked === target.toString()) return;
        event.preventDefault();
        event.stopImmediatePropagation();
        location.assign(locked);
      }, true);
      document.addEventListener('click', (event) => {
        const anchor = event.target.closest?.('a[href*="google."][href*="/search"], a[href^="/search"]');
        if (!anchor || anchor.closest('#timetravel-root')) return;
        const locked = timeLockedUrl(new URL(anchor.href, location.href).toString(), year, filterEnabled);
        if (locked === anchor.href) return;
        event.preventDefault();
        event.stopImmediatePropagation();
        location.assign(locked);
      }, true);
    }
    currentSearchLocked(year, filterEnabled);
    window.postMessage({ type: CHANNEL, source: CHANNEL, year, filterEnabled, installed: true }, '*');
  }

  window.TimetravelSiteAdapters ||= {};
  window.TimetravelSiteAdapters['google.com'] = { render, install, eraKind, timeLockedUrl };
})();
