# Timetravel Architecture Bible

**Single source of truth for the extension's MV3 architecture, archive routing, raw replay, reference viewports, and synchronized compare engine.**

- Project root: `D:/Projects/Timetravel`
- Immutable master reference: `C:/Backups/Timetravel_master_baseline/`
- Baseline inventory: `C:/Backups/Timetravel_master_baseline/_BASELINE/`
- Last updated: 2026-11-27

---

## 0. Non-negotiable regression contract

The pre-existing extension is a **100% pre-baked, runtime-network-free** time machine for YouTube and Google (2005–2016). Every addition in this bible is layered on top without removing or renaming legacy behavior:

| Legacy invariant | Where it lives | Rule |
|---|---|---|
| `TIMETRAVEL_GET_DEFAULTS` returns the original `DEFAULTS` shape | `background/background.js` | Still handled first, synchronously |
| `TIMETRAVEL_REEXAMINE` + `Timetravel: Re-examine & Fix` menu | `background/background.js`, `content/timetravel.js`, `content/site_router.js` | Unchanged |
| 24 injected content-script assets | `manifest.json` | Count and order preserved |
| `raw_site_slots.js` performs **no** `fetch(` | `content/raw_site_slots.js` | Never add network calls here |
| No `web.archive.org/cdx` markers in runtime content scripts | `content/*.js`, `sites/google/google.js` | Provider code lives in `src/` and `background/` only |
| 33 baked raw templates, 92 indexed assets, 12 full Wayback refs | generated assets / `scripts/verify.mjs` | Generated artifacts never hand-edited |
| `site_templates.js` before `raw_site_slots.js` | `manifest.json` content scripts | Required injection order |

`node scripts/verify.mjs` and `node tests/verify_against_master.mjs` are the two offline gates. If either reports a regression, restore the exact affected lines from the master copy, then re-run both until they are clean.

---

## 1. MV3 architecture at a glance

```text
popup/popup.html + popup.js
  |  year slider, toggles, capture date, provider toggles,
  |  reference viewport, Compare Mode, "Open Capture Lab"
  |
  |-- chrome.storage.local ------------------------------+
  |                                                      |
  |-- runtime.sendMessage(TIMETRAVEL_ARCHIVE_CONFIG) ----+--> archive_lab
  |
  v
background/background.js  (MV3 service worker)
  |  importScripts(src/**)  -- shared pure modules
  |  legacy listener: TIMETRAVEL_GET_DEFAULTS / RE_EXAMINE
  |  new message bus: typed async handlers
  |
  +-- src/presets/presets.js .......... declarative providers/viewports/modes
  +-- src/message_bus.js .............. typed async response routing
  +-- src/archive/archive_router.js .. CDX + raw URL builders, waterfall
  +-- src/archive/raw_asset_assembler.js  HTML/CSS/asset/frame rewriting
  +-- src/viewport/viewport_stage.js . locked W x H stage math
  +-- src/compare/compare_engine.js .. side-by-side / curtain / onion skin
  |
  v
archive_lab/archive_lab.html + .js
  |  Capture Lab: resolve waterfall -> assemble raw capture -> render compare
  |
  v
tests/fixtures/wayback_raw_samples/
     deterministic CDX, raw HTML, CSS, frame, image and Memento fixtures
```

### 1.1 Why UMD/classic-script modules

Every file under `src/` is an IIFE that:

1. attaches an API to `globalThis` (`TimetravelPresets`, `TimetravelArchiveRouter`, …),
2. also exports via `module.exports` when running in Node,
3. uses **no** imports, `chrome` APIs, or implicit network calls.

That single source file therefore works as:

- a classic `<script>` in `archive_lab/archive_lab.html`,
- an `importScripts()` dependency of the MV3 service worker,
- a `require()`-able module in offline verification.

### 1.2 Manifest additive changes

- Added archive host permissions for Wayback, archive.today/.ph/.is/.md, Ghostarchive, and Mementoweb. Runtime fallback is fixture-first/offline by default, so these permissions are only used when a live resolve is explicitly requested.
- Added a strict `content_security_policy` (`script-src 'self'; object-src 'self'`).
- Added `src/`, `archive_lab/`, `site_presets.json`, and fixture paths to `web_accessible_resources`.
- No content script, injected asset, or existing permission was removed.

---

## 2. Background service worker message bus

### 2.1 Legacy messages (preserved exactly)

| Type | Direction | Response |
|---|---|---|
| `TIMETRAVEL_GET_DEFAULTS` | popup/content → worker | Original `DEFAULTS` object |
| `TIMETRAVEL_REEXAMINE` | worker → active tab | `{ ok, domain, year, rawReport, fixSpec }` |

### 2.2 New bus messages

Implemented by `src/message_bus.js` and wired additively in the worker's `onMessage` listener. All new responses are wrapped as `{ ok: true, result }` or `{ ok: false, error, type }`; async handlers keep `sendResponse` alive by returning `true`.

| Type | Input | Result |
|---|---|---|
| `TIMETRAVEL_GET_PRESETS` | — | The resolved preset object |
| `TIMETRAVEL_ARCHIVE_RESOLVE` | `url`, `date`, `providers`/`providerToggles`, `offline`, `timeoutMs` | Normalized capture: provider, timestamp, rawUrl, html, attempts |
| `TIMETRAVEL_RAW_ASSEMBLE` | `html` or fixture capture, `sourceUrl`, `timestamp`, `rawUrl` | Rewritten HTML + asset/frame/cache-hit report |
| `TIMETRAVEL_VIEWPORT_PLAN` | `viewport`/`selection`, `custom`, `year`, container size | Locked stage plan + inline styles |
| `TIMETRAVEL_COMPARE_STATE` | compare options | Rendered compare DOM markup string |

`TIMETRAVEL_ARCHIVE_CONFIG` is a popup → lab broadcast (via `chrome.runtime.sendMessage`) carrying the persisted config; the lab listens for it and re-renders. It is not a worker handler.

### 2.3 Config additions (synced in all five DEFAULTS copies)

`captureDate`, `archiveProviders`, `viewport`, `compareModeEnabled`, `compareMode`, `compareTarget`.

Copies kept consistent in: `background/background.js`, `popup/popup.js`, `content/timetravel.js`, `content/site_router.js`, `content/bridge.js`.

---

## 3. Multi-archive fallback waterfall

Source: `site_presets.json` (declarative) and `src/archive/archive_router.js` (pure routing).

```text
1. Internet Archive Wayback Machine
   CDX:  https://web.archive.org/cdx/search/cdx?url=...&output=json
         &filter=statuscode:200&collapse=digest&fl=...&from=...&to=...
   Raw:  https://web.archive.org/web/{timestamp}id_/{url}
   Play: https://web.archive.org/web/{timestamp}/{url}

2. archive.today family (single provider, alias waterfall)
   https://archive.ph/{url} -> https://archive.is/{url} -> https://archive.today/{url}

3. Ghostarchive
   https://ghostarchive.org/archive/{url}

4. Memento TimeGate / TimeMap (final hop)
   https://timetravel.mementoweb.org/timegate/{url}?datetime=...
   https://timetravel.mementoweb.org/timemap/link/{url}
   Parses RFC 7089 `Link` headers/body for `rel="memento"`.
```

**Advance rules:** retriable statuses are `403, 408, 425, 429, 500, 502, 503, 504`; any non-OK status, empty CDX result, or Memento response with no memento relation advances to the next step. Every attempt is recorded in `result.attempts` with provider, kind, status, source (`fixture`/`live`/`offline`), and error.

**Fixture-first rule:** `lookupFixture()` is consulted before any fetcher. Bundled fixtures make the default resolve deterministic and immune to `429 Too Many Requests`. `offline: true` hard-stops unmatched requests without throwing.

**Capture selection:** `parseCdxResponse()` accepts JSON arrays, `{ rows: [...] }`, or whitespace-delimited CDX text; `pickBestCapture()` chooses the capture nearest the requested date and breaks ties toward the later timestamp.

---

## 4. Raw Wayback Asset Assembly & Local Replay Cache

Source: `src/archive/raw_asset_assembler.js`; fixtures: `tests/fixtures/wayback_raw_samples/`.

Raw `id_` captures contain *unrewritten* references (`/yts/cssbin/...`, `img/logo.gif`, relative iframe URLs). The assembler:

1. Resolves every `src`, `href`, `data-src`, `poster`, `action`, `background`, `srcset`, `cite`, `manifest`, `longdesc` attribute against the original URL.
2. Rewrites `url(...)` and `@import` inside inline `<style>` blocks.
3. Consults `fixtureMap` / `cacheMap` built by `createReplayCache(manifest, root)`. Matches are exact URL, pathname, host+pathname, `*` suffix patterns, or `includes` aliases.
4. Rewrites cache hits to extension URLs (via `toExtensionUrl` or `extensionBase`) and records `source: 'fixture'`.
5. Rewrites misses to canonical raw Wayback `id_` URLs via `TimetravelArchiveRouter.buildWaybackRawUrl()` and records `source: 'raw-wayback'`.
6. Tracks rewritten frames separately in `frames`; `sanitizeHtml()` strips `<script>` and inline `on*` handlers.

`assembleRawCapture()` returns `{ ok, provider, originalUrl, timestamp, rawUrl, html, assets, frames, cacheHits, rewrittenCount }`.

The local replay manifest maps:

| Original URL / alias | Local fixture |
|---|---|
| `https://s.ytimg.com/yts/cssbin/www-core-vfl2007.css` (`/yts/cssbin/...`) | `css/youtube_2007_base.css` |
| `https://s.ytimg.com/yts/img/logo_v2.gif` | `images/logo.gif` |
| `https://s.ytimg.com/yts/img/pixel.gif` (`/yts/img/pixel.gif`) | `images/spacer.png` |
| `https://www.youtube.com/frames/related` | `frames/related_2007.html` |

This cache is the same data used by `TIMETRAVEL_RAW_ASSEMBLE` in the worker, so extension UI and offline tests exercise identical code.

---

## 5. Web Design Museum Reference Viewport Lock

Source: `src/viewport/viewport_stage.js`; presets: `site_presets.json`.

| Selection | W × H | Notes |
|---|---|---|
| `640x480` | 640 × 480 | Early web / Web Design Museum |
| `800x600` | 800 × 600 | Web Design Museum |
| `1024x768` | 1024 × 768 | Web Design Museum |
| `1280x1024` | 1280 × 1024 | Web Design Museum |
| `custom` | 320–4096 each | User-supplied W × H |
| `auto-era` | by year | ≤2000 → 640×480; ≤2004 → 800×600; ≤2008 → 1024×768; else 1280×1024 |

`computeStagePlan()` computes a single scalar `scale = min(containerW/W, containerH/H)` (optionally capped by `maxScale` and quantized), then returns exact `outerWidth`, `outerHeight`, centered `offsetX/offsetY`, `aspectRatio`, plus `frameStyle` (locked W/H, `transform:scale(...)`, `transform-origin:top left`, `image-rendering:pixelated`, `overflow:hidden`) and `wrapperStyle`. Line wrapping and layout therefore follow the historical frame, not the host window.

`renderViewportMarkup()` emits `.tt-viewport-frame` / `.tt-viewport-stage` with `data-tt-viewport`, width, height, and scale attributes for verification.

---

## 6. Synchronized Page Compare Engine

Source: `src/compare/compare_engine.js`; UI: `archive_lab/`.

| Mode | DOM contract |
|---|---|
| `side-by-side` | Two equal locked stages; `[data-tt-sync-scroll="on"]` panes scroll together via `installScrollSync()` |
| `split-curtain` | After pane clipped with `inset(0 0 0 {curtain*100}%)`; draggable `[data-tt-curtain-handle]` and `[data-tt-curtain-slider]`; `setCurtain()` updates root dataset, CSS var, handle position, slider |
| `onion-skin` | After pane overlaid at `opacity` with `mix-blend-mode:multiply`; `[data-tt-opacity-slider]`; `setOnionOpacity()` updates dataset, CSS var, slider |

`renderCompareMarkup()` produces a `[data-tt-compare-root]` section carrying mode, sync flag, curtain, opacity, viewport id/W/H and CSS variables. `normaliseCompare()` clamps `curtain`/`opacity` to `[0,1]`, defaults to `side-by-side` and `auto-era`, and shares the same viewport plan for both panes. `applyCompareMode()` toggles mode-only controls and reapplies curtain/opacity without rebuilding the DOM.

---

## 7. UI surface

### 7.1 Popup

Adds, without removing the legacy controls:

- `captureDate` date picker
- four provider toggles (`wayback`, `archive_today`, `ghostarchive`, `mementoweb`)
- `viewportSelect` + custom W/H inputs
- Compare Mode toggle, layout select, museum reference URL
- `Open Capture Lab` button

Every change persists through `normalise()` and broadcasts `TIMETRAVEL_ARCHIVE_CONFIG`.

### 7.2 Capture Lab

`archive_lab/archive_lab.html` loads the six `src/` modules plus `archive_lab.js`. It resolves a capture via the waterfall, assembles it through the local replay cache, and renders the selected compare mode inside the locked viewport. The routing log exposes the full attempt list for debugging.

---

## 8. Files added by this architecture

```text
TIMETRAVEL_ARCHITECTURE_BIBLE.md          this document
site_presets.json                         declarative config (separate from core routing)
src/presets/presets.js                    JS mirror of site_presets.json
src/message_bus.js                        typed async worker message bus
src/archive/archive_router.js             waterfall + URL builders + parsers
src/archive/raw_asset_assembler.js        raw HTML/CSS/asset/frame rewriting
src/viewport/viewport_stage.js            locked reference viewport math
src/compare/compare_engine.js             three synchronized compare modes
archive_lab/archive_lab.html              Capture Lab UI
archive_lab/archive_lab.css               Capture Lab styles
archive_lab/archive_lab.js                Capture Lab controller
tests/fixtures/wayback_raw_samples/       deterministic offline fixtures
tests/verify_against_master.mjs           master-parity + offline E2E verifier
```

---

## 9. Verification policy

1. `node scripts/verify.mjs` — legacy static architecture, manifest, assets, syntax.
2. `node tests/verify_against_master.mjs` — master diff, MV3 validation, and offline checks for:
   - raw assembly and local replay cache hits,
   - fallback waterfall and CDX/Memento parsing,
   - viewport math and Auto-Era mapping,
   - compare DOM state in a headless browser.
3. Both must report 100% pass before any change is considered complete.
4. Unexpected baseline changes are restored from `C:/Backups/Timetravel_master_baseline/`; only the explicit allowlist in the verifier may differ, and those files must retain every legacy marker listed there.

Never run `npm run verify` under the current PowerShell policy; invoke `node scripts/verify.mjs` and `node tests/verify_against_master.mjs` directly.
