/**
 * One-command local setup: `npm run setup` from the repository root.
 *
 * Asks for the PostgreSQL admin password (user "postgres"), then:
 *   1. creates the database (default name "imp"),
 *   2. writes `.env` from `.env.example` with all connection URLs, the four role passwords and a
 *      session secret filled in (one generated password is shared by the four database roles),
 *   3. creates the four database roles, applies the migrations and checks the result,
 *   4. loads the demo accounts if the database has no users yet.
 *
 * It never overwrites a `.env` it did not write itself unless you pass --force (the old file is
 * kept as `.env.bak`). Running it again on a `.env` it wrote is safe: it reuses those values.
 *
 *   npm run setup
 *   npm run setup -- --force                  replace a hand-made .env
 *   npm run setup -- --reset-role-passwords   take over database roles left from an earlier setup
 *
 * Optional environment: POSTGRES_PASSWORD (skips the question), PGHOST, PGPORT, PGUSER, DB_NAME.
 */
import { randomBytes } from 'node:crypto';
import { copyFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { createInterface } from 'node:readline/promises';
import { dirname, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { parse } from 'dotenv';
import pg from 'pg';

const MARKER = '# Written by "npm run setup". Safe to edit. Delete this file to run setup again.';
const ROLE_PASSWORD_KEYS = [
  'APP_MIGRATOR_PASSWORD',
  'APP_RUNTIME_PASSWORD',
  'APP_SYSTEM_PASSWORD',
  'APP_PLATFORM_PASSWORD',
] as const;

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../../../..');
const envPath = resolve(root, '.env');
const force = process.argv.includes('--force');
const resetRoles = process.argv.includes('--reset-role-passwords');

const host = process.env.PGHOST ?? 'localhost';
const port = process.env.PGPORT ?? '5432';
const adminUser = process.env.PGUSER ?? 'postgres';
const dbName = process.env.DB_NAME ?? 'imp';
if (!/^[a-z_][a-z0-9_]{0,62}$/.test(dbName)) {
  fail(`DB_NAME "${dbName}" is not allowed. Use lowercase letters, digits and underscores.`);
}

function fail(message: string): never {
  console.error(`\nFAIL: ${message}`);
  process.exit(1);
}

function step(message: string): void {
  console.warn(`\n== ${message}`);
}

/** Replaces `KEY=...` or a commented-out `# KEY=...` line; appends the line if the key is missing. */
function setKey(text: string, key: string, value: string): string {
  const line = new RegExp(`^#?[ \\t]*${key}=.*$`, 'm');
  return line.test(text)
    ? text.replace(line, () => `${key}=${value}`)
    : `${text}\n${key}=${value}\n`;
}

function run(script: string): void {
  console.warn(`> npm run ${script}`);
  const result = spawnSync('npm', ['run', ...script.split(' ')], {
    cwd: root,
    stdio: 'inherit',
    shell: true,
  });
  if (result.status !== 0) fail(`"npm run ${script}" did not finish. Read the messages above it.`);
}

// 1. Decide where the settings come from.
let env: Record<string, string>;
if (existsSync(envPath) && readFileSync(envPath, 'utf8').includes(MARKER)) {
  step('Reusing the .env written by an earlier setup');
  env = parse(readFileSync(envPath, 'utf8'));
  if (!env.PROVISION_DATABASE_URL || !env.APP_RUNTIME_PASSWORD) {
    fail('The existing .env is incomplete. Delete it and run setup again.');
  }
} else {
  if (existsSync(envPath) && !force) {
    fail(
      'A .env file already exists and was not written by this setup, so it was left alone.\n' +
        'Keep it and follow the manual steps in the README, or run "npm run setup -- --force"\n' +
        'to replace it (the old file is saved as .env.bak).',
    );
  }
  let adminPassword = process.env.POSTGRES_PASSWORD;
  if (adminPassword === undefined) {
    const rl = createInterface({ input: process.stdin, output: process.stdout });
    adminPassword = await rl.question(
      `Password of the PostgreSQL user "${adminUser}" (the one you chose when installing PostgreSQL): `,
    );
    rl.close();
  }
  const rolePassword = randomBytes(12).toString('hex');
  const admin = `postgresql://${adminUser}:${encodeURIComponent(adminPassword)}@${host}:${port}`;
  const roleUrl = (role: string, query = '?schema=public') =>
    `postgresql://${role}:${rolePassword}@${host}:${port}/${dbName}${query}`;

  let text = readFileSync(resolve(root, '.env.example'), 'utf8');
  const values: Record<string, string> = {
    DATABASE_URL: roleUrl('app_runtime'),
    MIGRATE_DATABASE_URL: roleUrl('app_migrator'),
    DATABASE_URL_SYSTEM: roleUrl('app_system'),
    DATABASE_URL_PLATFORM: roleUrl('app_platform'),
    PROVISION_DATABASE_URL: `${admin}/${dbName}`,
    SESSION_SECRET: randomBytes(32).toString('hex'),
    ...Object.fromEntries(ROLE_PASSWORD_KEYS.map((key) => [key, rolePassword])),
  };
  for (const [key, value] of Object.entries(values)) text = setKey(text, key, value);

  // Create the database first, so a wrong password is reported before any file is written.
  step(`Creating database "${dbName}" on ${host}:${port}`);
  const server = new pg.Client({ connectionString: `${admin}/postgres` });
  try {
    await server.connect();
  } catch (err) {
    fail(
      `Could not connect to PostgreSQL as "${adminUser}" on ${host}:${port}: ${
        err instanceof Error ? err.message : err
      }\nIs PostgreSQL running, and is the password right?`,
    );
  }
  const exists = await server.query('SELECT 1 FROM pg_database WHERE datname = $1', [dbName]);
  if (exists.rowCount === 0) {
    await server.query(`CREATE DATABASE "${dbName}"`);
    console.warn(`created database ${dbName}`);
  } else {
    console.warn(`database ${dbName} already exists (kept)`);
  }
  await server.end();

  step('Writing .env');
  if (existsSync(envPath)) {
    copyFileSync(envPath, `${envPath}.bak`);
    console.warn('saved the old file as .env.bak');
  }
  writeFileSync(envPath, `${MARKER}\n${text}`);
  env = values;
  console.warn('written');
}

// 2. Roles, tables, checks.
step('Creating the database roles');
run('db:provision-roles -w @imp/api');

step('Checking that the roles can sign in');
for (const role of ['app_migrator', 'app_runtime']) {
  const url = role === 'app_migrator' ? env.MIGRATE_DATABASE_URL : env.DATABASE_URL;
  const probe = new pg.Client({ connectionString: url });
  try {
    await probe.connect();
  } catch {
    if (!resetRoles) {
      fail(
        `The database role "${role}" exists from an earlier setup with a different password.\n` +
          'Run "npm run setup -- --reset-role-passwords" to give the four roles the new password.\n' +
          '(This also affects any other database on this PostgreSQL server that uses those roles.)',
      );
    }
    const admin = new pg.Client({ connectionString: env.PROVISION_DATABASE_URL });
    await admin.connect();
    for (const key of ROLE_PASSWORD_KEYS) {
      const name = key
        .replace(/^APP_/, 'app_')
        .replace(/_PASSWORD$/, '')
        .toLowerCase();
      const quoted = (await admin.query<{ q: string }>('SELECT quote_literal($1) AS q', [env[key]]))
        .rows[0]!.q;
      await admin.query(`ALTER ROLE ${name} PASSWORD ${quoted}`);
    }
    await admin.end();
    console.warn('role passwords reset');
    break;
  } finally {
    await probe.end().catch(() => undefined);
  }
}

step('Creating the tables');
run('prisma:deploy -w @imp/api');

step('Checking the database');
run('smoke:db');
run('db:verify -w @imp/api');

// 3. Demo accounts, only into an empty database.
step('Demo accounts');
const check = new pg.Client({ connectionString: env.PROVISION_DATABASE_URL });
await check.connect();
const users = Number(
  (await check.query<{ n: string }>('SELECT count(*) AS n FROM users')).rows[0]!.n,
);
await check.end();
if (users === 0) {
  run('db:seed -w @imp/api -- --yes');
} else {
  console.warn(`The database already has ${users} user(s), so no demo accounts were added.`);
  console.warn('To wipe it and load them: npm run db:seed');
}

console.warn('\nSetup finished. Next:');
console.warn('  1. npm run infra:up    (starts RabbitMQ; Docker Desktop must be running)');
console.warn('  2. npm run dev         (starts the API and the website)');
console.warn('  3. open http://localhost:3001');
