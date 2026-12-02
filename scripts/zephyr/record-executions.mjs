#!/usr/bin/env node
// Records an execution directly (Zephyr's /testexecutions API) for the cases that still need a run after the
// JUnit upload. A JUnit upload cannot reach a case whose name ends in a "(...)" note when an older case with
// the same name minus that note exists: Zephyr files the result on the older one. This fills that gap.
//
// For every case that needs a run (never executed, Not Executed or Blocked) and has a local test result with
// the same name (comparing with and without the trailing note), it creates one execution with that result:
// Pass, or Fail if the test failed. Skipped tests and cases with no automated test (manual cases) are left
// alone: nothing is ever marked Pass without a passing test behind it. All executions go in one new test
// cycle. Dry run unless DRY_RUN=false.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  api,
  dryRun,
  lastExecutionByCase,
  loadCases,
  needsRun,
  norm,
  projectKey,
  requireEnv,
} from './lib.mjs';

requireEnv();
const dir = process.env.RESULTS_DIR || 'qa/zephyr/results';
const cycleName =
  process.env.CYCLE_NAME || `Local run with a database ${new Date().toISOString().slice(0, 10)}`;

const decode = (s) =>
  s
    .replaceAll('&lt;', '<')
    .replaceAll('&gt;', '>')
    .replaceAll('&quot;', '"')
    .replaceAll('&apos;', "'")
    .replaceAll('&amp;', '&');
const bareOf = (s) => s.replace(/\s*\([^()]*\)\s*$/, '');

/** Every result in the JUnit files, keyed by normalised "classname.name": 'Pass' | 'Fail' | 'skipped'. */
const results = new Map();
for (const f of readdirSync(dir).filter((x) => x.endsWith('.xml'))) {
  const xml = readFileSync(join(dir, f), 'utf8');
  for (const m of xml.matchAll(/<testcase\b[^>]*?(?:\/>|>[\s\S]*?<\/testcase>)/g)) {
    const tc = m[0];
    const cn = /classname="([^"]*)"/.exec(tc)?.[1] ?? '';
    const n = /\sname="([^"]*)"/.exec(tc)?.[1] ?? '';
    const key = norm(`${decode(cn)}.${decode(n)}`);
    results.set(
      key,
      /<(failure|error)\b/.test(tc) ? 'Fail' : /<skipped\b/.test(tc) ? 'skipped' : 'Pass',
    );
  }
}
console.log(`Results read: ${results.size}`);

const cases = await loadCases();
const last = await lastExecutionByCase();
const todo = [];
const left = [];
for (const c of cases) {
  if (!needsRun(last.byCase.get(c.id))) continue;
  const key = norm(c.name);
  const status =
    results.get(key) ??
    results.get(bareOf(key)) ??
    [...results.entries()].find(([k]) => bareOf(k) === key)?.[1];
  if (status === 'Pass' || status === 'Fail') todo.push({ c, status });
  else
    left.push({
      c,
      why: status === 'skipped' ? 'its test was skipped' : 'no automated test result',
    });
}
console.log(
  `Cases needing a run: ${todo.length + left.length}; to record: ${todo.length}; left alone: ${left.length}`,
);
for (const { c, why } of left) console.log(`  left: ${c.key} ${c.name} (${why})`);
for (const { c, status } of todo)
  console.log(`  ${dryRun ? 'would record' : 'recording'} ${status}: ${c.key} ${c.name}`);

if (dryRun || todo.length === 0) {
  console.log(dryRun ? 'DRY RUN: nothing recorded.' : 'Nothing to record.');
  process.exit(0);
}

const cycle = await api('/testcycles', {
  method: 'POST',
  body: JSON.stringify({
    projectKey,
    name: cycleName,
    description: 'Results from a local run against a real database.',
  }),
});
console.log(`Test cycle: ${cycle.key}`);
let failed = 0;
for (const { c, status } of todo) {
  try {
    await api('/testexecutions', {
      method: 'POST',
      body: JSON.stringify({
        projectKey,
        testCaseKey: c.key,
        testCycleKey: cycle.key,
        statusName: status,
      }),
    });
  } catch (e) {
    failed++;
    console.log(`  failed ${c.key}: ${e.message}`);
  }
}
console.log(`Recorded: ${todo.length - failed}; failed: ${failed}`);
process.exit(failed ? 1 : 0);
