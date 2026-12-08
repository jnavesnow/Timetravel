/* Timetravel master-parity + offline E2E verifier.
 *
 * Run: node tests/verify_against_master.mjs
 *
 * Phases:
 *   1. strict diff against C:/Backups/Timetravel_master_baseline/
 *   2. MV3 manifest / asset validation
 *   3. offline raw assembly, waterfall, viewport and compare DOM checks
 *
 * No archive host is contacted. All routing fixtures are bundled under
 * tests/fixtures/wayback_raw_samples/, so 429 rate limits cannot stall tests.
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { chromium } from 'playwright';

const ROOT = path.resolve(fileURLToPath(new URL('..', import.meta.url)));
const BASELINE_ROOT = process.env.TT_BASELINE || 'C:/Backups/Timetravel_master_baseline';
const FIXTURES = path.join(ROOT, 'tests/fixtures/wayback_raw_samples');
const require = createRequire(import.meta.url);

let checks = 0;
const failures = [];

function check(name, ok, detail = '') {
  checks += 1;
  const line = `${ok ? 'ok  ' : 'FAIL'} ${name}${detail ? ` — ${detail}` : ''}`;
  console.log(line);
  if (!ok) failures.push(line);
}

function sha256(file) {
  return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
}

function posix(relative) {
  return relative.split(path.sep).join('/');
}

function readJson(file) {
  const text = fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '');
  return JSON.parse(text);
}

function included(text, token) {
  return String(text).includes(token);
}

console.log('=== Phase 1: master baseline diff ===');
{
  const indexFile = path.join(BASELINE_ROOT, '_BASELINE/baseline_files.json');
  check('baseline index exists', fs.existsSync(indexFile), indexFile);
  const index = readJson(indexFile);
  const baselineMap = new Map(index.map((entry) => [entry.path.replace(/\\/g, '/'), entry]));

  // These files are intentionally extended by the documented architecture.
  // Everything else must remain byte-identical to the master reference copy.
  const MODIFIED_ALLOWLIST = new Set([
    'manifest.json',
    'background/background.js',
    'popup/popup.html',
    'popup/popup.css',
    'popup/popup.js',
    'content/bridge.js',
    'content/site_router.js',
    'content/timetravel.js',
    'eras/2007.css',
    // Per-era player bar layouts (data-tt-bar) matched to the bar-evolution reference.
    'eras/player_skins.css',
    'README.md',
    // Per-year page layouts rebuilt against Wayback captures (2005–2016).
    'eras/2007.js',
    'eras/2009.js',
    'eras/2009.css',
    'eras/2012.js',
    'eras/2012.css',
    // Player-size gate updated to the era-accurate embed sizes.
    'scripts/verify.mjs',
  ]);

  const missing = [];
  const unexpected = [];
  for (const [relative, entry] of baselineMap) {
    const full = path.join(ROOT, relative);
    if (!fs.existsSync(full) || !fs.statSync(full).isFile()) {
      missing.push(relative);
      continue;
    }
    const size = fs.statSync(full).size;
    if (size !== entry.bytes || sha256(full) !== entry.sha256) {
      if (!MODIFIED_ALLOWLIST.has(relative)) unexpected.push(relative);
    }
  }
  // Intentional CSS additions must keep their legacy selectors intact.
  const ALLOWLIST_MARKERS = {
    'eras/2007.css': [
      '.tt07-logo span',
      '.tt07-player #movie_player',
      'html[data-tt-year="2005"] .tt07-logo span',
      'html[data-tt-year="2007"] .tt07-logo span',
      'html[data-tt-year="2007"] .tt07-player',
    ],
    'eras/player_skins.css': [
      '.ytp-chrome-bottom',
      '.ytp-chrome-top',
      '.ytp-pause-overlay',
      '.ytp-ce-element',
      '.tt-era-player-bar',
      '.tt-era-progress-container',
      'height: calc(100% - 34px) !important',
      'object-fit: contain !important',
      'TT_REAL_ASSETS_BEGIN',
      'TT_REAL_ASSETS_END',
    ],
    'eras/2007.js': ['Broadcast Yourself™', 'formatViews', 'account.signedIn', 'data-tt-tray-height="34"', "'425x316'", "'450x336'"],
    'eras/2009.js': ['account.signedIn', 'data-tt-tray-height="34"', "'480x360'", "'640x360'", "'854x480'"],
    'eras/2009.css': ['body.tt-era-2009', '#ffffff 0%, #efefef 100%', '1px solid #cccccc', 'display: inline-flex !important'],
    'eras/2012.js': ['viewsLine', 'formatViews', 'account.signedIn', 'tt12-wordmark-you', 'tt12-wordmark-tube',
      'data-tt-video-size="640x360"', 'data-tt-large-size="854x480"', 'data-tt-tray-height="34"'],
    'eras/2012.css': ['body.tt-era-2012', 'Roboto', '.tt12-wordmark-tube', '#cc181e', 'display: inline-flex !important'],
    'scripts/verify.mjs': ['player_skins.css does not suppress', 'polish architecture'],
  };
  const markerLoss = [];
  for (const [relative, markers] of Object.entries(ALLOWLIST_MARKERS)) {
    const text = fs.readFileSync(path.join(ROOT, relative), 'utf8');
    const lost = markers.filter((marker) => !included(text, marker));
    if (lost.length) markerLoss.push(`${relative}: ${lost.join(', ')}`);
  }

  check('no baseline file deleted', missing.length === 0, missing.slice(0, 8).join(', '));
  check('no unexpected baseline modification', unexpected.length === 0 && markerLoss.length === 0, [...unexpected, ...markerLoss].slice(0, 8).join(', '));

  const allowedNewFiles = new Set([
    'TIMETRAVEL_ARCHITECTURE_BIBLE.md',
    'TIMETRAVEL_BIBLE.md',
    'TIMETRAVEL_AUDIT_REPORT.md',
    'site_presets.json',
    'assets/yt_asset_manifest.json',
    'scripts/converge_youtube_assets.mjs',
    'scripts/inspect_youtube_converge.mjs',
    'scripts/supervise_youtube_converge.mjs',
    'scripts/render_player_bars.mjs',
    'build/player_bars_preview.html',
    'build/player_bars_preview.png',
    'scripts/render_era_layouts.mjs',
    'scripts/lib/swf.mjs',
    'scripts/extract_player_assets.mjs',
    'scripts/build_masthead_logos.mjs',
    'scripts/package_release.mjs',
    'scripts/sign_firefox.mjs',
    '.gitignore',
    'assets/2012/logo_masthead.png',
    'assets/2013/logo_masthead.png',
    'assets/2014/logo_masthead.png',
    'assets/2015/logo_masthead.png',
    'assets/2016/logo_masthead.png',
  ]);
  const allowedNewPrefixes = [
    'build/era_layouts/',
    'build/player_real_src/',
    'dist/',
    '.git/',
    'assets/player_real/',
    'src/', 'tests/', 'archive_lab/',
    'assets/yt_2005/', 'assets/yt_2008/', 'assets/yt_2011/', 'assets/yt_2013/',
  ];
  const current = [];
  (function walk(dir, prefix) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const relative = prefix ? `${prefix}/${entry.name}` : entry.name;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full, relative);
      else if (entry.isFile()) current.push(relative);
    }
  })(ROOT, '');
  const extras = current.filter((relative) =>
    !baselineMap.has(relative)
    && !allowedNewFiles.has(relative)
    && !allowedNewPrefixes.some((prefix) => relative.startsWith(prefix)));
  check('new files confined to documented additions', extras.length === 0, extras.slice(0, 8).join(', '));

  // Every intentionally modified file must still contain its legacy markers.
  const LEGACY_MARKERS = {
    'manifest.json': ['"manifest_version": 3', 'content/bridge.js', 'content/raw_site_slots.js', '"storage"', '"contextMenus"', '"downloads"'],
    'background/background.js': ['TIMETRAVEL_GET_DEFAULTS', 'TIMETRAVEL_REEXAMINE', 'timetravel-reexamine', 'installDefaults', 'registerContextMenu', 'rawTemplatesEnabled'],
    'popup/popup.html': ['id="yearSlider"', 'id="enabledToggle"', 'id="eraFilterEnabled"', 'id="classicScrubberEnabled"', 'id="rawTemplatesEnabled"', 'id="status"'],
    'popup/popup.css': ['.switch-input', '.status::before', '--green', 'footer {'],
    'popup/popup.js': ['const DEFAULTS', 'MILESTONES', 'playerEraFor', 'persist', 'reloadActiveTimetravelTab', 'yearSlider'],
    'content/bridge.js': ['TIMETRAVEL_CONFIG', 'TIMETRAVEL_PAGE_DATA', 'supplementsAllowed', 'rawTemplatesEnabled'],
    'content/site_router.js': ['TIMETRAVEL_REEXAMINE', 'TimetravelSiteAdapters', 'google.com', 'rawTemplatesEnabled'],
    'content/timetravel.js': ['TIMETRAVEL_REEXAMINE', 'TIMETRAVEL_CONFIG', 'TimetravelRawSlots', 'TIMETRAVEL_PAGE_DATA', 'rawTemplatesEnabled'],
  };
  for (const [relative, markers] of Object.entries(LEGACY_MARKERS)) {
    const text = fs.readFileSync(path.join(ROOT, relative), 'utf8');
    const lost = markers.filter((marker) => !included(text, marker));
    check(`${relative}: legacy markers retained`, lost.length === 0, lost.join(', '));
  }

  const CONFIG_COPIES = ['background/background.js', 'popup/popup.js', 'content/timetravel.js', 'content/site_router.js', 'content/bridge.js'];
  const CONFIG_KEYS = ['captureDate', 'archiveProviders', 'viewport', 'compareModeEnabled', 'compareMode', 'compareTarget'];
  const outOfSync = [];
  for (const relative of CONFIG_COPIES) {
    const text = fs.readFileSync(path.join(ROOT, relative), 'utf8');
    const lost = CONFIG_KEYS.filter((key) => !included(text, key));
    if (lost.length) outOfSync.push(`${relative}: ${lost.join(', ')}`);
  }
  check('new config keys synced across all DEFAULTS copies', outOfSync.length === 0, outOfSync.join(' | '));
}

console.log('=== Phase 2: MV3 manifest and assets ===');
const manifest = readJson(path.join(ROOT, 'manifest.json'));
{
  check('manifest_version is 3', manifest.manifest_version === 3);
  check('no legacy action keys', !manifest.browser_action && !manifest.page_action);
  check('service worker declared', manifest.background?.service_worker === 'background/background.js');
  check('popup declared', manifest.action?.default_popup === 'popup/popup.html');
  check('required permissions retained', ['storage', 'contextMenus', 'downloads'].every((p) => manifest.permissions?.includes(p)));

  const injected = [];
  for (const script of manifest.content_scripts || []) injected.push(...(script.css || []), ...(script.js || []));
  check('24 injected assets present', injected.length === 24, `found ${injected.length}`);
  const absent = injected.filter((asset) => !fs.existsSync(path.join(ROOT, asset)));
  check('all injected assets exist', absent.length === 0, absent.join(', '));

  const remote = injected.filter((asset) => /^https?:\/\//i.test(asset));
  check('no remote injected scripts/styles', remote.length === 0, remote.join(', '));
  const badWorld = (manifest.content_scripts || []).filter((s) => s.world && !['MAIN', 'ISOLATED'].includes(s.world));
  check('valid content-script worlds', badWorld.length === 0);
  const badRunAt = (manifest.content_scripts || []).filter((s) => s.run_at && !['document_start', 'document_end', 'document_idle'].includes(s.run_at));
  check('valid run_at values', badRunAt.length === 0);

  const war = manifest.web_accessible_resources || [];
  check('web_accessible_resources well formed', war.length > 0 && war.every((entry) => Array.isArray(entry.resources) && Array.isArray(entry.matches)));
  const youtubeJs = (manifest.content_scripts || []).filter((s) => (s.matches || []).some((m) => m.includes('youtube.com'))).flatMap((s) => s.js || []);
  const templatesIndex = youtubeJs.indexOf('assets/sites/site_templates.js');
  const rawSlotsIndex = youtubeJs.indexOf('content/raw_site_slots.js');
  check('raw template injection order preserved', templatesIndex >= 0 && rawSlotsIndex > templatesIndex);

  const requiredHosts = ['*://web.archive.org/*', '*://*.archive.ph/*', '*://*.archive.is/*', '*://*.archive.today/*', '*://*.ghostarchive.org/*', '*://*.mementoweb.org/*'];
  const missingHosts = requiredHosts.filter((host) => !(manifest.host_permissions || []).includes(host));
  check('archive waterfall hosts permitted', missingHosts.length === 0, missingHosts.join(', '));

  const architectureFiles = [
    'TIMETRAVEL_ARCHITECTURE_BIBLE.md', 'site_presets.json',
    'src/presets/presets.js', 'src/message_bus.js',
    'src/archive/archive_router.js', 'src/archive/raw_asset_assembler.js',
    'src/viewport/viewport_stage.js', 'src/compare/compare_engine.js',
    'archive_lab/archive_lab.html', 'archive_lab/archive_lab.css', 'archive_lab/archive_lab.js',
    path.posix.join('tests/fixtures/wayback_raw_samples/manifest.json'),
  ];
  const missingArchitecture = architectureFiles.filter((file) => !fs.existsSync(path.join(ROOT, file)));
  check('architecture files present', missingArchitecture.length === 0, missingArchitecture.join(', '));

  const warResources = war.flatMap((entry) => entry.resources);
  const missingWar = ['src/*', 'archive_lab/*', 'site_presets.json', 'tests/fixtures/wayback_raw_samples/*'].filter((resource) => !warResources.includes(resource));
  check('new resources exposed to extension pages', missingWar.length === 0, missingWar.join(', '));
}

console.log('=== Phase 3: offline module checks ===');
const Presets = require(path.join(ROOT, 'src/presets/presets.js'));
const Bus = require(path.join(ROOT, 'src/message_bus.js'));
const Router = require(path.join(ROOT, 'src/archive/archive_router.js'));
const Assembler = require(path.join(ROOT, 'src/archive/raw_asset_assembler.js'));
const Viewport = require(path.join(ROOT, 'src/viewport/viewport_stage.js'));
const Compare = require(path.join(ROOT, 'src/compare/compare_engine.js'));

check('all six modules load in Node', !![Presets, Bus, Router, Assembler, Viewport, Compare].every(Boolean));
check('preset waterfall order is correct',
  JSON.stringify(Presets.getPresets().defaultProviderOrder) === JSON.stringify(['wayback', 'archive_today', 'ghostarchive', 'mementoweb']));
check('presets define four museum viewports',
  ['640x480', '800x600', '1024x768', '1280x1024'].every((id) => Presets.viewportById(id)));
check('presets define three compare modes',
  JSON.stringify(Presets.getPresets().compareModes.map((mode) => mode.id)) === JSON.stringify(['side-by-side', 'split-curtain', 'onion-skin']));

const fixtureManifest = readJson(path.join(FIXTURES, 'manifest.json'));
const rawHtml = fs.readFileSync(path.join(FIXTURES, fixtureManifest.capture.pageFile), 'utf8');
const cdxText = fs.readFileSync(path.join(FIXTURES, fixtureManifest.routes.cdx.file), 'utf8');
const mementoText = fs.readFileSync(path.join(FIXTURES, fixtureManifest.routes.memento.file), 'utf8');

// --- raw asset assembly / local replay cache -------------------------------
{
  const replayCache = Assembler.createReplayCache(fixtureManifest, 'https://extension.test/tests/fixtures/wayback_raw_samples/');
  const assembled = Assembler.assembleRawCapture({
    html: rawHtml,
    sourceUrl: fixtureManifest.capture.sourceUrl,
    originalUrl: fixtureManifest.capture.sourceUrl,
    timestamp: fixtureManifest.capture.timestamp,
    rawUrl: fixtureManifest.capture.rawUrl,
    fixtureMap: replayCache.map,
  });
  const html = assembled.html;
  check('raw capture assembled deterministically', assembled.ok && assembled.rewrittenCount >= 5, `${assembled.rewrittenCount} rewrites`);
  check('raw id_ URL preserved', assembled.rawUrl === fixtureManifest.capture.rawUrl, assembled.rawUrl);
  check('CSS reference rewritten to local cache', included(html, 'https://extension.test/tests/fixtures/wayback_raw_samples/css/youtube_2007_base.css'));
  check('logo/image references rewritten to local cache',
    included(html, 'images/logo.gif') && included(html, 'images/spacer.png'));
  check('frame reference rewritten and tracked', assembled.frames.length === 1 && included(html, 'frames/related_2007.html'));
  check('inline style url() rewritten to local cache', included(html, 'url(https://extension.test/tests/fixtures/wayback_raw_samples/images/spacer.png)'));
  check('cache hits recorded as fixtures', assembled.cacheHits.length >= 5, `${assembled.cacheHits.length} hits`);
  check('sanitizer strips scripts and inline handlers',
    !included(Assembler.sanitizeHtml('<script>bad()</script><a onclick="bad()">x</a>'), 'script')
    && !included(Assembler.sanitizeHtml('<a onclick="bad()">x</a>'), 'onclick'));
}

// --- fallback waterfall -----------------------------------------------------
{
  const plan = Router.buildLookupPlan({ url: 'https://www.youtube.com/', date: '2007-01-01' });
  const providers = [...new Set(plan.map((step) => step.provider))];
  check('lookup plan follows waterfall order',
    JSON.stringify(providers) === JSON.stringify(['wayback', 'archive_today', 'ghostarchive', 'mementoweb']), providers.join(' -> '));
  check('wayback plan includes CDX and raw template', plan[0].kind === 'cdx' && included(plan[0].url, 'cdx/search/cdx'));
  check('archive.today expands all aliases', plan.filter((step) => step.provider === 'archive_today').length === 3);
  check('memento expands timegate and timemap', plan.filter((step) => step.provider === 'mementoweb').length === 2);

  const waterfall = await Router.resolveCapture({
    url: 'https://www.youtube.com/',
    date: '2007-01-01',
    providers: ['wayback', 'archive_today'],
    fetchRawHtml: false,
    fixtures: {
      responses: [
        { match: 'web.archive.org/cdx/search/cdx', response: { status: 429, text: 'Too Many Requests' } },
        { match: 'archive.ph/', response: { status: 200, text: '<html><body><h1>archive.today capture</h1></body></html>' } },
      ],
    },
  });
  check('429 advances waterfall to archive.today', waterfall.ok && waterfall.provider === 'archive_today');
  check('429 attempt retained in routing log', waterfall.attempts[0]?.status === 429 && waterfall.attempts[0]?.ok === false);
  check('fallback HTML captured from fixture', included(waterfall.html || '', 'archive.today capture'));

  const nearest = await Router.resolveCapture({
    url: 'https://www.youtube.com/',
    date: '2007-01-02',
    providers: ['wayback'],
    fetchRawHtml: true,
    fixtures: {
      responses: [
        { match: 'web.archive.org/cdx/search/cdx', response: { status: 200, text: cdxText } },
        { match: 'web.archive.org/web/20070103134232id_', response: { status: 200, text: rawHtml } },
        { match: 'web.archive.org/web/20070108182253id_', response: { status: 200, text: '<html>other capture</html>' } },
      ],
    },
  });
  check('CDX picks capture nearest requested date', nearest.timestamp === '20070103134232', nearest.timestamp || 'none');
  check('CDX raw capture HTML retrieved', included(nearest.html || '', 'YouTube - Broadcast Yourself.'));

  const memento = await Router.resolveCapture({
    url: 'https://www.youtube.com/',
    date: '2007-01-01',
    providers: ['wayback', 'archive_today', 'ghostarchive', 'mementoweb'],
    fetchRawHtml: false,
    fixtures: {
      responses: [
        { match: 'web.archive.org/cdx/search/cdx', response: { status: 429, text: 'rate limited' } },
        { match: 'archive.ph/', response: { status: 429, text: 'rate limited' } },
        { match: 'archive.is/', response: { status: 429, text: 'rate limited' } },
        { match: 'archive.today/', response: { status: 429, text: 'rate limited' } },
        { match: 'ghostarchive.org/archive/', response: { status: 503, text: 'unavailable' } },
        { match: 'timetravel.mementoweb.org/timegate', response: { status: 404, text: 'no timegate' } },
        { match: 'timetravel.mementoweb.org/timemap/link', response: { status: 200, text: mementoText } },
      ],
    },
  });
  check('all earlier providers fail over to Memento', memento.ok && memento.provider === 'mementoweb');
  check('Memento relation parsed from TimeMap', included(memento.memento?.url || '', '20070103134232'));

  const offline = await Router.resolveCapture({ url: 'https://example.invalid/', date: '2007-01-01', providers: ['wayback'], offline: true });
  check('offline mode fails closed without network', offline.ok === false && offline.attempts.length > 0);

  const bus = Bus.create({ handlers: { TIMETRAVEL_TEST_OK: () => ({ value: 7 }), TIMETRAVEL_TEST_FAIL: () => { throw new Error('boom'); } } });
  let syncResponse = null;
  const syncConsumed = bus.handle({ type: 'TIMETRAVEL_TEST_OK' }, {}, (value) => { syncResponse = value; });
  check('message bus wraps sync responses', syncConsumed === true && syncResponse?.ok === true && syncResponse?.result?.value === 7);
  let asyncResponse = null;
  const asyncConsumed = await bus.handle({ type: 'TIMETRAVEL_TEST_FAIL' }, {}, (value) => { asyncResponse = value; });
  check('message bus wraps async failures', asyncConsumed === true && asyncResponse?.ok === false);
}

// --- viewport math ----------------------------------------------------------
{
  check('Auto-Era maps early web to 640x480', Viewport.autoEraId(1999) === '640x480');
  check('Auto-Era maps 2001-2004 to 800x600', Viewport.autoEraId(2002) === '800x600');
  check('Auto-Era maps 2005-2008 to 1024x768', Viewport.autoEraId(2006) === '1024x768');
  check('Auto-Era maps 2009+ to 1280x1024', Viewport.autoEraId(2014) === '1280x1024');

  const plan = Viewport.computeStagePlan({
    viewport: { id: '800x600', width: 800, height: 600, label: '800 × 600' },
    containerWidth: 1440,
    containerHeight: 900,
  });
  check('stage scale uses the limiting dimension', plan.scale === 1.5, String(plan.scale));
  check('stage is centered exactly', plan.offsetX === 120 && plan.offsetY === 0 && plan.outerWidth === 1200 && plan.outerHeight === 900);
  check('stage frame locks native W x H', included(plan.frameStyle, 'width:800px') && included(plan.frameStyle, 'height:600px'));
  check('stage frame is pixel-exact and non-flexing', included(plan.frameStyle, 'transform:scale(1.5)') && included(plan.frameStyle, 'image-rendering:pixelated'));

  const custom = Viewport.resolveViewport({ id: 'custom' }, { width: 1234, height: 777 });
  check('custom viewport clamps and applies W x H', custom.width === 1234 && custom.height === 777);
  const auto = Viewport.viewportForYear(2006, 'auto-era');
  check('viewportForYear resolves Auto-Era', auto.id === '1024x768' && auto.width === 1024 && auto.height === 768);
  const markup = Viewport.renderViewportMarkup(plan, '<p>raw</p>');
  check('viewport markup exposes measurable attributes',
    included(markup, 'data-tt-viewport-width="800"') && included(markup, 'data-tt-viewport-height="600"') && included(markup, 'data-tt-viewport-scale="1.5"'));
}

// --- compare DOM state (headless, no network) -------------------------------
{
  let browser = null;
  try {
    browser = await chromium.launch({ headless: true });
    const page = await browser.newPage();
    await page.setContent('<!doctype html><html><body></body></html>');
    for (const script of ['src/presets/presets.js', 'src/viewport/viewport_stage.js', 'src/compare/compare_engine.js']) {
      await page.addScriptTag({ path: path.join(ROOT, script) });
    }
    const dom = await page.evaluate(() => {
      const markup = TimetravelCompareEngine.renderCompareMarkup({
        mode: 'side-by-side',
        year: 2007,
        viewport: 'auto-era',
        syncScroll: true,
        curtain: 0.5,
        opacity: 0.5,
        left: { id: 'before', label: 'Before', html: '<p id="left">left</p>' },
        right: { id: 'after', label: 'After', html: '<p id="right">right</p>' },
      });
      document.body.innerHTML = markup;
      const root = document.querySelector('[data-tt-compare-root]');
      const beforePane = document.querySelector('[data-tt-pane="before"]');
      const afterPane = document.querySelector('[data-tt-pane="after"]');
      // Make both panes genuinely scrollable; a plain div clamps scrollTop to 0.
      for (const pane of [beforePane, afterPane]) {
        pane.style.overflow = 'auto';
        pane.style.height = '40px';
        const filler = document.createElement('div');
        filler.style.height = '500px';
        pane.appendChild(filler);
      }
      const result = {
        panes: root.querySelectorAll('[data-tt-pane]').length,
        initialMode: root.getAttribute('data-tt-compare-mode'),
        viewportWidth: root.getAttribute('data-tt-viewport-width'),
        viewportHeight: root.getAttribute('data-tt-viewport-height'),
        syncFlag: root.getAttribute('data-tt-sync-scroll'),
        frames: root.querySelectorAll('.tt-viewport-frame').length,
      };
      TimetravelCompareEngine.applyCompareMode(root, { mode: 'split-curtain', curtain: 0.25, opacity: 0.8, syncScroll: true });
      result.curtainMode = root.getAttribute('data-tt-compare-mode');
      result.curtainInitialClip = afterPane.style.clipPath;
      result.curtainHiddenMode = document.querySelector('[data-tt-control="onion-skin"]').hidden;
      TimetravelCompareEngine.setCurtain(root, 0.75);
      result.curtainMoved = afterPane.style.clipPath.includes('75%') && root.getAttribute('data-tt-curtain') === '0.75';
      TimetravelCompareEngine.applyCompareMode(root, { mode: 'onion-skin', curtain: 0.5, opacity: 0.35, syncScroll: true });
      result.onionInitialOpacity = afterPane.style.opacity;
      TimetravelCompareEngine.setOnionOpacity(root, 0.6);
      result.onionMoved = afterPane.style.opacity === '0.6' && root.getAttribute('data-tt-opacity') === '0.6';
      beforePane.scrollTop = 42;
      TimetravelCompareEngine.syncScroll(beforePane, afterPane);
      result.syncCopy = afterPane.scrollTop === 42;
      const cleanup = TimetravelCompareEngine.installScrollSync(root);
      beforePane.scrollTop = 17;
      beforePane.dispatchEvent(new Event('scroll'));
      result.listenerSync = afterPane.scrollTop === 17;
      cleanup();
      return result;
    });
    check('compare markup renders two locked panes', dom.panes === 2 && dom.frames === 2);
    check('compare inherits Auto-Era 1024x768 viewport', dom.viewportWidth === '1024' && dom.viewportHeight === '768');
    check('compare sync flag present in DOM', dom.initialMode === 'side-by-side' && dom.syncFlag === 'true');
    check('split-curtain mode updates DOM clip', dom.curtainMode === 'split-curtain' && dom.curtainInitialClip.includes('25%'));
    check('mode switch hides unrelated controls', dom.curtainHiddenMode === true);
    check('curtain slider state mutates DOM', dom.curtainMoved === true);
    check('onion-skin opacity mutates DOM', dom.onionInitialOpacity === '0.35' && dom.onionMoved === true);
    check('scroll synchronization copies position', dom.syncCopy === true && dom.listenerSync === true);
  } catch (error) {
    check('headless compare DOM harness', false, error && error.message ? error.message : String(error));
  } finally {
    if (browser) await browser.close();
  }
}

if (failures.length) {
  console.log(`\nFAILED — ${failures.length}/${checks} master-parity checks`);
  for (const failure of failures) console.log(`  ${failure}`);
  process.exitCode = 1;
} else {
  console.log(`\nPASS — ${checks}/${checks} master-parity checks`);
}
