/**
 * Empties the application tables and creates three demo accounts. LOCAL DEVELOPMENT ONLY.
 *
 *   npm run db:seed -w @imp/api            asks you to type the database name first
 *   npm run db:seed -w @imp/api -- --yes   no question (used by `npm run setup`)
 *
 * What it does, in one transaction (all or nothing):
 *   1. Truncates every table in the public schema except the migration history and the built-in
 *      campaign templates (campaigns cannot be created without those).
 *   2. Creates a business with an owner, a participant, and a platform staff member.
 *
 * Refuses to run unless the database is on this machine. It connects as the PostgreSQL admin user
 * (PROVISION_DATABASE_URL) because row-level security stops every application role from writing
 * across businesses. The demo logins are printed in README.md; they are not secrets.
 */
import { createInterface } from 'node:readline/promises';
import { config } from 'dotenv';
import pg from 'pg';
import { Argon2Hasher } from '../../src/modules/identity/infrastructure/argon2-hasher';
import { uuidv7 } from '../../src/shared/uuid';

config({ path: ['.env', '../../.env'], quiet: true });

/** Same password for the three demo accounts. Local demo data only. */
export const DEMO_PASSWORD = 'ImpDemo-2026-Local';

export const DEMO_ACCOUNTS = {
  admin: { email: 'admin@example.test', name: 'Demo Admin' },
  participant: { email: 'participant@example.test', name: 'Demo Participant' },
  platform: { email: 'platform@example.test', name: 'Demo Platform Reviewer' },
} as const;

/** Tables that hold reference data written by migrations. They are never emptied. */
const KEEP_TABLES = ['_prisma_migrations', 'campaign_templates', 'campaign_template_fields'];

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '::1', '[::1]']);

const url = process.env.PROVISION_DATABASE_URL;
if (!url) {
  console.error(
    'FAIL: PROVISION_DATABASE_URL is not set. Add the PostgreSQL admin URL to .env (see README, step 4).',
  );
  process.exit(1);
}
const target = new URL(url);
if (!LOCAL_HOSTS.has(target.hostname)) {
  console.error(`FAIL: refusing to seed "${target.hostname}". The seed only runs on this machine.`);
  process.exit(1);
}
const dbName = decodeURIComponent(target.pathname.replace(/^\//, ''));

if (!process.argv.includes('--yes')) {
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  const answer = await rl.question(
    `This deletes ALL data in the database "${dbName}" and creates demo accounts.\nType the database name to continue: `,
  );
  rl.close();
  if (answer.trim() !== dbName) {
    console.error('Cancelled. Nothing was changed.');
    process.exit(1);
  }
}

const hasher = new Argon2Hasher();
const passwordHash = await hasher.hash(DEMO_PASSWORD);

const client = new pg.Client({ connectionString: url });
await client.connect();
try {
  await client.query('BEGIN');

  const { rows } = await client.query<{ tablename: string }>(
    'SELECT tablename FROM pg_tables WHERE schemaname = $1 AND tablename <> ALL($2::text[])',
    ['public', KEEP_TABLES],
  );
  if (rows.length === 0) {
    throw new Error(
      'No tables found. Run the migrations first (npm run prisma:deploy -w @imp/api).',
    );
  }
  const list = rows.map((r) => `public."${r.tablename.replace(/"/g, '""')}"`).join(', ');
  await client.query(`TRUNCATE TABLE ${list} RESTART IDENTITY CASCADE`);

  const templates = await client.query<{ n: string }>(
    'SELECT count(*) AS n FROM campaign_templates',
  );
  if (Number(templates.rows[0]!.n) === 0) {
    throw new Error('The built-in campaign templates are missing. Nothing was changed.');
  }

  const insertUser = async (
    kind: keyof typeof DEMO_ACCOUNTS,
    accountType: 'BUSINESS' | 'PARTICIPANT',
  ) => {
    const id = uuidv7();
    const { email, name } = DEMO_ACCOUNTS[kind];
    await client.query(
      `INSERT INTO users (id, email, name, account_type, password_hash, email_verified_at)
       VALUES ($1, $2, $3, $4::"AccountType", $5, now())`,
      [id, email, name, accountType, passwordHash],
    );
    return id;
  };
  const insertBusiness = async (name: string, ownerId: string) => {
    const tenantId = uuidv7();
    await client.query(
      `INSERT INTO businesses (id, name, status, updated_at)
       VALUES ($1, $2, 'ACTIVE', now())`,
      [tenantId, name],
    );
    await client.query(
      `INSERT INTO memberships (id, tenant_id, user_id, role)
       VALUES ($1, $2, $3, 'BUSINESS_OWNER')`,
      [uuidv7(), tenantId, ownerId],
    );
  };

  const adminId = await insertUser('admin', 'BUSINESS');
  await insertBusiness('Demo Business', adminId);

  await insertUser('participant', 'PARTICIPANT');

  // Platform staff sign in like any business user, so they get a business of their own. The
  // platform_staff row is what lets them open the review pages under /app/platform.
  const platformId = await insertUser('platform', 'BUSINESS');
  await insertBusiness('IMP Platform', platformId);
  await client.query(`INSERT INTO platform_staff (user_id) VALUES ($1)`, [platformId]);

  await client.query('COMMIT');
  console.warn(`OK: emptied ${rows.length} tables in "${dbName}" and created 3 demo accounts.`);
  console.warn('Logins are listed in README.md (section "Demo accounts").');
} catch (err) {
  await client.query('ROLLBACK').catch(() => undefined);
  console.error('FAIL:', err instanceof Error ? err.message : err);
  process.exitCode = 1;
} finally {
  await client.end();
}
