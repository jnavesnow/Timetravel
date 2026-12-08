# Timetravel

A Manifest V3 browser extension that turns the web into a **100% pre-baked 2005 to 2016 time machine**. It ships legacy era-accurate shells plus an opt-in **raw archived structure** path for **Google Search** and **YouTube** (with `facebook.com` scaffolded and ready), driven by locally harvested Wayback assets and a self-compiling ground-truth screenshot database. The 3-step pipeline is: **1)** harvest raw Wayback `id_` snapshots and converge assets by majority SHA-256; **2)** bake slot-annotated raw templates and inject modern live data into those existing DOM slots at runtime; **3)** verify rendering in Chromium against ground truth. A popup year slider travels from **2005 to 2016**; every year gets its own harvested logo, icons, player artwork, and tightened palette mapping. There is **no runtime Wayback/CDX fetch and zero external asset latency**.

Works in **Chrome, Chromium, Microsoft Edge, and Brave**.

---

## Load the extension (unpacked)

1. Open your browser's extensions page:
   - Chrome / Chromium / Brave: `chrome://extensions`
   - Edge: `edge://extensions`
2. Enable **Developer mode** (top-right toggle).
3. Click **Load unpacked**.
4. Select the folder **`D:/Projects/Timetravel`** (the folder that contains `manifest.json`).
5. Open `https://www.youtube.com` or `https://www.google.com`. The toolbar popup lets you pick a year instantly.

> If a tab was already open before loading, refresh it once.

---

## Popup controls

The popup is the **only** place where travel settings live; era pages contain no filter checkboxes or â€œTime travelâ€ boxes.

| Control | Behaviour |
| --- | --- |
| **Year slider (2005 to 2016)** | Previews the year/milestone while dragging. On release it saves to `chrome.storage.local` and **reloads the active Timetravel tab** so the player skin / era shell initializes cleanly. Milestones: `2005 to 2006 Early YouTube`, `2007 Broadcast Yourself`, `2008 to 2009 Classic Watch`, `2010 to 2011 Clean Gray`, `2012 Cosmic Panda`, `2013 to 2016 One Channel`. Default: **2007**. |
| **Enable Timetravel** | Master switch. Off restores the native site and returns YouTube's `#movie_player` to its original parent. Saving this switch reloads the active tab. |
| **Era Content Only** | Popup-only time lock. On Google it forces `tbs=cdr:1,cd_min:1/1/1995,cd_max:12/31/<year>` and appends `before:<year+1>-01-01` to every search, including native forms and result links. On YouTube it appends `before:<year + 1>-01-01` to searches, rewrites active `/results` URLs, and populates Home Featured / Watch Related from same-origin results uploaded in or before the selected year. |
| **Classic player chrome** | Applies the era-matched player bar, progress, scrubber, volume, and time-display styling to YouTube's live `#movie_player`. Playback, captions, and fullscreen remain native. Saving this switch also reloads the tab. |
| **Raw archived structure** | **Off by default**, so the legacy renderer stays active until this is enabled. On, it mounts the baked Wayback `id_` DOM and writes live data only into tagged slots; historical scripts/inline handlers are neutralized and assets resolve from local `tt-asset:` paths. Strict raw mode disables same-origin supplement fetches. Saving this switch reloads the active tab. |

Year â†’ renderer / player mapping:

| Years | Renderer | Player bar (`data-tt-bar`) | Reference row |
| --- | --- | --- | --- |
| 2005 | 2007 Classic | `v2005` rounded white track over a grey PAUSE / SHARE / size strip | 2005 |
| 2006 | 2007 Classic | `v2006` round pause + stop, seek on the top edge, `00:00 / 0:00`, bar-graph volume | early 2006 |
| 2007 to 2008 | 2007 Classic | `v2007` silver gloss, boxed pause/rewind, red seek, black LCD timecode (+ HQ in 2008) | 2006 to 2008 |
| 2009 | 2009 Watch Page | `v2009` light grey AS3 bar, boxed play, ringed grey knob, HQ / CC | 2008 to 2010 |
| 2010 to 2011 | 2009 Watch Page | `v2010` full-width red seek strip above a light control row | 2010 to 2011 |
| 2012 | 2012 Cosmic Panda | `v2012` same split layout over a charcoal row, `#c95145` seek | 2011 to 2012 |
| 2013 to 2015 | One Channel | `v2013` black bar, red seek, gear / theater / Youâ€‘Tube mark / fullscreen corners | 2012 to 2015 |
| 2016 | One Channel | `v2016` flat dark bar, thin seek line, next, white volume | 2015+ |

`node scripts/render_player_bars.mjs` renders every year's bar offline to `build/player_bars_preview.png` for side-by-side checks against the player-bar evolution reference.

### Page layouts per year

Each year's home and watch page is rebuilt against its Wayback Machine capture (`if_` screenshots of `youtube.com/` and `watch?v=jNQXAC9IVRw`):

| Years | Renderer | Layout |
|---|---|---|
| 2005 | `eras/2007.js` | Blue pill nav, centred hero logo, tag cloud, 5â€‘up Featured; 3â€‘column watch without channel rail, 425Ã—316 player |
| 2006 | `eras/2007.js` | Home/Videos/Channels/Groups/Categories/Upload tabs + grey "My â€¦" subnav; 450Ã—336 player |
| 2007 | `eras/2007.js` | Logo + "Broadcast Yourselfâ„¢", Videos/Categories/Channels/Community tabs; 875px threeâ€‘column watch |
| 2008 | `eras/2009.js` | Tabbed masthead with grey bar and yellow Upload; 480Ã—360 4:3 player, fiveâ€‘star ratebox, Share/Favorite/Playlists/Flag tabs |
| 2009 | `eras/2009.js` | Bordered search group, Subscriptions/History/Upload; 640Ã—360 16:9 player |
| 2010 | `eras/2009.js` | Minimal Browse Â· Upload masthead, Like/dislike, twoâ€‘column comments |
| 2011 | `eras/2009.js` | Browse Â· Movies Â· Upload, Like/Add to/Share/Embed row under the player, big view count, "Suggestions" rail |
| 2012 | `eras/2012.js` | Cosmic Panda: textured grey 970px page, headline + channel buttons above the player, dark guide / "From YouTube" feed / Spotlight home |
| 2013 | `eras/2012.js` | Lightâ€‘grey masthead, collapsed GUIDE on watch, About/Share/Add to tabs, redâ€‘tab guide and shelves on home |
| 2014 | `eras/2012.js` | White masthead with â˜°â–¾, grey canvas, white watch column, "What to Watch" guide + content card |
| 2015 to 2016 | `eras/2012.js` | Card watch page with Up Next + Autoplay and Add to / Share / More row; home tabs (What to Watch Â· Music â†’ Home Â· Trending in 2016) |

`node scripts/render_era_layouts.mjs [years] [home,watch]` renders the layouts offline with sample data to `build/era_layouts/<year>_<page>.png` for comparison against the captures.

Every page keeps the light background of its year (textured grey in 2012, #f1f1f1 canvas in 2014 to 2016); only the video itself is dark.

---

## How it works

- `sites_manifest.json` â€” schema-driven registry of enabled domains, years, pages, asset slots, CSS/adapter paths and Wayback templates. New domains are added here, not by hardcoding runtime files.
- `manifest.json` â€” MV3, `storage` + `contextMenus` permissions, host access for YouTube/Google/Facebook, `document_start` content scripts per site, and `web_accessible_resources` exposing all local assets and adapters.
- `content/site_router.js` â€” generic non-YouTube router. Installs the baked asset/template indexes, mounts raw slots when raw mode is enabled, otherwise calls the selected domain adapter's `render()` / `install()`, keeps resilient DOM extractors, and answers `TIMETRAVEL_REEXAMINE` without any network access.
- `sites/google/google.js` + `sites/google/google.css` â€” flagship Google Search adapter: era masthead, harvested logo fallback, classic `Google Search` / `I'm Feeling Lucky` buttons, Web/Images/Videos/Maps/News/Shopping nav, ten blue links, green URLs, snippets, and `Gooooogle` pagination. Search submissions and clicks are intercepted in the capture phase and time-locked.
- `assets/sites/site_assets.js` â€” generated majority-SHA-256 asset index, injected before the adapters. Runtime is entirely pre-baked; no Wayback CDX request is ever made.
- `assets/sites/site_templates.js` â€” generated index of 33 baked raw page templates (`template.html` + `<page>.slots.json` per domain/year/page). Only snapshots with `provenance: "wayback-id_"` are promoted; `token-recreation` references remain verification artifacts and never become runtime templates.
- `content/raw_site_slots.js` â€” raw-mode injector. It mounts the archived DOM, resolves `tt-asset:` URLs through `chrome.runtime.getURL()`, preserves the live player inside an archived `player`/`primaryMedia` slot, and writes live values only into existing `data-tt-slot` regions. It never rebuilds the page via `host.innerHTML = adapter.render(ctx)` or `eras[era].render(context)`.
- `content/raw_suppression.css` â€” hides only the modern host page while a raw template is mounted; it does not restyle or recreate historical content.
- `content/timetravel.js` â€” YouTube orchestrator: synchronous pre-storage defaults, `yt-navigate-finish` / `yt-page-data-updated` handling, year/filter config, data extraction, legacy overlay rendering, raw-template routing, player reparenting, and the self-contained Era Player Bar wired directly to `<video>`. Non-YouTube hosts early-return so the two routers never overlap.
- `content/bridge.js` â€” YouTube-only page-world bridge. Reads `window.ytInitialData` / `window.ytInitialPlayerResponse`, detects the signed-in account from `ytInitialData` plus a visible `#avatar-btn`, intercepts search submissions, and calls YouTube's own same-origin browse/youtubei endpoints for live feed, related videos, and comments when `ytd-app` is hidden. `supplementsAllowed()` gates those same-origin supplement fetches off in strict raw mode.
- `eras/2007.*`, `eras/2009.*`, `eras/2012.*` â€” YouTube markup renderers and scoped CSS. No page-level filter UI.
- `eras/player_skins.css` â€” completely suppresses YouTube's `.ytp-chrome-bottom`, `.ytp-chrome-top`, gradients, watermark, pause overlay, end screens and bezels. The only visible chrome is our `.tt-era-player-bar`: a 34px tray at `z-index: 60` backed by per-year harvested sprites, with the video frame shortened by the same 34px. It contains only controls that existed in the selected year.
- `popup/` â€” year slider, milestone badge, master switch, reload-on-save, and popup-only options (including the off-by-default **Raw archived structure** toggle). `background/background.js` installs defaults, registers the **Timetravel: Re-examine & Fix** context menu on every pre-baked site, and downloads its JSON slot-fix spec when raw mode is active.
- `assets/year_assets.js` â€” generated, synchronous map from every year to its logo/star/player asset paths, plus extension-agnostic `playerEras` aliases derived from `asset_db.json` (`db.player.assets`).
- `assets/` â€” local asset database harvested from the Wayback Machine, including per-year `typography_tokens.json` derived from archived CSS.
- `build/wayback_refs/<year>/` â€” complete archived `home`, `watch`, and `results` HTML plus archived CSS for every year 2005 to 2016, saved through Wayback's `id_` modifier with source timestamps and hashes.
- `build/wayback_refs/<year>_watch_ref.png` / `<year>_player_ref.png` â€” full watch-page and 34px player-bar reference screenshots used by the Chromium side-by-side checks.
- `build/ground_truth_db/<domain>/<year>/` â€” self-compiling multi-site ground-truth database: real archived `id_` screenshots (`<page>_ref.png`), DOM/PNG fingerprints (`fingerprint.json` with `palette`, `mastheadHeight`, `logoRect`, `columnLayout`), and side-by-side comparisons. Optional user-dropped `<page>_ref.user.png`, `<page>_user_ref.png`, or `user_<page>.png` files always take precedence.

### Live data mapping

The overlay reads YouTube's own state (not a mock API):

- title, views, upload date, channel, subscribe link, description, tags â€” from `ytInitialPlayerResponse.videoDetails` and `playerMicroformatRenderer`;
- comments, replies, related videos, search/feed results â€” from `ytInitialData`, hydrated DOM, and same-origin `youtubei/v1/next` + `/results` supplements;
- with **Era Content Only**, Home and Watch supplement queries use `before:<year + 1>-01-01`, and items are additionally checked against the selected year using full and abbreviated ages (`19y ago`, `6mo ago`, `Apr 24, 2005`);
- the live `#movie_player` element is physically reparented into the era watch box and sized to the embed size of the selected year: **425Ã—316 (2005)**, **450Ã—336 (2006 to 2007)**, **480Ã—360 4:3 (2008)** and **640Ã—360 16:9 (2009 to 2016)**, always with the same 34px control tray below the video (black pillarbox/letterbox, `object-fit: contain`); on 2012 to 2016 the Wide control switches to the 854Ã—480 large player;
- posting a comment or reply drives YouTube's real live comment box; when the box is unavailable, the comment is kept locally and logged.

Signed-out pages render real Google **Sign Up** / **Sign In** links with `service=youtube` and a `continue=` parameter pointing at the current URL. When YouTube exposes a signed-in account via `ytInitialData` and `#avatar-btn`, the classic top-right bar shows the real channel name linked to its channel page plus a **Sign Out** link.

SPA navigation is coalesced through `requestAnimationFrame`, so Home, Search, Channel, and Watch transitions update the overlay without a flicker or full reload.

### Era Player Bar

All modern `.ytp-*` chrome is hidden. The visible bar is our own `.tt-era-player-bar`, wired straight to `#movie_player video` (`play()`, `pause()`, `currentTime`, `volume`, `muted`) and `#movie_player.requestFullscreen()`. Clicking the video toggles playback; double-clicking it toggles fullscreen.

Each era has its own bar layout, built by the pure `eraPlayerBarMarkup(year)` block (`TT_BAR_MARKUP_BEGIN/END` in `content/timetravel.js`) and styled per `.tt-era-player-bar[data-tt-bar]` in `eras/player_skins.css`. Icons are inline SVG; Play/Pause and Mute carry both glyphs and switch on `data-state`, so updates never rebuild markup. Every bar is a 34px tray (`bottom: 0; z-index: 60; opacity: 1; visibility: visible`) with the video shortened to `calc(100% - 34px)`. The 2005, 2006 and 2010+ bars split into a seek strip plus a control row; the others are a single flex row. Knobs stay fully inside the rail at 0:00 and at the end.

| Bar | Controls shown |
| --- | --- |
| `v2005` | Pause (track + PAUSE label), black track, volume, SHARE (copies URL), normal size, full screen |
| `v2006` | Round Pause, round Stop, seek, `00:00 / 0:00`, Mute, bar-graph volume, full screen |
| `v2007` | Pause, Rewind, seek, LCD time, volume, Mute, (HQ in 2008), normal size, full screen |
| `v2009` | Play, seek, time, Mute, volume, HQ, CC, full screen |
| `v2010` / `v2012` | seek strip; Play, Mute, volume, time, quality, CC, Wide, full screen |
| `v2013` | seek strip; Play, Mute, volume, time, CC, Settings, Theater, YouTube mark, full screen |
| `v2016` | thin seek; Play, Next, Mute, volume, time, CC, Settings, Theater, full screen |

Autoplay, Miniplayer, Cast, end-screen walls, "Up next" countdowns and modern popups are never rendered.

---

## Deep multi-snapshot Wayback harvester

```powershell
cd D:/Projects/Timetravel
node scripts/fetch_wayback_assets.mjs
```

The harvester:

1. Queries the **Wayback CDX API** with `limit=60` for **each year 2005 to 2016** using exact 14-digit bounds (`from=<year>0101000000&to=<year>1231235959`).
2. Samples a spread of distinct timestamps and downloads raw archived home/watch pages, `base.css`, `watch.css`, `www-core.css`, player CSS, logos, icons, sprites and SWF-era graphics with Wayback's **`id_` modifier** (`/web/<timestamp>id_/<original-url>`).
3. For every asset slot, downloads multiple raw snapshots, validates the actual bytes and MIME signature, computes the **SHA-256 of every valid byte string**, counts identical hashes, and writes only the **single majority-occurring version**. Minority/corrupted/HTML responses are discarded, archived CSS is hash-deduplicated globally, and **zero duplicate files are stored**.
4. Writes crisp, period-shaped **SVG recreations** only when no valid original snapshot exists, so no year ever renders a broken or missing logo.
5. Saves complete raw `home`, `watch`, and `results` pages plus archived stylesheets under `build/wayback_refs/<year>/pages/` and `build/wayback_refs/<year>/css/`, with a per-year `manifest.json` recording every source URL, timestamp, hash, and byte count.
6. Extracts colour tokens, exact gradient declarations, and archived typography stacks/sizes into `assets/<year>/color_tokens.json`, `assets/<year>/player_tokens.json`, and `assets/<year>/typography_tokens.json`.
7. Indexes each winning asset (URL, timestamp, digest, SHA-256, occurrence count, full hash distribution, byte count, status, provenance) in **`assets/asset_db.json`**, including `pageReferences` metadata for the complete saved pages.
8. Saves Wayback-derived full watch screenshots to `build/wayback_refs/<year>_watch_ref.png` and deterministic 34px player-bar crops to `build/wayback_refs/<year>_player_ref.png` for **every year 2005 to 2016**, with crop rectangles and provenance in `build/wayback_refs/manifest.json`. Legacy `build/ref_player_<year>.png` crops remain as compatibility fallbacks.
9. Emits **`assets/year_assets.js`**, injected before the orchestrator, so the renderer can resolve each year's asset paths synchronously. Player-era aliases come from `db.player.assets`, so renamed `.svg`/`.png` sprites keep working without content-script edits.
10. Writes a human-readable `assets/harvest_log.txt`. Every line is tagged `[CDX]`, `[FETCH]`, `[DEDUPE]`, `[MAJORITY]`, `[REFERENCE]`, `[FALLBACK]`, or `[DONE]`.

For a reference-only refresh without re-downloading assets:

```powershell
node scripts/fetch_wayback_assets.mjs --refs-only
```

Re-running the harvester is safe: it clears each year's directory first and deduplicates CSS by SHA-256 across all years, so no stale fallback or byte-identical stylesheet copy can survive a fresh archive hit.

---

## Multi-site pre-baker and raw template compiler

```powershell
cd D:/Projects/Timetravel
node scripts/bake_sites.mjs
```

The baker is domain-generic and reads `sites_manifest.json`:

1. Queries Wayback CDX with `limit=60` for every enabled domain/year/page and saves the raw `id_` snapshot URLs with source timestamps.
2. Downloads candidate assets, validates the real bytes/MIME, computes SHA-256 for every version, and writes only the **majority** version to `assets/sites/<domain>/<year>/`.
3. Renders each archived snapshot in headless Chromium at 1440Ã—900 to `build/ground_truth_db/<domain>/<year>/<page>_ref.png`, then extracts a fingerprint (`palette`, `mastheadHeight`, `logoRect`, `columnLayout`).
4. Honours user-dropped ground truth in priority order: `<page>_ref.user.png`, `<page>_user_ref.png`, `user_<page>.png`.
5. Promotes each `wayback-id_` snapshot into a raw template: historical `<script>` tags, inline `on*` handlers and `javascript:` hrefs are neutralized, asset URLs are rewritten to local `tt-asset:` paths, and **only existing archived DOM nodes** are annotated with `data-tt-slot`. `token-recreation` references remain verification artifacts and are never promoted to runtime templates.
6. Writes `assets/sites/<domain>/<year>/templates/<page>.html` plus `<page>.slots.json`. Required regions are `searchInput`, `searchForm`, `topNav`, `primaryMedia`, `title`, `feedItems`, `sidebar` and `comments`; adjacent existing `masthead`, `logo`, `description`, `results`, `player` and `pagination` nodes are tagged only when present. A required region that is absent is recorded with `status: "missing"` â€” the baker never synthesizes a replacement node.
7. Emits `assets/sites/site_assets.js` (the runtime majority asset index), `assets/sites/site_templates.js` (33 baked pages), and `build/ground_truth_db/index.json` plus `bake_log.txt`.

Useful flags: `--force` rebuilds, `--year <yyyy>` limits one year, `--pages home,search` limits pages, `--no-screenshots` skips Chromium. To rebuild only the raw templates and indexes offline from already-saved snapshots:

```powershell
node scripts/bake_sites.mjs --templates-only --force
```

> Runtime never calls CDX. All harvested bytes, raw templates and ground truth are compiled into the extension at bake time, so live pages resolve assets and mount archived DOM synchronously with **0 ms network latency**.

### Raw archived structure at runtime

With **Raw archived structure** enabled, `content/raw_site_slots.js` mounts the baked `wayback-id_` template and writes live values only into tagged nodes. It preserves native links, forms and media; it never calls `host.innerHTML = adapter.render(ctx)` or `eras[era].render(context)` and never paints a hand-built era shell or broad CSS override. `content/raw_suppression.css` hides only the modern host while the raw template is mounted.

- Live query, nav, title, results/feed, sidebar/related, comments and pagination values are resolved from the same page state used by the legacy renderer. Native archived links and forms stay intact; Google result URLs retain `before:<year+1>-01-01` and `tbs=cdr:1` when **Era Content Only** is active.
- Search/results pages without a dedicated baked template fall back to that domain/year's baked `home` raw template. The URL time-lock and `before:` clause are unchanged.
- Strict raw mode sets `supplementsAllowed()` to `false` in the YouTube page-world bridge, so no same-origin supplement fetches, Wayback/CDX requests or external asset loads occur after raw boot.
- Archived `#playerDiv` nodes tagged `player`/`primaryMedia` keep the live `#movie_player` inside the original DOM region. `ensurePlayer()` plus the legacy watcher handle late player creation, then the injector restores the strict `640Ã—480 + 34px` (2005 to 2008) or `854Ã—480 + 34px` (2009 to 2016) frame with `object-fit: contain`.
- The slot report is exposed to page-world verification at `#timetravel-root.dataset.ttRawReport`. A `TIMETRAVEL_REEXAMINE_REQUEST` DOM event retriggers slot-only insertion, and **Timetravel: Re-examine & Fix** downloads the same report as `Timetravel-slot-fixes-<domain>-<year>.json` so slot mismatches can be fixed from exported specs.

---

## Verification

### Static

```powershell
node scripts/verify.mjs
```

Checks every JSON, JS/MJS, and CSS file for syntax errors, confirms every path indexed by `asset_db.json` exists, and asserts the polish architecture: exact per-year frame/tray metadata, `object-fit: contain` on black, inline-flex centred controls, the white/silver 2009 masthead, single 2013 to 2016 You/Tube wordmark, real auth links, signed-in account detection, typography tokens, and complete Wayback page references for all 12 years. It also enforces the pre-baked multi-site contract: Google adapter registration, 24 injected assets, 33 raw templates, zero runtime CDX, the literal time-lock parameters, the ground-truth DB, the off-by-default raw toggle, and the Re-examine message path across both routers.

### Live Chromium functional loop

```powershell
# headed (recommended â€” extensions have the fewest restrictions)
node scripts/verify_timetravel.mjs

# headless (uses Playwright's full Chromium in new headless mode)
$env:TT_HEADLESS = "1"
node scripts/verify_timetravel.mjs
```

The harness launches Chromium with:

```
--disable-extensions-except=D:/Projects/Timetravel
--load-extension=D:/Projects/Timetravel
```

It asserts Wayback majority hashes/palettes, overlay boot order, live Home/Watch data, popup slider bounds/labels/mappings, popup-only filtering, exact per-year player geometry, and `object-fit: contain` on black. Raw-slot checks run by default; pass `--no-raw-slots` to skip them.

### Multi-site ground-truth loop

The same harness walks **every enabled site Ã— all 12 years** (Google and YouTube by default), serving a deterministic Google fixture on the real `google.com` origin so the extension's content scripts run exactly as in production. For each site/year it writes `build/verify_<domain>_<year>.png` next to `build/ground_truth_db/<domain>/<year>/<page>_ref.png` plus a combined `<page>_side_by_side.png`, then asserts:

- reference and verification screenshots exist,
- **0 broken images** (`naturalWidth > 0`),
- no unintended dark header,
- masthead/search input and button vertically centred with matching heights,
- structural/perceptual similarity against the archived ground truth.

A second pass re-renders the page (the same work as the **Timetravel: Re-examine & Fix** context menu) and keeps the better score. YouTube keeps the existing live Home/Watch, player-bar and signed-in loops; Google adds time-lock URL, ten-result layout, nav, and pagination assertions. Pass `--youtube-only` to skip the multi-site matrix, or `--multisite-only` to force it on. It also checks that **100% of `<img>` elements have `complete && naturalWidth > 0`** (failed images are recovered to a crisp inline SVG), and hit-tests with `document.elementFromPoint()` to prove the control bar sits above `<video>`.

A player-bar reference loop walks 2007, 2009, 2011, 2013, and 2015: it saves `build/verify_player_<year>.png` beside `build/wayback_refs/<year>_player_ref.png` (plus a combined `build/compare_player_<year>.png`), then compares geometry, overlap, hit-testing, progress colour, and light/dark/luma pixel ratios in the central 60% of the bar (archived crops can be wider than the live frame, so pale theatre margins are excluded from palette fidelity). A full-page loop walks those same five years and writes `build/wayback_refs/<year>_live_watch.png` beside `build/wayback_refs/<year>_watch_ref.png` with a combined `build/wayback_refs/<year>_side_by_side.png`. It audits archived typography, the 2009 white/silver masthead, single 2013 to 2016 You/Tube wordmark, aligned masthead search and `Search` button, nav tabs, watch action row, exact frame + 34px tray, contrast, and real Sign In/Sign Up links; a deterministic `ytInitialData` + `#avatar-btn` fixture also proves real channel-name and Sign Out detection.

The harness still asserts that **zero** `.ytp-chrome-bottom` buttons/overlays are visible, that the exact historical control set is rendered (strictly Play/Pause, Scrubber, Time, Volume, Fullscreen for 2007), and that clicking Play/Pause, scrubbing, adjusting volume, muting, using the gear/volume/fullscreen controls, and clicking/double-clicking the `<video>` canvas all drive the native media element. It now also measures `getBoundingClientRect()` intersections between `timeDisplay`, `muteBtn`, `progressBar`, and `fullscreenBtn` (zero overlaps allowed), asserts the 8px flex/static-control CSS contract, and walks all twelve years to check the exact `640Ã—480 + 34px` or `854Ã—480 + 34px` frame. The bar is a separate 34px tray at `z-index: 60`; the video frame is shortened by 34px and all YouTube chrome/overlays are suppressed.

The **2007 Watch** pass asserts a single `Broadcast Yourselfâ„¢` subtitle beneath the logo, `Views: 3.6M`-style metadata with no lone `views` line or `Added: 3.6M 1mo ago` contamination, and a 330px related rail with `110Ã—82` flex thumbnails and wrapping titles. The **2013 One Channel Home** pass asserts the `#cc181e`/`#b31217` Tube pill, dark `You` wordmark, vertical guide with active crimson Home, 16:9 cover thumbnails, a 300px ellipsized Recommended rail, and no `views views` duplication. Screenshots: `build/verify_2007_home.png`, `build/verify_2007_watch.png`, and `build/verify_2013_home.png`. The full log is `build/verify_report.json`.

### Chromium visual inspection loop

```powershell
# headed Chromium (default)
node scripts/inspect_eras_visual.mjs

# new headless Chromium instead
$env:TT_HEADLESS = "1"
node scripts/inspect_eras_visual.mjs
```

This walks **all twelve years 2005 to 2016** on a live `/watch` page and writes:

- `build/era_<year>_full.png` â€” entire page,
- `build/era_<year>_player.png` â€” zoomed `#movie_player`,
- `build/era_visual_report.json` â€” pixel statistics and assertions.

For each year it checks that the year-specific logo or 2013 to 2016 wordmark renders, the page is bright/light (dark only inside the 2012 player stage), modern YouTube chrome is hidden, the exact strict era frame and 34px tray are used, the video is contained on black, typography matches the archived stack, search/nav/watch actions are centred inline-flex controls, the era control bar fits inside the player, controls do not overlap, the time display and scrubber are aligned, the progress rail flexes across the control row, progress is red, and harvested sprite artwork is applied. It also confirms the complete Wayback page references, watch/player crops, and typography tokens exist for all twelve years. Failures trigger one automatic recapture before the run is reported as failed.

### Raw slot verification loop

The Chromium harness's raw checks (`RAW_SLOTS`, on unless `--no-raw-slots` is passed) verify Google `2007/home` and YouTube `2007/watch` + `2007/home`: the template files exist and their SHA-256/timestamps match `build/ground_truth_db/index.json`, archived period styling and body attributes remain intact, baked tagged nodes mount, live query/feed values land only in slots, and required-but-absent regions appear in the report as `missing`. It also asserts zero broken visible images, no Wayback/CDX requests after raw boot, `before:<year+1>` plus `tbs` under **Era Content Only**, and that re-examine preserves all non-slot DOM while reporting the same template and slot set. On YouTube the live player stays inside the archived media slot and keeps the strict frame and `object-fit: contain`.

Override the test video for either harness with `TT_WATCH_URL`.

---

## Current verification status

| Check | Result |
| --- | --- |
| `node scripts/verify.mjs` | **PASS** â€” 24 injected assets, 33 raw templates, 92/92 indexed assets (42 fetched, 50 vector fallback), 42 majority winners, 3 Wayback player references, zero syntax errors |
| `node scripts/verify_timetravel.mjs` (headed) | **PASSED â€” 463/463 checks**, including live Home/Watch data, filtered Home/Search/Watch, zero broken visible images, strict 8px flex player bars with zero control-rect overlaps, all 12 exact watch frames, hard gates for 2005/2006 complete logos plus 2007/2009/2011/2013/2015 clean metadata, no slapped-on text, no duplicate timecode/MUTE overlap, zero modern overlays, native `<video>` control operations, Wayback watch/player reference loops, and all raw-slot checks |
| `$env:TT_HEADLESS = "1"; node scripts/verify_timetravel.mjs` | **PASSED â€” 463/463 checks**, including 24 baked site/year ground-truth comparisons (0 broken images, aligned mastheads, no dark headers, perceptual similarity â‰¥ 0.52), Google time-lock/layout assertions, strict player/year assertions, raw Google/YouTube template checks, and all YouTube player/reference loops |
| `node scripts/inspect_eras_visual.mjs` (headed) | **PASSED â€” 229/229 visual checks** across all twelve years 2005 to 2016 |
| `$env:TT_HEADLESS = "1"; node scripts/inspect_eras_visual.mjs` | **PASSED â€” 229/229 visual checks** across all twelve years 2005 to 2016 |

The filestore contains **zero duplicate runtime assets and zero byte-identical archived CSS files**; later years' CSS manifests point at one canonical SHA-256 copy. Runtime player-era sprites are resolved from `asset_db.json` via `year_assets.js`, so renamed `.svg`/`.png` harvest outputs need no content-script change.

---

## Notes

- Video thumbnails and media continue to come from YouTube's own CDN as part of live data; era chrome, sprites, logos, and CSS are 100% local.
- Era filtering is strict: when enabled, items with no parseable upload date are excluded from feed/related lists.
- YouTube may return only a handful of matches for very early `before:` queries; the harness accepts populated era-appropriate results rather than requiring a fixed count.
- Some Wayback originals exist in CDX but cannot be served through `id_`; those entries are deliberately marked `fallback` and use crisp SVG recreations rather than raster placeholders.
- The extension does not collect or transmit any personal data.
