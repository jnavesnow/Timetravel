#!/usr/bin/env node
/** Supervisor: Builder -> static gates -> Inspector, repeating until the audit
 * report ends with STATUS: ALL_PASS (or the iteration cap is reached). Each
 * iteration is appended to the report's iteration log while STATUS stays last.
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const REPORT = path.join(ROOT, 'TIMETRAVEL_AUDIT_REPORT.md');
const MAX_ITERATIONS = Number(process.env.TT_SUPERVISE_MAX || 3);
const NODE = process.execPath;

function run(label, file) {
  console.log(`\n=== ${label}: node ${path.relative(ROOT, file)} ===`);
  const result = spawnSync(NODE, [file], { cwd: ROOT, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 });
  const output = `${result.stdout || ''}${result.stderr || ''}`;
  // Show the tail so progress stays readable without flooding the console.
  const tail = output.split(/\r?\n/).filter(Boolean).slice(-14).join('\n');
  console.log(tail);
  return { ok: result.status === 0, code: result.status, output };
}

function iterationLogBlock(iterations) {
  const lines = [
    '## Supervisor iteration log',
    '',
    '| Iteration | Builder | Static gates | Inspector | Outcome |',
    '| ---: | --- | --- | --- | --- |',
  ];
  for (const iteration of iterations) {
    lines.push(`| ${iteration.index} | ${iteration.builder ? 'PASS' : 'FAIL'} | ` +
      `${iteration.gates ? 'PASS' : 'FAIL'} | ${iteration.inspector ? 'PASS' : 'FAIL'} | ` +
      `${iteration.ok ? 'PASS' : 'FAIL'} |`);
  }
  lines.push('');
  return `${lines.join('\n')}\n`;
}

/** Insert or replace the iteration log before the trailing STATUS line so the
 * report always ends with exactly `STATUS: <value>`. */
async function writeReportWithLog(iterations, status) {
  let text = await fs.readFile(REPORT, 'utf8');
  text = text.replace(/## Supervisor iteration log[\s\S]*?(?=\nSTATUS:|\s*$)/, '');
  text = text.replace(/\n*STATUS: (?:ALL_PASS|FAIL)\s*$/, '\n');
  text = text.replace(/\s+$/, '\n');
  text += `\n${iterationLogBlock(iterations)}`;
  text += `STATUS: ${status}\n`;
  await fs.writeFile(REPORT, text, 'utf8');
}

async function main() {
  const iterations = [];
  let status = 'FAIL';
  for (let index = 1; index <= MAX_ITERATIONS; index += 1) {
    const builder = run(`Builder (iteration ${index})`, path.join(ROOT, 'scripts/converge_youtube_assets.mjs'));
    const staticGate = run(`verify.mjs (iteration ${index})`, path.join(ROOT, 'scripts/verify.mjs'));
    const parityGate = run(`verify_against_master.mjs (iteration ${index})`, path.join(ROOT, 'tests/verify_against_master.mjs'));
    const inspector = run(`Inspector (iteration ${index})`, path.join(ROOT, 'scripts/inspect_youtube_converge.mjs'));

    const report = await fs.readFile(REPORT, 'utf8').catch(() => '');
    status = /\bSTATUS:\s*ALL_PASS\s*$/m.test(report) ? 'ALL_PASS' : 'FAIL';
    const gatesOk = staticGate.ok && parityGate.ok;
    const iteration = {
      index, builder: builder.ok, gates: gatesOk, inspector: inspector.ok && status === 'ALL_PASS',
      ok: builder.ok && gatesOk && inspector.ok && status === 'ALL_PASS',
    };
    iterations.push(iteration);
    await writeReportWithLog(iterations, iteration.ok ? 'ALL_PASS' : 'FAIL');
    console.log(`\nSupervisor iteration ${index}: ${iteration.ok ? 'ALL_PASS' : 'FAIL'} ` +
      `(builder=${iteration.builder} gates=${iteration.gates} inspector=${iteration.inspector})`);
    if (iteration.ok) break;
    if (index < MAX_ITERATIONS) console.log('Supervisor: convergence incomplete; starting next iteration.');
  }

  const final = iterations[iterations.length - 1];
  if (!final?.ok) {
    // Guarantee the report ends in FAIL if the cap was reached without a pass.
    await writeReportWithLog(iterations, 'FAIL');
  }
  console.log(`\nSUPERVISOR ${final?.ok ? 'ALL_PASS' : 'FAIL'} after ${iterations.length} iteration(s) — ${REPORT}`);
  process.exitCode = final?.ok ? 0 : 1;
}

main().catch((error) => { console.error(error); process.exitCode = 1; });
