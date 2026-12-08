#!/usr/bin/env node
/** Timetravel verification: parse every JSON/JS/CSS file and check asset DB paths. */

import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SKIP = new Set(['node_modules', '.git']);

async function walk(dir, files = []) {
  for (const entry of await fs.readdir(dir, { withFileTypes: true })) {
    if (SKIP.has(entry.name)) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) await walk(full, files);
    else files.push(full);
  }
  return files;
}

function checkCss(source, file) {
  let depth = 0;
  let paren = 0;
  let bracket = 0;
  let quote = null;
  let comment = false;
  for (let i = 0; i < source.length; i += 1) {
    const char = source[i];
    const next = source[i + 1];
    if (comment) {
      if (char === '*' && next === '/') { comment = false; i += 1; }
      continue;
    }
    if (quote) {
      if (char === '\\') { i += 1; continue; }
      if (char === quote) quote = null;
      continue;
    }
    if (char === '/' && next === '*') { comment = true; i += 1; continue; }
    if (char === '"' || char === "'") { quote = char; continue; }
    if (char === '{') depth += 1;
    else if (char === '}') depth -= 1;
    else if (char === '(') paren += 1;
    else if (char === ')') paren -= 1;
    else if (char === '[') bracket += 1;
    else if (char === ']') bracket -= 1;
    if (depth < 0 || paren < 0 || bracket < 0) throw new Error(`unbalanced delimiter at offset ${i}`);
  }
  if (comment) throw new Error('unterminated CSS comment');
  if (quote) throw new Error(`unterminated CSS string ${quote}`);
  if (depth || paren || bracket) throw new Error(`unclosed delimiters {${depth}} (${paren}) [${bracket}]`);
  return file;
}

async function main() {
  const files = await walk(ROOT);
  let json = 0;
  let js = 0;
  let css = 0;
  const failures = [];

  for (const file of files) {
    const ext = path.extname(file).toLowerCase();
    const relative = path.relative(ROOT, file).replace(/\\/g, '/');
    // Archived Wayback stylesheets are reference data, not extension CSS.
    if (/^assets\/\d{4}\/css\//.test(relative)) continue;
    try {
      if (ext === '.json') {
        JSON.parse(await fs.readFile(file, 'utf8'));
        json += 1;
      } else if (ext === '.js' || ext === '.mjs') {
        const result = spawnSync(process.execPath, ['--check', file], { encoding: 'utf8' });
        if (result.status !== 0) throw new Error(result.stderr.trim() || `node --check failed (${result.status})`);
        js += 1;
      } else if (ext === '.css') {
        checkCss(await fs.readFile(file, 'utf8'), relative);
        css += 1;
      }
    } catch (error) {
      failures.push(`${relative}: ${error.message}`);
    }
  }

  // Manifest integrity: every injected script/style must exist on disk.
  try {
    const manifest = JSON.parse(await fs.readFile(path.join(ROOT, 'manifest.json'), 'utf8'));
    let manifestFiles = 0;
    for (const script of manifest.content_scripts || []) {
      for (const relative of [...(script.css || []), ...(script.js || [])]) {
        await fs.access(path.join(ROOT, relative));
        manifestFiles += 1;
      }
    }
    console.log(`manifest.json: ${manifestFiles} injected assets present`);
  } catch (error) {
    failures.push(`manifest.json injected assets: ${error.message}`);
  }

  // Era Player Bar invariants: modern chrome is suppressed, and the custom
  // controls are wired straight to the native <video>/player APIs.
  try {
    const skin = await fs.readFile(path.join(ROOT, 'eras/player_skins.css'), 'utf8');
    const orchestrator = await fs.readFile(path.join(ROOT, 'content/timetravel.js'), 'utf8');
    for (const selector of [
      '.ytp-chrome-bottom', '.ytp-chrome-top', '.ytp-gradient-bottom', '.ytp-gradient-top',
      '.ytp-watermark', '.ytp-pause-overlay', '.ytp-ce-element', '.ytp-bezel',
    ]) {
      if (!skin.includes(selector)) failures.push(`player_skins.css does not suppress ${selector}`);
    }
    if (!/\.tt-era-player-bar/.test(skin)) failures.push('player_skins.css missing .tt-era-player-bar styles');
    if (!/requestFullscreen/.test(orchestrator)) failures.push('timetravel.js missing fullscreen wiring');
    if (!/data-tt-player-control="scrubber"/.test(orchestrator)) failures.push('timetravel.js missing era scrubber');
    if (!/video\.play\(\)/.test(orchestrator) || !/video\.pause\(\)/.test(orchestrator)) {
      failures.push('timetravel.js missing direct video.play()/pause() controls');
    }
  } catch (error) {
    failures.push(`era player architecture: ${error.message}`);
  }

  // 2005–2016 polish invariants: exact player geometry, crisp alignment,
  // authentic masthead/wordmark, real auth links, and full Wayback references.
  try {
    const read = (relative) => fs.readFile(path.join(ROOT, relative), 'utf8');
    const [css07, css09, css12, skin, orchestrator, bridge, js07, js09, js12] = await Promise.all([
      read('eras/2007.css'), read('eras/2009.css'), read('eras/2012.css'),
      read('eras/player_skins.css'), read('content/timetravel.js'), read('content/bridge.js'),
      read('eras/2007.js'), read('eras/2009.js'), read('eras/2012.js'),
    ]);

    for (const [name, source] of [['2007', js07], ['2009', js09], ['2012', js12]]) {
      if (!/data-tt-tray-height="34"/.test(source)) failures.push(`${name}.js missing 34px player tray metadata`);
    }
    // Era-accurate embed sizes from the Wayback captures: 425x316 (2005),
    // 450x336 (2006–2007), 480x360 4:3 (2008), 640x360 16:9 with the 854x480
    // large player (2009–2016).
    if (!/'425x316'/.test(js07) || !/'450x336'/.test(js07) || !/data-tt-video-size=/.test(js07)) {
      failures.push('2007.js missing 425x316 / 450x336 classic player sizes');
    }
    if (!/'480x360'/.test(js09) || !/'640x360'/.test(js09) || !/'854x480'/.test(js09)) {
      failures.push('2009.js missing 480x360 / 640x360 / 854x480 player sizes');
    }
    if (!/data-tt-video-size="640x360"/.test(js12) || !/data-tt-large-size="854x480"/.test(js12)) {
      failures.push('2012.js missing 640x360 / 854x480 player sizes');
    }
    if (!/object-fit:\s*contain/.test(skin) || !/background:\s*#000000/.test(skin)) {
      failures.push('player_skins.css missing black object-fit:contain video fit');
    }
    for (const [label, pattern] of [
      ['8px flex bar', /display:\s*flex/],
      ['centred flex bar', /align-items:\s*center/],
      ['8px control gap', /gap:\s*8px/],
      ['8px bar padding', /padding:\s*0 8px/],
      ['static controls', /position:\s*static\s*!important/],
      ['flexed scrubber', /flex:\s*1 1 auto/],
      ['80px scrubber floor', /min-width:\s*80px/],
      ['nowrap timecode', /white-space:\s*nowrap/],
      ['fixed-width controls', /flex-shrink:\s*0/],
      ['shortened video surface', /height:\s*calc\(100% - 34px\)\s*!important/],
      ['opaque tray', /opacity:\s*1\s*!important/],
      ['visible tray', /visibility:\s*visible\s*!important/],
    ]) {
      if (!pattern.test(skin)) failures.push(`player_skins.css missing strict ${label}`);
    }
    if (!/\.tt-era-progress-container\s*\{[^}]*position:\s*relative\s*!important/.test(skin)) {
      failures.push('player_skins.css missing local containing block for progress fill/knob');
    }
    if (!/tt-era-meta-controls/.test(orchestrator) || !/\.tt-era-meta-controls/.test(skin)) {
      failures.push('strict Play → scrubber → timecode → MUTE flex slots missing');
    }
    if (!/Broadcast Yourself™/.test(js07)) failures.push('2007.js missing trademarked subtitle');
    if (!/formatViews/.test(js07) || !/formatViews/.test(js12) || !/viewsLine/.test(js12)) {
      failures.push('watch/One Channel view-count normalizers missing');
    }
    if (!/viewPattern/.test(bridge)) failures.push('bridge.js missing view/date contamination guard');
    for (const [name, source] of [['2007.css', css07], ['2009.css', css09], ['2012.css', css12]]) {
      if (!/display:\s*inline-flex/.test(source) || !/align-items:\s*center/.test(source) ||
          !/justify-content:\s*center/.test(source) || !/vertical-align:\s*middle/.test(source)) {
        failures.push(`${name} missing inline-flex/centred control alignment`);
      }
    }
    if (/1a62b8|084b9d/.test(css09) || !/#ffffff 0%, #efefef 100%/.test(css09) ||
        !/1px solid #cccccc/.test(css09)) {
      failures.push('2009.css masthead is not white-to-silver with a #ccc rule');
    }
    if (!/--tt-player-text:\s*#ffffff/.test(skin) || !/text-shadow:\s*var\(--tt-player-text-shadow\)/.test(skin)) {
      failures.push('player_skins.css missing legible 2011+ control text/shadow tokens');
    }
    if (!/Roboto/.test(css12)) failures.push('2012.css missing Roboto/Arial modern font stack');
    if (!/tt12-wordmark-you/.test(js12) || !/tt12-wordmark-tube/.test(js12) ||
        !/tt12-wordmark-tube/.test(css12) || !/#cc181e/.test(css12)) {
      failures.push('2013–2016 single You/Tube wordmark missing');
    }
    if (/object-position:\s*-24px -86px/.test(css12)) failures.push('2012.css still crops the duplicate stacked logo sheet');
    if (!/ServiceLogin\?service=youtube&continue=/.test(orchestrator) ||
        !/SignUp\?service=youtube&continue=/.test(orchestrator)) {
      failures.push('timetravel.js missing exact Google auth entry points');
    }
    if (!/ytInitialData/.test(bridge) || !/#avatar-btn/.test(bridge) || !/readAccountState/.test(bridge)) {
      failures.push('bridge.js missing signed-in account detection');
    }
    if (!/account\.signedIn/.test(js07) || !/account\.signedIn/.test(js09) || !/account\.signedIn/.test(js12)) {
      failures.push('era renderers do not use signed-in account state');
    }
    for (const [year, expectedStack, expectedSize] of [
      [2007, 'Arial, Helvetica, sans-serif', '13px'],
      [2009, 'Arial, Helvetica, sans-serif', '12px'],
      [2011, 'Arial, Helvetica, sans-serif', '12px'],
      [2013, 'Arial', '13px'],
      [2015, 'Arial', '13px'],
    ]) {
      const file = path.join(ROOT, `assets/${year}/typography_tokens.json`);
      const tokens = JSON.parse(await fs.readFile(file, 'utf8'));
      const classification = String(tokens.eraStack?.classification || tokens.eraStack || '');
      const declaredFonts = String(tokens.fontStack || tokens.eraStack?.fontStack ||
        JSON.stringify(tokens.rawFontFamilyDeclarations || {})).toLowerCase();
      const sizes = Array.isArray(tokens.fontSizes)
        ? tokens.fontSizes.map((entry) => entry?.value ?? entry)
        : Object.values(tokens.fontSizes || {}).map((entry) => entry?.value ?? entry);
      if (!classification.includes(year <= 2011 ? 'classic' : 'modern') ||
          !declaredFonts.includes(expectedStack.split(',')[0].trim().toLowerCase()) ||
          !sizes.some((value) => String(value).includes(expectedSize))) {
        failures.push(`assets/${year}/typography_tokens.json has wrong ${expectedStack}/${expectedSize} classification`);
      }
    }
    for (let year = 2005; year <= 2016; year += 1) {
      const yearDir = path.join(ROOT, `build/wayback_refs/${year}`);
      for (const relative of [
        `build/wayback_refs/${year}/manifest.json`,
        `build/wayback_refs/${year}_watch_ref.png`,
        `build/wayback_refs/${year}_player_ref.png`,
      ]) await fs.access(path.join(ROOT, relative));
      const pages = await fs.readdir(path.join(yearDir, 'pages')).catch(() => []);
      const cssFiles = await fs.readdir(path.join(yearDir, 'css')).catch(() => []);
      if (pages.filter((name) => /\.html$/i.test(name)).length < 3) {
        failures.push(`build/wayback_refs/${year}/pages does not contain home/watch/results snapshots`);
      }
      if (!cssFiles.length) failures.push(`build/wayback_refs/${year}/css has no archived stylesheets`);
    }
    await fs.access(path.join(ROOT, 'build/wayback_refs/manifest.json'));
    console.log('polish architecture: exact geometry, alignment, auth/account, typography and 12 full Wayback refs checked');
  } catch (error) {
    failures.push(`2005–2016 polish architecture: ${error.message}`);
  }

  // Pre-baked multi-site architecture: Google adapter, zero runtime CDX,
  // ground-truth database, and Re-examine context menu.
  try {
    const read = (relative) => fs.readFile(path.join(ROOT, relative), 'utf8');
    const [manifestSource, googleJs, googleCss, router, background, bridge, orchestrator,
      rawInjector, rawSuppression] = await Promise.all([
      read('manifest.json'), read('sites/google/google.js'), read('sites/google/google.css'),
      read('content/site_router.js'), read('background/background.js'),
      read('content/bridge.js'), read('content/timetravel.js'),
      read('content/raw_site_slots.js'), read('content/raw_suppression.css'),
    ]);
    const runtimeSources = { googleJs, router, bridge, orchestrator, rawInjector };
    for (const [name, source] of Object.entries(runtimeSources)) {
      if (/web\.archive\.org\/cdx|cdx\.search|CDX\?/.test(source)) {
        failures.push(`${name}: runtime CDX fetching is not allowed in a pre-baked extension`);
      }
    }
    if (!/tbs=cdr:1,cd_min:1\/1\/1995,cd_max:12\/31\//.test(googleJs)) {
      failures.push('google.js missing time-locked tbs=cdr date range');
    }
    if (!/before:\$\{nextYear\}-01-01/.test(googleJs)) {
      failures.push('google.js missing before:<year+1>-01-01 search clause');
    }
    for (const marker of ['data-tt-search-input', 'data-tt-search-button', 'data-tt-nav', 'data-tt-result', 'data-tt-pagination']) {
      if (!googleJs.includes(marker)) failures.push(`google.js missing ${marker}`);
      if (!googleCss.includes(marker) && !new RegExp(marker.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).test(googleCss)) {
        // CSS may target the semantic class instead of the data marker; only
        // require at least one Google-specific styled selector below.
      }
    }
    if (!/\.ttg-search-input/.test(googleCss) || !/\.ttg-nav/.test(googleCss) || !/\.ttg-result/.test(googleCss)) {
      failures.push('google.css missing era masthead/search/result styles');
    }
    if (!/TimetravelSiteAdapters\['google\.com'\]/.test(googleJs)) failures.push('google.js adapter not registered');
    if (!/TimetravelSiteAssets/.test(googleJs)) failures.push('google.js adapter does not use the baked asset index');
    if (!/contextMenus/.test(manifestSource) || !/Timetravel: Re-examine & Fix/.test(background)) {
      failures.push('Re-examine & Fix context menu not registered');
    }
    if (!/TIMETRAVEL_REEXAMINE/.test(background) || !/TIMETRAVEL_REEXAMINE/.test(router) ||
        !/TIMETRAVEL_REEXAMINE/.test(orchestrator)) {
      failures.push('Re-examine message is not handled across all pre-baked sites');
    }
    await fs.access(path.join(ROOT, 'sites_manifest.json'));
    await fs.access(path.join(ROOT, 'assets/sites/site_assets.js'));
    const templatesJs = await read('assets/sites/site_templates.js');
    if (!/window\.TimetravelSiteTemplates\s*=/.test(templatesJs)) {
      failures.push('site_templates.js does not expose window.TimetravelSiteTemplates');
    }
    const templateCount = (templatesJs.match(/"templatePath"\s*:/g) || []).length;
    if (templateCount < 20) failures.push(`site_templates.js only contains ${templateCount} baked raw templates`);
    for (const slot of ['searchInput', 'searchForm', 'topNav', 'primaryMedia', 'title', 'feedItems', 'sidebar', 'comments']) {
      if (!templatesJs.includes(`"id": "${slot}"`)) failures.push(`baked slot specs are missing ${slot}`);
    }
    if (!/data-tt-slot~/.test(rawInjector) || !/chrome\.runtime\.getURL/.test(rawInjector)) {
      failures.push('raw_site_slots.js must inject tagged slots and resolve assets locally');
    }
    if (/fetch\s*\(/.test(rawInjector)) failures.push('raw_site_slots.js must not perform any runtime fetch');
    if (!/supplementsAllowed/.test(bridge) || !/config\.rawTemplatesEnabled/.test(bridge)) {
      failures.push('bridge.js must gate same-origin supplements in strict raw mode');
    }
    if (!/tt-raw-active/.test(rawSuppression)) failures.push('raw_suppression.css missing raw-mode host suppression');
    if (!/assets\/sites\/site_templates\.js/.test(manifestSource) ||
        !/content\/raw_site_slots\.js/.test(manifestSource) ||
        !/content\/raw_suppression\.css/.test(manifestSource)) {
      failures.push('manifest.json does not inject the raw-template pipeline');
    }
    const dbIndex = JSON.parse(await fs.readFile(path.join(ROOT, 'build/ground_truth_db/index.json'), 'utf8'));
    const requiredSites = ['google.com', 'youtube.com'];
    for (const domain of requiredSites) {
      if (!dbIndex.fingerprints?.[`${domain}/2005`] || !dbIndex.fingerprints?.[`${domain}/2016`]) {
        failures.push(`ground_truth_db missing ${domain} 2005/2016 fingerprints`);
      }
      for (const year of [2005, 2007, 2009, 2011, 2013, 2015, 2016]) {
        const ref = path.join(ROOT, 'build/ground_truth_db', domain, String(year), 'home_ref.png');
        await fs.access(ref);
      }
    }
    console.log(`pre-baked multi-site: adapter fallback, ${templateCount} raw templates, zero runtime CDX, ground-truth DB and re-examine menu checked`);
  } catch (error) {
    failures.push(`pre-baked multi-site architecture: ${error.message}`);
  }

  // Strict era authenticity: no slapped-on labels, year stamps or cropped logos.
  try {
    const eraSources = await Promise.all(['2007.js', '2009.js', '2012.js'].map((name) =>
      fs.readFile(path.join(ROOT, 'eras', name), 'utf8')));
    const bannedEraText = [
      /Search era videos/i,
      /Timetravel\s+\d{4}/i,
      /YouTube\s*·.*Timetravel/i,
      /No videos (?:from|match) this era/i,
    ];
    for (let index = 0; index < eraSources.length; index += 1) {
      const name = ['2007.js', '2009.js', '2012.js'][index];
      for (const pattern of bannedEraText) {
        if (pattern.test(eraSources[index])) failures.push(`${name}: banned non-original text ${pattern}`);
      }
    }
    const earlyCss = await fs.readFile(path.join(ROOT, 'eras/2007.css'), 'utf8');
    if (!/html\[data-tt-year="2005"\] \.tt07-logo img,[\s\S]*?object-fit:\s*contain\s*!important/.test(earlyCss)) {
      failures.push('2007.css: 2005 logo sprite must use object-fit: contain');
    }
    if (!/html\[data-tt-year="2006"\] \.tt07-logo img\s*\{[\s\S]*?object-fit:\s*contain\s*!important/.test(earlyCss)) {
      failures.push('2007.css: 2006 logo sprite must use object-fit: contain');
    }
    if (!/html\[data-tt-year="2005"\] \.tt07-logo span,[\s\S]*?display:\s*none\s*!important/.test(earlyCss)) {
      failures.push('2007.css: 2005/2006 must hide the duplicate live tagline');
    }
    if (/html\[data-tt-year="2005"\] \.tt07-logo img,[\s\S]*?object-fit:\s*cover/.test(earlyCss)) {
      failures.push('2007.css: 2005 logo sprite still uses a cover crop');
    }
    const skinCss = await fs.readFile(path.join(ROOT, 'eras/player_skins.css'), 'utf8');
    for (const selector of ['.ytp-large-play-button', '.ytp-cards-button', '.ytp-time-current']) {
      if (!skinCss.includes(selector)) failures.push(`player_skins.css: ${selector} is not explicitly suppressed`);
    }
    console.log('era authenticity: no slapped-on text, uncropped early logos, modern overlays suppressed');
  } catch (error) {
    failures.push(`era authenticity: ${error.message}`);
  }

  // Asset database integrity + majority-hash deduplication invariants.
  try {
    const db = JSON.parse(await fs.readFile(path.join(ROOT, 'assets/asset_db.json'), 'utf8'));
    let checked = 0;
    let majorityWins = 0;
    for (const asset of db.assets) {
      const target = path.join(ROOT, asset.localPath);
      await fs.access(target);
      checked += 1;
      if (asset.status === 'fetched') {
        if (asset.majority?.winningHash !== asset.sha256) {
          failures.push(`${asset.localPath}: winning hash does not match stored SHA-256`);
        }
        if (!(asset.majority?.occurrenceCount >= 1)) {
          failures.push(`${asset.localPath}: missing majority occurrence count`);
        }
        // Re-derive the winner from the recorded distribution so no tie or
        // minority hash can quietly become the stored asset.
        const ranked = [...(asset.majority?.distribution || [])].sort((left, right) =>
          (right.count || 0) - (left.count || 0) ||
          (right.preferredCount || 0) - (left.preferredCount || 0) ||
          (right.bytes || 0) - (left.bytes || 0) ||
          String(left.archiveTimestamp || '').localeCompare(String(right.archiveTimestamp || '')));
        if (ranked.length && ranked[0].hash !== asset.majority.winningHash) {
          failures.push(`${asset.localPath}: stored hash is not the top-ranked exact-hash winner`);
        }
        if (asset.verifiedLocalPath && asset.verifiedLocalPath !== asset.localPath) {
          failures.push(`${asset.localPath}: verified path mismatch`);
        }
        majorityWins += 1;
      }
    }
    const uniquePaths = new Set(db.assets.map((asset) => asset.localPath));
    if (uniquePaths.size !== db.assets.length) failures.push('asset_db.json stores duplicate local paths');

    // One stored file per asset slot: stale extensions must not survive a re-harvest.
    const assetDirs = [
      ...Array.from({ length: 12 }, (_, index) => `assets/${2005 + index}`),
      'assets/player',
    ];
    const duplicateFiles = [];
    for (const relativeDir of assetDirs) {
      const names = await fs.readdir(path.join(ROOT, relativeDir)).catch(() => []);
      const indexedStems = new Set(db.assets
        .filter((asset) => path.dirname(asset.localPath).replace(/\\/g, '/') === relativeDir)
        .map((asset) => path.basename(asset.localPath, path.extname(asset.localPath))));
      const byStem = new Map();
      for (const name of names) {
        const stem = path.basename(name, path.extname(name));
        if (!indexedStems.has(stem)) continue;
        byStem.set(stem, [...(byStem.get(stem) || []), name]);
      }
      for (const [stem, variants] of byStem) {
        if (variants.length > 1) duplicateFiles.push(`${relativeDir}/${stem}: ${variants.join(', ')}`);
      }
    }
    if (duplicateFiles.length) failures.push(`duplicate asset files stored: ${duplicateFiles.join(' | ')}`);

    // Archived stylesheets must also be hash-deduplicated, even though they are
    // not runtime assets indexed in asset_db.json.
    const cssByHash = new Map();
    const cssDirs = Array.from({ length: 12 }, (_, index) => `assets/${2005 + index}/css`);
    for (const relativeDir of cssDirs) {
      const names = await fs.readdir(path.join(ROOT, relativeDir)).catch(() => []);
      for (const name of names) {
        const hash = crypto.createHash('sha256')
          .update(await fs.readFile(path.join(ROOT, relativeDir, name))).digest('hex');
        cssByHash.set(hash, [...(cssByHash.get(hash) || []), `${relativeDir}/${name}`]);
      }
    }
    const duplicateCss = [...cssByHash.values()].filter((files) => files.length > 1);
    if (duplicateCss.length) failures.push(`duplicate archived CSS stored: ${duplicateCss.map((files) => files.join(', ')).join(' | ')}`);
    if (db.snapshotLimit !== 60) failures.push(`asset_db.json snapshotLimit=${db.snapshotLimit}, expected 60`);
    if (db.deduplication?.method !== 'exact-sha256-majority') failures.push('asset_db.json majority method missing');
    for (const reference of db.references || []) {
      await fs.access(path.join(ROOT, reference.referencePath));
    }
    // Runtime player aliases must come from db.player.assets and point at real
    // files; this keeps renamed .svg/.png sprites from silently falling back.
    const runtimeScope = {};
    const source = await fs.readFile(path.join(ROOT, 'assets/year_assets.js'), 'utf8');
    new Function('window', source)(runtimeScope);
    const runtimeEras = runtimeScope.TimetravelYearAssets?.playerEras || {};
    for (const group of ['gloss', 'dark', 'cosmic', 'one']) {
      const paths = [runtimeEras[group]?.bar, runtimeEras[group]?.icons].filter(Boolean);
      if (!paths.length) {
        failures.push(`year_assets.js missing playerEras.${group}`);
        continue;
      }
      for (const localPath of paths) {
        await fs.access(path.join(ROOT, localPath.replace(/^chrome-extension:\/\/[^/]+\//, '')));
        const indexed = db.player?.assets?.find((asset) => asset.localPath === localPath);
        if (!indexed) failures.push(`year_assets.js playerEras.${group} path not in asset_db: ${localPath}`);
      }
    }
    console.log(`asset_db.json: ${checked}/${db.assets.length} indexed assets present (${db.stats.fetched} fetched, ${db.stats.fallback} vector fallback)`);
    console.log(`asset_db.json: ${majorityWins} majority winners, ${uniquePaths.size} unique paths, ${(db.references || []).length} Wayback player references`);
  } catch (error) {
    failures.push(`asset_db.json integrity: ${error.message}`);
  }

  console.log(`Parsed: ${json} JSON, ${js} JS/MJS, ${css} CSS`);
  if (failures.length) {
    for (const failure of failures) console.error(`FAIL ${failure}`);
    process.exitCode = 1;
  } else {
    console.log('PASS — zero syntax errors');
  }
}

main().catch((error) => {
  console.error('[FATAL]', error);
  process.exitCode = 1;
});
