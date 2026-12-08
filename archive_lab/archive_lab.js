/* Timetravel Capture Lab controller: drives the pure archive/viewport/compare
 * modules through the MV3 message bus. All default resolution is fixture-first
 * and offline, so the lab never waits on a rate-limited archive. */
(() => {
  'use strict';

  const $ = (id) => document.getElementById(id);
  const DEFAULT_CONFIG = {
    captureDate: '2007-01-01',
    providers: { wayback: true, archive_today: true, ghostarchive: true, mementoweb: true },
    viewport: { selection: 'auto-era', width: 1024, height: 768 },
    compareMode: 'side-by-side',
    museumUrl: '',
    syncScroll: true,
  };

  const state = {
    config: { ...DEFAULT_CONFIG },
    leftHtml: '',
    rightHtml: '',
    resolveResult: null,
    cleanupScroll: null,
  };

  function callBackground(message) {
    return new Promise((resolve) => {
      if (!chrome || !chrome.runtime || typeof chrome.runtime.sendMessage !== 'function') {
        resolve(null);
        return;
      }
      try {
        chrome.runtime.sendMessage(message, (response) => {
          void (chrome.runtime && chrome.runtime.lastError);
          resolve(response || null);
        });
      } catch (_) {
        resolve(null);
      }
    });
  }

  function log(text) {
    $('routingLog').textContent = String(text || '');
  }

  function providersFromControls() {
    return {
      wayback: $('providerWayback').checked,
      archive_today: $('providerArchiveToday').checked,
      ghostarchive: $('providerGhostarchive').checked,
      mementoweb: $('providerMementoweb').checked,
    };
  }

  function viewportFromControls() {
    const selection = $('viewportSelect').value;
    const year = Number(String($('captureDate').value).slice(0, 4)) || 2007;
    return { selection, year, custom: { width: $('customWidth').value, height: $('customHeight').value } };
  }

  function fallbackHtml(label) {
    return [
      '<!doctype html><html><head><meta charset="utf-8"></head><body>',
      `<h1>${label}</h1>`,
      '<p>Deterministic local replay sample. Raw assets resolve through the bundled Wayback fixture cache.</p>',
      '<a href="/watch?v=FiXtUrE2007">Me at the zoo</a>',
      '</body></html>',
    ].join('');
  }

  async function assembleCapture(message) {
    const response = await callBackground({
      type: 'TIMETRAVEL_RAW_ASSEMBLE',
      ...message,
    });
    if (response && response.ok && response.result) return response.result.html;
    return message.html || fallbackHtml('Local replay');
  }

  async function boot() {
    if (chrome && chrome.storage && chrome.storage.local) {
      const stored = await new Promise((resolve) => {
        chrome.storage.local.get(DEFAULT_CONFIG, (values) => resolve(values || {}));
      });
      if (stored.captureDate) $('captureDate').value = stored.captureDate;
      if (stored.compareMode) $('compareMode').value = stored.compareMode;
      if (stored.viewport && stored.viewport.selection) $('viewportSelect').value = stored.viewport.selection;
      state.config = { ...DEFAULT_CONFIG, ...stored };
    }
    const assembled = await assembleCapture({ originalUrl: 'https://www.youtube.com/', timestamp: '20070103134232' });
    state.leftHtml = assembled;
    state.rightHtml = assembled;
    renderCompare();
    log('Ready — bundled fixture capture assembled with local replay cache.');
  }

  async function resolve() {
    const url = $('captureUrl').value.trim() || 'https://www.youtube.com/';
    const date = $('captureDate').value || '2007-01-01';
    const providers = providersFromControls();
    log(`Resolving ${url} @ ${date}…`);
    const response = await callBackground({
      type: 'TIMETRAVEL_ARCHIVE_RESOLVE',
      url,
      date,
      providers,
      providerToggles: providers,
      offline: true,
      fetchRawHtml: true,
    });
    const result = response && response.ok ? response.result : null;
    if (!result || !result.ok) {
      const attempts = result && result.attempts ? result.attempts : [];
      log(`No capture resolved.\n${attempts.map((entry) => `${entry.provider}/${entry.kind}: ${entry.status || entry.error}`).join('\n')}`);
      return;
    }
    state.resolveResult = result;
    state.leftHtml = await assembleCapture({
      html: result.html,
      sourceUrl: result.originalUrl || url,
      originalUrl: result.originalUrl || url,
      timestamp: result.timestamp,
      rawUrl: result.rawUrl,
      provider: result.provider,
    });
    state.rightHtml = state.leftHtml;
    const attempts = (result.attempts || []).map((entry) => `${entry.provider}/${entry.kind}: ${entry.ok ? 'OK' : entry.status || 'skip'} (${entry.source})`).join('\n');
    log(`${result.provider} → ${result.rawUrl || result.captureUrl}\n${attempts}`);
    renderCompare();
  }

  function renderCompare() {
    const viewportRequest = viewportFromControls();
    const mode = $('compareMode').value;
    const museumUrl = $('museumUrl').value.trim();
    const markup = TimetravelCompareEngine.renderCompareMarkup({
      mode,
      year: viewportRequest.year,
      viewport: viewportRequest,
      custom: viewportRequest.custom,
      syncScroll: $('syncScroll').checked,
      left: { id: 'capture', label: 'Archived capture', html: state.leftHtml || fallbackHtml('Before') },
      right: {
        id: museumUrl ? 'museum' : 'capture-replay',
        label: museumUrl ? 'Museum reference' : 'Raw replay',
        html: state.rightHtml || fallbackHtml('After'),
      },
      curtain: 0.5,
      opacity: 0.55,
      containerWidth: Math.max(640, $('compareStage').clientWidth - 44),
      containerHeight: 900,
    });
    const stage = $('compareStage');
    stage.innerHTML = markup;
    const root = stage.querySelector('[data-tt-compare-root]');
    TimetravelCompareEngine.applyCompareMode(root, { mode, syncScroll: $('syncScroll').checked, curtain: 0.5, opacity: 0.55 });
    if (state.cleanupScroll) state.cleanupScroll();
    state.cleanupScroll = TimetravelCompareEngine.installScrollSync(root);

    const curtainSlider = stage.querySelector('[data-tt-curtain-slider]');
    if (curtainSlider) {
      curtainSlider.addEventListener('input', () => TimetravelCompareEngine.setCurtain(root, Number(curtainSlider.value) / 100));
    }
    const opacitySlider = stage.querySelector('[data-tt-opacity-slider]');
    if (opacitySlider) {
      opacitySlider.addEventListener('input', () => TimetravelCompareEngine.setOnionOpacity(root, Number(opacitySlider.value) / 100));
    }
  }

  $('resolveCapture').addEventListener('click', () => { void resolve(); });
  $('renderCompare').addEventListener('click', renderCompare);
  $('compareMode').addEventListener('change', renderCompare);
  $('viewportSelect').addEventListener('change', renderCompare);
  $('customWidth').addEventListener('change', renderCompare);
  $('customHeight').addEventListener('change', renderCompare);

  chrome.runtime && chrome.runtime.onMessage && chrome.runtime.onMessage.addListener((message) => {
    if (!message || message.type !== 'TIMETRAVEL_ARCHIVE_CONFIG' || !message.config) return false;
    state.config = { ...state.config, ...message.config };
    if (message.config.captureDate) $('captureDate').value = message.config.captureDate;
    if (message.config.compareMode) $('compareMode').value = message.config.compareMode;
    if (message.config.viewport && message.config.viewport.selection) $('viewportSelect').value = message.config.viewport.selection;
    renderCompare();
    return true;
  });

  void boot();
})();
