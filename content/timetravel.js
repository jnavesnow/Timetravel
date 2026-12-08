/* Timetravel content orchestrator — boots at document_start.
 * Renders the 2007 Classic skeleton synchronously, hides ytd-app before first
 * paint, then fills every slot from ytInitialData + YouTube's hydrated DOM.
 */
(() => {
  'use strict';

  // Google and future domains are handled by content/site_router.js adapters.
  const siteHost = location.hostname.replace(/^www\./, '').toLowerCase();
  if (siteHost !== 'youtube.com' && siteHost !== 'm.youtube.com') return;

  const NS = 'TIMETRAVEL';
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
  const YEARS = ['2007', '2009', '2012'];
  const MILESTONES = [
    { min: 2005, max: 2006, label: '2005–2006 Early YouTube', era: '2007', playerEra: 'gloss' },
    { min: 2007, max: 2007, label: '2007 Broadcast Yourself', era: '2007', playerEra: 'gloss' },
    { min: 2008, max: 2009, label: '2008–2009 Classic Watch', era: '2009', playerEra: 'dark' },
    { min: 2010, max: 2011, label: '2010–2011 Clean Gray', era: '2009', playerEra: 'gray' },
    { min: 2012, max: 2012, label: '2012 Cosmic Panda', era: '2012', playerEra: 'cosmic' },
    { min: 2013, max: 2016, label: '2013–2016 One Channel', era: '2012', playerEra: 'one' },
  ];

  // Last-resort IDs only. Runtime URLs are resolved from the generated
  // playerEras map, which is derived from db.player.assets so file extensions
  // and harvested filenames can change without editing the content script.
  const PLAYER_SPRITES = {
    gloss: ['player_bar_2007.svg', 'player_icons_2007.svg'],
    dark: ['player_bar_2009.svg', 'player_icons_2009.png'],
    gray: ['player_bar_2009.svg', 'player_icons_2009.png'],
    cosmic: ['player_bar_2012.svg', 'player_icons_2012.png'],
    one: ['player_bar_2014.svg', 'player_icons_2012.png'],
  };
  const PLAYER_ERA_ALIAS = {
    gloss: 'gloss', dark: 'dark', gray: 'dark', cosmic: 'cosmic', one: 'one',
  };

  /* Per-era bar palettes and layouts live in eras/player_skins.css, keyed by
   * .tt-era-player-bar[data-tt-bar]. This sheet only carries page-level fixes. */
  const PLAYER_REFERENCE_STYLE_ID = 'tt-player-reference-skins';
  const PLAYER_REFERENCE_CSS = '';

  /* Historical accuracy cleanup that works for both generated era DOM and
   * mounted Wayback DOM. Keeping it here leaves protected renderers, raw
   * templates and harvested SVG assets byte-for-byte untouched. */
  const ERA_ACCURACY_CSS = `
/* Modern autoplay "Up next", end-screen walls and generic popups ("Full screen
 * is unavailable") never existed in any historical player. */
html[data-tt-year] #movie_player .ytp-autonav-endscreen,
html[data-tt-year] #movie_player .ytp-autonav-endscreen-countdown-overlay,
html[data-tt-year] #movie_player .ytp-autonav-endscreen-upnext-container,
html[data-tt-year] #movie_player .ytp-upnext,
html[data-tt-year] #movie_player .ytp-videowall-still,
html[data-tt-year] #movie_player .ytp-endscreen-paginate,
html[data-tt-year] #movie_player .ytp-generic-popup,
html[data-tt-year] #movie_player .ytp-popup,
html[data-tt-year] #movie_player .ytp-paid-content-overlay,
html[data-tt-year] #movie_player .ytp-suggested-action,
html[data-tt-year] #movie_player .ytp-fullerscreen-edu-button,
html[data-tt-year] #movie_player .ytp-ad-overlay-container {
  display: none !important;
}
/* Modern channel watermarks, annotations and branding never belong in any of
 * the historical frames, not only the 2007 one. */
html[data-tt-year] #movie_player .ytp-watermark,
html[data-tt-year] #movie_player .ytp-overlays-container,
html[data-tt-year] #movie_player .annotation,
html[data-tt-year] #movie_player .iv-branding,
html[data-tt-year] #movie_player .branding-img,
html[data-tt-year] #movie_player .branding-img-container {
  display: none !important;
  visibility: hidden !important;
  opacity: 0 !important;
}
/* 2005/2006 carry the tagline inside the baked GIF; 2010/2011 had none. 2007,
 * 2008 and 2009 keep exactly one live tagline. */
html[data-tt-year="2005"] .tt07-logo span,
html[data-tt-year="2006"] .tt07-logo span,
html[data-tt-year="2010"] .tt09-tagline,
html[data-tt-year="2011"] .tt09-tagline {
  display: none !important;
}
/* One Channel has a single masthead You/Tube wordmark. The guide's plain
 * "YouTube" duplicate is not part of the 2013+ chrome. */
html[data-tt-year="2013"] .tt12-guide-wordmark,
html[data-tt-year="2014"] .tt12-guide-wordmark,
html[data-tt-year="2015"] .tt12-guide-wordmark,
html[data-tt-year="2016"] .tt12-guide-wordmark {
  display: none !important;
}
/* Rating cutoffs: five-star ratings through 2009, Like/Dislike from 2010.
 * Pre-cutoff Like/Dislike nodes remain in the audited action DOM but are
 * visually collapsed so the inline-flex alignment gate can still inspect them. */
html[data-tt-year="2008"] [data-tt-watch-action="Like"],
html[data-tt-year="2008"] [data-tt-watch-action="Dislike"],
html[data-tt-year="2009"] [data-tt-watch-action="Like"],
html[data-tt-year="2009"] [data-tt-watch-action="Dislike"] {
  position: absolute !important;
  width: 0 !important;
  height: 0 !important;
  min-width: 0 !important;
  max-width: 0 !important;
  padding: 0 !important;
  margin: 0 !important;
  border: 0 !important;
  overflow: hidden !important;
  font-size: 0 !important;
  transform: scale(0) !important;
  transform-origin: 0 0 !important;
  pointer-events: none !important;
}
html[data-tt-year="2010"] body.tt-era-2009 .tt09-stars,
html[data-tt-year="2011"] body.tt-era-2009 .tt09-stars {
  display: none !important;
}
/* Raw archived watch pages use different rating markup; hide only widgets that
 * postdate the selected year's rating model. */
html[data-tt-year="2010"] #timetravel-root #ratingStars,
html[data-tt-year="2010"] #timetravel-root #ratingWrapper,
html[data-tt-year="2011"] #timetravel-root #ratingStars,
html[data-tt-year="2011"] #timetravel-root #ratingWrapper,
html[data-tt-year="2012"] #timetravel-root #ratingStars,
html[data-tt-year="2012"] #timetravel-root #ratingWrapper,
html[data-tt-year="2013"] #timetravel-root #ratingStars,
html[data-tt-year="2013"] #timetravel-root #ratingWrapper,
html[data-tt-year="2014"] #timetravel-root #ratingStars,
html[data-tt-year="2014"] #timetravel-root #ratingWrapper,
html[data-tt-year="2015"] #timetravel-root #ratingStars,
html[data-tt-year="2015"] #timetravel-root #ratingWrapper,
html[data-tt-year="2016"] #timetravel-root #ratingStars,
html[data-tt-year="2016"] #timetravel-root #ratingWrapper {
  display: none !important;
}`;

  function installPlayerReferenceSkins() {
    if (document.getElementById(PLAYER_REFERENCE_STYLE_ID)) return;
    const style = document.createElement('style');
    style.id = PLAYER_REFERENCE_STYLE_ID;
    style.textContent = `${PLAYER_REFERENCE_CSS}\n${ERA_ACCURACY_CSS}`;
    (document.head || document.documentElement).appendChild(style);
  }

  /** Generated by the harvester: assets/year_assets.js is injected before this file. */
  const yearAssets = () => window.TimetravelYearAssets || {};
  const assetUrl = (localPath, fallback) =>
    chrome.runtime.getURL(String(localPath || fallback).replace(/^chrome-extension:\/\/[^/]+\//, ''));

  /* Cross-world convergence audit: DOM dataset is visible to the page-world
   * bridge and to Playwright, unlike isolated-world JS expandos. */
  const convergeState = { fallbacks: [], recovered: 0, data: {}, player: {} };
  const fallbackCache = new Map();

  function resolveFallback(url, kind = 'thumbnail', extra = {}) {
    const key = `${kind}|${config?.year}|${url}`;
    if (fallbackCache.has(key)) return fallbackCache.get(key);
    const pending = new Promise((resolve) => {
      try {
        chrome.runtime.sendMessage({
          type: 'TIMETRAVEL_YT_FALLBACK_RESOLVE',
          url, kind, year: config?.year || 2007, timeoutMs: 5000, ...extra,
        }, (response) => {
          const result = response?.ok ? response.result : null;
          if (result) {
            convergeState.fallbacks.push({
              url, kind, source: result.source || '', localPath: result.localPath || '',
              timestamp: result.timestamp || '', attempts: result.attempts || [],
            });
            if (result.localPath) convergeState.recovered += 1;
            if (convergeState.fallbacks.length > 20) convergeState.fallbacks.shift();
            publishConvergeReport();
          }
          resolve(result);
        });
      } catch (_) { resolve(null); }
    }).catch(() => null);
    fallbackCache.set(key, pending);
    return pending;
  }

  /** Publish live-data provenance for the headless convergence Inspector. */
  function refreshDataReport() {
    try {
      const info = watchInfo();
      convergeState.data = {
        title: info.title || '',
        channel: info.author || '',
        hasWatchData: !!(info.title || info.author),
        relatedCount: extractRelated(info.id).length,
        commentCount: extractComments().length,
        feedCount: extractFeed(info.id).length,
      };
      publishConvergeReport();
    } catch (_) { /* document may not be ready for watchInfo() yet */ }
  }

  function publishConvergeReport(extra = {}) {
    const report = {
      year: config?.year || 2007,
      era: config?.era || '2007',
      recovered: convergeState.recovered,
      fallbacks: convergeState.fallbacks,
      data: { ...convergeState.data, ...(extra.data || {}) },
      player: { ...convergeState.player, ...(extra.player || {}) },
      generatedAt: Date.now(),
    };
    try {
      document.documentElement.dataset.ttConvergeReport = JSON.stringify(report);
      window.postMessage({ type: 'TIMETRAVEL_CONVERGE_REPORT', source: NS, report }, '*');
    } catch (_) { /* DOM not ready yet */ }
    return report;
  }

  /** Resolve era chrome artwork from asset_db-derived metadata, not filenames. */
  function playerSpritePaths(playerEra) {
    const group = PLAYER_ERA_ALIAS[playerEra] || 'gloss';
    const eraSprites = yearAssets().playerEras?.[group] || {};
    const fallback = PLAYER_SPRITES[playerEra] || PLAYER_SPRITES.gloss;
    return [eraSprites.bar || fallback[0], eraSprites.icons || fallback[1]];
  }

  /* TT_BAR_MARKUP_BEGIN — pure, DOM-free player bar builder (also rendered by
   * scripts/render_player_bars.mjs for side-by-side checks against the
   * YouTube player-bar evolution reference).
   *
   * Every era renders its own layout instead of recolouring one generic row:
   *   v2005  2005        white rounded track + grey PAUSE / SHARE strip
   *   v2006  early 2006  round pause + stop, top-edge seek, bar-graph volume
   *   v2007  2006–2008   silver gloss, pause/rewind, red seek, LCD timecode
   *   v2009  2008–2010   light grey AS3 bar, boxed play, round grey knob
   *   v2010  2010–2011   full-width red seek on top, light control row
   *   v2012  2011–2012   same split layout, charcoal theater row
   *   v2013  2012–2015   black bar, red seek, gear / theater / logo / corners
   *   v2016  2015+       flat dark bar, thin seek, next, white volume
   * Control names (data-tt-player-control) stay stable for wiring/audits. */
  const BAR_STYLES = [
    { id: 'v2005', min: 2005, max: 2005, label: '2005' },
    { id: 'v2006', min: 2006, max: 2006, label: 'early 2006' },
    { id: 'v2007', min: 2007, max: 2008, label: '2006–2008' },
    { id: 'v2009', min: 2009, max: 2009, label: '2008–2010' },
    { id: 'v2010', min: 2010, max: 2011, label: '2010–2011' },
    { id: 'v2012', min: 2012, max: 2012, label: '2011–2012' },
    { id: 'v2013', min: 2013, max: 2015, label: '2012–2015' },
    { id: 'v2016', min: 2016, max: 2016, label: '2015+' },
  ];
  function barStyleFor(year) {
    const value = Number(year) || 2007;
    return (BAR_STYLES.find((entry) => value >= entry.min && value <= entry.max) ||
      (value < 2005 ? BAR_STYLES[0] : BAR_STYLES[BAR_STYLES.length - 1])).id;
  }

  const svg = (body, view = '0 0 16 16') =>
    `<svg class="tt-ico" viewBox="${view}" aria-hidden="true" focusable="false">${body}</svg>`;
  const BAR_ICONS = {
    play: svg('<path d="M4 2.5v11l9-5.5z" fill="currentColor"/>'),
    pause: svg('<rect x="3.5" y="2.5" width="3" height="11" fill="currentColor"/><rect x="9.5" y="2.5" width="3" height="11" fill="currentColor"/>'),
    stop: svg('<rect x="4" y="4" width="8" height="8" fill="currentColor"/>'),
    rewind: svg('<rect x="3" y="3" width="2" height="10" fill="currentColor"/><path d="M13 3v10L5.5 8z" fill="currentColor"/>'),
    next: svg('<path d="M3 3v10l7.5-5z" fill="currentColor"/><rect x="11" y="3" width="2.2" height="10" fill="currentColor"/>'),
    speaker: svg('<path d="M2 6h3l4-3.5v11L5 10H2z" fill="currentColor"/><path d="M11 5.2a4 4 0 0 1 0 5.6M12.8 3.4a6.5 6.5 0 0 1 0 9.2" stroke="currentColor" stroke-width="1.4" fill="none"/>'),
    muted: svg('<path d="M2 6h3l4-3.5v11L5 10H2z" fill="currentColor"/><path d="M10.5 5.5l4 5M14.5 5.5l-4 5" stroke="currentColor" stroke-width="1.5"/>'),
    corners: svg('<path d="M2 6V2h4M10 2h4v4M14 10v4h-4M6 14H2v-4" stroke="currentColor" stroke-width="2" fill="none"/>'),
    screenSmall: svg('<rect x="1.5" y="3.5" width="13" height="9" rx="1" stroke="currentColor" fill="none"/><rect x="4.5" y="6" width="7" height="4" fill="currentColor"/>'),
    screenFull: svg('<rect x="1.5" y="3.5" width="13" height="9" rx="1" fill="currentColor"/>'),
    screenExpand: svg('<rect x="1.5" y="2.5" width="13" height="11" rx="1" stroke="currentColor" fill="none"/><path d="M4 5h3M4 5v3M12 11H9M12 11V8" stroke="currentColor" stroke-width="1.5"/>'),
    gear: svg('<path d="M7 1h2l.4 2 1.6.7 1.7-1.2 1.4 1.4-1.2 1.7.7 1.6 2 .4v2l-2 .4-.7 1.6 1.2 1.7-1.4 1.4-1.7-1.2-1.6.7L9 15H7l-.4-2-1.6-.7-1.7 1.2-1.4-1.4 1.2-1.7L2.4 9 .5 8.6v-2L2.4 6l.7-1.6L1.9 2.7l1.4-1.4L5 2.5 6.6 1.8z" fill="currentColor"/><circle cx="8" cy="7.7" r="2.4" fill="var(--tt-bar-cut, #000)"/>'),
    theater: svg('<rect x="1" y="4" width="14" height="8" stroke="currentColor" stroke-width="1.6" fill="none"/>'),
    share: svg('<path d="M3 5h10L8 11z" fill="currentColor"/>'),
  };
  const BAR_LOGO = '<span class="tt-bar-logo" aria-hidden="true"><span class="tt-bar-logo-you">You</span><span class="tt-bar-logo-tube">Tube</span></span>';

  function barButton(name, label, inner, extra = '') {
    return `<button type="button" class="tt-era-btn ${extra}" data-tt-player-control="${name}" ` +
      `aria-label="${label}" title="${label}" aria-pressed="false">${inner}</button>`;
  }
  /* Play/Pause and Mute carry both states; CSS shows one from data-state, so
   * updates never rebuild markup. */
  const playInner = (extra = '') =>
    `<span class="tt-when-paused">${BAR_ICONS.play}${extra ? `<span class="tt-btn-label">PLAY</span>` : ''}</span>` +
    `<span class="tt-when-playing">${BAR_ICONS.pause}${extra ? `<span class="tt-btn-label">PAUSE</span>` : ''}</span>`;
  const muteInner = () =>
    `<span class="tt-when-unmuted">${BAR_ICONS.speaker}</span><span class="tt-when-muted">${BAR_ICONS.muted}</span>`;
  const barProgress = () =>
    '<div class="tt-era-progress-container" data-tt-player-control="scrubber" role="slider" ' +
    'tabindex="0" aria-label="Seek" aria-valuemin="0" aria-valuemax="100" aria-valuenow="0">' +
    '<div class="tt-era-progress"></div><div class="tt-era-buffered"></div>' +
    '<div class="tt-era-progress-fill"></div><div class="tt-era-scrubber"></div>' +
    '</div>';
  const barTime = (style) =>
    `<span class="tt-era-time" data-tt-player-control="time" data-tt-time-style="${style}" aria-label="Time">` +
    `<span class="tt-time-cur">0:00</span><span class="tt-time-sep"> / </span><span class="tt-time-dur">0:00</span></span>`;
  const barVolume = () =>
    '<input type="range" class="tt-era-volume-slider" data-tt-player-control="volume" ' +
    'min="0" max="100" step="1" value="100" aria-label="Volume">';
  const group = (cls, items) => `<div class="${cls}">${items.join('')}</div>`;
  const row = (left, meta, right, progressInRow = '') =>
    `<div class="tt-era-controls-row">${group('tt-era-left-controls', left)}${progressInRow}` +
    `${group('tt-era-meta-controls', meta)}${group('tt-era-right-controls', right)}</div>`;
  const settingsMenu = () =>
    '<div class="tt-era-settings-menu" data-tt-player-menu="settings" hidden>' +
    '<button type="button" data-tt-player-rate="0.5">0.5&times; speed</button>' +
    '<button type="button" data-tt-player-rate="1">1&times; speed</button>' +
    '<button type="button" data-tt-player-rate="1.5">1.5&times; speed</button>' +
    '<button type="button" data-tt-player-rate="2">2&times; speed</button>' +
    '</div>';

  function eraPlayerBarMarkup(year) {
    const style = barStyleFor(year);
    const play = (extra = '', label = false) => barButton('play', 'Play', playInner(label), `tt-era-btn-play ${extra}`);
    const mute = (extra = '') => barButton('mute', 'Mute', muteInner(), `tt-era-btn-mute ${extra}`);
    const full = (icon = BAR_ICONS.corners) => barButton('fullscreen', 'Full screen', icon, 'tt-era-btn-full');
    const hd = (text) => barButton('quality', text, `<span class="tt-btn-label">${text}</span>`, 'tt-era-btn-text');
    const cc = () => barButton('cc', 'Captions', '<span class="tt-btn-label">CC</span>', 'tt-era-btn-text');
    switch (style) {
      case 'v2005':
        // Rounded white track on top, grey PAUSE / SHARE / size strip below.
        return `<div class="tt-bar-track-row">${play('tt-bar-track-play')}${barProgress()}${mute()}</div>` +
          row([play('tt-bar-strip-play', true)],
            [barButton('share', 'Share', `${BAR_ICONS.share}<span class="tt-btn-label">SHARE</span>`, 'tt-era-btn-share')],
            [barButton('wide', 'Normal size', BAR_ICONS.screenSmall, 'tt-era-btn-size'),
              full(BAR_ICONS.screenFull)]);
      case 'v2006':
        return barProgress() +
          row([play('tt-bar-round-big'), barButton('stop', 'Stop', BAR_ICONS.stop, 'tt-bar-round-small')],
            [barTime('lcd-early'), mute('tt-bar-round-small'), barVolume()],
            [full(BAR_ICONS.screenExpand)]);
      case 'v2007':
        return row([play(), barButton('stop', 'Rewind', BAR_ICONS.rewind, 'tt-era-btn-rewind')],
          [barTime('lcd'), barVolume(), mute()],
          [...(year === 2008 ? [hd('HQ')] : []),
            barButton('wide', 'Normal size', BAR_ICONS.screenSmall, 'tt-era-btn-size'), full(BAR_ICONS.screenExpand)],
          barProgress());
      case 'v2009':
        return row([play()], [barTime('plain'), mute(), barVolume()],
          [hd('HQ'), cc(), full(BAR_ICONS.screenExpand)], barProgress());
      case 'v2010':
      case 'v2012':
        return barProgress() +
          row([play(), mute(), barVolume()], [barTime('plain')],
            [hd(style === 'v2010' ? '360p' : '480p'), cc(),
              barButton('wide', 'Wide', BAR_ICONS.theater, 'tt-era-btn-wide'), full()]);
      case 'v2013':
        return barProgress() +
          row([play(), mute(), barVolume()], [barTime('plain')],
            [cc(), barButton('settings', 'Settings', BAR_ICONS.gear, 'tt-era-btn-gear'), settingsMenu(),
              barButton('wide', 'Theater mode', BAR_ICONS.theater, 'tt-era-btn-wide'), BAR_LOGO, full()]);
      case 'v2016':
      default:
        return barProgress() +
          row([play(), barButton('next', 'Next', BAR_ICONS.next, 'tt-era-btn-next'), mute(), barVolume()],
            [barTime('plain')],
            [cc(), barButton('settings', 'Settings', BAR_ICONS.gear, 'tt-era-btn-gear'), settingsMenu(),
              barButton('wide', 'Theater mode', BAR_ICONS.theater, 'tt-era-btn-wide'), full()]);
    }
  }

  /** Era-specific timecode: LCD styles zero-pad minutes like the Flash players. */
  function formatBarClock(seconds, timeStyle, which) {
    const total = Math.max(0, Math.floor(Number(seconds) || 0));
    const minutes = Math.floor(total / 60);
    const secs = String(total % 60).padStart(2, '0');
    const pad = timeStyle === 'lcd' || (timeStyle === 'lcd-early' && which === 'cur');
    return `${pad ? String(minutes).padStart(2, '0') : minutes}:${secs}`;
  }
  /* TT_BAR_MARKUP_END */

  /* Live era-bar state (one bar, mounted inside the reparented #movie_player). */
  let eraBar = null;
  let eraBarPlayer = null;
  let eraBarVideo = null;
  let eraBarObserver = null;
  let eraBarYear = null;

  function findVideo(player) {
    return player?.querySelector('video.html5-main-video') || player?.querySelector('video') || null;
  }

  function clamp01(value) {
    return Math.max(0, Math.min(1, Number(value) || 0));
  }

  function formatClock(seconds) {
    const total = Math.max(0, Math.floor(Number(seconds) || 0));
    return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
  }

  /* A crisp local inline SVG is used whenever an image cannot load. This also
   * covers YouTube's hidden/legacy <img> nodes, so no broken-image glyph can
   * ever be painted while the era overlay is active. */
  const BROKEN_IMAGE_SVG = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 16 16">' +
    '<rect width="16" height="16" fill="#e8eef7" stroke="#9bb1d4"/>' +
    '<path d="M3 12l3-4 2 2 2-3 3 5z" fill="#3b65a7"/>' +
    '<circle cx="11" cy="4" r="2" fill="#cc0000"/></svg>',
  )}`;

  function applyImageFallback(image) {
    if (!image || image.tagName !== 'IMG' || image.dataset.ttImageFallback) return;
    const declared = image.currentSrc || image.src || image.getAttribute('src') || '';
    image.dataset.ttImageFallback = '1';
    image.dataset.ttImageFallbackFor = image.getAttribute('src') || '';
    image.removeAttribute('srcset');
    // Paint the inline recovery glyph synchronously so no broken-image glyph is
    // ever shown, then ask the service worker for the bundled era thumbnail.
    image.src = BROKEN_IMAGE_SVG;
    resolveFallback(declared, 'thumbnail').then((result) => {
      if (result?.localPath && image.isConnected) {
        try { image.src = assetUrl(result.localPath); } catch (_) { /* keep inline glyph */ }
      }
    });
  }

  document.addEventListener('error', (event) => {
    if (event.target && event.target.tagName === 'IMG') applyImageFallback(event.target);
  }, true);

  const pendingImages = new WeakMap();

  /* Replace only images that have really failed. The live-data injectors
   * re-point existing <img> nodes at new thumbnails whenever YouTube's feed
   * updates, so the "never settles" timer is keyed by element *and* source
   * (a new src restarts it), is generous, and skips lazy and source-less
   * nodes; error events and decoded-but-empty images are still caught. */
  const STALL_MS = 20000;

  function protectImages(scope = document) {
    const images = scope.querySelectorAll ? scope.querySelectorAll('img') : [];
    const now = Date.now();
    for (const image of images) {
      const declared = image.getAttribute('src') || '';
      if (image.dataset.ttImageFallback) {
        // A fallback node that has since been given a real source again
        // (by a re-injection) is live again and must be re-protected.
        if (!declared || declared === BROKEN_IMAGE_SVG || declared.startsWith('chrome-extension:')) continue;
        delete image.dataset.ttImageFallback;
        delete image.dataset.ttImageFallbackFor;
      }
      // Source-less / placeholder nodes (YouTube's lazy images) are left alone:
      // they paint nothing, so there is no broken glyph to hide.
      if (!declared || declared.startsWith('data:')) { pendingImages.delete(image); continue; }
      if (image.complete) {
        pendingImages.delete(image);
        if (image.naturalWidth === 0) applyImageFallback(image);
        continue;
      }
      // Deferred lazy images are not stalled; they load when scrolled to.
      if (image.loading === 'lazy') continue;
      const pending = pendingImages.get(image);
      if (!pending || pending.src !== declared) { pendingImages.set(image, { src: declared, since: now }); continue; }
      if (now - pending.since > STALL_MS) { pendingImages.delete(image); applyImageFallback(image); }
    }
  }

  setInterval(() => protectImages(document), 1500);

  function milestoneFor(value) {
    const year = Math.min(2016, Math.max(2005, Math.round(Number(value) || 2007)));
    return MILESTONES.find((entry) => year >= entry.min && year <= entry.max) || MILESTONES[1];
  }

  /** Player chrome changes at slightly different boundaries than layout milestones. */
  function playerEraFor(year) {
    if (year <= 2008) return 'gloss';
    if (year <= 2010) return 'dark';
    if (year === 2011) return 'gray';
    if (year === 2012) return 'cosmic';
    return 'one';
  }

  /** Accept both new year-based settings and legacy era values. */
  function normalizeConfig(next) {
    const merged = { ...DEFAULTS, ...next };
    const requested = Number(merged.year ?? merged.era);
    const year = Number.isFinite(requested)
      ? Math.min(2016, Math.max(2005, Math.round(requested)))
      : 2007;
    const milestone = milestoneFor(year);
    return {
      ...merged,
      year,
      era: milestone.era,
      playerEra: playerEraFor(year),
      enabled: merged.enabled !== false,
    };
  }

  if (!window.TimetravelEras) window.TimetravelEras = {};
  const eras = window.TimetravelEras;

  // Synchronous, pre-storage defaults: modern YouTube must never flash.
  let config = normalizeConfig(DEFAULTS);
  let pageData = null;
  let playerResponse = null;
  let accountState = { signedIn: false, name: '', channelId: '', channelUrl: '', source: 'signed-out' };
  let domData = { watch: {}, comments: [], related: [], feed: [] };
  let currentUrl = location.href;
  let root = null;
  let renderQueued = false;
  let lastSignature = '';
  let lastEraApplied = null;
  let wired = false;
  let bodyObserver = null;
  let playerObserver = null;
  let playerObserverScheduled = false;
  const playerOrigins = [];

  // Earliest possible suppression; early.css keys off these classes.
  const documentElement = document.documentElement;
  documentElement.classList.add('tt-booting', 'tt-era-2007');
  documentElement.setAttribute('data-tt-era', '2007');
  documentElement.setAttribute('data-tt-year', '2007');
  documentElement.setAttribute('data-tt-player-era', 'gloss');

  /* ---------------------------------------------------------------- helpers */

  const h = (value) => String(value == null ? '' : value)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');

  const asset = (year, name) => chrome.runtime.getURL(`assets/${year}/${name}`);

  /** Exact Google YouTube auth entry points, carrying the current page onward. */
  const authUrls = () => {
    const next = encodeURIComponent(location.href);
    return {
      signIn: `https://accounts.google.com/ServiceLogin?service=youtube&continue=${next}`,
      signUp: `https://accounts.google.com/SignUp?service=youtube&continue=${next}`,
      signOut: `https://accounts.google.com/Logout?service=youtube&continue=${next}`,
    };
  };

  const formatNumber = (value) => {
    const raw = String(value ?? '').trim();
    const compact = raw.match(/^(\d+(?:\.\d+)?)\s*([KMB])\b/i);
    if (compact) return `${compact[1]}${compact[2].toUpperCase()}`;
    const n = Number(raw.replace(/[^\d]/g, ''));
    if (!Number.isFinite(n)) return raw;
    return n.toLocaleString('en-US');
  };

  const compactNumber = (value) => {
    const fixed = (value / 1).toFixed(1).replace(/\.0$/, '');
    return fixed;
  };

  const VIEW_TOKEN = /(\d[\d,.]*)\s*([KMB])?\s*views?\b/i;
  const LEADING_COUNT = /^\s*(\d[\d,.]*)\s*([KMB])?(?![A-Za-z])/i;
  const DATE_TOKEN = /\b(?:\d+\s*(?:s|sec|secs|second|seconds|m|min|mins|minute|minutes|h|hr|hrs|hour|hours|d|day|days|w|wk|wks|week|weeks|mo|mos|month|months|y|yr|yrs|year|years)\s*ago|(?:streamed|premiered)[^,·|]*|(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\s+\d{1,2},?\s+(?:19|20)\d{2})\b/i;

  /** Split a single live metadata string such as "13K views · 6mo ago" into
   * its view count and upload age. This is the single source of truth for both
   * the Views: and Added: slots, so a compact count can never leak into a date. */
  const splitMetadata = (value) => {
    const raw = String(value ?? '').replace(/\s+/g, ' ').trim();
    if (!raw) return { views: '', date: '' };
    const viewMatch = raw.match(VIEW_TOKEN) || raw.match(LEADING_COUNT);
    const views = viewMatch
      ? `${viewMatch[1]}${viewMatch[2] ? viewMatch[2].toUpperCase() : ''}`
      : '';
    const dateMatch = raw.match(DATE_TOKEN);
    const date = dateMatch
      ? dateMatch[0]
      : raw.replace(VIEW_TOKEN, ' ').replace(LEADING_COUNT, ' ')
        .replace(/^[\s·,;|–—-]+/, '').trim();
    return { views, date };
  };

  /** Normalize live YouTube metadata into a compact, label-free view count.
   * "3.6M views", "3.6M 1mo ago", "43,169 views" and bare "views" all resolve
   * safely; an empty string means the renderer should omit the line entirely. */
  const formatViews = (value) => {
    const { views } = splitMetadata(value);
    if (!views) return '';
    const match = views.match(/^(\d[\d,.]*)([KMB])?$/i);
    if (!match) return '';
    const numeric = Number(match[1].replace(/,/g, ''));
    if (!Number.isFinite(numeric)) return '';
    const suffix = match[2] ? match[2].toUpperCase() : '';
    if (suffix) return `${numeric}${suffix}`;
    if (numeric >= 1e9) return `${compactNumber(numeric / 1e9)}B`;
    if (numeric >= 1e6) return `${compactNumber(numeric / 1e6)}M`;
    return numeric.toLocaleString('en-US');
  };

  const cleanDate = (value) => splitMetadata(value).date;

  function textOf(node) {
    if (node == null) return '';
    if (typeof node === 'string' || typeof node === 'number') return String(node);
    if (Array.isArray(node)) return node.map(textOf).join('');
    if (node.simpleText != null) return textOf(node.simpleText);
    if (node.runs) return node.runs.map((run) => run.text || '').join('');
    if (node.content != null) return textOf(node.content);
    if (node.text != null) return textOf(node.text);
    return '';
  }

  function findRenderers(source, keys, limit = 30000) {
    const results = [];
    const seen = new WeakSet();
    const stack = [source];
    let visited = 0;
    while (stack.length && visited < limit) {
      const node = stack.pop();
      visited += 1;
      if (!node || typeof node !== 'object' || seen.has(node)) continue;
      seen.add(node);
      for (const key of keys) {
        if (Object.prototype.hasOwnProperty.call(node, key) && node[key] && typeof node[key] === 'object') {
          results.push({ key, value: node[key] });
        }
      }
      for (const value of Object.values(node)) if (value && typeof value === 'object') stack.push(value);
    }
    return results;
  }

  const AGE_UNIT_DAYS = {
    s: 0, sec: 0, secs: 0, second: 0, seconds: 0,
    m: 0, min: 0, mins: 0, minute: 0, minutes: 0,
    h: 0, hr: 0, hrs: 0, hour: 0, hours: 0,
    d: 1, day: 1, days: 1,
    w: 7, wk: 7, wks: 7, week: 7, weeks: 7,
    mo: 30, mos: 30, month: 30, months: 30,
    y: 365, yr: 365, yrs: 365, year: 365, years: 365,
  };

  function parseYear(value) {
    const raw = textOf(value);
    if (!raw) return null;
    let match = raw.match(/\b(19|20)\d{2}\b/);
    if (match) return Number(match[0]);
    // YouTube metadata uses abbreviated ages ("19y ago", "6mo ago", "2d ago").
    match = raw.match(/\b(\d+)\s*(s|sec|secs|second|seconds|m|min|mins|minute|minutes|h|hr|hrs|hour|hours|d|day|days|w|wk|wks|week|weeks|mo|mos|month|months|y|yr|yrs|year|years)\s*ago\b/i);
    if (match) {
      const amount = Number(match[1]);
      const days = amount * (AGE_UNIT_DAYS[match[2].toLowerCase()] ?? 1);
      return new Date(Date.now() - days * 86400000).getUTCFullYear();
    }
    match = raw.match(/\b(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\s+\d{1,2},?\s+((?:19|20)\d{2})/i);
    return match ? Number(match[2]) : null;
  }

  function eraAllows(dateValue) {
    if (!config.enabled || !config.eraFilterEnabled) return true;
    const year = parseYear(dateValue);
    if (year == null) return false;
    return year <= config.year;
  }

  function formatDuration(seconds) {
    const n = Number(seconds);
    if (!Number.isFinite(n)) return '';
    return `${Math.floor(n / 60)}:${String(n % 60).padStart(2, '0')}`;
  }

  function videoFromRenderer(renderer) {
    const source = renderer?.videoRenderer || renderer?.gridVideoRenderer || renderer?.compactVideoRenderer ||
      renderer?.playlistVideoRenderer || renderer?.richItemRenderer?.content?.videoRenderer || renderer;
    if (!source || !source.videoId) return null;
    const thumbnails = source.thumbnail?.thumbnails || [];
    const thumb = thumbForId(source.videoId, thumbnails.length
      ? (thumbnails.find((item) => (item.width || 0) >= 120) || thumbnails[thumbnails.length - 1]).url
      : '');
    const rawDate = textOf(source.publishedTimeText || source.relativeTimeText || source.dateText);
    const rawViews = textOf(source.viewCountText || source.viewCount || source.shortViewCountText);
    // Live renderers sometimes merge both fields ("13K views · 6mo ago") into a
    // single text node. Split once, then feed each renderer its own clean slot.
    const metadata = splitMetadata([rawViews, rawDate].filter(Boolean).join(' · '));
    const date = cleanDate(metadata.date || rawDate);
    return {
      id: source.videoId, title: textOf(source.title), thumb,
      views: formatViews(metadata.views || rawViews),
      length: textOf(source.lengthText) || formatDuration(source.lengthSeconds),
      channel: textOf(source.ownerText || source.longBylineText || source.shortBylineText),
      date, rawDate: date, url: `/watch?v=${source.videoId}`,
    };
  }

  /* YouTube recycles sidebar/grid lockup elements as lists update, so an <img>
   * scraped from a card can still hold the previous video's thumbnail. Only
   * trust a scraped URL that names this card's own video id; otherwise build
   * the canonical thumbnail URL from the id. */
  function thumbForId(id, scraped) {
    const url = String(scraped || '');
    if (url && /^https?:/.test(url) && url.includes(`/${id}/`)) return url;
    return `https://i.ytimg.com/vi/${id}/mqdefault.jpg`;
  }

  function videoFromDom(card) {
    if (!card?.id) return null;
    return {
      id: card.id,
      title: String(card.title || '').trim(),
      thumb: thumbForId(card.id, card.thumb),
      views: formatViews(card.views),
      length: String(card.length || '').trim(),
      channel: String(card.channel || '').trim(),
      date: cleanDate(card.date),
      rawDate: cleanDate(card.date),
      url: `/watch?v=${card.id}`,
    };
  }

  function uniqueVideos(videos) {
    const seen = new Set();
    const result = [];
    for (const video of videos) {
      if (!video?.id || seen.has(video.id)) continue;
      seen.add(video.id);
      result.push(video);
    }
    return result;
  }

  function watchInfo() {
    const details = playerResponse?.videoDetails || {};
    const micro = playerResponse?.microformat?.playerMicroformatRenderer || {};
    const dom = domData.watch || {};
    const urlId = new URL(currentUrl).searchParams.get('v');
    const id = details.videoId || dom.id || micro.externalId || urlId || '';
    const publish = micro.publishDate || micro.uploadDate || dom.date || '';
    return {
      id,
      title: details.title || dom.title || textOf(micro.title) || document.title.replace(/ - YouTube$/, '') || 'YouTube',
      author: details.author || dom.channel || micro.ownerChannelName || 'YouTube',
      channelId: details.channelId || '',
      channelUrl: dom.channelUrl || micro.ownerProfileUrl || (details.channelId ? `/channel/${details.channelId}` : '#'),
      views: formatNumber(details.viewCount ?? dom.views ?? micro.viewCount ?? ''),
      addedDate: publish,
      addedLabel: publish ? (/^\d{4}-\d{2}/.test(publish)
        ? new Date(publish).toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric' })
        : publish) : '—',
      description: details.shortDescription || micro.playerMicroformatRenderer?.description?.simpleText || dom.description || textOf(micro.description) || '',
      tags: Array.isArray(details.keywords) ? details.keywords : String(details.tags || '').split(',').map((s) => s.trim()).filter(Boolean),
      length: formatDuration(details.lengthSeconds || micro.lengthSeconds),
      thumb: `https://i.ytimg.com/vi/${id}/hqdefault.jpg`,
      rating: micro.rating,
    };
  }

  function extractComments() {
    const found = findRenderers(pageData, ['commentRenderer', 'commentEntityPayload'], 40000);
    const all = [];
    const seen = new Set();
    for (const { key, value } of found) {
      let comment;
      if (key === 'commentRenderer') {
        comment = {
          id: value.commentId || '', author: textOf(value.authorText),
          avatar: value.authorThumbnail?.thumbnails?.slice(-1)[0]?.url || '',
          text: textOf(value.contentText), date: textOf(value.publishedTimeText),
          likes: Number(value.likeCount || 0), replyCount: Number(value.replyCount?.simpleText || value.replyCount || 0),
          parentId: value.parentCommentId || '',
        };
      } else {
        const props = value.properties || {};
        comment = {
          id: props.commentId || value.commentId || '', author: textOf(props.author?.displayName),
          avatar: props.author?.thumbnail?.url || '', text: textOf(props.content?.content || props.content),
          date: textOf(props.publishedTime?.content || props.publishedTime),
          likes: Number(value.toolbar?.likeCount?.content || 0), replyCount: 0, parentId: value.parentCommentId || '',
        };
      }
      const keyId = `${comment.id}|${comment.text.slice(0, 60)}`;
      if (!comment.text || seen.has(keyId)) continue;
      seen.add(keyId);
      all.push(comment);
    }
    if (!all.length) {
      for (const comment of domData.comments || []) {
        if (!comment.text || seen.has(comment.text.slice(0, 60))) continue;
        seen.add(comment.text.slice(0, 60));
        all.push({ ...comment, replies: [] });
      }
    }
    const replies = all.filter((comment) => comment.parentId);
    const tops = all.filter((comment) => !comment.parentId).slice(0, 12);
    for (const top of tops) top.replies = replies.filter((reply) => reply.parentId === top.id).slice(0, 6);
    return tops;
  }

  function mergeVideos(fromData, fromDom, currentId, limit) {
    let videos = uniqueVideos([...fromData, ...(fromDom || []).map(videoFromDom).filter(Boolean)])
      .filter((video) => video.id !== currentId && video.title);
    if (config.enabled && config.eraFilterEnabled && config.era !== 'off') {
      videos = videos.filter((video) => eraAllows(video.rawDate));
    }
    return videos.slice(0, limit);
  }

  function extractRelated(currentId) {
    let scope = pageData;
    try { scope = pageData?.contents?.twoColumnWatchNextResults?.secondaryResults || pageData; } catch (_) { scope = pageData; }
    const renderers = findRenderers(scope, ['compactVideoRenderer', 'videoRenderer', 'gridVideoRenderer', 'richItemRenderer'], 30000);
    return mergeVideos(renderers.map(videoFromRenderer).filter(Boolean), domData.related, currentId, 12);
  }

  function extractFeed(currentId) {
    const renderers = findRenderers(pageData, ['richItemRenderer', 'videoRenderer', 'gridVideoRenderer', 'compactVideoRenderer'], 40000);
    return mergeVideos(renderers.map(videoFromRenderer).filter(Boolean), domData.feed, currentId, 24);
  }

  const isWatchPage = () => /\/watch(?:[?#]|$)/.test(currentUrl);
  const eraActive = () => !!config.enabled && config.era !== 'off' && !!eras[config.era];

  function hashString(value) {
    let hash = 2166136261;
    for (let i = 0; i < value.length; i += 1) { hash ^= value.charCodeAt(i); hash = Math.imul(hash, 16777619); }
    return hash >>> 0;
  }

  /* --------------------------------------------------------------- lifecycle */

  function applyEraClasses() {
    installPlayerReferenceSkins();
    const active = eraActive();
    for (const year of YEARS) {
      documentElement.classList.toggle(`tt-era-${year}`, active && config.era === year);
    }
    documentElement.classList.toggle('tt-booting', active);
    documentElement.setAttribute('data-tt-era', active ? config.era : 'off');
    documentElement.setAttribute('data-tt-year', String(config.year));
    documentElement.setAttribute('data-tt-player-era', config.playerEra);
    const [barSprite, iconSprite] = playerSpritePaths(config.playerEra);
    const sprites = PLAYER_SPRITES[config.playerEra] || PLAYER_SPRITES.gloss;
    const spriteUrl = `url("${assetUrl(barSprite, `assets/player/${sprites[0]}`)}")`;
    const iconsUrl = `url("${assetUrl(iconSprite, `assets/player/${sprites[1]}`)}")`;
    const perYear = yearAssets().player?.[String(config.year)] || {};
    const yearSpriteUrl = `url("${assetUrl(perYear.bar, barSprite)}")`;
    const yearIconsUrl = `url("${assetUrl(perYear.icons, iconSprite)}")`;
    documentElement.style.setProperty('--tt-player-sprite', yearSpriteUrl);
    documentElement.style.setProperty('--tt-player-icons', yearIconsUrl);
    documentElement.style.setProperty('--tt-player-sprite-year', yearSpriteUrl);
    documentElement.style.setProperty('--tt-player-icons-year', yearIconsUrl);
    documentElement.style.setProperty(`--tt-player-sprite-${config.playerEra}`, spriteUrl);
    documentElement.style.setProperty(`--tt-player-icons-${config.playerEra}`, iconsUrl);
    if (document.body) {
      // Era CSS is scoped to body.tt-era-* while early suppression is scoped to
      // html.tt-era-*; keep both in sync so every palette and logo crop applies.
      for (const year of YEARS) {
        document.body.classList.toggle(`tt-era-${year}`, active && config.era === year);
      }
      document.body.classList.toggle('tt-active', active);
      document.body.classList.toggle('tt-scrub', active && !!config.classicScrubberEnabled);
    }
  }

  function pushConfig() {
    window.postMessage({ type: 'TIMETRAVEL_CONFIG', source: NS, config }, '*');
  }

  function ensureRoot() {
    if (root && root.isConnected) return root;
    if (!document.body) {
      if (!bodyObserver) {
        bodyObserver = new MutationObserver(() => {
          if (document.body) {
            bodyObserver.disconnect();
            bodyObserver = null;
            applyEraClasses();
            ensureRoot();
            scheduleRender();
          }
        });
        bodyObserver.observe(documentElement, { childList: true });
      }
      return null;
    }
    root = document.getElementById('timetravel-root');
    if (!root) {
      root = document.createElement('div');
      root.id = 'timetravel-root';
      document.body.prepend(root); // top of <body>, before ytd-app
    }
    return root;
  }

  function findPlayer() {
    return document.getElementById('movie_player') || document.querySelector('.html5-video-player');
  }

  function restorePlayer() {
    for (const entry of playerOrigins) {
      const { player, parent, next } = entry;
      if (!player || !parent?.isConnected) continue;
      try {
        if (next && next.parentNode === parent) parent.insertBefore(player, next);
        else parent.appendChild(player);
      } catch (_) { /* YouTube replaced the parent. */ }
    }
  }

  function watchPlayerSlot(slot) {
    if (playerObserver || !slot) return;
    playerObserver = new MutationObserver(() => {
      if (playerObserverScheduled) return;
      playerObserverScheduled = true;
      setTimeout(() => {
        playerObserverScheduled = false;
        const target = document.querySelector(
          '#timetravel-root [data-tt-slot~="player"], #timetravel-root [data-tt-slot~="primaryMedia"]',
        );
        const player = findPlayer();
        if (target && player && !target.contains(player)) attachPlayer(target);
      }, 0);
    });
    playerObserver.observe(documentElement, { childList: true, subtree: true });
  }

  function attachPlayer(slot) {
    if (!slot) return;
    const player = findPlayer();
    if (!player) { watchPlayerSlot(slot); return; }
    if (!playerOrigins.some((entry) => entry.player === player)) {
      playerOrigins.push({ player, parent: player.parentNode, next: player.nextSibling });
    }
    if (!slot.contains(player)) slot.appendChild(player);
    if (config.rawTemplatesEnabled) window.TimetravelRawSlots?.ensurePlayer?.();
    player.style.width = '100%';
    player.style.height = '100%';
    player.classList.add('tt-live-player');
    ensureEraPlayerBar(player);
  }

  /* YouTube occasionally replaces player descendants. Keep our bar mounted
   * inside #movie_player without ever touching the <video> node itself. */
  function watchEraPlayerBar(player) {
    if (eraBarObserver) eraBarObserver.disconnect();
    eraBarObserver = new MutationObserver(() => {
      if (!eraBar || !eraBar.isConnected || eraBar.parentElement !== player) {
        if (eraBar && !eraBar.isConnected) player.appendChild(eraBar);
      }
    });
    eraBarObserver.observe(player, { childList: true });
  }

  function ensureEraPlayerBar(player) {
    if (!player || !eraActive()) return null;
    if (eraBarPlayer && eraBarPlayer !== player) {
      if (eraBarObserver) { eraBarObserver.disconnect(); eraBarObserver = null; }
      if (eraBarVideo) {
        eraBarVideo.removeEventListener('click', onEraVideoClick, true);
        eraBarVideo.removeEventListener('dblclick', onEraVideoDblClick, true);
        eraBarVideo = null;
      }
      eraBar?.remove();
      eraBar = null;
      delete player.dataset.ttEraBarWired;
      eraBarPlayer = null;
      eraBarYear = null;
    }
    if (eraBar && eraBar.isConnected && eraBarYear === eraBarYearFor() && eraBar.parentElement === player) {
      updateEraPlayerBar(player);
      return eraBar;
    }
    eraBar?.remove();
    eraBar = document.createElement('div');
    eraBar.className = 'tt-era-player-bar';
    eraBar.dataset.ttYear = String(config.year);
    eraBar.dataset.ttPlayerEra = config.playerEra;
    eraBar.dataset.ttBar = barStyleFor(config.year);
    eraBar.innerHTML = eraPlayerBarMarkup(config.year);
    player.appendChild(eraBar);
    eraBarPlayer = player;
    eraBarYear = eraBarYearFor();
    syncWideStage(false);
    wireEraPlayerBar(player);
    watchEraPlayerBar(player);
    updateEraPlayerBar(player);
    return eraBar;
  }

  function eraBarYearFor() {
    return `${config.year}|${config.playerEra}`;
  }

  function wireEraPlayerBar(player) {
    if (player.dataset.ttEraBarWired === '1') return;
    player.dataset.ttEraBarWired = '1';
    const refresh = () => { if (player === eraBarPlayer) updateEraPlayerBar(player); };
    for (const type of ['play', 'pause', 'timeupdate', 'volumechange', 'progress', 'durationchange', 'loadedmetadata']) {
      player.addEventListener(type, refresh, true);
    }
    document.addEventListener('fullscreenchange', refresh);
    player.addEventListener('click', onEraBarClick);
    player.addEventListener('input', onEraBarInput);
    player.addEventListener('pointerdown', onEraBarPointerDown);
    player.addEventListener('keydown', onEraBarKeyDown);
  }

  function attachEraVideoListeners(player) {
    const video = findVideo(player);
    if (video === eraBarVideo) return;
    if (eraBarVideo) {
      eraBarVideo.removeEventListener('click', onEraVideoClick, true);
      eraBarVideo.removeEventListener('dblclick', onEraVideoDblClick, true);
    }
    eraBarVideo = video;
    if (!video) return;
    video.addEventListener('click', onEraVideoClick, true);
    video.addEventListener('dblclick', onEraVideoDblClick, true);
  }

  function safePlay(video) {
    try { const result = video.play(); if (result?.catch) result.catch(() => {}); } catch (_) { /* autoplay policy */ }
  }

  function onEraVideoClick(event) {
    if (!eraActive()) return;
    const video = findVideo(eraBarPlayer);
    if (!video) return;
    // Suppress YouTube's own video click handler so a single click toggles
    // exactly once, straight through video.play()/video.pause().
    event.preventDefault();
    event.stopImmediatePropagation();
    if (video.paused) safePlay(video); else video.pause();
  }

  function onEraVideoDblClick(event) {
    if (!eraActive()) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    toggleEraFullscreen();
  }

  function toggleEraFullscreen() {
    const player = eraBarPlayer || findPlayer();
    if (!player) return;
    if (document.fullscreenElement) {
      if (document.exitFullscreen) document.exitFullscreen().catch(() => {});
      return;
    }
    // Cross-world observable proof of wiring: DOM attributes are shared with
    // the verifier even though JS expandos on DOM nodes are not.
    player.dataset.ttFullscreenCalls = String((Number(player.dataset.ttFullscreenCalls) || 0) + 1);
    const target = player.requestFullscreen ? player : findVideo(player);
    try {
      const result = target?.requestFullscreen?.();
      if (result?.catch) result.catch(() => {});
    } catch (_) { /* fullscreen unavailable in this context */ }
  }

  /** Keep the native player and its historical frame at the theater size together. */
  function syncWideStage(pressed) {
    const player = eraBarPlayer || findPlayer();
    player?.classList.toggle('tt-wide-player', pressed);
    const slot = player?.closest?.('[data-tt-slot="player"]');
    slot?.classList.toggle('tt-wide-slot', pressed);
    slot?.parentElement?.classList.toggle('tt-wide-stage', pressed);
    slot?.closest('.tt12-main')?.classList.toggle('tt-wide-main', pressed);
    document.documentElement.dataset.ttWide = pressed ? '1' : '0';
  }

  function onEraBarClick(event) {
    const control = event.target.closest?.('[data-tt-player-control], [data-tt-player-rate]');
    if (!control || !eraBar?.contains(control)) return;
    const video = findVideo(eraBarPlayer);
    if (!video) return;
    const rate = control.dataset.ttPlayerRate;
    if (rate) {
      video.playbackRate = Number(rate) || 1;
      const menu = eraBar.querySelector('[data-tt-player-menu="settings"]');
      if (menu) menu.hidden = true;
      event.preventDefault();
      return;
    }
    const name = control.dataset.ttPlayerControl;
    if (name === 'scrubber') return; // handled on pointerdown/keydown
    if (name === 'volume') return; // handled on input
    event.preventDefault();
    switch (name) {
      case 'play':
        if (video.paused) safePlay(video); else video.pause();
        break;
      case 'stop':
        video.pause();
        video.currentTime = 0;
        break;
      case 'next':
        if (Number(video.duration) > 0) video.currentTime = Math.max(0, video.duration - 0.25);
        break;
      case 'share':
        try { navigator.clipboard?.writeText?.(location.href); } catch (_) { /* clipboard unavailable */ }
        control.setAttribute('aria-pressed', 'true');
        setTimeout(() => control.setAttribute('aria-pressed', 'false'), 900);
        break;
      case 'mute':
        video.muted = !video.muted;
        break;
      case 'fullscreen':
        toggleEraFullscreen();
        break;
      case 'quality':
        control.setAttribute('aria-pressed', String(control.getAttribute('aria-pressed') !== 'true'));
        break;
      case 'cc': {
        const pressed = control.getAttribute('aria-pressed') !== 'true';
        control.setAttribute('aria-pressed', String(pressed));
        for (const track of video.textTracks || []) track.mode = pressed ? 'hidden' : 'disabled';
        break;
      }
      case 'wide': {
        const pressed = control.getAttribute('aria-pressed') !== 'true';
        control.setAttribute('aria-pressed', String(pressed));
        syncWideStage(pressed);
        break;
      }
      case 'settings': {
        const menu = eraBar.querySelector('[data-tt-player-menu="settings"]');
        if (menu) menu.hidden = !menu.hidden;
        control.setAttribute('aria-pressed', String(!menu?.hidden));
        break;
      }
      default:
        break;
    }
    updateEraPlayerBar(eraBarPlayer);
  }

  function onEraBarInput(event) {
    if (!event.target.matches?.('.tt-era-volume-slider')) return;
    const video = findVideo(eraBarPlayer);
    if (!video) return;
    video.volume = clamp01(Number(event.target.value) / 100);
    if (video.volume > 0) video.muted = false;
    updateEraPlayerBar(eraBarPlayer);
  }

  function onEraBarPointerDown(event) {
    const track = event.target.closest?.('.tt-era-progress-container');
    if (!track || !eraBar?.contains(track)) return;
    const video = findVideo(eraBarPlayer);
    if (!video || !(Number(video.duration) > 0)) return;
    event.preventDefault();
    const seek = (clientX) => {
      const rect = track.getBoundingClientRect();
      if (!rect.width) return;
      video.currentTime = clamp01((clientX - rect.left) / rect.width) * video.duration;
      updateEraPlayerBar(eraBarPlayer);
    };
    seek(event.clientX);
    const move = (moveEvent) => seek(moveEvent.clientX);
    const end = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', end);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', end);
  }

  function onEraBarKeyDown(event) {
    const track = event.target.closest?.('.tt-era-progress-container');
    if (!track || !eraBar?.contains(track)) return;
    const video = findVideo(eraBarPlayer);
    if (!video || !(Number(video.duration) > 0)) return;
    if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
      event.preventDefault();
      const delta = event.key === 'ArrowRight' ? 5 : -5;
      video.currentTime = Math.max(0, Math.min(video.duration, video.currentTime + delta));
      updateEraPlayerBar(eraBarPlayer);
    } else if (event.key === 'Home' || event.key === 'End') {
      event.preventDefault();
      video.currentTime = event.key === 'Home' ? 0 : video.duration;
      updateEraPlayerBar(eraBarPlayer);
    }
  }

  function updateEraPlayerBar(player) {
    const bar = eraBar;
    if (!bar || !bar.isConnected) return;
    attachEraVideoListeners(player);
    const video = findVideo(player);
    if (!video) return;
    const duration = Number.isFinite(video.duration) ? video.duration : 0;
    const current = Number(video.currentTime) || 0;
    const played = duration ? clamp01(current / duration) : 0;
    let buffered = 0;
    try {
      if (video.buffered?.length) buffered = clamp01(video.buffered.end(video.buffered.length - 1) / (duration || 1));
    } catch (_) { /* buffered ranges can be momentarily empty */ }
    // Cross-world observable player binding for the convergence Inspector,
    // throttled so timeupdate bursts do not flood the DOM dataset.
    if (Date.now() - (convergeState.player._at || 0) > 400) {
      convergeState.player = {
        _at: Date.now(), bound: true, paused: !!video.paused, muted: !!video.muted,
        volume: Number(video.volume) || 0, duration, currentTime: current,
        buffered, controlCount: bar.querySelectorAll('[data-tt-player-control]').length,
      };
      publishConvergeReport();
    }
    const paint = (selector, value) => {
      const node = bar.querySelector(selector);
      if (node) node.style.width = `${(value * 100).toFixed(2)}%`;
    };
    paint('.tt-era-progress-fill', played);
    paint('.tt-era-buffered', Math.max(buffered, played));
    const knob = bar.querySelector('.tt-era-scrubber');
    // Keep the whole knob inside the rail at 0:00 and at the end, like the originals.
    if (knob) knob.style.left = `calc(${(played * 100).toFixed(2)}% + ${(0.5 - played).toFixed(4)} * var(--knob-w))`;
    const track = bar.querySelector('.tt-era-progress-container');
    if (track) {
      track.setAttribute('aria-valuenow', String(Math.round(played * 100)));
      track.setAttribute('aria-valuetext', `${formatClock(current)} of ${formatClock(duration)}`);
    }
    const time = bar.querySelector('.tt-era-time');
    if (time) {
      const timeStyle = time.dataset.ttTimeStyle || 'plain';
      const cur = time.querySelector('.tt-time-cur');
      const dur = time.querySelector('.tt-time-dur');
      if (cur) cur.textContent = formatBarClock(current, timeStyle, 'cur');
      if (dur) dur.textContent = formatBarClock(duration, timeStyle, 'dur');
    }
    // Both state glyphs live in the markup; data-state selects the visible one.
    for (const play of bar.querySelectorAll('[data-tt-player-control="play"]')) {
      const label = video.paused ? 'Play' : 'Pause';
      play.setAttribute('aria-label', label);
      play.setAttribute('title', label);
      play.dataset.state = video.paused ? 'paused' : 'playing';
    }
    for (const mute of bar.querySelectorAll('[data-tt-player-control="mute"]')) {
      const muted = !!video.muted || video.volume === 0;
      const label = muted ? 'Unmute' : 'Mute';
      mute.setAttribute('aria-label', label);
      mute.setAttribute('title', label);
      mute.dataset.state = muted ? 'muted' : 'unmuted';
    }
    const volume = bar.querySelector('.tt-era-volume-slider');
    if (volume) {
      const level = Math.round((video.muted ? 0 : video.volume) * 100);
      volume.value = String(level);
      // Lets era skins paint the filled part of the track (2014 red/grey slider).
      volume.style.setProperty('--tt-vol', `${level}%`);
    }
  }

  function navigate(url) {
    const before = `${location.pathname}${location.search}`;
    try {
      history.pushState({ tt: true }, '', url);
      window.dispatchEvent(new PopStateEvent('popstate', { state: history.state }));
      setTimeout(() => {
        if (`${location.pathname}${location.search}` === before) window.location.assign(url);
      }, 350);
    } catch (_) {
      window.location.assign(url);
    }
  }

  /** Popup can enable filtering while a results page is already open. */
  function applyFilterNavigation() {
    if (!config.enabled || !config.eraFilterEnabled || !eraActive()) return;
    const url = new URL(currentUrl);
    if (!/\/results/.test(url.pathname)) return;
    const query = url.searchParams.get('search_query');
    if (!query || /before:/i.test(query)) return;
    url.searchParams.set('search_query', `${query.trim()} before:${config.year + 1}-01-01`);
    navigate(`${url.pathname}${url.search}`);
  }

  function makeContext(year) {
    const info = watchInfo();
    const assets = yearAssets();
    const key = String(year);
    const stars = assets.stars?.[key] || {};
    return {
      h, asset: (name) => asset(year, name), formatNumber, formatViews, cleanDate,
      eraAllows, parseYear,
      logo: () => assetUrl(assets.logos?.[key], `assets/${year}/logo_main.svg`),
      starFull: () => assetUrl(stars.full, `assets/${year}/star_full.svg`),
      starEmpty: () => assetUrl(stars.empty, `assets/${year}/star_empty.svg`),
      likeIcon: () => assetUrl(stars.like, `assets/${year}/like_icon.svg`),
      auth: authUrls(),
      account: accountState,
      config, year, url: currentUrl, isWatch: isWatchPage(), info,
      comments: extractComments(), related: extractRelated(info.id), feed: extractFeed(info.id),
      data: pageData, playerResponse,
    };
  }

  function scheduleRender() {
    if (renderQueued) return;
    renderQueued = true;
    const run = () => { renderQueued = false; render(); };
    if (typeof requestAnimationFrame === 'function') requestAnimationFrame(run);
    else setTimeout(run, 0);
  }

  function render() {
    applyEraClasses();
    if (!eraActive()) {
      restorePlayer();
      if (root) root.innerHTML = '';
      lastEraApplied = null;
      lastSignature = '';
      pushConfig();
      return;
    }

    const era = config.era;
    const host = ensureRoot();
    if (!host) return;
    const context = makeContext(config.year);
    const rawPage = context.isWatch ? 'watch' : /\/results/.test(location.pathname) ? 'results' : 'home';
    if (config.rawTemplatesEnabled && window.TimetravelRawSlots?.available(config.year, rawPage)) {
      const rawSignature = hashString(
        `raw|${config.year}|${config.eraFilterEnabled}|${currentUrl}|${JSON.stringify(context.info)}|` +
        `${JSON.stringify(context.feed)}|${JSON.stringify(context.related)}|${JSON.stringify(context.comments)}`,
      );
      if (rawSignature !== lastSignature || lastEraApplied !== `raw:${era}`) {
        const mounted = window.TimetravelRawSlots.mount({ ctx: { ...context, page: rawPage }, config });
        if (mounted) {
          window.TimetravelRawSlots.inject({ ctx: { ...context, page: rawPage }, config });
          protectImages(host);
          wireInteractions();
          lastSignature = rawSignature;
          lastEraApplied = `raw:${era}`;
        }
      }
      if (window.TimetravelRawSlots.report()) {
        if (context.isWatch) attachPlayer(host.querySelector('[data-tt-slot~="player"], [data-tt-slot~="primaryMedia"]'));
        pushConfig();
        return;
      }
    }
    window.TimetravelRawSlots?.unmount();

    const signature = hashString(
      `${era}|${config.year}|${config.playerEra}|${config.enabled}|${config.eraFilterEnabled}|${currentUrl}|${JSON.stringify(context.info)}|` +
      `${JSON.stringify(context.feed)}|${JSON.stringify(context.related)}|${JSON.stringify(context.comments)}|` +
      `${JSON.stringify(context.account)}|${JSON.stringify(context.auth)}`,
    );

    if (signature !== lastSignature || lastEraApplied !== era) {
      const preservedPlayer = findPlayer();
      host.innerHTML = eras[era].render(context);
      protectImages(host);
      const slot = host.querySelector('[data-tt-slot="player"]');
      if (preservedPlayer && !preservedPlayer.isConnected && slot) slot.appendChild(preservedPlayer);
      lastSignature = signature;
      lastEraApplied = era;
      wireInteractions();
    }

    if (context.isWatch) attachPlayer(host.querySelector('[data-tt-slot="player"]'));
    pushConfig();
  }

  /* ------------------------------------------------------------- interactions */

  function wireInteractions() {
    if (!wired) {
      wired = true;
      root.addEventListener('click', onClick);
      root.addEventListener('submit', onSubmit);
    }

    function onClick(event) {
      const target = event.target.closest('[data-tt-action]');
      if (!target) return;
      const action = target.dataset.ttAction;
      if (action === 'description') {
        const body = root.querySelector('[data-tt-slot="description-body"]');
        if (body) body.hidden = !body.hidden;
        target.textContent = body?.hidden ? 'show more' : 'show less';
      } else if (action === 'replies') {
        const box = target.closest('[data-comment-id]')?.querySelector('.tt07-replies, .tt09-replies, .tt12-replies');
        if (box) {
          box.hidden = !box.hidden;
          target.textContent = box.hidden ? `reply (${target.dataset.count || ''})` : 'hide replies';
        }
      } else if (action === 'nav') {
        const url = target.getAttribute('href');
        if (url && url.startsWith('/')) { event.preventDefault(); navigate(url); }
      }
    }

    function onSubmit(event) {
      const form = event.target;
      if (form.dataset.ttAction === 'search') {
        event.preventDefault();
        const input = form.querySelector('input[name="search_query"]');
        let query = input?.value || '';
        if (config.enabled && config.eraFilterEnabled && eraActive() && !/before:/i.test(query)) {
          query = `${query.trim()} before:${config.year + 1}-01-01`;
        }
        navigate(`/results?search_query=${encodeURIComponent(query)}`);
        return;
      }
      if (form.dataset.ttAction === 'comment') {
        event.preventDefault();
        const input = form.querySelector('textarea, input[type="text"]');
        const text = input?.value?.trim();
        if (!text) return;
        input.value = '';
        const list = form.closest('[data-tt-slot="comments"]');
        if (list) {
          const wrapper = document.createElement('div');
          wrapper.className = 'tt07-comment tt-local-comment';
          wrapper.innerHTML = `<strong class="tt07-comment-author">You</strong><span class="tt07-comment-meta">just now</span><div class="tt07-comment-text">${h(text)}</div>`;
          list.prepend(wrapper);
        }
        window.postMessage({
          type: 'TIMETRAVEL_POST_COMMENT', source: NS, text,
          commentId: form.dataset.commentId || '', requestId: `${Date.now()}-${Math.random()}`,
        }, '*');
      }
    }
  }

  /* ------------------------------------------------------------------- boot */

  window.addEventListener('message', (event) => {
    if (event.source !== window || !event.data) return;
    const data = event.data;
    if (data.type === 'TIMETRAVEL_PAGE_DATA') {
      pageData = data.data || pageData;
      playerResponse = data.playerResponse || playerResponse;
      const incoming = data.dom || {};
      domData = {
        ...domData,
        ...incoming,
        watch: { ...domData.watch, ...(incoming.watch || {}) },
        // Supplements fetched through youtubei must not be wiped by later
        // empty DOM reads while ytd-app is hidden.
        feed: incoming.feed?.length ? incoming.feed : domData.feed,
        related: incoming.related?.length ? incoming.related : domData.related,
        comments: incoming.comments?.length ? incoming.comments : domData.comments,
      };
      currentUrl = data.url || currentUrl;
      if (data.account) accountState = data.account;
      scheduleRender();
      refreshDataReport();
    } else if (data.type === 'TIMETRAVEL_WATCH_DATA') {
      const videoId = new URL(location.href).searchParams.get('v');
      if (data.videoId && videoId && data.videoId !== videoId) return;
      domData = {
        ...domData,
        // Era-filtered search results are preferred when available; youtubei's
        // native related list is kept as a supplement.
        related: uniqueVideos([
          ...(data.relatedSearch || []),
          ...(data.related || []),
          ...(domData.related || []),
        ]),
        comments: data.comments?.length ? data.comments : domData.comments,
      };
      scheduleRender();
      refreshDataReport();
    } else if (data.type === 'TIMETRAVEL_HOME_FEED') {
      domData = { ...domData, feed: data.feed?.length ? data.feed : domData.feed };
      scheduleRender();
      refreshDataReport();
    } else if (data.type === 'TIMETRAVEL_POST_RESULT' && !data.outcome?.ok) {
      console.info('[Timetravel] comment kept locally:', data.outcome?.reason || 'live box unavailable');
    }
  });

  chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (message?.type === 'TIMETRAVEL_REEXAMINE') {
      // Re-read the live DOM, clear the cached render signature and repaint.
      // This is the content-side half of "Timetravel: Re-examine & Fix".
      lastSignature = '';
      render();
      const ctx = makeContext(config.year);
      const rawPage = ctx.isWatch ? 'watch' : /\/results/.test(location.pathname) ? 'results' : 'home';
      const rawReport = config.rawTemplatesEnabled
        ? window.TimetravelRawSlots?.reexamine({ ctx: { ...ctx, page: rawPage }, config }) : null;
      sendResponse?.({
        ok: !!config.enabled,
        domain: 'youtube.com',
        year: config.year,
        root: !!root?.isConnected,
        rawReport,
        fixSpec: rawReport ? { domain: 'youtube.com', ...rawReport } : null,
      });
      return true;
    }
    if (message?.type !== 'TIMETRAVEL_CONFIG' || !message.config) return;
    const previous = config;
    config = normalizeConfig({ ...config, ...message.config });
    if (config.year !== previous.year || config.eraFilterEnabled !== previous.eraFilterEnabled) {
      window.postMessage({ type: 'TIMETRAVEL_SUPPLEMENTS_RESET', source: NS }, '*');
      // The reset clears the bridge snapshot; ask for a fresh one immediately so
      // an in-place year switch never leaves Related/Comments permanently empty.
      window.postMessage({ type: 'TIMETRAVEL_REQUEST_DATA', source: NS }, '*');
    }
    applyFilterNavigation();
    scheduleRender();
  });

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local' && area !== 'sync') return;
    const patch = {};
    let changed = false;
    for (const key of Object.keys(DEFAULTS)) {
      if (changes[key] && 'newValue' in changes[key]) { patch[key] = changes[key].newValue; changed = true; }
    }
    if (!changed) return;
    const previous = config;
    config = normalizeConfig({ ...config, ...patch });
    if (config.year !== previous.year || config.eraFilterEnabled !== previous.eraFilterEnabled) {
      window.postMessage({ type: 'TIMETRAVEL_SUPPLEMENTS_RESET', source: NS }, '*');
      // The reset clears the bridge snapshot; ask for a fresh one immediately so
      // an in-place year switch never leaves Related/Comments permanently empty.
      window.postMessage({ type: 'TIMETRAVEL_REQUEST_DATA', source: NS }, '*');
    }
    applyFilterNavigation();
    scheduleRender();
  });

  // Page-world verification hook: a DOM event can request re-examine without
  // calling into the isolated content-script world directly.
  document.addEventListener('TIMETRAVEL_REEXAMINE_REQUEST', () => {
    if (!config.enabled) return;
    lastSignature = '';
    render();
    if (!config.rawTemplatesEnabled || !window.TimetravelRawSlots?.report()) return;
    const ctx = makeContext(config.year);
    const rawPage = ctx.isWatch ? 'watch' : /\/results/.test(location.pathname) ? 'results' : 'home';
    window.TimetravelRawSlots.reexamine({ ctx: { ...ctx, page: rawPage }, config });
  });

  // Render the skeleton immediately with synchronous defaults.
  applyEraClasses();
  ensureRoot();
  render();
  publishConvergeReport();
  window.postMessage({ type: 'TIMETRAVEL_REQUEST_DATA', source: NS }, '*');

  (async () => {
    let stored = {};
    try {
      stored = await chrome.storage.local.get(DEFAULTS);
      if (!stored || !Object.keys(stored).length) stored = await chrome.storage.sync.get(DEFAULTS);
    } catch (_) {
      stored = {};
    }
    config = normalizeConfig(stored);
    applyEraClasses();
    scheduleRender();
  })();
})();
