#!/usr/bin/env node
// Zephyr test case housekeeping. ACTION selects what to do:
//   audit           read-only report: statuses, owners, naming format, token owner
//   list-pending    read-only list of Draft cases and cases whose last execution is Blocked, with the local test each maps to
//   approve-assign  Draft -> Approved and owner -> OWNER_ACCOUNT_ID for the project's cases
//   create-missing  create a case for every local test that has none (never touches existing ones)
// Everything is a dry run unless DRY_RUN=false.
import {
  api,
  dryRun,
  loadCases,
  loadLocal,
  matcher,
  pool,
  projectKey,
  requireEnv,
  tokenAccountId,
} from './lib.mjs';

requireEnv();
const action = process.env.ACTION || 'audit';
// Default owner: the Jira account the token was issued to (your identity on this Zephyr site).
const ownerId = process.env.OWNER_ACCOUNT_ID || tokenAccountId();
const approvedName = process.env.TARGET_STATUS || 'Approved';
const draftName = process.env.FROM_STATUS || 'Draft';

const statusList = await api(
  `/statuses?projectKey=${encodeURIComponent(projectKey)}&statusType=TEST_CASE&maxResults=100`,
);
const statuses = statusList.values;
const statusByName = (n) => statuses.find((s) => s.name.toLowerCase() === n.toLowerCase());
const statusName = (id) => statuses.find((s) => s.id === id)?.name || `#${id}`;
const approved = statusByName(approvedName);
const draft = statusByName(draftName);

const cases = await loadCases();
const tally = (xs) =>
  xs.reduce((m, x) => ({ ...m, [x]: (m[x] || 0) + 1 }), /** @type {Record<string, number>} */ ({}));
const ownerOf = (c) => c.owner?.accountId || c.owner?.id || null;

console.log(`Action: ${action} (${dryRun ? 'DRY RUN' : 'WRITE'})`);
console.log(`Statuses: ${statuses.map((s) => `${s.name}(${s.id})`).join(', ')}`);
console.log(`Cases in ${projectKey}: ${cases.length}`);
console.log('By status:', tally(cases.map((c) => statusName(c.status?.id))));

if (action === 'audit') {
  console.log(`Assignee resolved from the token: ${ownerId}`);
  console.log(
    `Cases already owned by that account: ${cases.filter((c) => ownerOf(c) === ownerId).length}`,
  );
  console.log('Owners (count by accountId):', tally(cases.map((c) => ownerOf(c) || 'none')));
  const local = loadLocal();
  const find = matcher(cases);
  const pairs = local
    .map((t) => ({ t, f: find(t) }))
    .filter((x) => x.f.case)
    .slice(0, 6);
  console.log('Naming samples (Zephyr name <- local test):');
  for (const { t, f } of pairs)
    console.log(`  ${f.case.key} | "${f.case.name}" <- ${t.pkg}::${t.file} > ${t.name}`);
  const sample = pairs[0]?.f.case;
  if (sample) console.log('Sample case fields:', Object.keys(sample).join(', '));
  console.log('Folder of matched cases:', tally(pairs.map((x) => JSON.stringify(x.f.case.folder))));
  process.exit(0);
}

if (action === 'list-pending') {
  const execStatuses = (
    await api(
      `/statuses?projectKey=${encodeURIComponent(projectKey)}&statusType=TEST_EXECUTION&maxResults=100`,
    )
  ).values;
  const execName = (id) => execStatuses.find((s) => s.id === id)?.name || `#${id}`;
  console.log(`Execution statuses: ${execStatuses.map((s) => `${s.name}(${s.id})`).join(', ')}`);
  const execs = [];
  for (let startAt = 0; ; startAt += 200) {
    const page = await api(
      `/testexecutions?projectKey=${encodeURIComponent(projectKey)}&onlyLastExecutions=true&maxResults=200&startAt=${startAt}`,
    );
    execs.push(...page.values);
    if (page.isLast || page.values.length === 0) break;
  }
  const lastByCase = new Map(
    execs.map((e) => [e.testCase?.id, execName(e.testExecutionStatus?.id)]),
  );
  console.log(`Last executions: ${execs.length}`);
  console.log('By last execution status:', tally([...lastByCase.values()]));

  const local = loadLocal();
  const find = matcher(cases);
  const localOf = new Map();
  for (const t of local) {
    const f = find(t);
    if (f.case) localOf.set(f.case.id, t);
  }
  const pending = cases
    .map((c) => ({
      c,
      caseStatus: statusName(c.status?.id),
      lastExecution: lastByCase.get(c.id) || 'Not executed',
    }))
    .filter((x) => x.caseStatus === draftName || x.lastExecution.toLowerCase() === 'blocked');
  console.log(`\nPending (Draft, or last execution Blocked): ${pending.length}`);
  console.log(
    'Of these: Draft',
    pending.filter((x) => x.caseStatus === draftName).length,
    '| Blocked',
    pending.filter((x) => x.lastExecution.toLowerCase() === 'blocked').length,
    '| matched to a local test',
    pending.filter((x) => localOf.has(x.c.id)).length,
  );
  for (const x of pending) {
    const t = localOf.get(x.c.id);
    console.log(
      `${x.c.key} | ${x.caseStatus} | ${x.lastExecution} | ${x.c.name}${t ? `  <= ${t.pkg}/${t.file}` : '  <= (no local test)'}`,
    );
  }
  const files = [
    ...new Set(
      pending.flatMap((x) =>
        localOf.has(x.c.id) ? [`${localOf.get(x.c.id).pkg}/${localOf.get(x.c.id).file}`] : [],
      ),
    ),
  ];
  console.log(`\nLocal test files behind them (${files.length}):`);
  for (const f of files) console.log(`  ${f}`);
  process.exit(0);
}

if (!ownerId) {
  console.error('OWNER_ACCOUNT_ID is required');
  process.exit(2);
}

if (action === 'approve-assign') {
  if (!approved || !draft) {
    console.error(`Status "${approvedName}" or "${draftName}" not found`);
    process.exit(2);
  }
  const stats = { statusChanged: 0, ownerChanged: 0, untouched: 0, failed: [] };
  await pool(cases, 4, async (c) => {
    const toApprove = c.status?.id === draft.id;
    const toAssign = ownerOf(c) !== ownerId;
    if (!toApprove && !toAssign) {
      stats.untouched++;
      return;
    }
    if (toApprove) stats.statusChanged++;
    if (toAssign) stats.ownerChanged++;
    if (dryRun) return;
    const body = {
      id: c.id,
      key: c.key,
      name: c.name,
      project: c.project,
      priority: c.priority,
      status: toApprove ? { id: approved.id } : c.status,
      owner: { accountId: ownerId },
    };
    for (const f of [
      'objective',
      'precondition',
      'estimatedTime',
      'labels',
      'component',
      'folder',
      'customFields',
    ])
      if (c[f] !== undefined && c[f] !== null) body[f] = c[f];
    try {
      await api(`/testcases/${c.key}`, { method: 'PUT', body: JSON.stringify(body) });
    } catch (e) {
      stats.failed.push(`${c.key}: ${e.message}`);
    }
  });
  console.log(`\n${draftName} -> ${approvedName}: ${stats.statusChanged}`);
  console.log(`owner set to ${ownerId}: ${stats.ownerChanged}`);
  console.log(`untouched: ${stats.untouched}`);
  console.log(`failed: ${stats.failed.length}`);
  for (const f of stats.failed.slice(0, 15)) console.log(`  - ${f}`);
  process.exit(stats.failed.length ? 1 : 0);
}

if (action === 'create-missing') {
  const local = loadLocal();
  const find = matcher(cases);
  const missing = local.filter((t) => !find(t).case && !find(t).ambiguous);
  const ambiguous = local.filter((t) => find(t).ambiguous);
  // Follow the naming of the cases Zephyr already created from the JUnit uploads, so a later
  // upload matches these cases instead of creating more.
  const sample = local.map((t) => ({ t, f: find(t) })).find((x) => x.f.case);
  const prefixed =
    sample && sample.f.case.name.toLowerCase().startsWith(sample.t.file.toLowerCase());
  const nameFor = (t) => (prefixed ? `${t.file}.${t.name}` : t.name);
  const folder = sample?.f.case.folder;
  console.log(
    `Local tests: ${local.length}; missing in Zephyr: ${missing.length}; ambiguous: ${ambiguous.length}`,
  );
  console.log(`Name format: ${prefixed ? '<classname>.<name>' : '<name>'}`);
  const stats = { created: 0, failed: [] };
  await pool(missing, 4, async (t) => {
    if (dryRun) {
      console.log(`  would create: ${nameFor(t)}`);
      stats.created++;
      return;
    }
    const body = { projectKey, name: nameFor(t), statusName: approvedName, ownerId };
    if (folder?.id) body.folderId = folder.id;
    try {
      const r = await api('/testcases', { method: 'POST', body: JSON.stringify(body) });
      console.log(`  created ${r.key}: ${nameFor(t)}`);
      stats.created++;
    } catch (e) {
      stats.failed.push(`${t.name}: ${e.message}`);
    }
  });
  console.log(`\n${dryRun ? 'would create' : 'created'}: ${stats.created}`);
  console.log(`failed: ${stats.failed.length}`);
  for (const f of stats.failed.slice(0, 15)) console.log(`  - ${f}`);
  process.exit(stats.failed.length ? 1 : 0);
}

console.error(`Unknown ACTION "${action}"`);
process.exit(2);
