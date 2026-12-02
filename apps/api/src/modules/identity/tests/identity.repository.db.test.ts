/**
 * Identity against real PostgreSQL with the real roles and RLS. Skipped unless the same
 * TEST_DATABASE_URL_RUNTIME / _PLATFORM variables as the isolation suite are set.
 */
import { randomUUID } from 'node:crypto';
import { config } from 'dotenv';
import { afterAll, describe, expect, it } from 'vitest';
import {
  createPlatformDb,
  createTenantDb,
  createTenantContext,
  withTenant,
} from '@/shared/database';
import { uuidv7 } from '@/shared/uuid';
import { AuthService } from '../application/auth.service';
import { hashToken } from '../domain/tokens';
import { Argon2Hasher } from '../infrastructure/argon2-hasher';
import { MemoryRateLimiter } from '../infrastructure/memory-rate-limiter';
import { PrismaIdentityRepository } from '../infrastructure/prisma-identity.repository';
import { FakeBreached, FakeMailer } from './fakes';

config({ path: ['.env', '../../.env'], quiet: true });
const runtimeUrl = process.env.TEST_DATABASE_URL_RUNTIME;
const platformUrl = process.env.TEST_DATABASE_URL_PLATFORM;

describe.skipIf(!(runtimeUrl && platformUrl))('identity repository (real PostgreSQL, RLS)', () => {
  const db = createTenantDb({ connectionString: runtimeUrl ?? '', poolMax: 8 });
  const platform = createPlatformDb({ connectionString: platformUrl ?? '', poolMax: 2 });
  const repo = new PrismaIdentityRepository(db);
  const mailer = new FakeMailer();
  const auth = new AuthService({
    repo,
    hasher: new Argon2Hasher(2),
    breached: new FakeBreached(),
    mailer,
    loginLimiter: new MemoryRateLimiter(1000, 60_000),
    registerLimiter: new MemoryRateLimiter(1000, 60_000),
    resendIpLimiter: new MemoryRateLimiter(1000, 60_000),
    resendEmailLimiter: new MemoryRateLimiter(1000, 60_000),
    resendCooldown: new MemoryRateLimiter(1000, 60_000),
    inviteLimiter: new MemoryRateLimiter(1000, 60_000),
    csrfSecret: 's'.repeat(32),
  });

  const tag = randomUUID().slice(0, 8);
  const emails: string[] = [];
  const email = (n: string) => {
    const e = `${n}-${tag}@test.local`;
    emails.push(e);
    return e;
  };
  const PASSWORD = 'correct horse battery staple';

  async function registerVerified(name: string) {
    const e = email(name);
    const before = mailer.sent.length;
    await auth.register({
      name,
      email: e,
      password: PASSWORD,
      businessName: `${name} Co`,
      agreementVersion: '1.0',
      ip: '1.1.1.1',
    });
    expect(mailer.sent).toHaveLength(before + 1);
    await auth.verifyEmail(mailer.sent[before]!.token);
    return e;
  }

  afterAll(async () => {
    const users = await platform.user.findMany({ where: { email: { in: emails } } });
    const ids = users.map((u) => u.id);
    const memberships = await platform.membership.findMany({ where: { userId: { in: ids } } });
    await platform.session.deleteMany({ where: { userId: { in: ids } } });
    await platform.emailVerification.deleteMany({ where: { userId: { in: ids } } });
    await platform.passwordReset.deleteMany({ where: { userId: { in: ids } } });
    await platform.businessInvitation.deleteMany({
      where: { tenantId: { in: memberships.map((m) => m.tenantId) } },
    });
    await platform.membership.deleteMany({ where: { userId: { in: ids } } });
    await platform.user.deleteMany({ where: { id: { in: ids } } });
    await platform.business.deleteMany({
      where: { id: { in: memberships.map((m) => m.tenantId) } },
    });
    await Promise.all([db.$disconnect(), platform.$disconnect()]);
  });

  it('registers business, owner, membership and verification atomically, with an audit row', async () => {
    const e = await registerVerified('reg');
    const user = await platform.user.findUniqueOrThrow({ where: { email: e } });
    expect(user.passwordHash).toMatch(/^\$argon2id\$/);
    expect(user.emailVerifiedAt).not.toBeNull();
    const m = await platform.membership.findFirstOrThrow({ where: { userId: user.id } });
    expect(m.role).toBe('BUSINESS_OWNER');
    const audits = await platform.$queryRaw<{ action: string }[]>`
      SELECT action FROM audit_log WHERE actor_id = ${user.id}::uuid ORDER BY created_at`;
    expect(audits.map((a) => a.action)).toEqual(['auth.registered', 'auth.email_verified']);
    // The accepted agreement version is recorded at registration (R-PRV-01).
    const [registered] = await platform.$queryRaw<{ metadata: { agreementVersion: string } }[]>`
      SELECT metadata FROM audit_log WHERE actor_id = ${user.id}::uuid AND action = 'auth.registered'`;
    expect(registered?.metadata).toEqual({ agreementVersion: '1.0' });
  });

  it('resets a password through real RLS: new password works, old fails, sessions revoked, link single use', async () => {
    const e = email('pwreset');
    const NEW = 'a brand new passphrase 42';
    await auth.registerParticipant({
      name: 'Rst',
      email: e,
      password: PASSWORD,
      agreementVersion: '1.0',
      ip: '1.1.1.1',
    });
    const old = await auth.login({
      email: e,
      password: PASSWORD,
      portal: 'participant',
      ip: '1.1.1.1',
    });
    expect(await auth.authenticate(old.session.token)).not.toBeNull();

    const before = mailer.resets.length;
    await auth.forgotPassword({ email: e, ip: '9.9.9.9' });
    await new Promise((r) => setImmediate(r)); // the email is sent in the background
    const token = mailer.resets[before]!.token;
    // Never stored in the clear: only the hash is in the table.
    const rows = await platform.$queryRaw<{ token_hash: string }[]>`
      SELECT token_hash FROM password_resets WHERE token_hash = ${token}`;
    expect(rows).toHaveLength(0);

    await auth.resetPassword({ token, password: NEW, ip: '9.9.9.9' });

    await expect(
      auth.login({ email: e, password: PASSWORD, portal: 'participant', ip: '1.1.1.1' }),
    ).rejects.toMatchObject({ code: 'INVALID_CREDENTIALS' });
    await auth.login({ email: e, password: NEW, portal: 'participant', ip: '1.1.1.1' });
    expect(await auth.authenticate(old.session.token)).toBeNull();
    const user = await platform.user.findUniqueOrThrow({ where: { email: e } });
    expect(user.emailVerifiedAt).not.toBeNull();
    await expect(auth.resetPassword({ token, password: NEW, ip: '9.9.9.9' })).rejects.toMatchObject(
      {
        code: 'INVALID_TOKEN',
      },
    );
  });

  it('registers a participant with no business or membership, and signs in on its own portal', async () => {
    const e = email('part');
    await auth.registerParticipant({
      name: 'Part',
      email: e,
      password: PASSWORD,
      agreementVersion: '1.0',
      ip: '1.1.1.1',
    });
    // No verification step: a participant can sign in straight away.
    const user = await platform.user.findUniqueOrThrow({ where: { email: e } });
    expect(user.accountType).toBe('PARTICIPANT');
    expect(user.emailVerifiedAt).toBeNull();
    expect(await platform.membership.count({ where: { userId: user.id } })).toBe(0);
    const [audit] = await platform.$queryRaw<
      { tenant_id: string | null; metadata: { agreementVersion: string } }[]
    >`SELECT tenant_id, metadata FROM audit_log
      WHERE actor_id = ${user.id}::uuid AND action = 'auth.participant_registered'`;
    expect(audit?.tenant_id).toBeNull();
    expect(audit?.metadata).toEqual({ agreementVersion: '1.0' });

    await expect(
      auth.login({ email: e, password: PASSWORD, portal: 'business', ip: '1.1.1.1' }),
    ).rejects.toMatchObject({ code: 'WRONG_PORTAL' });
    const ok = await auth.login({
      email: e,
      password: PASSWORD,
      portal: 'participant',
      ip: '1.1.1.1',
    });
    expect(ok.accountType).toBe('PARTICIPANT');
    expect(ok.memberships).toEqual([]);

    const ctx = await auth.authenticate(ok.session.token);
    expect(ctx).toMatchObject({ accountType: 'PARTICIPANT', active: null });
  });

  it('a business owner cannot use the participant portal', async () => {
    const e = await registerVerified('wrongportal');
    await expect(
      auth.login({ email: e, password: PASSWORD, portal: 'participant', ip: '1.1.1.1' }),
    ).rejects.toMatchObject({ code: 'WRONG_PORTAL' });
  });

  it('a duplicate email rolls everything back and reports exists', async () => {
    const e = await registerVerified('dup');
    const result = await repo.registerOwner({
      userId: uuidv7(),
      tenantId: uuidv7(),
      membershipId: uuidv7(),
      email: e,
      name: 'x',
      passwordHash: 'h',
      businessName: `Ghost Co ${tag}`,
      agreementVersion: '1.0',
      verificationTokenHash: hashToken(randomUUID()),
      verificationExpiresAt: new Date(Date.now() + 1000),
    });
    expect(result).toBe('exists');
    expect(await platform.business.count({ where: { name: `Ghost Co ${tag}` } })).toBe(0);
  });

  it('registering an existing email (any case) fails with EMAIL_TAKEN and keeps the first password', async () => {
    const e = email('taken');
    const input = { name: 'T', agreementVersion: '1.0', ip: '1.1.1.1' };
    await auth.registerParticipant({ ...input, email: e, password: PASSWORD });
    await expect(
      auth.registerParticipant({
        ...input,
        email: e.toUpperCase(),
        password: 'a brand new passphrase 42',
      }),
    ).rejects.toMatchObject({ code: 'EMAIL_TAKEN', status: 409 });
    expect(await platform.user.count({ where: { email: e } })).toBe(1);
    await auth.login({ email: e, password: PASSWORD, portal: 'participant', ip: '1.1.1.1' });
  });

  it('rejects emails that are not normalised (database constraint)', async () => {
    await expect(
      platform.user.create({ data: { email: `UPPER-${tag}@test.local`, name: 'x' } }),
    ).rejects.toThrow();
  });

  it('identity data is invisible without a scope, and to tenant scope', async () => {
    const e = await registerVerified('scope');
    const user = await platform.user.findUniqueOrThrow({ where: { email: e } });
    const m = await platform.membership.findFirstOrThrow({ where: { userId: user.id } });
    expect(await db.user.count()).toBe(0);
    expect(await db.session.count()).toBe(0);
    const { session } = await auth.login({ email: e, password: PASSWORD, ip: '1.1.1.1' });
    const seenViaTenant = await withTenant(
      db,
      createTenantContext({ tenantId: m.tenantId, requestId: 'r' }),
      (tx) => tx.session.count(),
    );
    expect(seenViaTenant).toBe(0);
    expect(session.token).toBeTruthy();
  });

  it('profile: reads the account, renames the person and the business, and audits each change', async () => {
    const e = await registerVerified('prof');
    const { session } = await auth.login({ email: e, password: PASSWORD, ip: '3.3.3.3' });
    const ctx = (await auth.authenticate(session.token))!;

    const view = await auth.account(ctx);
    expect(view.user).toMatchObject({ name: 'prof', email: e, emailVerified: true });
    expect(view.business).toMatchObject({ name: 'prof Co', role: 'BUSINESS_OWNER', canEdit: true });

    await auth.updateName(ctx, 'Prof Renamed');
    await auth.renameBusiness(ctx, 'Prof Renamed Ltd');
    const after = await auth.account(ctx);
    expect(after.user.name).toBe('Prof Renamed');
    expect(after.business?.name).toBe('Prof Renamed Ltd');

    const actions = await platform.$queryRaw<{ action: string }[]>`
      SELECT action FROM audit_log WHERE actor_id = ${ctx.userId}::uuid ORDER BY created_at`;
    expect(actions.map((a) => a.action)).toEqual(
      expect.arrayContaining(['account.name_changed', 'account.business_renamed']),
    );
  });

  it('profile: changing the password keeps this session, signs others out and audits it', async () => {
    const e = await registerVerified('pwchg');
    const NEW = 'another brand new passphrase 77';
    const a = await auth.login({ email: e, password: PASSWORD, ip: '4.4.4.4' });
    const b = await auth.login({ email: e, password: PASSWORD, ip: '4.4.4.5' });
    const ctx = (await auth.authenticate(a.session.token))!;

    await expect(auth.changePassword(ctx, 'wrong password entirely', NEW)).rejects.toMatchObject({
      code: 'PASSWORD_CONFIRMATION_FAILED',
    });
    await auth.changePassword(ctx, PASSWORD, NEW);

    expect(await auth.authenticate(a.session.token)).not.toBeNull();
    expect(await auth.authenticate(b.session.token)).toBeNull();
    await expect(auth.login({ email: e, password: PASSWORD, ip: '4.4.4.6' })).rejects.toMatchObject(
      { code: 'INVALID_CREDENTIALS' },
    );
    await auth.login({ email: e, password: NEW, ip: '4.4.4.7' });
    const rows = await platform.$queryRaw<{ metadata: { otherSessionsSignedOut: string } }[]>`
      SELECT metadata FROM audit_log
      WHERE actor_id = ${ctx.userId}::uuid AND action = 'account.password_changed'`;
    expect(rows).toHaveLength(1);
    expect(rows[0]!.metadata.otherSessionsSignedOut).toBe('1');
  });

  it('login -> authenticate -> logout lifecycle, storing only token hashes', async () => {
    const e = await registerVerified('life');
    const { session, memberships } = await auth.login({
      email: e,
      password: PASSWORD,
      ip: '2.2.2.2',
    });
    expect(memberships).toHaveLength(1);
    const rows = await platform.session.findMany({ where: { user: { email: e } } });
    expect(rows).toHaveLength(1);
    expect(rows[0]!.tokenHash).toBe(hashToken(session.token));
    expect(JSON.stringify(rows)).not.toContain(session.token);

    const ctx = await auth.authenticate(session.token);
    expect(ctx?.active?.role).toBe('BUSINESS_OWNER');
    expect(ctx?.active?.tenantId).toBe(memberships[0]!.tenantId);
    expect(await auth.authenticate('not-a-token')).toBeNull();

    await auth.logout(ctx!);
    expect(await auth.authenticate(session.token)).toBeNull();
  });

  it("a user cannot revoke or rotate another user's session", async () => {
    const a = await registerVerified('own-a');
    const b = await registerVerified('own-b');
    const sa = await auth.login({ email: a, password: PASSWORD, ip: '3.3.3.3' });
    const sb = await auth.login({ email: b, password: PASSWORD, ip: '3.3.3.3' });
    const ctxA = (await auth.authenticate(sa.session.token))!;
    const ctxB = (await auth.authenticate(sb.session.token))!;
    await repo.revokeSession(ctxB.userId, ctxA.sessionId, new Date()); // B targets A's session
    expect(await auth.authenticate(sa.session.token)).not.toBeNull();
    await expect(
      auth.switchTenant(sa.session.token, sb.memberships[0]!.membershipId),
    ).rejects.toThrow(/member/);
  });

  it('switching tenant rotates the session and keeps the absolute expiry', async () => {
    const e = await registerVerified('rot');
    const { session, memberships } = await auth.login({
      email: e,
      password: PASSWORD,
      ip: '4.4.4.4',
    });
    const next = await auth.switchTenant(session.token, memberships[0]!.membershipId);
    expect(next.token).not.toBe(session.token);
    expect(next.csrfToken).not.toBe(session.csrfToken);
    expect(next.expiresAt).toEqual(session.expiresAt);
    expect(await auth.authenticate(session.token)).toBeNull();
    expect(await auth.authenticate(next.token)).not.toBeNull();
  });

  it('email verification is redeemable exactly once under concurrency', async () => {
    const e = email('race');
    await auth.register({
      name: 'r',
      email: e,
      password: PASSWORD,
      businessName: 'Race Co',
      agreementVersion: '1.0',
      ip: '5.5.5.5',
    });
    const token = mailer.sent.at(-1)!.token;
    const results = await Promise.all(
      Array.from({ length: 6 }, () => repo.consumeEmailVerification(hashToken(token), new Date())),
    );
    expect(results.filter(Boolean)).toHaveLength(1);
  });

  it('concurrent failures are counted atomically and lock the account', async () => {
    const e = await registerVerified('fail');
    const now = new Date();
    await Promise.all(Array.from({ length: 8 }, () => repo.recordLoginFailure(e, now)));
    const u = await platform.user.findUniqueOrThrow({ where: { email: e } });
    expect(u.failedLoginCount).toBe(8);
    expect(u.lockedUntil!.getTime()).toBeGreaterThan(now.getTime());
    // locked: the right password is refused with the generic error
    await expect(auth.login({ email: e, password: PASSWORD, ip: '6.6.6.6' })).rejects.toMatchObject(
      {
        code: 'INVALID_CREDENTIALS',
      },
    );
  });

  it('a successful login clears the failure counter', async () => {
    const e = await registerVerified('reset');
    const now = new Date();
    await Promise.all(Array.from({ length: 3 }, () => repo.recordLoginFailure(e, now)));
    await auth.login({ email: e, password: PASSWORD, ip: '7.7.7.7' });
    const u = await platform.user.findUniqueOrThrow({ where: { email: e } });
    expect(u.failedLoginCount).toBe(0);
    expect(u.lockedUntil).toBeNull();
  });

  describe('team invitations', () => {
    async function signIn(e: string) {
      const { session } = await auth.login({ email: e, password: PASSWORD, ip: '8.8.8.8' });
      return (await auth.authenticate(session.token))!;
    }

    it('invites, previews by token alone, and accepts into a new verified account with RLS intact', async () => {
      const ownerEmail = await registerVerified('inv-owner');
      const owner = await signIn(ownerEmail);
      const guest = email('inv-guest');
      const before = mailer.invitations.length;
      await auth.inviteMember(owner, { email: guest, role: 'CAMPAIGN_MANAGER' });
      const token = mailer.invitations[before]!.token;

      const preview = await auth.previewInvitation(token, '9.9.9.1');
      expect(preview).toMatchObject({
        businessName: 'inv-owner Co',
        email: guest,
        role: 'CAMPAIGN_MANAGER',
        existingAccount: false,
      });
      // Only the hash is stored.
      const stored = await platform.businessInvitation.findFirstOrThrow({
        where: { email: guest },
      });
      expect(stored.tokenHash).toBe(hashToken(token));
      expect(JSON.stringify(stored)).not.toContain(token);

      await auth.acceptInvitation({ token, name: 'Guest', password: PASSWORD, ip: '9.9.9.1' });
      const user = await platform.user.findUniqueOrThrow({ where: { email: guest } });
      expect(user.accountType).toBe('BUSINESS');
      expect(user.emailVerifiedAt).not.toBeNull();
      const m = await platform.membership.findFirstOrThrow({ where: { userId: user.id } });
      expect(m).toMatchObject({ role: 'CAMPAIGN_MANAGER', tenantId: owner.active!.tenantId });
      const audits = await platform.$queryRaw<{ action: string }[]>`
        SELECT action FROM audit_log WHERE tenant_id = ${owner.active!.tenantId}::uuid
          AND action LIKE 'team.%' ORDER BY created_at`;
      expect(audits.map((a) => a.action)).toEqual([
        'team.member_invited',
        'team.invitation_accepted',
      ]);

      // The link is spent, and the new member can sign in and see the business.
      await expect(
        auth.acceptInvitation({ token, name: 'Guest', password: PASSWORD, ip: '9.9.9.1' }),
      ).rejects.toMatchObject({ code: 'INVALID_TOKEN' });
      const team = await auth.listTeam(owner);
      expect(team.members.map((x) => x.email)).toContain(guest);
      expect(team.invitations).toEqual([]);
    });

    it('lets only one of several simultaneous accepts win', async () => {
      const ownerEmail = await registerVerified('inv-race');
      const owner = await signIn(ownerEmail);
      const guest = email('inv-race-guest');
      const before = mailer.invitations.length;
      await auth.inviteMember(owner, { email: guest, role: 'ANALYST' });
      const tokenHash = hashToken(mailer.invitations[before]!.token);
      const now = new Date();
      const results = await Promise.all(
        Array.from({ length: 5 }, () =>
          repo.acceptInvitation({
            tokenHash,
            tenantId: owner.active!.tenantId,
            now,
            membershipId: uuidv7(),
            userId: uuidv7(),
            newUser: { name: 'Race', email: guest, passwordHash: 'x' },
          }),
        ),
      );
      expect(results.filter((r) => r === 'joined')).toHaveLength(1);
      expect(await platform.user.count({ where: { email: guest } })).toBe(1);
      expect(await platform.membership.count({ where: { tenantId: owner.active!.tenantId } })).toBe(
        2,
      );
    });

    it('keeps one business away from the other business invitations', async () => {
      const aEmail = await registerVerified('inv-a');
      const bEmail = await registerVerified('inv-b');
      const a = await signIn(aEmail);
      const b = await signIn(bEmail);
      const guest = email('inv-cross');
      const before = mailer.invitations.length;
      const { invitationId } = await auth.inviteMember(a, { email: guest, role: 'ANALYST' });

      expect((await auth.listTeam(b)).invitations).toEqual([]);
      await expect(auth.revokeInvitation(b, invitationId)).rejects.toMatchObject({ status: 404 });
      await expect(auth.resendInvitation(b, invitationId)).rejects.toMatchObject({ status: 404 });
      // Neither revoking nor resending from B touched A's link.
      await auth.previewInvitation(mailer.invitations[before]!.token, '9.9.9.2');

      // With no scope at all, the table shows nothing.
      const rows = await db.$queryRaw<
        { n: bigint }[]
      >`SELECT count(*) AS n FROM business_invitations`;
      expect(Number(rows[0]!.n)).toBe(0);
    });

    it('lets an existing business account join a second business', async () => {
      const aEmail = await registerVerified('inv-host');
      const bEmail = await registerVerified('inv-visitor');
      const host = await signIn(aEmail);
      const visitor = await signIn(bEmail);
      const before = mailer.invitations.length;
      await auth.inviteMember(host, { email: bEmail, role: 'MODERATOR' });
      const { membershipId } = await auth.joinWithInvitation(visitor, {
        token: mailer.invitations[before]!.token,
        ip: '9.9.9.3',
      });
      const memberships = await repo.listMemberships(visitor.userId);
      expect(memberships.map((m) => m.role).sort()).toEqual(['BUSINESS_OWNER', 'MODERATOR']);
      expect(memberships.some((m) => m.membershipId === membershipId)).toBe(true);
    });
  });
});
