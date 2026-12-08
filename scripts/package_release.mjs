#!/usr/bin/env node
/**
 * Package the extension for release as two zips in dist/:
 *
 *   Timetravel-chrome-<version>.zip   the manifest as-is (MV3 service worker)
 *   Timetravel-firefox-<version>.zip  the same files with a Firefox manifest:
 *     - background.scripts (Firefox MV3 has no background service worker); the
 *       libraries background.js pulls in with importScripts() are listed first
 *       and a one-line shim makes importScripts() a no-op there
 *     - browser_specific_settings.gecko (add-on id, Firefox 128+ for the
 *       "world": "MAIN" content script)
 *
 * Only runtime files are packed (manifest, the directories it references,
 * site_presets.json). Zip entries use forward slashes, as Firefox requires.
 * Dependency-free: a small stored/deflate zip writer lives below.
 *
 * Usage: node scripts/package_release.mjs
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DIST = path.join(ROOT, 'dist');
// Permanent add-on ID: AMO ties signed versions (and updates) to it, so never change it.
const GECKO_ID = '{bfe0414f-cdda-4502-80ac-4782a8e0f5e4}';
const FIREFOX_MIN = '128.0';

const manifest = JSON.parse(await fs.readFile(path.join(ROOT, 'manifest.json'), 'utf8'));
const version = manifest.version;

/* Runtime roots: everything the manifest, popup and content scripts load. */
const ROOTS = ['assets', 'background', 'content', 'eras', 'popup', 'sites', 'src', 'archive_lab',
  'tests/fixtures/wayback_raw_samples', 'site_presets.json'];

async function walk(relative) {
  const full = path.join(ROOT, relative);
  let stat;
  try { stat = await fs.stat(full); } catch { return []; }
  if (stat.isFile()) return [relative];
  const out = [];
  for (const entry of await fs.readdir(full, { withFileTypes: true })) {
    if (entry.name.startsWith('.') || entry.name === 'Thumbs.db') continue;
    out.push(...await walk(path.join(relative, entry.name)));
  }
  return out;
}

const files = (await Promise.all(ROOTS.map(walk))).flat().map((f) => f.split(path.sep).join('/')).sort();

/* ------------------------------------------------------------- zip writer */
const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
const crc32 = (buf) => {
  let c = 0xffffffff;
  for (const b of buf) c = CRC_TABLE[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};
const DOS_TIME = 0; // 00:00:00
const DOS_DATE = ((2026 - 1980) << 9) | (1 << 5) | 1; // fixed date â†’ reproducible zips

function zip(entries) {
  const locals = []; const centrals = []; let offset = 0;
  for (const { name, data } of entries) {
    const nameBuf = Buffer.from(name, 'utf8');
    const deflated = zlib.deflateRawSync(data, { level: 9 });
    const useDeflate = deflated.length < data.length;
    const body = useDeflate ? deflated : data;
    const crc = crc32(data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(20, 4); local.writeUInt16LE(0x0800, 6);
    local.writeUInt16LE(useDeflate ? 8 : 0, 8); local.writeUInt16LE(DOS_TIME, 10); local.writeUInt16LE(DOS_DATE, 12);
    local.writeUInt32LE(crc, 14); local.writeUInt32LE(body.length, 18); local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(nameBuf.length, 26); local.writeUInt16LE(0, 28);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0); central.writeUInt16LE(20, 4); central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0x0800, 8); central.writeUInt16LE(useDeflate ? 8 : 0, 10);
    central.writeUInt16LE(DOS_TIME, 12); central.writeUInt16LE(DOS_DATE, 14); central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(body.length, 20); central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(nameBuf.length, 28); central.writeUInt32LE(offset, 42);
    locals.push(local, nameBuf, body);
    centrals.push(central, nameBuf);
    offset += local.length + nameBuf.length + body.length;
  }
  const centralBuf = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(entries.length, 8); end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(centralBuf.length, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, centralBuf, end]);
}

/* ------------------------------------------------------------- manifests */
function firefoxManifest(base, backgroundLibs) {
  const m = structuredClone(base);
  m.background = { scripts: ['background/firefox_shim.js', ...backgroundLibs, base.background.service_worker] };
  m.browser_specific_settings = {
    gecko: {
      id: GECKO_ID,
      strict_min_version: FIREFOX_MIN,
      // Nothing is collected or sent to the developer (AMO consent declaration).
      data_collection_permissions: { required: ['none'] },
    },
  };
  return m;
}

// The libraries background.js imports, resolved to package paths.
const backgroundSource = await fs.readFile(path.join(ROOT, manifest.background.service_worker), 'utf8');
const importBlock = backgroundSource.match(/importScripts\(([\s\S]*?)\);/);
const backgroundLibs = importBlock
  ? [...importBlock[1].matchAll(/['"]([^'"]+)['"]/g)].map((m) => path.posix.normalize(path.posix.join('background', m[1])))
  : [];
for (const lib of backgroundLibs) {
  if (!files.includes(lib)) throw new Error(`background import ${lib} is not in the package`);
}

const FIREFOX_SHIM = `/* Firefox runs background.js as an event page: the libraries it imports are
 * listed before it in manifest background.scripts, so importScripts() has
 * nothing left to do. */
if (typeof self.importScripts !== 'function') self.importScripts = () => {};
`;

const contents = await Promise.all(files.map(async (name) => ({ name, data: await fs.readFile(path.join(ROOT, name)) })));
const json = (value) => Buffer.from(`${JSON.stringify(value, null, 2)}\n`);

await fs.mkdir(DIST, { recursive: true });
const outputs = {
  chrome: [{ name: 'manifest.json', data: json(manifest) }, ...contents],
  firefox: [
    { name: 'manifest.json', data: json(firefoxManifest(manifest, backgroundLibs)) },
    { name: 'background/firefox_shim.js', data: Buffer.from(FIREFOX_SHIM) },
    ...contents,
  ],
};
for (const [target, entries] of Object.entries(outputs)) {
  const file = path.join(DIST, `Timetravel-${target}-${version}.zip`);
  const buf = zip(entries);
  await fs.writeFile(file, buf);
  console.log(`${path.relative(ROOT, file)}  ${entries.length} files  ${(buf.length / 1048576).toFixed(1)} MB`);
}
