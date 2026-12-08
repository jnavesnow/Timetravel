#!/usr/bin/env node
/**
 * Pull the real YouTube player-bar artwork out of Wayback Machine copies of
 * the historical players and fit it into the era player bars.
 *
 *   2005–2007, 2010  Flash players (player.swf, player2.swf, watch_as3.swf):
 *         stored shapes, lossless and JPEG bitmaps converted to SVG by
 *         scripts/lib/swf.mjs and painted onto the existing bar controls.
 *   2012  HTML5 player dark-theme sprite (www-player-vflvkNE3d.css).
 *   2016  HTML5 player inline SVG icon paths from base.js.
 *   Logos / wordmarks are deliberately not extracted.
 *   2009  Flash watch player (s.ytimg.com/yt/swf/watch-vfl111613.swf, July
 *         2009). Stored vector artwork (HQ / HD / CC buttons) is converted to
 *         SVG by scripts/lib/swf.mjs. The play button, seek bar and volume were
 *         drawn by ActionScript at runtime, so their colours are recovered from
 *         the constants that code pushes (see as2Constants) and applied in CSS.
 *   2014  HTML5 player (www-player-vflMXP1KQ.css + player-common-vflpohSq7.png,
 *         June 2014). Icons are cropped from the original sprite at the
 *         positions the archived CSS used, normal and hover state.
 *
 * Downloads are cached in build/player_real_src/. Outputs:
 *   assets/player_real/<year>/*            extracted artwork
 *   assets/player_real/provenance.json     source URLs, capture times, SHA-256
 *   eras/player_skins.css                  the generated block between
 *                                          TT_REAL_ASSETS_BEGIN / _END markers
 *
 * Usage: node scripts/extract_player_assets.mjs
 */
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { swfSymbolsToSvg, as2Constants } from './lib/swf.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CACHE = path.join(ROOT, 'build', 'player_real_src');
const OUT = path.join(ROOT, 'assets', 'player_real');
const SKIN = path.join(ROOT, 'eras', 'player_skins.css');

const SOURCES = {
  swf2005: { ts: '20051202071019', url: 'http://www.youtube.com:80/player.swf?' },
  swf2005b: { ts: '20060705015208', url: 'http://www.youtube.com:80/player.swf' },
  swf2006: { ts: '20060706195428', url: 'http://youtube.com:80/player2.swf?' },
  swf2007: { ts: '20070710121206', url: 'http://youtube.com/player2.swf' },
  swf2009: { ts: '20090729224230', url: 'http://s.ytimg.com/yt/swf/watch-vfl111613.swf' },
  swf2010: { ts: '20100805183535', url: 'http://s.ytimg.com/yt/swf/watch_as3-vfl181426.swf' },
  css2012: { ts: '20120818023209', url: 'http://s.ytimg.com/yt/cssbin/www-player-vflvkNE3d.css' },
  sprite2012: { ts: '20120818023456', url: 'http://s.ytimg.com/yt/imgbin/player-dark-vflCDBE54.png' },
  sprite2012c: { ts: '20120818023456', url: 'http://s.ytimg.com/yt/imgbin/player-common-vflXVjbFd.png' },
  css2014: { ts: '20140630172515', url: 'http://s.ytimg.com/yts/cssbin/www-player-vflMXP1KQ.css' },
  sprite2014: { ts: '20140630172515', url: 'http://s.ytimg.com/yts/imgbin/player-common-vflpohSq7.png' },
  js2016: { ts: '20160819235903', url: 'http://s.ytimg.com/yts/jsbin/player-en_US-vfl9QlUdu/base.js' },
};

const sha256 = (buf) => crypto.createHash('sha256').update(buf).digest('hex');

async function fetchCached(key) {
  const { ts, url } = SOURCES[key];
  const file = path.join(CACHE, `${key}${path.extname(new URL(url).pathname)}`);
  try { return await fs.readFile(file); } catch (_) { /* not cached yet */ }
  let res;
  for (let attempt = 0; attempt < 4; attempt += 1) {
    res = await fetch(`https://web.archive.org/web/${ts}id_/${url}`);
    if (res.ok || res.status === 404) break;
    await new Promise((resolve) => setTimeout(resolve, 3000));
  }
  if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
  const buf = Buffer.from(await res.arrayBuffer());
  await fs.mkdir(CACHE, { recursive: true });
  await fs.writeFile(file, buf);
  return buf;
}

const dataUri = (mime, buf) => `url("data:${mime};base64,${buf.toString('base64')}")`;

/* ------------------------------------------------------------------ 2009 */
async function extract2009() {
  const swf = await fetchCached('swf2009');
  const symbols = swfSymbolsToSvg(swf);
  const wanted = {
    hq: 'videoQualityHqOff', hqOn: 'videoQualityHqOn',
    cc: 'subtitleNorthAmericaUp', ccOver: 'subtitleNorthAmericaOver',
  };
  const dir = path.join(OUT, '2009');
  await fs.mkdir(dir, { recursive: true });
  const icons = {};
  for (const [key, name] of Object.entries(wanted)) {
    const sym = symbols.get(name);
    if (!sym) throw new Error(`2009 SWF is missing ${name}`);
    await fs.writeFile(path.join(dir, `${name}.svg`), sym.svg);
    icons[key] = { ...sym, uri: dataUri('image/svg+xml', Buffer.from(sym.svg)) };
  }
  const colors = as2Constants(swf, /SeekBar$|PlayPauseButton|VolumeControl|FullscreenButton|ui\.BaseVideoControl$|VideoControls$/);
  await fs.writeFile(path.join(dir, 'drawing_colors.json'), JSON.stringify(colors, null, 2));
  return { icons, colors };
}

/* ------------------------------------------------------------------ 2014 */
function spriteRules(css, spriteName) {
  const clean = css.replace(/\/\*[\s\S]*?\*\//g, '');
  const rules = [];
  const re = /([^{}]+)\{([^}]*)\}/g;
  let m;
  const esc = spriteName.replace(/[.-]/g, '\\$&');
  while ((m = re.exec(clean))) {
    const pos = m[2].match(new RegExp(`${esc}\\.png\\)\\s*(-?\\d+)(?:px)?\\s+(-?\\d+)(?:px)?`));
    if (!pos) continue;
    const w = m[2].match(/width:\s*(\d+)px/); const h = m[2].match(/height:\s*(\d+)px/);
    for (const sel of m[1].split(',')) {
      rules.push({ selector: sel.trim(), x: -Number(pos[1]), y: -Number(pos[2]), w: w && +w[1], h: h && +h[1] });
    }
  }
  return rules;
}

/* Crop sprite icons ({ key: [normalSelector, hoverSelector] }) at the
 * positions an archived player stylesheet used; writes <year>/<key>.png and
 * <key>Hover.png. Cropping runs in headless Chromium (no image library). */
async function cropSpriteIcons(year, cssKey, spriteKey, spriteName, icons) {
  const css = (await fetchCached(cssKey)).toString('utf8');
  const sprite = await fetchCached(spriteKey);
  const rules = spriteRules(css, spriteName);
  // Some sprite rules only set the position; the size lives on a shared rule
  // without the attribute qualifier (e.g. .html5-volume-button .yt-uix-button-icon).
  const clean = css.replace(/\/\*[\s\S]*?\*\//g, '');
  const sizeOf = (sel) => {
    const re = /([^{}]+)\{([^}]*)\}/g; let m; const size = {};
    while ((m = re.exec(clean))) {
      if (!m[1].split(',').map((s) => s.trim()).includes(sel)) continue;
      const w = m[2].match(/(?:^|;)\s*width:\s*(\d+)px/); const h = m[2].match(/(?:^|;)\s*height:\s*(\d+)px/);
      if (w) size.w = +w[1]; if (h) size.h = +h[1];
    }
    return size;
  };
  const find = (sel) => {
    const rule = rules.find((r) => r.selector === sel);
    if (rule && (!rule.w || !rule.h)) {
      const shared = sizeOf(sel.replace(/\[[^\]]*\]/g, ''));
      rule.w = rule.w || shared.w; rule.h = rule.h || shared.h;
    }
    return rule;
  };
  const crops = [];
  for (const [key, [normal, hover]] of Object.entries(icons)) {
    const base = find(normal);
    if (!base || !base.w || !base.h) throw new Error(`${year} CSS has no sized sprite rule for ${normal}`);
    crops.push({ key, ...base });
    if (hover) { const over = find(hover) || base; crops.push({ key: `${key}Hover`, ...over, w: base.w, h: base.h }); }
  }
  const { chromium } = await import('playwright');
  const browser = await chromium.launch();
  const page = await browser.newPage();
  const out = await page.evaluate(async ({ src, crops: list }) => {
    const img = new Image(); img.src = src; await img.decode();
    const result = {};
    for (const c of list) {
      const canvas = document.createElement('canvas'); canvas.width = c.w; canvas.height = c.h;
      canvas.getContext('2d').drawImage(img, c.x, c.y, c.w, c.h, 0, 0, c.w, c.h);
      result[c.key] = { w: c.w, h: c.h, png: canvas.toDataURL('image/png').split(',')[1] };
    }
    return result;
  }, { src: `data:image/png;base64,${sprite.toString('base64')}`, crops });
  await browser.close();
  const dir = path.join(OUT, String(year));
  await fs.mkdir(dir, { recursive: true });
  const result = {};
  for (const [key, v] of Object.entries(out)) {
    const buf = Buffer.from(v.png, 'base64');
    await fs.writeFile(path.join(dir, `${key}.png`), buf);
    result[key] = { w: v.w, h: v.h, uri: dataUri('image/png', buf) };
  }
  return result;
}

async function extract2014() {
  return cropSpriteIcons(2014, 'css2014', 'sprite2014', 'player-common-vflpohSq7', {
    play: ['.ytp-button-play', '.ytp-button-play:not(.ytp-disabled):hover'],
    pause: ['.ytp-button-pause', '.ytp-button-pause:not(.ytp-disabled):hover'],
    next: ['.ytp-button-next', '.ytp-button-next:not(.ytp-disabled):hover'],
    volume: ['.ytp-button-volume[data-value=max]', '.ytp-button-volume[data-value=max]:hover'],
    muted: ['.ytp-button-volume[data-value=off]', '.ytp-button-volume[data-value=off]:hover'],
    cc: ['.ytp-subtitles-button', '.ytp-subtitles-button:hover'],
    settings: ['.ytp-settings-button', '.ytp-settings-button:not(.ytp-disabled):hover'],
    wide: ['.ytp-size-toggle-large', '.ytp-size-toggle-large:hover'],
    fullscreen: ['.ytp-button-fullscreen-enter', '.ytp-button-fullscreen-enter:not(.ytp-disabled):hover'],
  });
}

/* ------------------------------------------------------------------ 2012 */
/* HTML5 player, August 2012 (www-player-vflvkNE3d.css): dark-theme sprite
 * player-dark-vflCDBE54.png, scrubber from player-common-vflXVjbFd.png. */
async function extract2012() {
  const I = ' .yt-uix-button-icon';
  const dark = await cropSpriteIcons(2012, 'css2012', 'sprite2012', 'player-dark-vflCDBE54', {
    play: [`.html5-play-button${I}`, `.html5-play-button:hover${I}`],
    pause: [`.html5-pause-button${I}`, `.html5-pause-button:hover${I}`],
    volume: [`.html5-volume-button[data-value=max]${I}`, `.html5-volume-button[data-value=max]:hover${I}`],
    muted: [`.html5-volume-button[data-value=off]${I}`, `.html5-volume-button[data-value=off]:hover${I}`],
    cc: ['.html5-captions-button .yt-uix-button-arrow', '.html5-captions-button:hover .yt-uix-button-arrow'],
    wide: [`.html5-large-player-button${I}`, `.html5-large-player-button:hover${I}`],
    fullscreen: [`.html5-fullscreen-button${I}`, `.html5-fullscreen-button:hover${I}`],
  });
  const common = await cropSpriteIcons(2012, 'css2012', 'sprite2012c', 'player-common-vflXVjbFd', {
    scrubber: ['.html5-scrubber-button', null],
  });
  return { ...dark, ...common };
}

/* ------------------------------------------------------------- 2005–2010 */
/* Pull named / numbered characters out of an archived Flash player as SVG.
 * `wanted` maps an output key to a symbol name, or to a list of
 * [symbol, x, y] parts composed into one image (for icons whose states
 * the player assembled from pieces at runtime). */
async function extractSwfIcons(year, key, wanted) {
  const symbols = swfSymbolsToSvg(await fetchCached(key), { all: true });
  const dir = path.join(OUT, String(year));
  await fs.mkdir(dir, { recursive: true });
  const icons = {};
  for (const [name, spec] of Object.entries(wanted)) {
    let sym;
    if (Array.isArray(spec)) {
      const parts = spec.map(([n, x, y]) => {
        const s = symbols.get(n);
        if (!s) throw new Error(`${year} ${key} is missing ${n}`);
        return { s, x, y };
      });
      const width = Math.max(...parts.map((p) => p.x + p.s.width));
      const height = Math.max(...parts.map((p) => p.y + p.s.height));
      const body = parts.map((p) => `<image x="${p.x}" y="${p.y}" width="${p.s.width}" height="${p.s.height}" href="data:image/svg+xml;base64,${Buffer.from(p.s.svg).toString('base64')}"/>`).join('');
      sym = { width, height, svg: `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">${body}</svg>` };
    } else {
      sym = symbols.get(spec);
      if (!sym) throw new Error(`${year} ${key} is missing ${spec}`);
    }
    // Let backgrounds stretch to the control they skin (e.g. 100% 100%);
    // background-size: contain still keeps the intrinsic aspect ratio.
    sym = { ...sym, svg: sym.svg.replace('<svg ', '<svg preserveAspectRatio="none" ') };
    await fs.writeFile(path.join(dir, `${name}.svg`), sym.svg);
    icons[name] = { ...sym, uri: dataUri('image/svg+xml', Buffer.from(sym.svg)) };
  }
  return icons;
}

const extract2005 = async () => ({
  ...await extractSwfIcons(2005, 'swf2005', { play: 'char32', pause: 'char34', speaker: 'char40', muted: 'char42' }),
  ...await extractSwfIcons(2005, 'swf2005b', { share: 'DropUp', sizeNormal: 'char38', sizeFull: 'char40' }),
});
const extract2006 = () => extractSwfIcons(2006, 'swf2006', {
  sphereBig: 'char19', sphereSmall: 'char20', play: 'char45', pause: 'char49', stop: 'char47',
  speaker: 'char21', knob: 'new_slider',
});
const extract2007 = () => extractSwfIcons(2007, 'swf2007', {
  face: 'char67', faceOver: 'char68', play: 'char69', pause: 'char81', rewind: 'char76',
  knob: 'char64', knobOver: 'char65', fill: 'char49', speaker: 'char7', volThumb: 'char11', lcd: 'char25',
});
const UI = 'com.google.youtube.ui.';
const extract2010 = () => extractSwfIcons(2010, 'swf2010', {
  bg: `${UI}VideoControls_Bg`, btnUp: `${UI}ControlButton_BgUp`, btnOver: `${UI}ControlButton_BgOver`,
  btnDown: `${UI}ControlButton_BgDown`, play: `${UI}PlayPauseButton_PlayIcon`, pause: `${UI}PlayPauseButton_PauseIcon`,
  volume: [['char82', 0, 0], ['char87', 16.5, 4.1]], muted: `${UI}VolumeControlButton_VolumeUpIcon`,
  mutedOver: `${UI}VolumeControlButton_VolumeOverIcon`, knob: `${UI}SeekBar_Handle`,
  volThumb: 'char93', volFill: 'char91', volTrack: 'char89',
  cc: 'CCIcon', ccOver: 'CCIconOver', wide: `${UI}SizeButton_LargerIcon`, full: `${UI}FullscreenButton_FullscreenIcon`,
});

/* ------------------------------------------------------------------ 2016 */
/* HTML5 player, August 2016: icons were inline SVG paths built by base.js.
 * Each is located by the icon class the player gave it. */
async function extract2016() {
  const js = (await fetchCached('js2016')).toString('utf8');
  const pathsAfter = (cls, count = 1) => {
    const at = js.indexOf(`"${cls}"`);
    if (at < 0) throw new Error(`2016 base.js has no ${cls}`);
    const re = /\bd:"([^"]+)"/g; re.lastIndex = at;
    const out = [];
    for (let m; out.length < count && (m = re.exec(js));) out.push(m[1]);
    return out;
  };
  const wanted = {
    play: ['ytp-icon-play'], pause: ['ytp-icon-pause'], next: ['ytp-icon-next'],
    volume: ['ytp-icon-volume-high'], muted: ['ytp-icon-volume-muted', 2],
    cc: ['ytp-icon-closed-captioning'], settings: ['ytp-icon-settings'],
    wide: ['ytp-icon-theater-mode'], fullscreen: ['ytp-icon-full-screen', 4],
  };
  const dir = path.join(OUT, '2016');
  await fs.mkdir(dir, { recursive: true });
  const icons = {};
  for (const [key, [cls, count]] of Object.entries(wanted)) {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="36" height="36" viewBox="0 0 36 36">${pathsAfter(cls, count).map((d) => `<path fill="#ffffff" fill-rule="evenodd" d="${d}"/>`).join('')}</svg>`;
    await fs.writeFile(path.join(dir, `${key}.svg`), svg);
    icons[key] = { width: 36, height: 36, uri: dataUri('image/svg+xml', Buffer.from(svg)) };
  }
  return icons;
}

/* ------------------------------------------------------------------- CSS */
const barSel = (id) => `.tt-era-player-bar[data-tt-bar="${id}"]`;
/* Paint an extracted icon onto the existing .tt-ico element (keeping the
 * button's markup, labels and play/mute state spans) at w×h CSS pixels. */
const glyph = (B, sel, ic, w = ic.width, h = ic.height) =>
  `${B} ${sel} { width: ${w}px; height: ${h}px; background: ${ic.uri} center / contain no-repeat; }
${B} ${sel} > * { display: none; }`;
const playSel = (btn, state) => `${btn} .tt-when-${state} .tt-ico`;
const fill = (ic) => `${ic.uri} 0 0 / 100% 100% no-repeat`;
const maskUri = (body) => `url("data:image/svg+xml;base64,${Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16">${body}</svg>`).toString('base64')}")`;

function css2005(i) {
  const B = barSel('v2005');
  return `
/* 2005 — player.swf (Dec 2005): play / pause / speaker / mute glyphs; the
 * strip's share arrow and size icons from the same player design as
 * archived in July 2006. */
${glyph(B, playSel('.tt-bar-track-play', 'paused'), i.play, 9, 9)}
${glyph(B, playSel('.tt-bar-track-play', 'playing'), i.pause, 8, 9)}
${glyph(B, playSel('.tt-bar-strip-play', 'paused'), i.play, 7, 7)}
${glyph(B, playSel('.tt-bar-strip-play', 'playing'), i.pause, 6, 7)}
${glyph(B, '.tt-era-btn-mute .tt-when-unmuted .tt-ico', i.speaker, 7, 11)}
${glyph(B, '.tt-era-btn-mute .tt-when-muted .tt-ico', i.muted, 11, 10)}
${glyph(B, '.tt-era-btn-share .tt-ico', i.share, 8, 6)}
${glyph(B, '.tt-era-btn-size .tt-ico', i.sizeNormal, 12, 9)}
${glyph(B, '.tt-era-btn-full .tt-ico', i.sizeFull, 12, 9)}
`;
}

function css2006(i) {
  const B = barSel('v2006');
  return `
/* Early 2006 — player2.swf (July 2006): shaded sphere buttons, pause / play /
 * stop / speaker glyphs and the hexagonal seek handle. */
${B} {
  --knob-w: 23px;
  --knob-h: 12px;
  --knob-bg: ${i.knob.uri} center / 100% 100% no-repeat;
  --knob-border: 0;
  --knob-radius: 0;
  --knob-shadow: none;
}
${B} .tt-bar-round-big { background: ${fill(i.sphereBig)}; border: 0; box-shadow: 0 1px 2px rgba(0, 0, 0, .35); position: relative; z-index: 3; }
${B} .tt-bar-round-small { background: ${fill(i.sphereSmall)}; border: 0; box-shadow: 0 1px 1px rgba(0, 0, 0, .3); }
${glyph(B, playSel('.tt-era-btn-play', 'paused'), i.play, 9, 13)}
${glyph(B, playSel('.tt-era-btn-play', 'playing'), i.pause, 13, 11)}
${glyph(B, '[data-tt-player-control="stop"] .tt-ico', i.stop, 8, 8)}
${glyph(B, '.tt-era-btn-mute .tt-when-unmuted .tt-ico', i.speaker, 6, 10)}
`;
}

function css2007(i) {
  const B = barSel('v2007');
  const btns = `${B} .tt-era-left-controls .tt-era-btn,\n${B} .tt-era-right-controls .tt-era-btn`;
  return `
/* 2006–2008 — player2.swf (July 2007): gloss button faces, play / pause /
 * rewind glyphs, red seek fill, ringed seek knob, speaker, volume thumb and
 * the black LCD timecode plate. */
${B} {
  --seek-fill: ${fill(i.fill)};
  --knob-size: 15px;
  --knob-bg: ${fill(i.knob)};
  --knob-border: 0;
  --knob-shadow: none;
  --vol-thumb-w: 7px;
  --vol-thumb-h: 17px;
  --vol-thumb-bg: ${fill(i.volThumb)};
  --vol-thumb-border: 0;
  --vol-thumb-radius: 0;
}
${B} .tt-era-progress-container:hover .tt-era-scrubber { background-image: ${i.knobOver.uri}; }
${btns} { background: ${fill(i.face)}; }
${B} .tt-era-left-controls .tt-era-btn:hover,
${B} .tt-era-right-controls .tt-era-btn:hover { background-image: ${i.faceOver.uri}; }
${B} .tt-era-time { background: ${fill(i.lcd)}; border: 0; }
${glyph(B, playSel('.tt-era-btn-play', 'paused'), i.play, 11, 12)}
${glyph(B, playSel('.tt-era-btn-play', 'playing'), i.pause, 12, 10)}
${glyph(B, '.tt-era-btn-rewind .tt-ico', i.rewind, 10, 11)}
${glyph(B, '.tt-era-btn-mute .tt-when-unmuted .tt-ico', i.speaker, 9, 11)}
`;
}

function css2010(i) {
  const B = barSel('v2010');
  return `
/* 2010–2011 — watch_as3.swf (August 2010): every piece is the player's own
 * artwork — control-bar gradient, button faces (up / over / down), play /
 * pause, speaker, mute, CC, larger-player and fullscreen icons, the ribbed
 * seek handle and the red volume slider. */
${B} {
  --bar-bg: ${fill(i.bg)};
  --knob-size: 16px;
  --knob-bg: ${fill(i.knob)};
  --knob-border: 0;
  --knob-shadow: none;
  --vol-track: ${i.volFill.uri} 0 50% / var(--tt-vol, 100%) 4px no-repeat, ${i.volTrack.uri} 0 50% / 100% 4px no-repeat;
  --vol-thumb-w: 7px;
  --vol-thumb-h: 17px;
  --vol-thumb-bg: ${fill(i.volThumb)};
  --vol-thumb-border: 0;
  --vol-thumb-radius: 0;
}
${B} .tt-era-btn { background: ${fill(i.btnUp)}; }
${B} .tt-era-btn:hover { background-image: ${i.btnOver.uri}; }
${B} .tt-era-btn:active { background-image: ${i.btnDown.uri}; }
${glyph(B, playSel('.tt-era-btn-play', 'paused'), i.play)}
${glyph(B, playSel('.tt-era-btn-play', 'playing'), i.pause)}
${glyph(B, '.tt-era-btn-mute .tt-when-unmuted .tt-ico', i.volume)}
${glyph(B, '.tt-era-btn-mute .tt-when-muted .tt-ico', i.muted)}
${B} .tt-era-btn-mute:hover .tt-when-muted .tt-ico { background-image: ${i.mutedOver.uri}; }
${B} .tt-era-btn-mute { min-width: 34px; }
${B} [data-tt-player-control="cc"] .tt-btn-label { display: none; }
${B} [data-tt-player-control="cc"] { background: ${i.cc.uri} center / ${i.cc.width}px ${i.cc.height}px no-repeat, ${fill(i.btnUp)}; }
${B} [data-tt-player-control="cc"]:hover { background: ${i.ccOver.uri} center / ${i.cc.width}px ${i.cc.height}px no-repeat, ${fill(i.btnOver)}; }
${glyph(B, '.tt-era-btn-wide .tt-ico', i.wide)}
${glyph(B, '.tt-era-btn-full .tt-ico', i.full)}
`;
}

function cssSpriteButtons(B, icons, map) {
  return map.map(([sel, key, stateSel, stateKey]) => {
    const ic = icons[key];
    let out = `${B} ${sel} { width: ${ic.w + 12}px; background: ${ic.uri} center / ${ic.w}px ${ic.h}px no-repeat; }
${B} ${sel}:hover { background-image: ${icons[`${key}Hover`].uri}; }
${B} ${sel} > span, ${B} ${sel} .tt-ico, ${B} ${sel} .tt-btn-label { display: none !important; }`;
    if (stateSel) {
      out += `\n${B} ${sel}${stateSel} { background-image: ${icons[stateKey].uri}; }
${B} ${sel}${stateSel}:hover { background-image: ${icons[`${stateKey}Hover`].uri}; }`;
    }
    return out;
  }).join('\n');
}

function css2012(i) {
  const B = barSel('v2012');
  return `
/* 2011–2012 — HTML5 player, August 2012 (www-player-vflvkNE3d.css): icons
 * cropped from the dark-theme sprite player-dark-vflCDBE54.png, scrubber
 * from player-common-vflXVjbFd.png. */
${B} {
  --knob-size: ${i.scrubber.w}px;
  --knob-bg: ${fill(i.scrubber)};
  --knob-border: 0;
  --knob-shadow: none;
}
${B} .tt-era-btn { min-width: 0; padding: 0; }
${cssSpriteButtons(B, i, [
    ['.tt-era-btn-play', 'play', '[data-state="playing"]', 'pause'],
    ['.tt-era-btn-mute', 'volume', '[data-state="muted"]', 'muted'],
    ['[data-tt-player-control="cc"]', 'cc'],
    ['.tt-era-btn-wide', 'wide'],
    ['.tt-era-btn-full', 'fullscreen'],
  ])}
${B} .tt-era-btn-text[data-tt-player-control="quality"] { padding: 0 8px; }
`;
}

function css2016(i) {
  const B = barSel('v2016');
  return `
/* 2015+ — HTML5 player, August 2016: the inline SVG icons base.js drew
 * (play, pause, next, volume, mute, CC, settings, theater, fullscreen). */
${glyph(B, playSel('.tt-era-btn-play', 'paused'), i.play, 30, 30)}
${glyph(B, playSel('.tt-era-btn-play', 'playing'), i.pause, 30, 30)}
${glyph(B, '[data-tt-player-control="next"] .tt-ico', i.next, 30, 30)}
${glyph(B, '.tt-era-btn-mute .tt-when-unmuted .tt-ico', i.volume, 30, 30)}
${glyph(B, '.tt-era-btn-mute .tt-when-muted .tt-ico', i.muted, 30, 30)}
${glyph(B, '.tt-era-btn-gear .tt-ico', i.settings, 28, 28)}
${glyph(B, '.tt-era-btn-wide .tt-ico', i.wide, 28, 28)}
${glyph(B, '.tt-era-btn-full .tt-ico', i.fullscreen, 28, 28)}
${B} [data-tt-player-control="cc"] .tt-btn-label { display: none; }
${B} [data-tt-player-control="cc"] { background: ${i.cc.uri} center / 28px 28px no-repeat; }
`;
}

function css2009({ icons }) {
  const B = '.tt-era-player-bar[data-tt-bar="v2009"]';
  return `
/* 2009 — watch-vfl111613.swf. Colours from the player's own drawing code:
 * VideoControls / BaseVideoControl gradient #eeeeee → #ffffff, 25px controls;
 * PlayPauseButton / VolumeControl / FullscreenButton icon gradients
 * #919191 → #333333, hover #ff3333 → #ba1010; SeekBar track #eeeeee /
 * #cecece, loaded #aeaeae, played #ff3333 → #c81717, handle #424242 / #808080
 * ring. HQ and CC are the stored SWF artwork. */
${B} {
  /* Depth matched to the 2008–2010 reference row: a top-lit gloss from
   * #fcfcfc down to #cecece between #9d9d9d / #ababab edges, a recessed
   * groove (#b4b4b4 → #d0d0d0), and a raised metal-ring handle. */
  --bar-bg: linear-gradient(#fcfcfc, #f1f1f1 25%, #e6e6e6 50%, #d9d9d9 75%, #cecece);
  --bar-border: #9d9d9d;
  --bar-fg: #3a3a3a;
  --seek-h: 10px;
  --seek-track: linear-gradient(#b4b4b4, #c2c2c2 45%, #d0d0d0);
  --seek-buffer: linear-gradient(#a4a4a4, #b4b4b4 45%, #c2c2c2);
  --seek-fill: linear-gradient(#e65a45, #d24533 45%, #bd3426);
  --knob-size: 18px;
  --knob-bg: radial-gradient(circle, #3d3d3d 0 3.6px, #5a5a5a 4.2px, #a5a5a5 4.8px, #d5d5d5 6.2px, #c3c3c3 7.2px, #8a8a8a 8.2px, #686868 9px);
  --knob-border: 0;
  --knob-shadow: 0 1px 2px rgba(0, 0, 0, .35);
  --vol-track: #797979;
  --vol-thumb-bg: linear-gradient(#ffffff, #bcbcbc);
  --vol-thumb-border: 1px solid #b1b1b1;
  border-top: 1px solid #9d9d9d;
  border-bottom: 1px solid #ababab;
  box-shadow: inset 0 1px 0 #ffffff;
}
${B} .tt-era-progress { box-shadow: inset 0 1px 1px rgba(0, 0, 0, .22), 0 1px 0 rgba(255, 255, 255, .7); outline: 0; }
${B} .tt-era-btn { color: #3a3a3a; }
${B} .tt-era-btn .tt-ico { filter: drop-shadow(0 1px 0 #ffffff); }
${B} .tt-era-btn:hover { color: #ba1010; }
${B} .tt-era-time { color: #424242; }
/* The big play / pause glyph is shaded top-to-bottom (#676767 → #232323),
 * as the player's drawing code painted it; the shape is the bar's own icon
 * used as a mask. */
${B} .tt-era-btn-play { background: linear-gradient(#f3f3f3, #e5e5e5 50%, #d6d6d6); }
${B} .tt-era-btn-play .tt-ico { width: 20px; height: 20px; filter: drop-shadow(0 1px 0 rgba(255, 255, 255, .9)); }
${B} .tt-era-btn-play .tt-ico > * { visibility: hidden; }
${B} .tt-era-btn-play .tt-when-paused .tt-ico,
${B} .tt-era-btn-play .tt-when-playing .tt-ico { background: linear-gradient(#676767, #3a3a3a 55%, #232323); }
${B} .tt-era-btn-play:hover .tt-ico { background: linear-gradient(#ff3333, #ba1010); }
${B} .tt-era-btn-play .tt-when-paused .tt-ico { -webkit-mask: ${maskUri('<path d="M3 1.5v13l11-6.5z"/>')} center / contain no-repeat; mask: ${maskUri('<path d="M3 1.5v13l11-6.5z"/>')} center / contain no-repeat; }
${B} .tt-era-btn-play .tt-when-playing .tt-ico { -webkit-mask: ${maskUri('<rect x="3" y="2" width="3.6" height="12"/><rect x="9.4" y="2" width="3.6" height="12"/>')} center / contain no-repeat; mask: ${maskUri('<rect x="3" y="2" width="3.6" height="12"/><rect x="9.4" y="2" width="3.6" height="12"/>')} center / contain no-repeat; }
${B} .tt-era-btn[data-tt-player-control="quality"],
${B} .tt-era-btn[data-tt-player-control="cc"] {
  width: 32px;
  padding: 0;
  background-repeat: no-repeat;
  background-position: center;
}
${B} .tt-era-btn[data-tt-player-control="quality"] .tt-btn-label,
${B} .tt-era-btn[data-tt-player-control="cc"] .tt-btn-label { display: none; }
${B} .tt-era-btn[data-tt-player-control="quality"] { background-image: ${icons.hq.uri}; background-size: ${icons.hq.width}px ${icons.hq.height}px; }
${B} .tt-era-btn[data-tt-player-control="quality"]:hover,
${B} .tt-era-btn[data-tt-player-control="quality"][aria-pressed="true"] { background-image: ${icons.hqOn.uri}; }
${B} .tt-era-btn[data-tt-player-control="cc"] { background-image: ${icons.cc.uri}; background-size: ${icons.cc.width}px ${icons.cc.height}px; }
${B} .tt-era-btn[data-tt-player-control="cc"]:hover,
${B} .tt-era-btn[data-tt-player-control="cc"][aria-pressed="true"] { background-image: ${icons.ccOver.uri}; }
`;
}

function css2014(icons) {
  const B = '.tt-era-player-bar[data-tt-bar="v2013"]';
  const icon = (sel, key, hoverSel = sel) => `${B} ${sel} { width: ${icons[key].w}px; background-image: ${icons[key].uri}; }
${B} ${hoverSel}:hover { background-image: ${icons[`${key}Hover`].uri}; }`;
  return `
/* 2013–2015 — HTML5 player, June 2014 (www-player-vflMXP1KQ.css,
 * player-common-vflpohSq7.png). Icons are crops of the original sprite;
 * colours and sizes are the archived CSS values: #1b1b1b 27px chrome,
 * #cc181e play progress, #777 loaded, 16px #aeaeae/#eaeaea scrubber,
 * 11px #999 time with #fff current, 55px #b91f1f / #757575 volume. */
${B} {
  --bar-bg: #1b1b1b;
  --bar-border: #1b1b1b;
  --bar-fg: #999999;
  --bar-font-size: 11px;
  --seek-h: 8px;
  --seek-track: #3d3d3d;
  --seek-buffer: #777777;
  --seek-fill: #cc181e;
  --knob-size: 16px;
  --knob-bg: #aeaeae;
  --knob-border: 5px solid #eaeaea;
  --knob-shadow: none;
  --vol-w: 55px;
  --vol-track: linear-gradient(to right, #b91f1f var(--tt-vol, 100%), #757575 0);
  --vol-track-h: 4px;
  --vol-thumb-w: 5px;
  --vol-thumb-h: 14px;
  --vol-thumb-bg: #dddddd;
  --vol-thumb-border: 0;
  --vol-thumb-radius: 0;
}
${B} > .tt-era-progress-container { flex-basis: 7px; height: 7px; background: #1b1b1b; }
${B} .tt-era-progress-container:hover .tt-era-scrubber { background: #cc181e; }
${B} > .tt-era-controls-row { padding: 0; gap: 0; height: 27px; }
${B} .tt-era-left-controls,
${B} .tt-era-right-controls { gap: 0; }
${B} .tt-era-btn {
  height: 27px;
  min-width: 0;
  padding: 0;
  background-repeat: no-repeat;
  background-position: 0 0;
}
${B} .tt-era-btn > span,
${B} .tt-era-btn .tt-ico,
${B} .tt-era-btn .tt-btn-label { display: none !important; }
${B} .tt-bar-logo { display: none; }
${B} .tt-era-time { font-size: 11px; line-height: 27px; height: 27px; margin-left: 6px; color: #999999; }
${B} .tt-time-cur { color: #ffffff; }
${B} .tt-era-volume-slider { height: 27px; margin: 0 6px 0 1px; }
${icon('.tt-era-btn-play', 'play')}
${B} .tt-era-btn-play[data-state="playing"] { background-image: ${icons.pause.uri}; }
${B} .tt-era-btn-play[data-state="playing"]:hover { background-image: ${icons.pauseHover.uri}; }
${icon('.tt-era-btn-mute', 'volume')}
${B} .tt-era-btn-mute[data-state="muted"] { background-image: ${icons.muted.uri}; }
${B} .tt-era-btn-mute[data-state="muted"]:hover { background-image: ${icons.mutedHover.uri}; }
${icon('[data-tt-player-control="cc"]', 'cc')}
${icon('.tt-era-btn-gear', 'settings')}
${icon('.tt-era-btn-wide', 'wide')}
${icon('.tt-era-btn-full', 'fullscreen')}
`;
}

/* ------------------------------------------------------------------ main */
const a2005 = await extract2005();
const a2006 = await extract2006();
const a2007 = await extract2007();
const a2009 = await extract2009();
const a2010 = await extract2010();
const a2012 = await extract2012();
const a2014 = await extract2014();
const a2016 = await extract2016();
const provenance = {
  generatedBy: 'scripts/extract_player_assets.mjs',
  sources: await Promise.all(Object.entries(SOURCES).map(async ([key, s]) => ({
    key, url: s.url, wayback: `https://web.archive.org/web/${s.ts}id_/${s.url}`,
    sha256: sha256(await fetchCached(key)),
  }))),
  colors2009: a2009.colors,
};
await fs.writeFile(path.join(OUT, 'provenance.json'), JSON.stringify(provenance, null, 2));

const BEGIN = '/* TT_REAL_ASSETS_BEGIN — generated by scripts/extract_player_assets.mjs; do not edit by hand. */';
const END = '/* TT_REAL_ASSETS_END */';
const block = `${BEGIN}${css2005(a2005)}${css2006(a2006)}${css2007(a2007)}${css2009(a2009)}${css2010(a2010)}` +
  `${css2012(a2012)}${css2014(a2014)}${css2016(a2016)}${END}`;
let skin = await fs.readFile(SKIN, 'utf8');
const start = skin.indexOf('/* TT_REAL_ASSETS_BEGIN');
const end = skin.indexOf(END);
skin = start >= 0 && end > start
  ? skin.slice(0, start) + block + skin.slice(end + END.length)
  : `${skin.replace(/\s*$/, '')}\n\n${block}\n`;
await fs.writeFile(SKIN, skin);
const count = (o) => Object.keys(o).length;
console.log(`2005: ${count(a2005)} · 2006: ${count(a2006)} · 2007: ${count(a2007)} · 2009: ${count(a2009.icons)} · ` +
  `2010: ${count(a2010)} SWF symbols; 2012: ${count(a2012)} · 2014: ${count(a2014)} sprite crops; 2016: ${count(a2016)} SVG icons`);
console.log('wrote assets/player_real/ and the TT_REAL_ASSETS block in eras/player_skins.css');
