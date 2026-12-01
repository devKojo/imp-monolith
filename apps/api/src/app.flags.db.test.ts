/**
 * End to end for suspicious-activity flags and duplicate-participation detection: people join a real launched
 * giveaway through the real routes from controlled networks and browsers (the app trusts one proxy hop, so
 * X-Forwarded-For and User-Agent set them), and platform staff read the flags back. The real app, the real
 * identity guards and real PostgreSQL with the real roles and RLS. Skipped unless the same
 * TEST_DATABASE_URL_RUNTIME / _PLATFORM variables as the isolation suite are set.
 */
import { randomUUID } from 'node:crypto';
import { config } from 'dotenv';
import type { Request, Response } from 'express';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from './app';
import { InMemoryEventBus } from './infrastructure/messaging/in-memory-event-bus';
import { createAdministrationModule } from './modules/administration';
import { createCampaignsModule } from './modules/campaigns';
import { SEEDED } from './modules/campaigns/tests/fixtures';
import { createGiveawayModule } from './modules/giveaway';
import { createIdentityModule } from './modules/identity';
import { csrfTokenFor, generateToken, hashToken } from './modules/identity/domain/tokens';
import { createTemplatesModule } from './modules/templates';
import { requestSignals } from './shared/request-signals';
import {
  createPlatformDb,
  createTenantContext,
  createTenantDb,
  recordSignal,
  withTenant,
} from './shared/database';

config({ path: ['.env', '../../.env'], quiet: true });
const runtimeUrl = process.env.TEST_DATABASE_URL_RUNTIME;
const platformUrl = process.env.TEST_DATABASE_URL_PLATFORM;
const enabled = Boolean(runtimeUrl && platformUrl);

const ORIGIN = 'http://localhost:3001';
const SECRET = 's'.repeat(32);

describe.skipIf(!enabled)('activity flags end to end (real guards, real PostgreSQL, RLS)', () => {
  const db = createTenantDb({ connectionString: runtimeUrl ?? '', poolMax: 6 });
  const platform = createPlatformDb({ connectionString: platformUrl ?? '', poolMax: 2 });
  const tag = randomUUID().slice(0, 8);

  type Person = { cookie: string; csrf: string; userId: string };
  let tenantA = '';
  let campaignId = '';
  let slug = '';
  const people = {} as Record<'owner' | 'staff' | 'ama' | 'kofi' | 'yaw' | 'ekow', Person>;
  const userIds: string[] = [];
  let app: Awaited<ReturnType<typeof createApp>>;

  async function session(userId: string, active?: { tenantId: string; membershipId: string }) {
    const token = generateToken();
    const tokenHash = hashToken(token);
    await platform.session.create({
      data: {
        tokenHash,
        userId,
        activeTenantId: active?.tenantId ?? null,
        activeMembershipId: active?.membershipId ?? null,
        expiresAt: new Date(Date.now() + 8 * 3600_000),
      },
    });
    return { cookie: `__Host-sid=${token}`, csrf: csrfTokenFor(SECRET, tokenHash) };
  }

  async function person(name: string, kind: 'owner' | 'participant'): Promise<Person> {
    const user = await platform.user.create({
      data: {
        email: `${name}-${tag}@test.local`,
        name,
        accountType: kind === 'owner' ? 'BUSINESS' : 'PARTICIPANT',
        emailVerifiedAt: new Date(),
      },
    });
    userIds.push(user.id);
    if (kind === 'owner') {
      const membership = await platform.membership.create({
        data: { tenantId: tenantA, userId: user.id, role: 'BUSINESS_OWNER' },
      });
      return {
        ...(await session(user.id, { tenantId: tenantA, membershipId: membership.id })),
        userId: user.id,
      };
    }
    return { ...(await session(user.id)), userId: user.id };
  }

  const post = (p: Person, path: string, body: object = {}) =>
    request(app)
      .post(`/api/v1/${path}`)
      .set('Cookie', p.cookie)
      .set('Origin', ORIGIN)
      .set('X-CSRF-Token', p.csrf)
      .send(body);

  /** Joins the giveaway as `p`, from one network and one browser. */
  const join = (p: Person, ip: string, ua: string) =>
    post(p, `giveaway/${slug}/entry`).set('X-Forwarded-For', ip).set('User-Agent', ua);

  const staffRead = (path: string) =>
    request(app).get(`/api/v1/platform/${path}`).set('Cookie', people.staff.cookie);

  type Flag = {
    id: string;
    kind: string;
    status: string;
    accounts: number;
    userName: string;
    businessName: string;
    campaignTitle: string;
  };
  const flagsFor = async (status = 'OPEN') => {
    const res = await staffRead(`flags?status=${status}&limit=50`);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    return (res.body.items as Flag[]).filter((f) => f.campaignTitle === `Flags ${tag}`);
  };

  beforeAll(async () => {
    tenantA = (await platform.business.create({ data: { name: `E2E-FL-${tag}` } })).id;
    people.owner = await person('fowner', 'owner');
    people.staff = await person('fstaff', 'participant');
    await platform.platformStaff.create({ data: { userId: people.staff.userId } });
    for (const n of ['ama', 'kofi', 'yaw', 'ekow'] as const)
      people[n] = await person(`f${n}`, 'participant');

    const identity = createIdentityModule({ db, allowedOrigins: [ORIGIN], sessionSecret: SECRET });
    const templates = createTemplatesModule({ db, identity });
    app = await createApp({
      bus: new InMemoryEventBus(),
      trustProxy: 1,
      signalSecret: SECRET,
      identity,
      templates,
      campaigns: createCampaignsModule({ db, identity, templates: templates.lookup }),
      giveaway: createGiveawayModule({ db, identity }),
      administration: createAdministrationModule({ db: platform, identity }),
    });

    const title = `Flags ${tag}`;
    const created = await post(people.owner, 'campaigns', { title, templateId: SEEDED.giveaway });
    expect(created.status).toBe(201);
    const saved = await request(app)
      .put(`/api/v1/campaigns/${created.body.id}`)
      .set('Cookie', people.owner.cookie)
      .set('Origin', ORIGIN)
      .set('X-CSRF-Token', people.owner.csrf)
      .send({
        expectedVersion: created.body.version,
        title,
        summary: 'Win',
        templateId: SEEDED.giveaway,
        startAt: null,
        endAt: new Date(Date.now() + 3 * 86_400_000).toISOString(),
        prizes: [{ name: 'Prize', valueLabel: '', winners: 1, description: '' }],
        fields: [
          {
            kind: 'email',
            label: 'Email',
            helper: '',
            required: true,
            options: [],
            correctIndex: null,
          },
          {
            kind: 'consent',
            label: 'I agree',
            helper: '',
            required: true,
            options: [],
            correctIndex: null,
          },
        ],
        settings: { quiz: null },
      });
    expect(saved.status, JSON.stringify(saved.body)).toBe(200);
    const launch = await post(people.owner, `campaigns/${created.body.id}/launch`, {
      expectedVersion: saved.body.version,
    });
    expect(launch.status).toBe(200);
    campaignId = created.body.id;
    slug = launch.body.slug;
  });

  afterAll(async () => {
    const where = { tenantId: tenantA };
    await platform.activityFlag.deleteMany({ where }).catch(() => undefined);
    await platform.participationSignal.deleteMany({ where });
    await platform.giveawayEntry.deleteMany({ where });
    await platform.campaignPrize.deleteMany({ where });
    await platform.campaign.deleteMany({ where });
    await platform.session.deleteMany({ where: { userId: { in: userIds } } });
    await platform.platformStaff.deleteMany({ where: { userId: { in: userIds } } });
    await platform.membership.deleteMany({ where });
    await platform.user.deleteMany({ where: { id: { in: userIds } } });
    await platform.business.deleteMany({ where: { id: tenantA } });
    await Promise.all([db.$disconnect(), platform.$disconnect()]);
  });

  it('flags nobody who joins alone, and never blocks a join', async () => {
    const res = await join(people.ekow, '203.0.113.9', 'Browser/Z');
    expect(res.status).toBe(200);
    expect(await flagsFor()).toEqual([]);
  });

  it('flags both accounts when two join from the same network and browser', async () => {
    expect((await join(people.ama, '198.51.100.1', 'Browser/X')).status).toBe(200);
    expect(await flagsFor()).toEqual([]); // alone so far
    expect((await join(people.kofi, '198.51.100.1', 'Browser/X')).status).toBe(200);

    const flags = await flagsFor();
    expect(flags.map((f) => [f.userName, f.kind, f.accounts]).sort()).toEqual([
      ['fama', 'DUPLICATE_DEVICE', 2],
      ['fkofi', 'DUPLICATE_DEVICE', 2],
    ]);
    expect(flags[0]).toMatchObject({
      status: 'OPEN',
      businessName: `E2E-FL-${tag}`,
      campaignTitle: `Flags ${tag}`,
    });
  });

  it('flags a shared network once three accounts use it, even with a different browser', async () => {
    expect((await join(people.yaw, '198.51.100.1', 'Browser/Y')).status).toBe(200);
    const flags = await flagsFor();
    const network = flags.filter((f) => f.kind === 'SHARED_NETWORK');
    expect(network.map((f) => f.userName).sort()).toEqual(['fama', 'fkofi', 'fyaw']);
    expect(network.every((f) => f.accounts === 3)).toBe(true);
    // The newcomer's browser differs, so it is not a duplicate device; the first two still are.
    expect(
      flags
        .filter((f) => f.kind === 'DUPLICATE_DEVICE')
        .map((f) => f.userName)
        .sort(),
    ).toEqual(['fama', 'fkofi']);
    // The person on another network is still clean.
    expect(flags.some((f) => f.userName === 'fekow')).toBe(false);
  });

  it('raises each flag once however often the signals are compared', async () => {
    const before = (await flagsFor()).length;
    // The same person joins again from the same network and browser: the comparison runs a second time
    // and tries to insert the same flags, which the unique index must skip without an error.
    await new Promise<void>((resolve, reject) => {
      const fakeReq = { ip: '198.51.100.1', get: () => 'Browser/X' } as unknown as Request;
      requestSignals(SECRET)(fakeReq, {} as Response, () => {
        withTenant(
          db,
          createTenantContext({
            tenantId: tenantA,
            actorId: people.kofi.userId,
            requestId: randomUUID(),
          }),
          (tx) =>
            recordSignal(tx, {
              tenantId: tenantA,
              campaignId,
              userId: people.kofi.userId,
              kind: 'JOIN',
            }),
        ).then(() => resolve(), reject);
      });
    });
    expect((await flagsFor()).length).toBe(before);
  });

  it('keeps flags away from the business: the runtime role cannot read them', async () => {
    const ctx = createTenantContext({
      tenantId: tenantA,
      actorId: people.owner.userId,
      requestId: randomUUID(),
    });
    await expect(
      withTenant(db, ctx, (tx) => tx.$queryRaw`SELECT id FROM activity_flags`),
    ).rejects.toThrow(/permission denied/i);
    const read = await request(app)
      .get('/api/v1/platform/flags')
      .set('Cookie', people.owner.cookie);
    expect(read.status).toBe(403);
    expect((await request(app).get('/api/v1/platform/flags')).status).toBe(401);
  });

  it('lets staff resolve a flag once, and lists it under its new status', async () => {
    const [flag] = await flagsFor();
    const first = await post(people.staff, `platform/flags/${flag!.id}/resolve`, {
      status: 'REVIEWED',
      note: 'Same household',
    });
    expect(first.status, JSON.stringify(first.body)).toBe(200);
    expect(first.body).toEqual({ flagId: flag!.id, status: 'REVIEWED' });
    // The first resolver wins; a later one is told what it is now.
    const second = await post(people.staff, `platform/flags/${flag!.id}/resolve`, {
      status: 'DISMISSED',
    });
    expect(second.body.status).toBe('REVIEWED');
    expect((await flagsFor('REVIEWED')).map((f) => f.id)).toEqual([flag!.id]);
    expect((await flagsFor('OPEN')).some((f) => f.id === flag!.id)).toBe(false);
  });

  it('refuses a resolve from someone who is not staff, and a flag that does not exist', async () => {
    const [flag] = await flagsFor();
    expect(
      (await post(people.owner, `platform/flags/${flag!.id}/resolve`, { status: 'DISMISSED' }))
        .status,
    ).toBe(403);
    const missing = await post(people.staff, `platform/flags/${randomUUID()}/resolve`, {
      status: 'DISMISSED',
    });
    expect(missing.status).toBe(404);
    expect(
      (await post(people.staff, `platform/flags/${flag!.id}/resolve`, { status: 'OPEN' })).status,
    ).toBe(400);
    expect(campaignId).not.toBe('');
  });
});
