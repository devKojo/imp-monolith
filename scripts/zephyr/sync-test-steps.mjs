#!/usr/bin/env node
// Writes test steps, input data and expected results from qa/zephyr/steps/**/*.json onto the
// EXISTING Zephyr test cases of a project. It never creates test cases: tests that have no
// matching case are reported and skipped. Steps are written with mode OVERWRITE, so running it
// again replaces the steps instead of adding more, and cases whose steps already match are left
// untouched.
//
// Env: ZEPHYR_TOKEN (bare JWT), ZEPHYR_PROJECT_KEY, ZEPHYR_BASE_URL (default: DE region),
//      DRY_RUN ("false" to write; anything else only reports what would change).
import {
  api,
  dryRun,
  loadCases,
  loadLocal,
  matcher,
  pool,
  projectKey,
  requireEnv,
} from './lib.mjs';

requireEnv();

const local = loadLocal();
console.log(`Local tests with steps: ${local.length}`);
const cases = await loadCases();
console.log(`Zephyr test cases in ${projectKey}: ${cases.length}`);
const findCase = matcher(cases);

const toItems = (steps) =>
  steps.map((s) => ({
    inline: {
      description: s.description,
      testData: s.testData || 'N/A',
      expectedResult: s.expectedResult,
    },
  }));

async function sameSteps(key, items) {
  const cur = await api(`/testcases/${key}/teststeps?maxResults=100`);
  const have = (cur?.values || []).map((v) => v.inline || {});
  if (have.length !== items.length) return false;
  return items.every(
    (it, i) =>
      (have[i].description || '') === it.inline.description &&
      (have[i].testData || '') === it.inline.testData &&
      (have[i].expectedResult || '') === it.inline.expectedResult,
  );
}

const stats = { matched: 0, updated: 0, unchanged: 0, unmatched: [], ambiguous: [], failed: [] };
const claimed = new Map(); // case key -> test, so two tests never write onto one case

await pool(local, 4, async (t) => {
  const label = `${t.pkg}::${t.file} > ${t.name}`;
  const found = findCase(t);
  if (found.ambiguous) return void stats.ambiguous.push(label);
  if (!found.case) return void stats.unmatched.push(label);
  const key = found.case.key;
  if (claimed.has(key)) return void stats.ambiguous.push(`${label} (case ${key} already claimed)`);
  claimed.set(key, t);
  stats.matched++;
  const items = toItems(t.steps);
  try {
    if (await sameSteps(key, items)) {
      stats.unchanged++;
    } else if (dryRun) {
      stats.updated++;
    } else {
      await api(`/testcases/${key}/teststeps`, {
        method: 'POST',
        body: JSON.stringify({ mode: 'OVERWRITE', items }),
      });
      stats.updated++;
    }
  } catch (e) {
    stats.failed.push(`${key}: ${e.message}`);
  }
});

console.log(`\n${dryRun ? 'DRY RUN - nothing was written.' : 'WRITE RUN.'}`);
console.log(`matched: ${stats.matched}`);
console.log(`${dryRun ? 'would update' : 'updated'}: ${stats.updated}`);
console.log(`unchanged (steps already identical): ${stats.unchanged}`);
console.log(`unmatched (no Zephyr case, skipped, NOT created): ${stats.unmatched.length}`);
for (const u of stats.unmatched.slice(0, 40)) console.log(`  - ${u}`);
console.log(`ambiguous (skipped): ${stats.ambiguous.length}`);
for (const u of stats.ambiguous.slice(0, 25)) console.log(`  - ${u}`);
console.log(`failed: ${stats.failed.length}`);
for (const u of stats.failed.slice(0, 25)) console.log(`  - ${u}`);
process.exit(stats.failed.length ? 1 : 0);
