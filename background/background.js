/* Timetravel MV3 service worker: synchronous-safe defaults, site registration,
 * and the cross-site "Re-examine & Fix" context menu. */

importScripts(
  '../src/presets/presets.js',
  '../src/message_bus.js',
  '../src/archive/archive_router.js',
  '../src/archive/raw_asset_assembler.js',
  '../src/viewport/viewport_stage.js',
  '../src/compare/compare_engine.js',
  '../src/youtube_pipe/fallback_resolver.js',
);

const DEFAULTS = {
  year: 2007,
  era: '2007',
  playerEra: 'gloss',
  enabled: true,
  eraFilterEnabled: false,
  classicScrubberEnabled: true,
  rawTemplatesEnabled: false,
  captureDate: '2007-01-01',
  archiveProviders: { wayback: true, archive_today: true, ghostarchive: true, mementoweb: true },
  viewport: { selection: 'auto-era', width: 1024, height: 768 },
  compareModeEnabled: false,
  compareMode: 'side-by-side',
  compareTarget: '',
};

const RE_EXAMINE_MENU = 'timetravel-reexamine';

function installDefaults() {
  // chrome.storage.local is the source of truth. Write defaults without waiting
  // on a read: content scripts already boot with these same values synchronously.
  chrome.storage.local.set({ ...DEFAULTS }, () => {
    const lastError = chrome.runtime && chrome.runtime.lastError;
    if (lastError) console.warn('[Timetravel] default write failed', lastError.message);
  });
}

function registerContextMenu() {
  if (!chrome.contextMenus?.create) return;
  chrome.contextMenus.removeAll(() => {
    chrome.contextMenus.create({
      id: RE_EXAMINE_MENU,
      title: 'Timetravel: Re-examine & Fix',
      contexts: ['page', 'link', 'image', 'selection'],
    }, () => {
      const lastError = chrome.runtime && chrome.runtime.lastError;
      if (lastError) console.warn('[Timetravel] context menu registration failed', lastError.message);
    });
  });
}

chrome.runtime.onInstalled.addListener(() => {
  installDefaults();
  registerContextMenu();
});
chrome.runtime.onStartup.addListener(() => {
  installDefaults();
  registerContextMenu();
});

chrome.contextMenus?.onClicked.addListener((info, tab) => {
  if (info.menuItemId !== RE_EXAMINE_MENU || !tab?.id) return;
  chrome.tabs.sendMessage(tab.id, { type: 'TIMETRAVEL_REEXAMINE' }, (response) => {
    const lastError = chrome.runtime && chrome.runtime.lastError;
    if (lastError) {
      console.info('[Timetravel] re-examine not available on this page');
      return;
    }
    console.info('[Timetravel] re-examine complete', response || {});
    if (!response?.fixSpec || !chrome.downloads?.download) return;
    const filename = `Timetravel-slot-fixes-${response.domain}-${response.year}.json`;
    const url = `data:application/json;charset=utf-8,${encodeURIComponent(JSON.stringify(response.fixSpec, null, 2))}`;
    chrome.downloads.download({ url, filename, conflictAction: 'overwrite', saveAs: false }, () => {
      if (chrome.runtime?.lastError) console.warn('[Timetravel] fix-spec export failed', chrome.runtime.lastError.message);
    });
  });
});

/* Opt-in archive routing / raw replay / compare message bus. The legacy
 * defaults and re-examine messages above are deliberately untouched. */
const ARCHIVE_CACHE = new Map();
const FIXTURE_ROOT = 'tests/fixtures/wayback_raw_samples/';
let fixtureManifestPromise = null;
let fixtureResponsesPromise = null;

function fixtureUrl(relative) {
  return chrome.runtime.getURL(FIXTURE_ROOT + String(relative).replace(/^\.\//, ''));
}

async function getFixtureManifest() {
  if (!fixtureManifestPromise) {
    fixtureManifestPromise = fetch(fixtureUrl('manifest.json'))
      .then((response) => response.ok ? response.json() : null)
      .catch(() => null);
  }
  return fixtureManifestPromise;
}

async function readFixtureText(relative) {
  try {
    const response = await fetch(fixtureUrl(relative));
    return response.ok ? await response.text() : null;
  } catch (_) {
    return null;
  }
}

async function getFixtureResponses() {
  if (!fixtureResponsesPromise) {
    fixtureResponsesPromise = (async () => {
      const manifest = await getFixtureManifest();
      if (!manifest) return { manifest: null, responses: [] };
      const responses = [];
      for (const route of Object.values(manifest.routes || {})) {
        const text = await readFixtureText(route.file);
        if (text != null) responses.push({ match: route.match, response: { status: 200, text } });
      }
      return { manifest, responses };
    })();
  }
  return fixtureResponsesPromise;
}

function archiveCacheKey(message) {
  return JSON.stringify([
    message.url, message.date, message.providers || null,
    message.providerToggles || null, !!message.offline,
  ]);
}

const ARCHIVE_HANDLERS = {
  TIMETRAVEL_GET_PRESETS: () => TimetravelPresets.getPresets(),

  /* YouTube live-data fallback: bundled asset -> Wayback CDX -> Memento ->
   * live YouTube search. Kept separate from the pre-baked archive router so
   * legacy raw replay remains strictly offline. */
  TIMETRAVEL_YT_FALLBACK_RESOLVE: async (message) => TimetravelYoutubeFallback.resolveFallback({
    url: message.url || '',
    year: Number(message.year) || 2007,
    kind: message.kind || 'metadata',
    query: message.query || '',
    limit: Number(message.limit) || 12,
    providers: message.providers || null,
    fixtures: message.fixtures || null,
    timeoutMs: Number(message.timeoutMs) || 6000,
    fetchImpl: (url, init) => fetch(url, init),
  }),

  TIMETRAVEL_ARCHIVE_RESOLVE: async (message) => {
    const key = archiveCacheKey(message);
    if (ARCHIVE_CACHE.has(key)) return ARCHIVE_CACHE.get(key);
    const fixtures = await getFixtureResponses();
    const result = await TimetravelArchiveRouter.resolveCapture({
      url: message.url,
      date: message.date,
      providers: message.providers || message.archiveProviders,
      providerToggles: message.providerToggles || message.archiveProviders,
      baseUrl: message.baseUrl,
      offline: !!message.offline,
      fetchRawHtml: message.fetchRawHtml !== false,
      timeoutMs: message.timeoutMs || 8000,
      fetcher: (url, init) => fetch(url, init),
      fixtures: { responses: fixtures.responses, html: {} },
    });
    if (ARCHIVE_CACHE.size >= 64) ARCHIVE_CACHE.delete(ARCHIVE_CACHE.keys().next().value);
    ARCHIVE_CACHE.set(key, result);
    return result;
  },

  TIMETRAVEL_RAW_ASSEMBLE: async (message) => {
    const fixtures = await getFixtureResponses();
    const manifest = fixtures.manifest || {};
    let html = message.html;
    if (!html && manifest.capture) html = await readFixtureText(manifest.capture.pageFile);
    return TimetravelRawAssetAssembler.assembleRawCapture({
      html,
      sourceUrl: message.sourceUrl || (manifest.capture && manifest.capture.sourceUrl),
      originalUrl: message.originalUrl || (manifest.capture && manifest.capture.sourceUrl),
      baseUrl: message.baseUrl,
      timestamp: message.timestamp || (manifest.capture && manifest.capture.timestamp),
      rawUrl: message.rawUrl || (manifest.capture && manifest.capture.rawUrl),
      provider: message.provider || 'wayback',
      fixtureMap: TimetravelRawAssetAssembler.createReplayCache(manifest, fixtureUrl('')).map,
      toExtensionUrl: (localPath) => /^[a-z]+:\/\//i.test(localPath) ? localPath : fixtureUrl(localPath),
    });
  },

  TIMETRAVEL_VIEWPORT_PLAN: (message) => TimetravelViewportStage.computeStagePlan({
    viewport: message.viewport,
    selection: message.selection || message.viewport,
    custom: message.custom,
    year: message.year,
    containerWidth: message.containerWidth,
    containerHeight: message.containerHeight,
    maxScale: message.maxScale,
    quantize: message.quantize,
  }),

  TIMETRAVEL_COMPARE_STATE: (message) => TimetravelCompareEngine.renderCompareMarkup(message),
};

const ttMessageBus = TimetravelMessageBus.create({ handlers: ARCHIVE_HANDLERS });

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message?.type === 'TIMETRAVEL_GET_DEFAULTS') {
    sendResponse(DEFAULTS);
    return true;
  }
  if (ttMessageBus.has(message?.type)) return ttMessageBus.handle(message, sender, sendResponse);
  return false;
});
