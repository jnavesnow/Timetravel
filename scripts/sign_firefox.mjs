#!/usr/bin/env node
/**
 * Get Mozilla to sign the Firefox build for self-distribution ("unlisted"):
 * free, not listed or searchable on addons.mozilla.org, and the resulting
 * .xpi installs permanently in normal Firefox with one click.
 *
 * One-time setup: sign in at https://addons.mozilla.org/developers/ and create
 * an API key at https://addons.mozilla.org/developers/addon/api/key/
 *
 * Usage (PowerShell):
 *   $env:WEB_EXT_API_KEY = "user:..."; $env:WEB_EXT_API_SECRET = "..."
 *   node scripts/package_release.mjs
 *   node scripts/sign_firefox.mjs
 *
 * Output: dist/Timetravel-<version>.xpi (signed). Each signed version number
 * can only be used once: bump "version" in manifest.json before re-signing.
 */
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DIST = path.join(ROOT, 'dist');
const { version } = JSON.parse(await fs.readFile(path.join(ROOT, 'manifest.json'), 'utf8'));
const zipFile = path.join(DIST, `Timetravel-firefox-${version}.zip`);

if (!process.env.WEB_EXT_API_KEY || !process.env.WEB_EXT_API_SECRET) {
  console.error('Set WEB_EXT_API_KEY and WEB_EXT_API_SECRET (see the header of this script).');
  process.exit(1);
}

/* Unpack the release zip (written by package_release.mjs) to a temp folder. */
const buf = await fs.readFile(zipFile).catch(() => {
  console.error(`${path.relative(ROOT, zipFile)} not found: run node scripts/package_release.mjs first.`);
  process.exit(1);
});
const src = await fs.mkdtemp(path.join(os.tmpdir(), 'timetravel-ff-'));
const eocd = buf.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
let p = buf.readUInt32LE(eocd + 16);
for (let i = 0, n = buf.readUInt16LE(eocd + 10); i < n; i += 1) {
  const method = buf.readUInt16LE(p + 10); const size = buf.readUInt32LE(p + 20);
  const nameLen = buf.readUInt16LE(p + 28);
  const off = buf.readUInt32LE(p + 42);
  const name = buf.toString('utf8', p + 46, p + 46 + nameLen);
  p += 46 + nameLen + buf.readUInt16LE(p + 30) + buf.readUInt16LE(p + 32);
  const start = off + 30 + buf.readUInt16LE(off + 26) + buf.readUInt16LE(off + 28);
  const raw = buf.subarray(start, start + size);
  const dest = path.join(src, ...name.split('/'));
  await fs.mkdir(path.dirname(dest), { recursive: true });
  await fs.writeFile(dest, method === 8 ? zlib.inflateRawSync(raw) : raw);
}

/* Sign with Mozilla's web-ext tool (reads the key/secret from the environment). */
const before = new Set(await fs.readdir(DIST));
// One command string (paths quoted): Windows needs a shell to run npx.cmd.
const result = spawnSync(`npx --yes web-ext@8 sign --channel=unlisted --source-dir="${src}" --artifacts-dir="${DIST}"`,
  { stdio: 'inherit', shell: true });
await fs.rm(src, { recursive: true, force: true });
if (result.status !== 0) process.exit(result.status ?? 1);

const signed = (await fs.readdir(DIST)).find((f) => f.endsWith('.xpi') && !before.has(f));
if (signed) {
  const target = `Timetravel-${version}.xpi`;
  await fs.rename(path.join(DIST, signed), path.join(DIST, target));
  console.log(`Signed: dist/${target}`);
}
