#!/usr/bin/env node
// Posts test results to Zephyr for the cases that are still pending: Draft, or that need a run (never executed,
// Not Executed or Blocked)
// (the real-database tests, which CI skips because it has no database). Reads JUnit files from
// RESULTS_DIR (default qa/zephyr/results), keeps only the test cases that match a pending Zephyr case, and
// uploads them with autoCreateTestCases=false, so it can only add executions to cases that already exist and
// never creates or duplicates one. Dry run unless DRY_RUN=false.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  api,
  baseUrl,
  dryRun,
  lastExecutionByCase,
  loadCases,
  needsRun,
  norm,
  projectKey,
  requireEnv,
  token,
} from './lib.mjs';

requireEnv();
const dir = process.env.RESULTS_DIR || 'qa/zephyr/results';
const draftName = process.env.FROM_STATUS || 'Draft';

const statuses = (
  await api(
    `/statuses?projectKey=${encodeURIComponent(projectKey)}&statusType=TEST_CASE&maxResults=100`,
  )
).values;
const statusName = (id) => statuses.find((s) => s.id === id)?.name || `#${id}`;
const cases = await loadCases();
const last = await lastExecutionByCase();
const pending = cases.filter(
  (c) => statusName(c.status?.id) === draftName || needsRun(last.byCase.get(c.id)),
);
const pendingNames = new Set(pending.map((c) => norm(c.name)));
console.log(`Pending cases (Draft or needs a run): ${pending.length}`);

const decode = (s) =>
  s
    .replaceAll('&lt;', '<')
    .replaceAll('&gt;', '>')
    .replaceAll('&quot;', '"')
    .replaceAll('&apos;', "'")
    .replaceAll('&amp;', '&');

const files = readdirSync(dir).filter((f) => f.endsWith('.xml'));
let kept = 0;
let dropped = 0;
const matchedNames = new Set();
const out = [];
for (const f of files) {
  const xml = readFileSync(join(dir, f), 'utf8');
  const cases_ = [...xml.matchAll(/<testcase\b[^>]*?(?:\/>|>[\s\S]*?<\/testcase>)/g)].map(
    (m) => m[0],
  );
  // A test can belong to two pending cases: Zephyr sometimes also holds an older case whose name lacks the
  // trailing "(...)" note. Post the result under each name that matches, so neither case is left behind.
  const keep = [];
  let hits = 0;
  for (const tc of cases_) {
    const cn = /classname="([^"]*)"/.exec(tc)?.[1] ?? '';
    const n = /\sname="([^"]*)"/.exec(tc)?.[1] ?? '';
    const full = norm(`${decode(cn)}.${decode(n)}`);
    const bare = full.replace(/\s*\([^()]*\)\s*$/, '');
    let matched = false;
    if (pendingNames.has(full)) {
      matchedNames.add(full);
      keep.push(tc);
      matched = true;
    }
    if (bare !== full && pendingNames.has(bare)) {
      matchedNames.add(bare);
      const short = n.replace(/\s*\([^()]*\)\s*$/, '');
      keep.push(tc.replace(`name="${n}"`, `name="${short}"`));
      matched = true;
    }
    if (matched) hits++;
  }
  kept += keep.length;
  dropped += cases_.length - hits;
  const failures = keep.filter((tc) => /<(failure|error)\b/.test(tc)).length;
  const skipped = keep.filter((tc) => /<skipped\b/.test(tc)).length;
  console.log(
    `${f}: ${cases_.length} results, ${keep.length} for pending cases (${failures} failed, ${skipped} skipped)`,
  );
  if (keep.length)
    out.push({
      f,
      xml: `<?xml version="1.0" encoding="UTF-8"?><testsuites><testsuite name="${f}" tests="${keep.length}">${keep.join('')}</testsuite></testsuites>`,
    });
}
const unmatched = pending.filter((c) => !matchedNames.has(norm(c.name)));
console.log(`Results kept: ${kept}; left out (not pending): ${dropped}`);
console.log(`Pending cases with no result in these files: ${unmatched.length}`);
for (const c of unmatched.slice(0, 40)) console.log(`  - ${c.key} ${c.name}`);

if (dryRun) {
  console.log('DRY RUN: nothing uploaded.');
  process.exit(0);
}
let failed = 0;
for (const { f, xml } of out) {
  const form = new FormData();
  form.append('file', new Blob([xml], { type: 'application/xml' }), f);
  const res = await fetch(
    `${baseUrl}/automations/executions/junit?projectKey=${encodeURIComponent(projectKey)}&autoCreateTestCases=false`,
    { method: 'POST', headers: { Authorization: `Bearer ${token}` }, body: form },
  );
  const text = await res.text();
  console.log(`${f}: HTTP ${res.status} ${text.slice(0, 300)}`);
  if (!res.ok) failed++;
}
process.exit(failed ? 1 : 0);
