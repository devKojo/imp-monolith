/**
 * End to end for the account audit trail: entries written as the platform, read back through the real routes
 * with the real identity guards and real PostgreSQL with the real roles and RLS. Sessions are created
 * directly in the test database. Skipped unless the same TEST_DATABASE_URL_RUNTIME / _PLATFORM variables as
 * the isolation suite are set.
 */
import { randomUUID } from 'node:crypto';
import { config } from 'dotenv';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from './app';
import { InMemoryEventBus } from './infrastructure/messaging/in-memory-event-bus';
import { createAccountActivityModule } from './modules/account-activity';
import { createIdentityModule } from './modules/identity';
import { csrfTokenFor, generateToken, hashToken } from './modules/identity/domain/tokens';
import { createPlatformDb, createTenantDb } from './shared/database';

config({ path: ['.env', '../../.env'], quiet: true });
const runtimeUrl = process.env.TEST_DATABASE_URL_RUNTIME;
const platformUrl = process.env.TEST_DATABASE_URL_PLATFORM;
const enabled = Boolean(runtimeUrl && platformUrl);

const ORIGIN = 'http://localhost:3001';
const SECRET = 's'.repeat(32);

describe.skipIf(!enabled)('account activity API (real guards, real PostgreSQL, RLS)', () => {
  const db = createTenantDb({ connectionString: runtimeUrl ?? '', poolMax: 6 });
  const platform = createPlatformDb({ connectionString: platformUrl ?? '', poolMax: 2 });
  const tag = randomUUID().slice(0, 8);

  type Person = { cookie: string; userId: string };
  let tenantA = '';
  let tenantB = '';
  const people = {} as Record<'owner' | 'manager' | 'former' | 'outsider' | 'pat', Person>;
  const userIds: string[] = [];
  let app: Awaited<ReturnType<typeof createApp>>;

  async function make(
    name: string,
    kind: 'business' | 'participant',
    tenantId?: string,
    role: 'BUSINESS_OWNER' | 'CAMPAIGN_MANAGER' = 'BUSINESS_OWNER',
    deleted = false,
  ): Promise<Person> {
    const user = await platform.user.create({
      data: {
        email: `${name}-${tag}@test.local`,
        name,
        accountType: kind === 'participant' ? 'PARTICIPANT' : 'BUSINESS',
        emailVerifiedAt: new Date(),
      },
    });
    userIds.push(user.id);
    const membership = tenantId
      ? await platform.membership.create({
          data: { tenantId, userId: user.id, role, deletedAt: deleted ? new Date() : null },
        })
      : null;
    const token = generateToken();
    const tokenHash = hashToken(token);
    await platform.session.create({
      data: {
        tokenHash,
        userId: user.id,
        activeTenantId: tenantId && !deleted ? tenantId : null,
        activeMembershipId: membership && !deleted ? membership.id : null,
        expiresAt: new Date(Date.now() + 8 * 3600_000),
      },
    });
    void csrfTokenFor(SECRET, tokenHash);
    return { cookie: `__Host-sid=${token}`, userId: user.id };
  }

  /** Appends an audit row `minutesAgo` minutes in the past. */
  const entry = (
    actorId: string | null,
    tenantId: string | null,
    action: string,
    minutesAgo: number,
  ) =>
    platform.auditLog.create({
      data: {
        actorId,
        tenantId,
        action,
        createdAt: new Date(Date.now() - minutesAgo * 60_000),
      },
    });

  beforeAll(async () => {
    const [a, b] = await Promise.all([
      platform.business.create({ data: { name: `E2E-AA-${tag}` } }),
      platform.business.create({ data: { name: `E2E-AB-${tag}` } }),
    ]);
    tenantA = a.id;
    tenantB = b.id;
    people.owner = await make('owner', 'business', tenantA);
    people.manager = await make('manager', 'business', tenantA, 'CAMPAIGN_MANAGER');
    people.former = await make('former', 'business', tenantA, 'CAMPAIGN_MANAGER', true);
    people.outsider = await make('outsider', 'business', tenantB);
    people.pat = await make('pat', 'participant');

    // The owner: two sign-in events with no business (tenant_id null) and one change inside business A.
    await entry(people.owner.userId, null, 'auth.login_succeeded', 50);
    await entry(people.owner.userId, null, 'account.password_changed', 40);
    await entry(people.owner.userId, tenantA, 'campaign.created', 30);
    // Colleagues and the system, inside business A.
    await entry(people.manager.userId, tenantA, 'campaign.launched', 20);
    await entry(people.former.userId, tenantA, 'campaign.updated', 10);
    await entry(null, tenantA, 'auth.verification_resent', 5);
    // Another business, and a participant.
    await entry(people.outsider.userId, tenantB, 'campaign.created', 15);
    await entry(people.outsider.userId, null, 'auth.login_succeeded', 12);
    await entry(people.pat.userId, null, 'auth.login_failed', 8);

    const identity = createIdentityModule({ db, allowedOrigins: [ORIGIN], sessionSecret: SECRET });
    const accountActivity = createAccountActivityModule({ db, identity });
    app = await createApp({ bus: new InMemoryEventBus(), identity, accountActivity });
  });

  afterAll(async () => {
    // The audit log is append-only even for the platform role, so test entries stay; they are tagged by
    // random user ids that no longer exist. Everything else is cleaned up.
    await platform.session.deleteMany({ where: { userId: { in: userIds } } });
    await platform.membership.deleteMany({ where: { tenantId: { in: [tenantA, tenantB] } } });
    await Promise.all([db.$disconnect(), platform.$disconnect()]);
  });

  const read = (p: Person | null, path: string) => {
    const r = request(app).get(`/api/v1/account/activity/${path}`);
    return p ? r.set('Cookie', p.cookie) : r;
  };

  describe('own activity', () => {
    it('needs a session', async () => {
      expect((await read(null, 'me')).status).toBe(401);
    });

    it('lists only what the person did, newest first, including entries with no business', async () => {
      const res = await read(people.owner, 'me');
      expect(res.status).toBe(200);
      expect(res.headers['cache-control']).toBe('no-store');
      expect(res.body.total).toBe(3);
      expect(res.body.items.map((i: { action: string }) => i.action)).toEqual([
        'campaign.created',
        'account.password_changed',
        'auth.login_succeeded',
      ]);
      // Nothing but id, action and time: no actor, metadata or address.
      expect(Object.keys(res.body.items[0]).sort()).toEqual(['action', 'createdAt', 'id']);
    });

    it('never shows another person the entries, even in the same business', async () => {
      const manager = await read(people.manager, 'me');
      expect(manager.body.items.map((i: { action: string }) => i.action)).toEqual([
        'campaign.launched',
      ]);
      const outsider = await read(people.outsider, 'me');
      expect(outsider.body.total).toBe(2);
    });

    it('works for a participant account, which has no business', async () => {
      const res = await read(people.pat, 'me');
      expect(res.status).toBe(200);
      expect(res.body.items.map((i: { action: string }) => i.action)).toEqual([
        'auth.login_failed',
      ]);
    });

    it('pages with limit and offset and rejects bad queries', async () => {
      const first = await read(people.owner, 'me?limit=2');
      expect(first.body.items).toHaveLength(2);
      expect(first.body.total).toBe(3);
      const rest = await read(people.owner, 'me?limit=2&offset=2');
      expect(rest.body.items.map((i: { action: string }) => i.action)).toEqual([
        'auth.login_succeeded',
      ]);
      expect((await read(people.owner, 'me?limit=0')).status).toBe(400);
      expect((await read(people.owner, 'me?limit=51')).status).toBe(400);
      expect((await read(people.owner, 'me?userId=x')).status).toBe(400);
    });
  });

  describe('business activity', () => {
    it('lets the owner see their business only, with actors as you, a role, former or system', async () => {
      const res = await read(people.owner, 'business');
      expect(res.status).toBe(200);
      const rows = res.body.items as Array<{ action: string; actor: string }>;
      expect(res.body.total).toBe(4);
      expect(rows.map((r) => [r.action, r.actor])).toEqual([
        ['auth.verification_resent', 'system'],
        ['campaign.updated', 'former'],
        ['campaign.launched', 'CAMPAIGN_MANAGER'],
        ['campaign.created', 'you'],
      ]);
      // Business B's entry is not here, and nobody is named.
      expect(JSON.stringify(res.body)).not.toContain(people.manager.userId);
    });

    it('shows another business its own trail, not this one', async () => {
      const res = await read(people.outsider, 'business');
      expect(res.body.total).toBe(1);
      expect(res.body.items[0]).toMatchObject({ action: 'campaign.created', actor: 'you' });
    });

    it('refuses a colleague who is not the owner, a participant and a signed-out caller', async () => {
      const manager = await read(people.manager, 'business');
      expect(manager.status).toBe(403);
      expect(manager.body.error.code).toBe('FORBIDDEN');
      const pat = await read(people.pat, 'business');
      expect(pat.status).toBe(409);
      expect(pat.body.error.code).toBe('NO_ACTIVE_BUSINESS');
      expect((await read(null, 'business')).status).toBe(401);
    });
  });
});
