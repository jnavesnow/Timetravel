# Retro YouTube — multi-era Wayback `id_` replay + live Piped data

Self-contained Node server inside the Timetravel project. It serves the **exact raw
Wayback `id_` HTML** for six YouTube eras, with locally harvested assets and
live Piped content written only into the archived DOM slots. No layout is guessed
or regenerated: tables, divs, classes and inline styles stay byte-for-byte as
they appeared in the `id_` capture.

## Run

```powershell
cd D:/Projects/Timetravel
node src/retro_youtube/server.mjs
# http://127.0.0.1:8787/?year=2007&mode=live
# http://127.0.0.1:8787/watch?v=jNQXAC9IVRw&year=2007&mode=live
# http://127.0.0.1:8787/api/eras
```

- `?year=2005|2006|2007|2008|2009|2011` — selects the exact harvested layout.
- `?mode=live|period` — live Piped feed, or the era's archived period data.
- `/api/eras` — every era with asset/file counts, capture provenance and player skin.
- Optional: `PORT=9000`, `PIPED_INSTANCES=https://host1,https://host2`.

Unsupported years fall back to 2005 so legacy links keep working.

## Eras

| Year | Archived layout | Player chrome |
| --- | --- | --- |
| 2005 | Dec-2005 `moduleEntry` home + watch | 2005–2006 gray bevel |
| 2006 | 2006 `moduleEntry` home + watch | 2005–2006 gray bevel |
| 2007 | `Broadcast Yourself` `vEntry` home + `vWatchEntry` watch | 2007–2008 silver gloss + red scrub bar |
| 2008 | 2008 `vEntry` / `watch-discoverbox-*` | 2007–2008 silver gloss + red scrub bar |
| 2009 | `video-entry` / `ratingVS` / `watch-comment-*` | 2009–2010 dark metallic bar |
| 2011 | `video-list-item` / `comment-text` | 2011–2012 Cosmic Panda dark theater bar |

Player frames are era-sized (450×370 for 2005–2007, 480×400 for 2008,
640×514 for 2009, 854×514 for 2011). All years get working play/pause, seek,
volume, mute, fullscreen and the era's quality badge (`HQ`/`HD`), CC and Wide
controls where those controls existed.

## Files

| Path | Purpose |
| --- | --- |
| `templates/youtube_<year>_raw.html`, `templates/watch_<year>_raw.html` | Exact `id_` home/watch responses; only asset `src`/`href` paths rewritten. |
| `public/assets/<year>/` | Every harvested CSS/image plus the era's player skin, star sprites, stills and local sample video. |
| `public/assets/<year>/manifest.json` | Full provenance: capture URL/timestamp, `id_`/`im_`/cached source, SHA-256 majority distribution, neighbor-year fallbacks and documented misses. |
| `content-pipe/eras.mjs` | Declarative era, player-skin and DOM-slot matrix shared by server, generator and tests. |
| `content-pipe/piped_backend.mjs` | Live Piped backend (instance failover + cache), era-aware period/live feeds and archive-derived fallbacks. |
| `public/js/slots_<year>.js` | Era-specific binder: featured cards, stars/like bars, counters, channel boxes, related videos and comments. |
| `public/js/classic_player.js` | One HTML5 controller for all era skins, wired straight to `<video>`. |
| `public/assets/<year>/retro_player_<year>.css` | Era-matched classic player chrome (bevel / gloss / metallic / cosmic). |
| `scripts/harvest_eras.mjs` | Generalized multi-year Wayback harvester with neighbor-year CDX fallback and majority SHA-256 convergence. |
| `scripts/build_era_runtime.mjs` | Regenerates slot binders, player skins and local playback samples from `eras.mjs`. |
| `tests/verify_server.mjs` | HTTP, asset, API, Chromium DOM and playback verification across every era. |

Historical `<script>` tags and inline handlers are neutralized **in the rendered
copy only**; saved templates retain the original HTML structure. The dead Flash
slot is replaced with the HTML5 player at render time.

## Re-harvest / verify

```powershell
node src/retro_youtube/scripts/harvest_eras.mjs --years 2006,2007,2008,2009,2011
node src/retro_youtube/scripts/build_era_runtime.mjs
node src/retro_youtube/server.mjs            # separate terminal
node src/retro_youtube/tests/verify_server.mjs
```

`--offline` re-harvests from the already-saved `build/wayback_refs/` `id_` cache;
`--force` re-fetches the preserved 2005 harvest. Runtime never contacts Wayback.

Extension master parity remains independent: `node tests/verify_against_master.mjs`
must still report **73/73 PASS**.
