#!/usr/bin/env node
// Posts test results to Zephyr for the cases that are still pending: Draft, or whose last execution is Blocked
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
  (c) =>
    statusName(c.status?.id) === draftName ||
    (last.byCase.get(c.id) || '').toLowerCase() === 'blocked',
);
const pendingNames = new Set(pending.map((c) => norm(c.name)));
console.log(`Pending cases (Draft or last execution Blocked): ${pending.length}`);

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
  const keep = cases_.filter((tc) => {
    const cn = /classname="([^"]*)"/.exec(tc)?.[1] ?? '';
    const n = /\bname="([^"]*)"/.exec(tc)?.[1] ?? '';
    const full = norm(`${decode(cn)}.${decode(n)}`);
    // Zephyr sometimes stores a name without its trailing "(...)" note, so accept either form.
    const bare = full.replace(/\s*\([^()]*\)\s*$/, '');
    const name = pendingNames.has(full) ? full : pendingNames.has(bare) ? bare : null;
    if (name) matchedNames.add(name);
    return name !== null;
  });
  kept += keep.length;
  dropped += cases_.length - keep.length;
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
