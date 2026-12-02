import { NotFoundError } from '@/shared/errors';
import {
  AlreadyMemberError,
  EmailNotVerifiedError,
  EmailTakenError,
  WrongPortalError,
  ForbiddenError,
  InvalidCredentialsError,
  InvalidTokenError,
  PasswordConfirmationError,
  UnauthenticatedError,
  WeakPasswordError,
} from '../domain/errors';
import { normalizeEmail } from '../domain/email';
import { isLocked } from '../domain/login-throttle';
import { passwordProblems } from '../domain/password-policy';
import { absoluteExpiry, isSessionActive, shouldTouch } from '../domain/session-policy';
import { csrfTokenFor, generateToken, hashToken } from '../domain/tokens';
import { uuidv7 } from '@/shared/uuid';
import type {
  AccountType,
  BreachedPasswordChecker,
  Clock,
  IdentityRepository,
  LoginRateLimiter,
  Mailer,
  MembershipSummary,
  PasswordHasher,
  Role,
  SessionRecord,
} from './ports';

export type AuthDeps = {
  repo: IdentityRepository;
  hasher: PasswordHasher;
  breached: BreachedPasswordChecker;
  mailer: Mailer;
  loginLimiter: LoginRateLimiter;
  registerLimiter: LoginRateLimiter;
  /** Resend: per client IP (hourly), per address (hourly) and per address (short cooldown). */
  resendIpLimiter: LoginRateLimiter;
  resendEmailLimiter: LoginRateLimiter;
  resendCooldown: LoginRateLimiter;
  /** Invitations (and resends) per business per hour. */
  inviteLimiter: LoginRateLimiter;
  csrfSecret: string;
  clock?: Clock;
};

export type AuthContext = {
  sessionId: string;
  userId: string;
  accountType: AccountType;
  email: string;
  name: string;
  emailVerified: boolean;
  active: SessionRecord['active'];
  csrfToken: string;
};

export type AccountView = {
  user: {
    name: string;
    email: string;
    emailVerified: boolean;
    accountType: AccountType;
    createdAt: string;
  };
  business: {
    name: string;
    status: string;
    role: Role;
    /** Whether the person may rename the business. */
    canEdit: boolean;
    createdAt: string;
  } | null;
};

const BUSINESS_EDITORS: readonly Role[] = ['BUSINESS_OWNER', 'BUSINESS_ADMINISTRATOR'];

const INVITATION_TTL_MS = 7 * 24 * 60 * 60 * 1000;

/** Roles a person may hand out when inviting. Nobody invites an Owner; only an Owner invites an Administrator. */
function invitableRoles(inviter: Role): Role[] {
  const below: Role[] = ['CAMPAIGN_MANAGER', 'CAMPAIGN_OPERATOR', 'ANALYST', 'MODERATOR'];
  return inviter === 'BUSINESS_OWNER' ? ['BUSINESS_ADMINISTRATOR', ...below] : below;
}

export type TeamView = {
  members: Array<{
    membershipId: string;
    name: string;
    email: string;
    role: Role;
    joinedAt: string;
    isYou: boolean;
  }>;
  invitations: Array<{
    invitationId: string;
    email: string;
    role: Role;
    invitedBy: string;
    expiresAt: string;
    createdAt: string;
  }>;
  /** Roles the signed-in person may offer in a new invitation. */
  invitableRoles: Role[];
};

export type InvitationView = {
  businessName: string;
  email: string;
  role: Role;
  /** An account already uses this address: sign in to join instead of creating one. */
  existingAccount: boolean;
  /** The existing account can manage a business (a participant account cannot). */
  canSignIn: boolean;
};

export type IssuedSession = {
  /** Opaque token for the __Host-sid cookie. */
  token: string;
  /** Absolute expiry, for the cookie Max-Age. */
  expiresAt: Date;
  csrfToken: string;
};

const VERIFICATION_TTL_MS = 24 * 60 * 60 * 1000;
const PASSWORD_RESET_TTL_MS = 60 * 60 * 1000;

export class AuthService {
  private readonly now: Clock;

  constructor(private readonly deps: AuthDeps) {
    this.now = deps.clock ?? (() => new Date());
  }

  /** Shared by both registration flows: throttle, normalise, and vet + hash the password. */
  private async prepareRegistration(input: { email: string; password: string; ip: string }) {
    this.deps.registerLimiter.assertAllowed(input.ip);
    this.deps.registerLimiter.recordFailure(input.ip); // counts every attempt

    const email = normalizeEmail(input.email);
    const problems = passwordProblems(input.password, email);
    if (problems.length === 0 && (await this.deps.breached.isBreached(input.password))) {
      problems.push('has appeared in a known data breach; choose a different password');
    }
    if (problems.length > 0) throw new WeakPasswordError(problems);

    return { email, passwordHash: await this.deps.hasher.hash(input.password) };
  }

  /** Participant account: an identity only. No business, no membership (ADR-P001). */
  async registerParticipant(input: {
    name: string;
    email: string;
    password: string;
    agreementVersion: string;
    ip: string;
  }): Promise<void> {
    const { email, passwordHash } = await this.prepareRegistration(input);
    // No verification email and no verification gate: a participant can sign in straight away and
    // may verify the address later from their account (sendOwnVerification). An address that
    // already has an account is rejected (EMAIL_TAKEN) instead of reported as success, so nobody is
    // told "account created" for a password that was never stored. Probing is bounded by the
    // per-IP register limiter.
    const result = await this.deps.repo.registerParticipant({
      userId: uuidv7(this.now().getTime()),
      email,
      name: input.name.trim(),
      passwordHash,
      agreementVersion: input.agreementVersion,
    });
    if (result === 'exists') throw new EmailTakenError();
  }

  async register(input: {
    name: string;
    email: string;
    password: string;
    businessName: string;
    agreementVersion: string;
    ip: string;
  }): Promise<void> {
    const { email, passwordHash } = await this.prepareRegistration(input);
    const now = this.now();
    const verificationToken = generateToken();
    const result = await this.deps.repo.registerOwner({
      userId: uuidv7(now.getTime()),
      tenantId: uuidv7(now.getTime()),
      membershipId: uuidv7(now.getTime()),
      email,
      name: input.name.trim(),
      passwordHash,
      businessName: input.businessName.trim(),
      agreementVersion: input.agreementVersion,
      verificationTokenHash: hashToken(verificationToken),
      verificationExpiresAt: new Date(now.getTime() + VERIFICATION_TTL_MS),
    });
    if (result === 'exists') throw new EmailTakenError();
    await this.deps.mailer.sendVerificationEmail(email, verificationToken);
  }

  /**
   * Sends another verification link to an address that registered but never verified. The caller
   * always gets the same answer, whether or not the address has an account, so this cannot be used
   * to find out who is registered (UI-CPY-03). Limits are keyed on the address string itself, so
   * they apply identically to unknown addresses. The mail is sent in the background so response
   * time does not reveal whether anything was sent.
   */
  async resendVerification(input: { email: string; ip: string }): Promise<void> {
    const email = normalizeEmail(input.email);
    const {
      resendIpLimiter: ip,
      resendEmailLimiter: perEmail,
      resendCooldown: cooldown,
    } = this.deps;
    ip.assertAllowed(input.ip);
    cooldown.assertAllowed(email);
    perEmail.assertAllowed(email);
    ip.recordFailure(input.ip);
    cooldown.recordFailure(email);
    perEmail.recordFailure(email);

    const user = await this.deps.repo.findLoginUser(email);
    if (!user || user.emailVerifiedAt) return;
    const now = this.now();
    const token = generateToken();
    await this.deps.repo.createEmailVerification(
      user.id,
      hashToken(token),
      new Date(now.getTime() + VERIFICATION_TTL_MS),
    );
    void this.deps.mailer.sendVerificationEmail(email, token).catch(() => {
      // Never log the address (R-PRV-06); the failure is visible as a missing email and a warning.
      console.warn('[mail] resend verification email failed');
    });
  }

  /**
   * A signed-in person asks for a verification link for their own address (optional for
   * participants). Same limits as the public resend, keyed on their address and IP; the mail is
   * awaited here because the caller is authenticated and can be told it failed.
   */
  /**
   * Step-up for a sensitive action by a signed-in person (for example claiming a reward): proves they still
   * know the password. Wrong attempts count toward the same account lockout as sign-in and are limited per
   * person, so a stolen session cannot be used to guess the password.
   */
  async confirmPassword(ctx: AuthContext, password: string): Promise<void> {
    const key = `confirm:${ctx.userId}`;
    this.deps.loginLimiter.assertAllowed(key);
    const email = normalizeEmail(ctx.email);
    const now = this.now();
    const user = await this.deps.repo.findLoginUser(email);
    const ok = await this.deps.hasher.verify(user?.passwordHash ?? null, password);
    const locked = !!user && isLocked(user.lockedUntil, now);
    if (!user || !user.passwordHash || !ok || locked) {
      this.deps.loginLimiter.recordFailure(key);
      if (user && !locked) await this.deps.repo.recordLoginFailure(email, now);
      throw new PasswordConfirmationError();
    }
    this.deps.loginLimiter.reset(key);
  }

  async sendOwnVerification(
    ctx: AuthContext,
    ip: string,
  ): Promise<{ status: 'sent' | 'already_verified' }> {
    if (ctx.emailVerified) return { status: 'already_verified' };
    const email = normalizeEmail(ctx.email);
    const {
      resendIpLimiter: ipLimit,
      resendEmailLimiter: perEmail,
      resendCooldown: cooldown,
    } = this.deps;
    ipLimit.assertAllowed(ip);
    cooldown.assertAllowed(email);
    perEmail.assertAllowed(email);
    ipLimit.recordFailure(ip);
    cooldown.recordFailure(email);
    perEmail.recordFailure(email);
    const token = generateToken();
    await this.deps.repo.createEmailVerification(
      ctx.userId,
      hashToken(token),
      new Date(this.now().getTime() + VERIFICATION_TTL_MS),
    );
    await this.deps.mailer.sendVerificationEmail(email, token);
    return { status: 'sent' };
  }

  /**
   * "Forgot password": always answers the same way, whether or not the address has an account (no
   * enumeration, UI-CPY-03). Limits are keyed on the address string itself and on the client IP, so
   * they apply identically to unknown addresses. The email is sent in the background so response
   * time does not reveal whether anything was sent.
   */
  async forgotPassword(input: { email: string; ip: string }): Promise<void> {
    const email = normalizeEmail(input.email);
    const {
      resendIpLimiter: ipLimit,
      resendEmailLimiter: perEmail,
      resendCooldown: cooldown,
    } = this.deps;
    const ipKey = `pw:${input.ip}`;
    const emailKey = `pw:${email}`;
    ipLimit.assertAllowed(ipKey);
    cooldown.assertAllowed(emailKey);
    perEmail.assertAllowed(emailKey);
    ipLimit.recordFailure(ipKey);
    cooldown.recordFailure(emailKey);
    perEmail.recordFailure(emailKey);

    const user = await this.deps.repo.findLoginUser(email);
    if (!user) return;
    const token = generateToken();
    await this.deps.repo.createPasswordReset(
      user.id,
      hashToken(token),
      new Date(this.now().getTime() + PASSWORD_RESET_TTL_MS),
    );
    void this.deps.mailer.sendPasswordResetEmail(email, token).catch(() => {
      console.warn('[mail] password reset email failed'); // never log the address (R-PRV-06)
    });
  }

  /**
   * Sets a new password from an emailed token. The token is checked before the password is vetted
   * but only consumed once the password is accepted, so a rejected (weak or breached) password does
   * not burn the link. All sessions are revoked, so whoever had access with the old password is out.
   */
  async resetPassword(input: {
    token: string;
    password: string;
    ip: string;
  }): Promise<{ accountType: AccountType }> {
    const ipKey = `reset:${input.ip}`;
    this.deps.loginLimiter.assertAllowed(ipKey);
    const now = this.now();
    const tokenHash = hashToken(input.token);

    const owner = await this.deps.repo.peekPasswordReset(tokenHash, now);
    if (!owner) {
      this.deps.loginLimiter.recordFailure(ipKey); // guessing tokens costs attempts
      throw new InvalidTokenError();
    }
    const problems = passwordProblems(input.password, owner.email);
    if (problems.length === 0 && (await this.deps.breached.isBreached(input.password))) {
      problems.push('has appeared in a known data breach; choose a different password');
    }
    if (problems.length > 0) throw new WeakPasswordError(problems);

    const done = await this.deps.repo.completePasswordReset({
      tokenHash,
      passwordHash: await this.deps.hasher.hash(input.password),
      now,
    });
    if (!done) throw new InvalidTokenError(); // used or expired between the check and now
    void this.deps.mailer.sendPasswordChangedEmail(done.email).catch(() => {
      console.warn('[mail] password changed notice failed');
    });
    return { accountType: done.accountType };
  }

  async verifyEmail(token: string): Promise<void> {
    const ok = await this.deps.repo.consumeEmailVerification(hashToken(token), this.now());
    if (!ok) throw new InvalidTokenError();
  }

  async login(input: {
    email: string;
    password: string;
    portal?: 'participant' | 'business';
    ip: string;
  }): Promise<{
    session: IssuedSession;
    memberships: MembershipSummary[];
    accountType: AccountType;
  }> {
    this.deps.loginLimiter.assertAllowed(input.ip);
    const email = normalizeEmail(input.email);
    const now = this.now();

    const user = await this.deps.repo.findLoginUser(email);
    // Always verify (against a dummy hash for unknown users) so timing does not reveal accounts.
    const passwordOk = await this.deps.hasher.verify(user?.passwordHash ?? null, input.password);
    const locked = !!user && isLocked(user.lockedUntil, now);

    if (!user || !user.passwordHash || !passwordOk || locked) {
      this.deps.loginLimiter.recordFailure(input.ip);
      // A locked account gets the same generic response and no further counter movement.
      if (user && !locked) await this.deps.repo.recordLoginFailure(email, now);
      throw new InvalidCredentialsError();
    }
    // Only businesses must verify their address before signing in; participants may verify later.
    if (!user.emailVerifiedAt && user.accountType === 'BUSINESS') throw new EmailNotVerifiedError();
    // Only after the password is proven, so this never reveals whether an address has an account.
    if (
      user.accountType !==
      ((input.portal ?? 'business') === 'participant' ? 'PARTICIPANT' : 'BUSINESS')
    ) {
      throw new WrongPortalError(user.accountType);
    }

    this.deps.loginLimiter.reset(input.ip);
    const session = this.newSession(now);
    const memberships = await this.deps.repo.startSession(user.id, session.record, now);
    return { session: session.issued, memberships, accountType: user.accountType };
  }

  /** Resolves a cookie token to an authenticated context, or null. Refreshes last-seen. */
  async authenticate(token: string): Promise<AuthContext | null> {
    const tokenHash = hashToken(token);
    const record = await this.deps.repo.findSession(tokenHash);
    const now = this.now();
    if (!record || !isSessionActive(record, now)) return null;
    if (shouldTouch(record.lastSeenAt, now)) {
      await this.deps.repo.touchSession(record.userId, record.sessionId, now);
    }
    return {
      sessionId: record.sessionId,
      userId: record.userId,
      accountType: record.user.accountType,
      email: record.user.email,
      name: record.user.name,
      emailVerified: record.user.emailVerified,
      active: record.active,
      csrfToken: csrfTokenFor(this.deps.csrfSecret, tokenHash),
    };
  }

  async logout(ctx: AuthContext): Promise<void> {
    await this.deps.repo.revokeSession(ctx.userId, ctx.sessionId, this.now());
  }

  /** The person's own account, plus the business they are working in (business accounts only). */
  async account(ctx: AuthContext): Promise<AccountView> {
    const [user, business] = await Promise.all([
      this.deps.repo.getAccount(ctx.userId),
      ctx.active ? this.deps.repo.getBusiness(ctx.userId, ctx.active.tenantId) : null,
    ]);
    if (!user) throw new UnauthenticatedError();
    return {
      user: {
        name: user.name,
        email: user.email,
        emailVerified: user.emailVerifiedAt !== null,
        accountType: user.accountType,
        createdAt: user.createdAt.toISOString(),
      },
      business:
        business && ctx.active
          ? {
              name: business.name,
              status: business.status,
              role: ctx.active.role,
              canEdit: BUSINESS_EDITORS.includes(ctx.active.role),
              createdAt: business.createdAt.toISOString(),
            }
          : null,
    };
  }

  async updateName(ctx: AuthContext, name: string): Promise<void> {
    await this.deps.repo.updateName(ctx.userId, name);
  }

  /**
   * Change the password while signed in. Needs the current password (step-up, counted against the same
   * lockout as sign-in), applies the same rules as sign-up, signs every other device out and tells the
   * person by email.
   */
  async changePassword(ctx: AuthContext, current: string, next: string): Promise<void> {
    await this.confirmPassword(ctx, current);
    const problems = passwordProblems(next, ctx.email);
    if (problems.length === 0 && next === current) {
      problems.push('must be different from the current password');
    }
    if (problems.length === 0 && (await this.deps.breached.isBreached(next))) {
      problems.push('has appeared in a known data breach; choose a different password');
    }
    if (problems.length > 0) throw new WeakPasswordError(problems);
    await this.deps.repo.changePassword({
      userId: ctx.userId,
      passwordHash: await this.deps.hasher.hash(next),
      keepSessionId: ctx.sessionId,
      now: this.now(),
    });
    void this.deps.mailer.sendPasswordChangedEmail(ctx.email).catch(() => {
      console.warn('[mail] password changed notice failed');
    });
  }

  /** Owners and administrators may rename the business they are working in. */
  async renameBusiness(ctx: AuthContext, name: string): Promise<void> {
    if (!ctx.active || !BUSINESS_EDITORS.includes(ctx.active.role)) throw new ForbiddenError();
    await this.deps.repo.renameBusiness(ctx.userId, ctx.active.tenantId, name);
  }

  async profile(ctx: AuthContext): Promise<{ memberships: MembershipSummary[] }> {
    return { memberships: await this.deps.repo.listMemberships(ctx.userId) };
  }

  /**
   * Switching tenant is a privilege change: the session id/token is rotated and so is the CSRF
   * token (R-IAM-01, R-TEN-12). The absolute expiry of the original session is kept.
   */
  async switchTenant(token: string, membershipId: string): Promise<IssuedSession> {
    const current = await this.deps.repo.findSession(hashToken(token));
    const now = this.now();
    if (!current || !isSessionActive(current, now)) throw new UnauthenticatedError();
    const next = this.newSession(now, current.expiresAt);
    const ok = await this.deps.repo.rotateSession(
      current.userId,
      current,
      next.record,
      membershipId,
      now,
    );
    if (!ok) throw new ForbiddenError('Not a member of that business');
    return next.issued;
  }

  /** Only owners and administrators manage the team; returns the active membership. */
  private requireTeamManager(ctx: AuthContext): NonNullable<AuthContext['active']> {
    if (!ctx.active || !BUSINESS_EDITORS.includes(ctx.active.role)) throw new ForbiddenError();
    return ctx.active;
  }

  async listTeam(ctx: AuthContext): Promise<TeamView> {
    const active = this.requireTeamManager(ctx);
    const now = this.now();
    const team = await this.deps.repo.listTeam(ctx.userId, active.tenantId, now);
    return {
      members: team.members.map((m) => ({
        membershipId: m.membershipId,
        name: m.name,
        email: m.email,
        role: m.role,
        joinedAt: m.joinedAt.toISOString(),
        isYou: m.userId === ctx.userId,
      })),
      invitations: team.invitations.map((i) => ({
        invitationId: i.invitationId,
        email: i.email,
        role: i.role,
        invitedBy: i.invitedByName,
        expiresAt: i.expiresAt.toISOString(),
        createdAt: i.createdAt.toISOString(),
      })),
      invitableRoles: invitableRoles(active.role),
    };
  }

  /**
   * Invites an address to the active business. Owners can invite every role except Owner (ownership
   * transfer is a separate flow); administrators can invite the roles below Administrator.
   */
  async inviteMember(
    ctx: AuthContext,
    input: { email: string; role: Role },
  ): Promise<{ invitationId: string }> {
    const active = this.requireTeamManager(ctx);
    if (!invitableRoles(active.role).includes(input.role)) throw new ForbiddenError();
    this.deps.inviteLimiter.assertAllowed(active.tenantId);
    this.deps.inviteLimiter.recordFailure(active.tenantId); // counts every invitation sent

    const email = normalizeEmail(input.email);
    const now = this.now();
    const token = generateToken();
    const invitationId = uuidv7(now.getTime());
    const outcome = await this.deps.repo.createInvitation({
      invitationId,
      tenantId: active.tenantId,
      invitedBy: ctx.userId,
      email,
      role: input.role,
      tokenHash: hashToken(token),
      expiresAt: new Date(now.getTime() + INVITATION_TTL_MS),
      now,
    });
    if (outcome === 'already_member') throw new AlreadyMemberError();
    await this.sendInvitation(ctx.userId, active.tenantId, email, token);
    return { invitationId };
  }

  /** Sends a fresh link for a pending invitation; the old link stops working. */
  async resendInvitation(ctx: AuthContext, invitationId: string): Promise<void> {
    const active = this.requireTeamManager(ctx);
    this.deps.inviteLimiter.assertAllowed(active.tenantId);
    this.deps.inviteLimiter.recordFailure(active.tenantId);
    const now = this.now();
    const token = generateToken();
    const inv = await this.deps.repo.reissueInvitation({
      userId: ctx.userId,
      tenantId: active.tenantId,
      invitationId,
      tokenHash: hashToken(token),
      expiresAt: new Date(now.getTime() + INVITATION_TTL_MS),
      now,
    });
    if (!inv) throw new NotFoundError('Invitation not found');
    await this.sendInvitation(ctx.userId, active.tenantId, inv.email, token);
  }

  async revokeInvitation(ctx: AuthContext, invitationId: string): Promise<void> {
    const active = this.requireTeamManager(ctx);
    const ok = await this.deps.repo.revokeInvitation({
      userId: ctx.userId,
      tenantId: active.tenantId,
      invitationId,
      now: this.now(),
    });
    if (!ok) throw new NotFoundError('Invitation not found');
  }

  private async sendInvitation(userId: string, tenantId: string, email: string, token: string) {
    const business = await this.deps.repo.getBusiness(userId, tenantId);
    void this.deps.mailer.sendInvitationEmail(email, token, business?.name ?? '').catch(() => {
      console.warn('[mail] invitation email failed'); // never log the address (R-PRV-06)
    });
  }

  /** What the invited person sees when they open the link. Guessing tokens costs attempts. */
  private async openInvitation(token: string, ip: string) {
    const ipKey = `invite:${ip}`;
    this.deps.loginLimiter.assertAllowed(ipKey);
    const now = this.now();
    const tokenHash = hashToken(token);
    const preview = await this.deps.repo.peekInvitation(tokenHash, now);
    if (!preview) {
      this.deps.loginLimiter.recordFailure(ipKey);
      throw new InvalidTokenError();
    }
    return { preview, tokenHash, now };
  }

  async previewInvitation(token: string, ip: string): Promise<InvitationView> {
    const { preview } = await this.openInvitation(token, ip);
    return {
      businessName: preview.businessName,
      email: preview.email,
      role: preview.role,
      existingAccount: preview.existingAccount !== null,
      // A participant account cannot manage a business; they need another address.
      canSignIn: preview.existingAccount === 'BUSINESS',
    };
  }

  /** The invited person has no account yet: they choose a password and join in one step. */
  async acceptInvitation(input: {
    token: string;
    name: string;
    password: string;
    ip: string;
  }): Promise<void> {
    const { preview, tokenHash, now } = await this.openInvitation(input.token, input.ip);
    if (preview.existingAccount) throw new EmailTakenError(); // they sign in and join instead
    const problems = passwordProblems(input.password, preview.email);
    if (problems.length === 0 && (await this.deps.breached.isBreached(input.password))) {
      problems.push('has appeared in a known data breach; choose a different password');
    }
    if (problems.length > 0) throw new WeakPasswordError(problems);

    const result = await this.deps.repo.acceptInvitation({
      tokenHash,
      tenantId: preview.tenantId,
      now,
      membershipId: uuidv7(now.getTime()),
      userId: uuidv7(now.getTime()),
      newUser: {
        name: input.name.trim(),
        email: preview.email,
        passwordHash: await this.deps.hasher.hash(input.password),
      },
    });
    if (result === 'invalid') throw new InvalidTokenError(); // used or revoked since it was opened
    if (result === 'exists') throw new EmailTakenError();
  }

  /** A signed-in business account joins; the invitation must have been sent to their address. */
  async joinWithInvitation(
    ctx: AuthContext,
    input: { token: string; ip: string },
  ): Promise<{ membershipId: string }> {
    const { preview, tokenHash, now } = await this.openInvitation(input.token, input.ip);
    if (ctx.accountType !== 'BUSINESS' || normalizeEmail(ctx.email) !== preview.email) {
      throw new ForbiddenError('This invitation was sent to a different address');
    }
    const membershipId = uuidv7(now.getTime());
    const result = await this.deps.repo.acceptInvitation({
      tokenHash,
      tenantId: preview.tenantId,
      now,
      membershipId,
      userId: ctx.userId,
    });
    if (result !== 'joined') throw new InvalidTokenError();
    return { membershipId };
  }

  private newSession(now: Date, expiresAt: Date = absoluteExpiry(now)) {
    const token = generateToken();
    const tokenHash = hashToken(token);
    return {
      record: { sessionId: uuidv7(now.getTime()), tokenHash, expiresAt },
      issued: {
        token,
        expiresAt,
        csrfToken: csrfTokenFor(this.deps.csrfSecret, tokenHash),
      } satisfies IssuedSession,
    };
  }
}
