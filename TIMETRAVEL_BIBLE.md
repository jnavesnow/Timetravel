# Timetravel Bible — YouTube Era Convergence Contract

**Single source of truth for the YouTube 2005–2013 convergence work.** This document
supersedes `TIMETRAVEL_ARCHITECTURE_BIBLE.md` for rule enforcement only; the
architecture bible remains valid for the pre-baked multi-site design. Every legacy
invariant listed in section 0 of that document is preserved unchanged.

- Extension root: `D:/Projects/Timetravel` (MV3, load unpacked)
- Clean pre-convergence backup: `C:/Backups/timetravel_pre_youtube_converge/`
  (SHA-256 index: `_BASELINE_MANIFEST.json`)
- Audit output: `D:/Projects/Timetravel/TIMETRAVEL_AUDIT_REPORT.md`
- Enforcement: `node scripts/inspect_youtube_converge.mjs` (Playwright Inspector)
- Supervised loop: `node scripts/supervise_youtube_converge.mjs`

---

## 0. Scope and non-negotiable preservation

1. Work only inside `D:/Projects/Timetravel`. Never modify `D:/Projects/firefox-classic/`,
   `D:/Projects/godengine/`, `D:/Projects/biobible/`, `D:/Projects/singularity/`,
   or `D:/RobloxProjects/SnowNoirMX/`.
2. The manifest must keep the existing 24 injected content-script assets in the same
   order. New runtime code is additive: new pure modules are loaded by the service
   worker via `importScripts`; new assets are declared as `web_accessible_resources`.
3. `tests/verify_against_master.mjs`, `scripts/verify.mjs` and
   `scripts/verify_timetravel.mjs` must stay green after every convergence change.
4. Historical page markup is supplied by the era renderers (`eras/2007.*`,
   `eras/2009.*`, `eras/2012.*`) or the baked raw templates. Live data is written
   into existing slots only; no mock cards and no hand-written "fake YouTube" page.

---

## 1. Rule ZERO BROKEN ASSETS

For every historical YouTube era layout (`2005–2013`, with `2014–2016` carried
forward without regression):

1. Every CSS file, sprite sheet, logo, star-rating graphic, button icon and font
   referenced by an era layout must exist **inside** the extension, under
   `assets/yt_<year>/` (canonical convergence folders: `assets/yt_2005/`,
   `assets/yt_2008/`, `assets/yt_2011/`, `assets/yt_2013/`), or under the existing
   harvested `assets/<year>/`, `assets/player/`, `assets/sites/youtube.com/<year>/`
   folders.
2. Each bundled asset must be fetched with `HTTP 200` and a **non-zero byte**
   payload before it is committed. Bytes are validated by magic signature
   (`GIF87a/GIF89a`, PNG, JPEG, `RIFF`+WEBP, `wOFF/wOF2/ttcf`, or parseable
   CSS/SVG/JSON text) and recorded with SHA-256 in
   `assets/yt_asset_manifest.json`. A failed fetch is retried from another
   archival snapshot; if no valid snapshot exists, a locally generated,
   period-shaped vector substitute is bundled. A dead external URL is never
   written into runtime CSS, markup, or an image `src`.
3. Every asset folder used at runtime is listed in `manifest.json`
   `web_accessible_resources`. The Inspector evaluates **100%** of rendered
   `<img>` elements with `naturalWidth > 0`, and every CSS background-image that
   resolves to an extension URL must return a decoded, non-zero bitmap.
4. Broken image recovery is a hard requirement: on `error` (or a source that
   never settles) the orchestrator substitutes a bundled era-safe local asset
   first, then an inline SVG as the last resort. No broken-image glyph may be
   painted.

---

## 2. Rule LIVE YOUTUBE DATA PIPING + MULTI-SOURCE FALLBACK

1. The page-world bridge (`content/bridge.js`) reads YouTube's own live state:
   `ytInitialData`, `ytInitialPlayerResponse`, hydrated DOM, and same-origin
   `/youtubei/v1/search`, `/youtubei/v1/next`, `/results` responses. The isolated
   orchestrator (`content/timetravel.js`) writes those values into the historical
   slots: home feed, search results, video title, channel, views, upload date,
   description, related videos, and comments.
2. If a live endpoint, archived URL, thumbnail, or metadata source fails or returns
   no usable data, `TIMETRAVEL_YT_FALLBACK_RESOLVE` in the service worker runs the
   fallback waterfall (`src/youtube_pipe/fallback_resolver.js`):
   1. bundled fixture / locally converged asset (offline-first),
   2. Wayback Machine CDX (`web.archive.org/cdx/search/cdx`) → nearest `id_`
      snapshot for the selected year,
   3. Memento TimeGate/TimeMap (`mementoweb.org`) → closest memento,
   4. live YouTube search equivalent (`/results?search_query=...`) as the final
      data hop.
   Every hop is recorded with provider, status, source and error in
   `result.attempts`. An empty or non-OK response always advances to the next hop.
3. A failed thumbnail is recovered by swapping in the era's bundled fallback asset
   (`assets/yt_<year>/fallback_thumb.*`) before the inline-SVG last resort. The
   recovery reason is exposed at
   `document.documentElement.dataset.ttConvergeReport` for headless inspection.
4. Inspector must verify fallback recovery with a deliberately dead/archived URL;
   a dead link may never leave an empty card, empty thumbnail, or unfilled watch
   slot.

---

## 3. Rule PERIOD-CORRECT HTML5 VIDEO PLAYER

1. Modern `.ytp-*` chrome is suppressed. The only visible controls live in
   `.tt-era-player-bar`, mounted inside YouTube's real `#movie_player` and wired
   directly to the native `<video>` element. YouTube's underlying stream is never
   replaced, proxied, or re-encoded.
2. Every era bar implements: play/pause, seek bar (pointer + keyboard) with played
   and buffered progress, `m:ss / m:ss` timecode, mute, volume slider, resolution
   switcher (`HQ` in 2008, `HD` in 2009–2011), annotations/CC toggle, and
   fullscreen. `2012–2016` exposes Wide/Theater plus the settings menu. Controls
   that did not exist in a year are never rendered.
3. Geometry contract: `640×480` 4:3 frame through 2008 and `854×480` 16:9 from
   2009 onward, plus one fixed 34px control tray. No control collisions, no
   dark page header, no modern overlays.
4. The Inspector clicks/seeks/sets volume/mutes/fullscreen and asserts the bound
   `<video>` state changes, with **0 uncaught console errors**.

---

## 4. Inspector / Supervisor contract

1. `scripts/inspect_youtube_converge.mjs` loads the unpacked extension into
   headless Chromium via Playwright, walks home, search and watch pages for
   `2005`, `2008`, `2011` and `2013`, and records pass/fail for:
   - `assets`: broken-image count `0`, CSS sprite resolution, bundle manifest,
   - `data`: title/channel/related/comments populated from live YouTube or an
     approved fallback, dead-link recovery successful,
   - `player`: control-to-`<video>` binding, buffer/seek/volume/fullscreen,
     zero uncaught console errors.
2. `TIMETRAVEL_AUDIT_REPORT.md` is overwritten on every run. It ends with either
   `STATUS: ALL_PASS` or `STATUS: FAIL`. `ALL_PASS` requires every check in every
   category to pass and all twelve static/browser gates to remain green.
3. `scripts/supervise_youtube_converge.mjs` runs Builder (asset convergence) →
   Inspector → Supervisor review, repeating until `STATUS: ALL_PASS` or the
   iteration cap is reached. The report records each iteration.
4. A human may reload the extension from `chrome://extensions` or
   `about:debugging` once the report ends with `STATUS: ALL_PASS`.

---

## 5. Commands

```powershell
cd D:/Projects/Timetravel
node scripts/converge_youtube_assets.mjs             # Builder: assets + manifest
node scripts/inspect_youtube_converge.mjs            # Inspector: Playwright audit
node scripts/supervise_youtube_converge.mjs          # Supervisor: full loop
node scripts/verify.mjs                              # static gate
node tests/verify_against_master.mjs                 # master-parity gate
node scripts/verify_timetravel.mjs                   # legacy live gate
```

Never run `npm run verify` directly under the current PowerShell policy; invoke
the scripts with `node` as shown.
