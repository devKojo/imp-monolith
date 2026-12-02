import express from 'express';
import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';
import { errorHandler, notFound } from '@/shared/http';
import { AuthService } from '../application/auth.service';
import { authRouter } from '../http/auth.routes';
import { MemoryRateLimiter } from '../infrastructure/memory-rate-limiter';
import { FakeBreached, FakeHasher, FakeIdentityRepository, FakeMailer } from './fakes';

const ORIGIN = 'https://app.example.test';
const PASSWORD = 'correct horse battery';
const agreement = { accepted: true, version: '1.0' };
const DAY = 24 * 60 * 60 * 1000;

function setup() {
  let now = new Date('2026-12-02T10:00:00Z');
  const repo = new FakeIdentityRepository();
  const mailer = new FakeMailer();
  const clock = () => now;
  const auth = new AuthService({
    repo,
    hasher: new FakeHasher(),
    breached: new FakeBreached(new Set(['password1234567'])),
    mailer,
    loginLimiter: new MemoryRateLimiter(3, 15 * 60_000, clock),
    registerLimiter: new MemoryRateLimiter(100, 60 * 60_000, clock),
    resendIpLimiter: new MemoryRateLimiter(10, 60 * 60_000, clock),
    resendEmailLimiter: new MemoryRateLimiter(3, 60 * 60_000, clock),
    resendCooldown: new MemoryRateLimiter(1, 60_000, clock),
    inviteLimiter: new MemoryRateLimiter(3, 60 * 60_000, clock),
    csrfSecret: 'k'.repeat(32),
    clock,
  });
  const app = express();
  app.use(express.json());
  app.use('/api/v1/auth', authRouter(auth, { allowedOrigins: [ORIGIN] }));
  app.use(notFound);
  app.use(errorHandler);
  return { app, repo, mailer, advance: (ms: number) => (now = new Date(now.getTime() + ms)) };
}

const cookieOf = (res: request.Response): string =>
  ((res.headers['set-cookie'] as unknown as string[] | undefined)?.[0] ?? '').split(';')[0]!;

describe('team invitations', () => {
  let s: ReturnType<typeof setup>;
  beforeEach(() => {
    s = setup();
  });

  const post = (path: string, data?: object) =>
    request(s.app).post(`/api/v1/auth${path}`).set('Origin', ORIGIN).send(data);

  /** Registers, verifies and signs in a business owner. */
  async function owner(email = 'ada@example.com', businessName = 'Acme') {
    await post('/register', {
      name: 'Ada',
      email,
      password: PASSWORD,
      businessName,
      agreement,
    }).expect(202);
    await post('/verify-email', { token: s.mailer.sent.at(-1)!.token }).expect(204);
    const res = await post('/login', { email, password: PASSWORD }).expect(200);
    return { cookie: cookieOf(res), csrf: res.body.csrfToken as string };
  }

  const as = (who: { cookie: string; csrf: string }) => ({
    get: (path: string) => request(s.app).get(`/api/v1/auth${path}`).set('Cookie', who.cookie),
    send: (method: 'post' | 'delete', path: string, data?: object) =>
      request(s.app)
        [method](`/api/v1/auth${path}`)
        .set('Origin', ORIGIN)
        .set('Cookie', who.cookie)
        .set('X-CSRF-Token', who.csrf)
        .send(data),
  });

  const invite = (who: { cookie: string; csrf: string }, email: string, role: string) =>
    as(who).send('post', '/team/invitations', { email, role });

  const demote = (email: string, role: 'BUSINESS_ADMINISTRATOR' | 'ANALYST') => {
    s.repo.users.get(email)!.membership!.role = role;
    for (const sess of s.repo.sessions.values()) sess.active!.role = role;
  };

  describe('inviting', () => {
    it('lets an owner invite a member and emails a single-use link', async () => {
      const ada = await owner();
      const res = await invite(ada, 'Ben@Example.com', 'CAMPAIGN_MANAGER').expect(201);
      expect(res.body.invitationId).toMatch(/^[0-9a-f-]{36}$/);
      expect(s.mailer.invitations).toHaveLength(1);
      expect(s.mailer.invitations[0]).toMatchObject({
        to: 'ben@example.com',
        businessName: 'Acme',
      });

      const team = await as(ada).get('/team').expect(200);
      expect(team.body.invitations).toHaveLength(1);
      expect(team.body.invitations[0]).toMatchObject({
        email: 'ben@example.com',
        role: 'CAMPAIGN_MANAGER',
        invitedBy: 'Ada',
      });
      expect(JSON.stringify(team.body)).not.toContain(s.mailer.invitations[0]!.token);
      expect(team.body.members).toEqual([
        expect.objectContaining({ email: 'ada@example.com', role: 'BUSINESS_OWNER', isYou: true }),
      ]);
    });

    it('never offers the Owner role, and only an Owner offers Administrator', async () => {
      const ada = await owner();
      await invite(ada, 'ben@example.com', 'BUSINESS_OWNER').expect(400);
      await invite(ada, 'ben@example.com', 'BUSINESS_ADMINISTRATOR').expect(201);

      demote('ada@example.com', 'BUSINESS_ADMINISTRATOR');
      const res = await invite(ada, 'cat@example.com', 'BUSINESS_ADMINISTRATOR').expect(403);
      expect(res.body.error.code).toBe('FORBIDDEN');
      await invite(ada, 'cat@example.com', 'ANALYST').expect(201);
      const team = await as(ada).get('/team').expect(200);
      expect(team.body.invitableRoles).not.toContain('BUSINESS_ADMINISTRATOR');
      expect(team.body.invitableRoles).not.toContain('BUSINESS_OWNER');
    });

    it('refuses people who cannot manage the team', async () => {
      const ada = await owner();
      demote('ada@example.com', 'ANALYST');
      await invite(ada, 'ben@example.com', 'ANALYST').expect(403);
      await as(ada).get('/team').expect(403);
      expect(s.mailer.invitations).toHaveLength(0);
    });

    it('requires a session and a CSRF token', async () => {
      await request(s.app)
        .post('/api/v1/auth/team/invitations')
        .set('Origin', ORIGIN)
        .send({ email: 'ben@example.com', role: 'ANALYST' })
        .expect(401);
      const ada = await owner();
      await request(s.app)
        .post('/api/v1/auth/team/invitations')
        .set('Origin', ORIGIN)
        .set('Cookie', ada.cookie)
        .send({ email: 'ben@example.com', role: 'ANALYST' })
        .expect(403);
    });

    it('rejects a bad address, an unknown role and extra keys', async () => {
      const ada = await owner();
      await invite(ada, 'not-an-email', 'ANALYST').expect(400);
      await invite(ada, 'ben@example.com', 'SUPERUSER').expect(400);
      await as(ada)
        .send('post', '/team/invitations', { email: 'ben@example.com', role: 'ANALYST', x: 1 })
        .expect(400);
    });

    it('refuses someone who is already a member', async () => {
      const ada = await owner();
      const res = await invite(ada, 'ADA@example.com', 'ANALYST').expect(409);
      expect(res.body.error.code).toBe('ALREADY_MEMBER');
      expect(s.mailer.invitations).toHaveLength(0);
    });

    it('keeps one pending invitation per address: a new one replaces the old link', async () => {
      const ada = await owner();
      await invite(ada, 'ben@example.com', 'ANALYST').expect(201);
      await invite(ada, 'ben@example.com', 'MODERATOR').expect(201);
      const [first, second] = s.mailer.invitations;
      await post('/invitations/preview', { token: first!.token }).expect(400);
      const ok = await post('/invitations/preview', { token: second!.token }).expect(200);
      expect(ok.body.role).toBe('MODERATOR');
      const team = await as(ada).get('/team').expect(200);
      expect(team.body.invitations).toHaveLength(1);
    });

    it('limits how many invitations a business can send in an hour', async () => {
      const ada = await owner();
      for (const n of [1, 2, 3]) await invite(ada, `p${n}@example.com`, 'ANALYST').expect(201);
      const res = await invite(ada, 'p4@example.com', 'ANALYST').expect(429);
      expect(res.body.error.code).toBe('TOO_MANY_REQUESTS');
    });
  });

  describe('resending and revoking', () => {
    it('resend issues a fresh link and the old one stops working', async () => {
      const ada = await owner();
      const { body } = await invite(ada, 'ben@example.com', 'ANALYST').expect(201);
      await as(ada).send('post', `/team/invitations/${body.invitationId}/resend`).expect(204);
      const [first, second] = s.mailer.invitations;
      expect(second!.token).not.toBe(first!.token);
      await post('/invitations/preview', { token: first!.token }).expect(400);
      await post('/invitations/preview', { token: second!.token }).expect(200);
    });

    it('revoke removes the invitation and kills the link', async () => {
      const ada = await owner();
      const { body } = await invite(ada, 'ben@example.com', 'ANALYST').expect(201);
      await as(ada).send('delete', `/team/invitations/${body.invitationId}`).expect(204);
      await post('/invitations/preview', { token: s.mailer.invitations[0]!.token }).expect(400);
      const team = await as(ada).get('/team').expect(200);
      expect(team.body.invitations).toEqual([]);
      await as(ada).send('delete', `/team/invitations/${body.invitationId}`).expect(404);
    });

    it("cannot touch another business's invitation", async () => {
      const ada = await owner();
      const { body } = await invite(ada, 'ben@example.com', 'ANALYST').expect(201);
      const eve = await owner('eve@example.com', 'Rival');
      await as(eve).send('delete', `/team/invitations/${body.invitationId}`).expect(404);
      await as(eve).send('post', `/team/invitations/${body.invitationId}/resend`).expect(404);
      const team = await as(eve).get('/team').expect(200);
      expect(team.body.invitations).toEqual([]);
    });

    it('rejects an id that is not a UUID', async () => {
      const ada = await owner();
      await as(ada).send('delete', '/team/invitations/nope').expect(400);
    });
  });

  describe('accepting', () => {
    it('shows the invited person the business and role before they accept', async () => {
      const ada = await owner();
      await invite(ada, 'ben@example.com', 'ANALYST').expect(201);
      const res = await post('/invitations/preview', {
        token: s.mailer.invitations[0]!.token,
      }).expect(200);
      expect(res.body).toEqual({
        businessName: 'Acme',
        email: 'ben@example.com',
        role: 'ANALYST',
        existingAccount: false,
        canSignIn: false,
      });
    });

    it('creates the account, verified, with the invited role, and the link works once', async () => {
      const ada = await owner();
      await invite(ada, 'ben@example.com', 'CAMPAIGN_MANAGER').expect(201);
      const token = s.mailer.invitations[0]!.token;
      await post('/invitations/accept', { token, name: 'Ben', password: PASSWORD }).expect(201);

      const login = await post('/login', { email: 'ben@example.com', password: PASSWORD }).expect(
        200,
      );
      expect(login.body.memberships).toEqual([
        expect.objectContaining({ businessName: 'Acme', role: 'CAMPAIGN_MANAGER' }),
      ]);
      await post('/invitations/accept', { token, name: 'Ben', password: PASSWORD }).expect(400);

      const team = await as(ada).get('/team').expect(200);
      expect(team.body.members.map((m: { email: string }) => m.email)).toEqual([
        'ada@example.com',
        'ben@example.com',
      ]);
      expect(team.body.invitations).toEqual([]);
    });

    it('rejects a weak or breached password without using up the link', async () => {
      const ada = await owner();
      await invite(ada, 'ben@example.com', 'ANALYST').expect(201);
      const token = s.mailer.invitations[0]!.token;
      await post('/invitations/accept', { token, name: 'Ben', password: 'short' }).expect(422);
      await post('/invitations/accept', {
        token,
        name: 'Ben',
        password: 'password1234567',
      }).expect(422);
      await post('/invitations/accept', { token, name: 'Ben', password: PASSWORD }).expect(201);
    });

    it('refuses an unknown, expired or malformed token', async () => {
      const ada = await owner();
      await invite(ada, 'ben@example.com', 'ANALYST').expect(201);
      const token = s.mailer.invitations[0]!.token;
      await post('/invitations/accept', {
        token: 'x'.repeat(43),
        name: 'Ben',
        password: PASSWORD,
      }).expect(400);
      await post('/invitations/preview', { token: 'short' }).expect(400);
      s.advance(7 * DAY + 1000);
      const res = await post('/invitations/accept', {
        token,
        name: 'Ben',
        password: PASSWORD,
      }).expect(400);
      expect(res.body.error.code).toBe('INVALID_TOKEN');
    });

    it('lets an expired invitation be resent', async () => {
      const ada = await owner();
      const { body } = await invite(ada, 'ben@example.com', 'ANALYST').expect(201);
      s.advance(8 * DAY); // the session lapses too, so sign in again
      const again = await post('/login', { email: 'ada@example.com', password: PASSWORD }).expect(
        200,
      );
      const adaAgain = { cookie: cookieOf(again), csrf: again.body.csrfToken as string };
      // The pending list hides expired invitations, but the id can still be resent.
      await as(adaAgain).send('post', `/team/invitations/${body.invitationId}/resend`).expect(204);
      await post('/invitations/accept', {
        token: s.mailer.invitations[1]!.token,
        name: 'Ben',
        password: PASSWORD,
      }).expect(201);
    });

    it('tells the holder to sign in when the address already has an account', async () => {
      const ada = await owner();
      await owner('ben@example.com', 'Bens Shop');
      await invite(ada, 'ben@example.com', 'ANALYST').expect(201);
      const token = s.mailer.invitations[0]!.token;
      const preview = await post('/invitations/preview', { token }).expect(200);
      expect(preview.body).toMatchObject({ existingAccount: true, canSignIn: true });
      const res = await post('/invitations/accept', {
        token,
        name: 'Ben',
        password: 'a different long passphrase 7',
      }).expect(409);
      expect(res.body.error.code).toBe('EMAIL_TAKEN');
    });

    it('lets an existing business account join with their session, as a second business', async () => {
      const ada = await owner();
      const ben = await owner('ben@example.com', 'Bens Shop');
      await invite(ada, 'ben@example.com', 'MODERATOR').expect(201);
      const token = s.mailer.invitations[0]!.token;

      const res = await as(ben).send('post', '/invitations/join', { token }).expect(201);
      expect(res.body.membershipId).toMatch(/^[0-9a-f-]{36}$/);
      const session = await as(ben).get('/session').expect(200);
      expect(session.body.memberships.map((m: { businessName: string }) => m.businessName)).toEqual(
        ['Bens Shop', 'Acme'],
      );
      await as(ben).send('post', '/invitations/join', { token }).expect(400); // used
    });

    it('refuses a signed-in person whose address differs from the invitation', async () => {
      const ada = await owner();
      await invite(ada, 'ben@example.com', 'ANALYST').expect(201);
      const eve = await owner('eve@example.com', 'Rival');
      const res = await as(eve)
        .send('post', '/invitations/join', { token: s.mailer.invitations[0]!.token })
        .expect(403);
      expect(res.body.error.code).toBe('FORBIDDEN');
      // The link is untouched, so the real invitee can still use it.
      await post('/invitations/preview', { token: s.mailer.invitations[0]!.token }).expect(200);
    });

    it('refuses a participant account (it cannot manage a business)', async () => {
      const ada = await owner();
      await invite(ada, 'pat@example.com', 'ANALYST').expect(201);
      await post('/register-participant', {
        name: 'Pat',
        email: 'pat@example.com',
        password: PASSWORD,
        agreement,
      }).expect(202);
      const login = await post('/login', {
        email: 'pat@example.com',
        password: PASSWORD,
        portal: 'participant',
      }).expect(200);
      const token = s.mailer.invitations[0]!.token;
      const preview = await post('/invitations/preview', { token }).expect(200);
      expect(preview.body).toMatchObject({ existingAccount: true, canSignIn: false });
      await as({ cookie: cookieOf(login), csrf: login.body.csrfToken })
        .send('post', '/invitations/join', { token })
        .expect(403);
    });

    it('counts failed token guesses against the caller', async () => {
      for (let i = 0; i < 3; i++) {
        await post('/invitations/preview', { token: `${'g'.repeat(20)}${i}` }).expect(400);
      }
      await post('/invitations/preview', { token: 'h'.repeat(30) }).expect(429);
    });
  });
});
