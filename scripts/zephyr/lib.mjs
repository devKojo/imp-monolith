// Shared helpers for the Zephyr scripts (DE region by default).
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';

export const token = process.env.ZEPHYR_TOKEN;
export const projectKey = process.env.ZEPHYR_PROJECT_KEY;
export const baseUrl = (
  process.env.ZEPHYR_BASE_URL || 'https://de.api.zephyrscale.smartbear.com/v2'
).replace(/\/$/, '');
export const dryRun = process.env.DRY_RUN !== 'false';
export const stepsDir = process.env.STEPS_DIR || 'qa/zephyr/steps';

export function requireEnv() {
  if (!token || !projectKey) {
    console.error('ZEPHYR_TOKEN and ZEPHYR_PROJECT_KEY are required');
    process.exit(2);
  }
}

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export async function api(path, init = {}, attempt = 0) {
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

/** The account id of the user the token was issued to (read from the token's own payload). */
export function tokenAccountId() {
  try {
    const payload = JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString('utf8'));
    return payload?.context?.user?.accountId || payload?.sub || null;
  } catch {
    return null;
  }
}

function walk(dir) {
  return readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    return statSync(p).isDirectory() ? walk(p) : p.endsWith('.json') ? [p] : [];
  });
}

/** Every local test with its steps: { pkg, file, name, steps }. */
export function loadLocal() {
  const local = [];
  for (const path of walk(stepsDir)) {
    const rel = relative(stepsDir, path).split(sep);
    const pkg = rel[0];
    const file = rel
      .slice(1)
      .join('/')
      .replace(/\.json$/, '')
      .replaceAll('__', '/');
    const data = JSON.parse(readFileSync(path, 'utf8'));
    for (const [name, v] of Object.entries(data)) local.push({ pkg, file, name, steps: v.steps });
  }
  return local;
}

/** Every Zephyr test case of the project (list items carry the full case). */
export async function loadCases() {
  const cases = [];
  for (let startAt = 0; ; startAt += 200) {
    const page = await api(
      `/testcases?projectKey=${encodeURIComponent(projectKey)}&maxResults=200&startAt=${startAt}`,
    );
    cases.push(...page.values);
    if (page.isLast || page.values.length === 0) break;
  }
  return cases;
}

export const norm = (s) => s.replace(/\s+/g, ' ').trim().toLowerCase();

/** Returns findCase(test) -> { case } | { ambiguous } | {} over a list of Zephyr cases. */
export function matcher(cases) {
  const byName = new Map();
  for (const c of cases) {
    const k = norm(c.name);
    byName.set(k, [...(byName.get(k) || []), c]);
  }
  return (t) => {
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
  };
}

export async function pool(items, size, fn) {
  const queue = [...items];
  await Promise.all(
    Array.from({ length: size }, async () => {
      for (let it; (it = queue.shift());) await fn(it);
    }),
  );
}

/** The name of each case's last execution status: Map(caseId -> "Pass" | "Fail" | "Blocked" | ...). */
export async function lastExecutionByCase() {
  const statuses = (
    await api(
      `/statuses?projectKey=${encodeURIComponent(projectKey)}&statusType=TEST_EXECUTION&maxResults=100`,
    )
  ).values;
  const nameOf = (id) => statuses.find((s) => s.id === id)?.name || `#${id}`;
  const execs = [];
  for (let startAt = 0; ; startAt += 200) {
    const page = await api(
      `/testexecutions?projectKey=${encodeURIComponent(projectKey)}&onlyLastExecutions=true&maxResults=200&startAt=${startAt}`,
    );
    execs.push(...page.values);
    if (page.isLast || page.values.length === 0) break;
  }
  return {
    statuses,
    count: execs.length,
    byCase: new Map(execs.map((e) => [e.testCase?.id, nameOf(e.testExecutionStatus?.id)])),
  };
}

/** A case needs a run when it has no execution, or its last one is Not Executed or Blocked. */
export const needsRun = (lastExecutionName) =>
  !lastExecutionName || ['not executed', 'blocked'].includes(lastExecutionName.toLowerCase());
