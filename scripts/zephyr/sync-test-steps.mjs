#!/usr/bin/env node
// Writes test steps, input data and expected results from qa/zephyr/steps/**/*.json onto the
// EXISTING Zephyr test cases of a project. It never creates test cases: tests that have no
// matching case are reported and skipped. Steps are written with mode OVERWRITE, so running it
// again replaces the steps instead of adding more, and cases whose steps already match are left
// untouched.
//
// Env: ZEPHYR_TOKEN (bare JWT), ZEPHYR_PROJECT_KEY, ZEPHYR_BASE_URL (default: DE region),
//      DRY_RUN ("false" to write; anything else only reports what would change).
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';

const token = process.env.ZEPHYR_TOKEN;
const projectKey = process.env.ZEPHYR_PROJECT_KEY;
const baseUrl = (
  process.env.ZEPHYR_BASE_URL || 'https://de.api.zephyrscale.smartbear.com/v2'
).replace(/\/$/, '');
const dryRun = process.env.DRY_RUN !== 'false';
const stepsDir = process.env.STEPS_DIR || 'qa/zephyr/steps';
const concurrency = 4;

if (!token || !projectKey) {
  console.error('ZEPHYR_TOKEN and ZEPHYR_PROJECT_KEY are required');
  process.exit(2);
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function api(path, init = {}, attempt = 0) {
  const res = await fetch(`${baseUrl}${path}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      ...init.headers,
    },
  });
  if ((res.status === 429 || res.status >= 500) && attempt < 5) {
    await sleep(1000 * 2 ** attempt);
    return api(path, init, attempt + 1);
  }
  const text = await res.text();
  let body;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    body = text;
  }
  if (!res.ok) {
    const err = new Error(
      `${init.method || 'GET'} ${path} -> HTTP ${res.status} ${typeof body === 'string' ? body : JSON.stringify(body)}`,
    );
    err.status = res.status;
    throw err;
  }
  return body;
}

// Local steps, keyed "<pkg>::<test file>" from the file name, then by exact test name.
function walk(dir) {
  return readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    return statSync(p).isDirectory() ? walk(p) : p.endsWith('.json') ? [p] : [];
  });
}

const local = []; // { pkg, file, name, steps }
for (const path of walk(stepsDir)) {
  const rel = relative(stepsDir, path).split(sep);
  const pkg = rel[0];
  const file = rel
    .slice(1)
    .join('/')
    .replace(/\.json$/, '')
    .replaceAll('__', '/');
  const data = JSON.parse(readFileSync(path, 'utf8'));
  for (const [name, v] of Object.entries(data)) {
    local.push({ pkg, file, name, steps: v.steps });
  }
}
console.log(`Local tests with steps: ${local.length}`);

// Every Zephyr test case of the project.
const cases = [];
for (let startAt = 0; ; startAt += 200) {
  const page = await api(
    `/testcases?projectKey=${encodeURIComponent(projectKey)}&maxResults=200&startAt=${startAt}`,
  );
  cases.push(...page.values);
  if (page.isLast || page.values.length === 0) break;
}
console.log(`Zephyr test cases in ${projectKey}: ${cases.length}`);
if (cases.length)
  console.log(
    'Sample Zephyr names:',
    cases.slice(0, 3).map((c) => `${c.key} "${c.name}"`),
  );

const norm = (s) => s.replace(/\s+/g, ' ').trim().toLowerCase();
const byName = new Map();
for (const c of cases) {
  const k = norm(c.name);
  byName.set(k, [...(byName.get(k) || []), c]);
}

// A Zephyr case name is the JUnit "<classname>.<name>" or just the name; accept both.
function findCase(t) {
  const exact = [
    t.name,
    `${t.file}.${t.name}`,
    `${t.file} ${t.name}`,
    `${t.pkg}/${t.file}.${t.name}`,
  ].flatMap((k) => byName.get(norm(k)) || []);
  const unique = [...new Set(exact)];
  if (unique.length === 1) return { case: unique[0] };
  if (unique.length > 1) return { ambiguous: unique };
  const tail = cases.filter((c) => norm(c.name).endsWith(norm(t.name)));
  if (tail.length === 1) return { case: tail[0] };
  if (tail.length > 1) {
    const withFile = tail.filter((c) => norm(c.name).includes(norm(t.file)));
    if (withFile.length === 1) return { case: withFile[0] };
    return { ambiguous: tail };
  }
  return {};
}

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
const claimed = new Map(); // case key -> test, to never write two tests onto one case

const queue = [...local];
async function worker() {
  for (let t; (t = queue.shift());) {
    const found = findCase(t);
    if (found.ambiguous) {
      stats.ambiguous.push(`${t.pkg}::${t.file} > ${t.name}`);
      continue;
    }
    if (!found.case) {
      stats.unmatched.push(`${t.pkg}::${t.file} > ${t.name}`);
      continue;
    }
    const key = found.case.key;
    if (claimed.has(key)) {
      stats.ambiguous.push(`${t.pkg}::${t.file} > ${t.name} (case ${key} already claimed)`);
      continue;
    }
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
  }
}
await Promise.all(Array.from({ length: concurrency }, worker));

console.log(`\n${dryRun ? 'DRY RUN - nothing was written.' : 'WRITE RUN.'}`);
console.log(`matched: ${stats.matched}`);
console.log(`${dryRun ? 'would update' : 'updated'}: ${stats.updated}`);
console.log(`unchanged (steps already identical): ${stats.unchanged}`);
console.log(`unmatched (no Zephyr case, skipped, NOT created): ${stats.unmatched.length}`);
for (const u of stats.unmatched.slice(0, 25)) console.log(`  - ${u}`);
console.log(`ambiguous (skipped): ${stats.ambiguous.length}`);
for (const u of stats.ambiguous.slice(0, 25)) console.log(`  - ${u}`);
console.log(`failed: ${stats.failed.length}`);
for (const u of stats.failed.slice(0, 25)) console.log(`  - ${u}`);
process.exit(stats.failed.length ? 1 : 0);
