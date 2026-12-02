import type { PrismaClient } from '@/generated/prisma/client';
import { setIdentityUser, withIdentity, type TenantTx } from '@/shared/database';
import { ConflictError } from '@/shared/errors';
import { TransactionConflictError } from '@/shared/database/errors';
import { uuidv7 } from '@/shared/uuid';
import type {
  AcceptInvitationInput,
  AccountRecord,
  BusinessRecord,
  IdentityRepository,
  InvitationPreview,
  LoginUser,
  MembershipSummary,
  NewInvitation,
  NewSession,
  PendingInvitation,
  RegisterOwnerInput,
  RegisterParticipantInput,
  ResetOwner,
  Role,
  SessionRecord,
  TeamMember,
} from '../application/ports';
import { UnauthenticatedError } from '../domain/errors';
import { LOCK_THRESHOLD, lockedUntil } from '../domain/login-throttle';

const FAILURE_WINDOW_MS = 15 * 60 * 1000;

type AuditEntry = {
  tenantId: string | null;
  actorId: string | null;
  action: string;
  targetType?: string;
  targetId?: string;
  /** Identifiers and versions only; never PII (R-PRV-06). */
  metadata?: Record<string, string>;
};

/** Audit rows hold identifiers only, never PII (R-SEC-04, R-PRV-06). INSERT-only, so no RETURNING. */
const audit = (tx: TenantTx, e: AuditEntry) =>
  tx.$executeRaw`INSERT INTO audit_log (id, tenant_id, actor_id, action, target_type, target_id, metadata)
    VALUES (${uuidv7()}::uuid, ${e.tenantId}::uuid, ${e.actorId}::uuid, ${e.action},
            ${e.targetType ?? null}, ${e.targetId ?? null}::uuid,
            ${JSON.stringify(e.metadata ?? {})}::jsonb)`;

async function membershipsOf(tx: TenantTx, userId: string): Promise<MembershipSummary[]> {
  const memberships = await tx.membership.findMany({
    where: { userId, deletedAt: null },
    orderBy: { createdAt: 'asc' },
  });
  if (memberships.length === 0) return [];
  const businesses = await tx.business.findMany({
    where: { id: { in: memberships.map((m) => m.tenantId) } },
  });
  const names = new Map(businesses.map((b) => [b.id, b.name]));
  return memberships.map((m) => ({
    membershipId: m.id,
    tenantId: m.tenantId,
    businessName: names.get(m.tenantId) ?? '',
    role: m.role,
  }));
}

/**
 * A unique violation (the email index is the arbiter, R-DAT-08). TransactionConflictError is also a
 * ConflictError but means a transient write conflict, not a taken address, so it is re-thrown.
 */
function isDuplicate(err: unknown): boolean {
  return err instanceof ConflictError && !(err instanceof TransactionConflictError);
}

/** All access goes through withIdentity so RLS scopes every statement (identity or tenant). */
export class PrismaIdentityRepository implements IdentityRepository {
  constructor(private readonly db: PrismaClient) {}

  async registerParticipant(input: RegisterParticipantInput): Promise<'created' | 'exists'> {
    try {
      await withIdentity(this.db, { userId: input.userId }, async (tx) => {
        await tx.user.create({
          data: {
            id: input.userId,
            email: input.email,
            name: input.name,
            accountType: 'PARTICIPANT',
            passwordHash: input.passwordHash,
          },
        });
        if (input.verificationTokenHash && input.verificationExpiresAt) {
          await tx.emailVerification.create({
            data: {
              userId: input.userId,
              tokenHash: input.verificationTokenHash,
              expiresAt: input.verificationExpiresAt,
            },
          });
        }
        await audit(tx, {
          tenantId: null,
          actorId: input.userId,
          action: 'auth.participant_registered',
          targetType: 'user',
          targetId: input.userId,
          metadata: { agreementVersion: input.agreementVersion },
        });
      });
      return 'created';
    } catch (err) {
      if (isDuplicate(err)) return 'exists';
      throw err;
    }
  }

  listTeam(
    userId: string,
    tenantId: string,
    now: Date,
  ): Promise<{ members: TeamMember[]; invitations: PendingInvitation[] }> {
    return withIdentity(this.db, { userId, tenantId }, async (tx) => {
      const memberships = await tx.membership.findMany({
        where: { tenantId, deletedAt: null },
        orderBy: { createdAt: 'asc' },
      });
      const invitations = await tx.businessInvitation.findMany({
        where: { tenantId, acceptedAt: null, revokedAt: null, expiresAt: { gt: now } },
        orderBy: { createdAt: 'desc' },
      });
      const ids = [
        ...new Set([...memberships.map((m) => m.userId), ...invitations.map((i) => i.invitedBy)]),
      ];
      const users = await tx.user.findMany({ where: { id: { in: ids } } });
      const byId = new Map(users.map((u) => [u.id, u]));
      return {
        members: memberships.flatMap((m) => {
          const u = byId.get(m.userId);
          return u
            ? [
                {
                  membershipId: m.id,
                  userId: m.userId,
                  name: u.name,
                  email: u.email,
                  role: m.role as Role,
                  joinedAt: m.createdAt,
                },
              ]
            : [];
        }),
        invitations: invitations.map((i) => ({
          invitationId: i.id,
          email: i.email,
          role: i.role as Role,
          invitedByName: byId.get(i.invitedBy)?.name ?? '',
          expiresAt: i.expiresAt,
          createdAt: i.createdAt,
        })),
      };
    });
  }

  createInvitation(input: NewInvitation): Promise<'created' | 'already_member'> {
    return withIdentity(
      this.db,
      { userId: input.invitedBy, tenantId: input.tenantId },
      async (tx) => {
        const member = await tx.membership.findFirst({
          where: { tenantId: input.tenantId, deletedAt: null, user: { email: input.email } },
        });
        if (member) return 'already_member';
        // Only one invitation per address stays valid: an older pending one is replaced.
        await tx.businessInvitation.updateMany({
          where: {
            tenantId: input.tenantId,
            email: input.email,
            acceptedAt: null,
            revokedAt: null,
          },
          data: { revokedAt: input.now },
        });
        await tx.businessInvitation.create({
          data: {
            id: input.invitationId,
            tenantId: input.tenantId,
            email: input.email,
            role: input.role,
            tokenHash: input.tokenHash,
            invitedBy: input.invitedBy,
            expiresAt: input.expiresAt,
          },
        });
        await audit(tx, {
          tenantId: input.tenantId,
          actorId: input.invitedBy,
          action: 'team.member_invited',
          targetType: 'invitation',
          targetId: input.invitationId,
          metadata: { role: input.role },
        });
        return 'created';
      },
    );
  }

  reissueInvitation(input: {
    userId: string;
    tenantId: string;
    invitationId: string;
    tokenHash: string;
    expiresAt: Date;
    now: Date;
  }): Promise<{ email: string; role: Role } | null> {
    return withIdentity(this.db, { userId: input.userId, tenantId: input.tenantId }, async (tx) => {
      const inv = await tx.businessInvitation.findFirst({
        where: {
          id: input.invitationId,
          tenantId: input.tenantId,
          acceptedAt: null,
          revokedAt: null,
        },
      });
      if (!inv) return null;
      await tx.businessInvitation.update({
        where: { id: inv.id },
        data: { tokenHash: input.tokenHash, expiresAt: input.expiresAt },
      });
      await audit(tx, {
        tenantId: input.tenantId,
        actorId: input.userId,
        action: 'team.invitation_resent',
        targetType: 'invitation',
        targetId: inv.id,
      });
      return { email: inv.email, role: inv.role as Role };
    });
  }

  revokeInvitation(input: {
    userId: string;
    tenantId: string;
    invitationId: string;
    now: Date;
  }): Promise<boolean> {
    return withIdentity(this.db, { userId: input.userId, tenantId: input.tenantId }, async (tx) => {
      const res = await tx.businessInvitation.updateMany({
        where: {
          id: input.invitationId,
          tenantId: input.tenantId,
          acceptedAt: null,
          revokedAt: null,
        },
        data: { revokedAt: input.now },
      });
      if (res.count !== 1) return false;
      await audit(tx, {
        tenantId: input.tenantId,
        actorId: input.userId,
        action: 'team.invitation_revoked',
        targetType: 'invitation',
        targetId: input.invitationId,
      });
      return true;
    });
  }

  peekInvitation(tokenHash: string, now: Date): Promise<InvitationPreview | null> {
    return withIdentity(this.db, { inviteTokenHash: tokenHash }, async (tx) => {
      const inv = await tx.businessInvitation.findUnique({ where: { tokenHash } });
      if (!inv || inv.acceptedAt || inv.revokedAt || inv.expiresAt <= now) return null;
      // Holding the token lets the person see the business name and whether the address has an account.
      await tx.$executeRaw`SELECT set_config('app.tenant_id', ${inv.tenantId}, true)`;
      await tx.$executeRaw`SELECT set_config('app.login_email', ${inv.email}, true)`;
      const business = await tx.business.findUnique({ where: { id: inv.tenantId } });
      const user = await tx.user.findUnique({ where: { email: inv.email } });
      return {
        invitationId: inv.id,
        tenantId: inv.tenantId,
        businessName: business?.name ?? '',
        email: inv.email,
        role: inv.role as Role,
        existingAccount: user ? user.accountType : null,
      };
    });
  }

  async acceptInvitation(input: AcceptInvitationInput): Promise<'joined' | 'invalid' | 'exists'> {
    const { tokenHash, tenantId, userId, now } = input;
    try {
      return await withIdentity(
        this.db,
        { userId, tenantId, inviteTokenHash: tokenHash },
        async (tx) => {
          const inv = await tx.businessInvitation.findUnique({ where: { tokenHash } });
          if (!inv || inv.tenantId !== tenantId) return 'invalid';
          // Conditional update: only one caller can use the invitation.
          const claimed = await tx.businessInvitation.updateMany({
            where: { id: inv.id, acceptedAt: null, revokedAt: null, expiresAt: { gt: now } },
            data: { acceptedAt: now },
          });
          if (claimed.count !== 1) return 'invalid';
          if (input.newUser) {
            await tx.user.create({
              data: {
                id: userId,
                email: input.newUser.email,
                name: input.newUser.name,
                accountType: 'BUSINESS',
                passwordHash: input.newUser.passwordHash,
                emailVerifiedAt: now, // the link proved they own the address
              },
            });
          }
          const already = await tx.membership.findFirst({
            where: { userId, tenantId, deletedAt: null },
          });
          if (!already) {
            await tx.membership.create({
              data: { id: input.membershipId, tenantId, userId, role: inv.role },
            });
          }
          await audit(tx, {
            tenantId,
            actorId: userId,
            action: 'team.invitation_accepted',
            targetType: 'invitation',
            targetId: inv.id,
            metadata: { role: inv.role, newAccount: input.newUser ? 'true' : 'false' },
          });
          return 'joined';
        },
      );
    } catch (err) {
      if (input.newUser && isDuplicate(err)) return 'exists';
      throw err;
    }
  }

  createEmailVerification(userId: string, tokenHash: string, expiresAt: Date): Promise<void> {
    return withIdentity(this.db, { userId }, async (tx) => {
      await tx.emailVerification.create({ data: { userId, tokenHash, expiresAt } });
      await audit(tx, {
        tenantId: null,
        actorId: userId,
        action: 'auth.verification_resent',
        targetType: 'user',
        targetId: userId,
      });
    });
  }

  createPasswordReset(userId: string, tokenHash: string, expiresAt: Date): Promise<void> {
    return withIdentity(this.db, { userId }, async (tx) => {
      await tx.passwordReset.create({ data: { userId, tokenHash, expiresAt } });
      await audit(tx, {
        tenantId: null,
        actorId: userId,
        action: 'auth.password_reset_requested',
        targetType: 'user',
        targetId: userId,
      });
    });
  }

  peekPasswordReset(tokenHash: string, now: Date): Promise<ResetOwner | null> {
    return withIdentity(this.db, { resetTokenHash: tokenHash }, async (tx) => {
      const r = await tx.passwordReset.findUnique({ where: { tokenHash } });
      if (!r || r.usedAt || r.expiresAt <= now) return null;
      await setIdentityUser(tx, r.userId);
      const u = await tx.user.findUnique({ where: { id: r.userId } });
      return u ? { userId: u.id, email: u.email, accountType: u.accountType } : null;
    });
  }

  completePasswordReset(input: {
    tokenHash: string;
    passwordHash: string;
    now: Date;
  }): Promise<ResetOwner | null> {
    const { tokenHash, passwordHash, now } = input;
    return withIdentity(this.db, { resetTokenHash: tokenHash }, async (tx) => {
      const r = await tx.passwordReset.findUnique({ where: { tokenHash } });
      if (!r) return null;
      await setIdentityUser(tx, r.userId);
      // The conditional update is the single-use guard: only one concurrent redeemer matches.
      const { count } = await tx.passwordReset.updateMany({
        where: { id: r.id, usedAt: null, expiresAt: { gt: now } },
        data: { usedAt: now },
      });
      if (count !== 1) return null;
      const user = await tx.user.findUniqueOrThrow({ where: { id: r.userId } });
      await tx.user.update({
        where: { id: r.userId },
        data: {
          passwordHash,
          emailVerifiedAt: user.emailVerifiedAt ?? now,
          failedLoginCount: 0,
          lockedUntil: null,
          lastFailedLoginAt: null,
        },
      });
      await tx.session.updateMany({
        where: { userId: r.userId, revokedAt: null },
        data: { revokedAt: now },
      });
      await tx.passwordReset.updateMany({
        where: { userId: r.userId, usedAt: null },
        data: { usedAt: now },
      });
      await audit(tx, {
        tenantId: null,
        actorId: r.userId,
        action: 'auth.password_reset_completed',
        targetType: 'user',
        targetId: r.userId,
      });
      return { userId: user.id, email: user.email, accountType: user.accountType };
    });
  }

  async getAccount(userId: string): Promise<AccountRecord | null> {
    return withIdentity(this.db, { userId }, async (tx) => {
      const u = await tx.user.findUnique({ where: { id: userId } });
      if (!u) return null;
      return {
        name: u.name,
        email: u.email,
        emailVerifiedAt: u.emailVerifiedAt,
        accountType: u.accountType,
        createdAt: u.createdAt,
      };
    });
  }

  updateName(userId: string, name: string): Promise<void> {
    return withIdentity(this.db, { userId }, async (tx) => {
      await tx.user.update({ where: { id: userId }, data: { name } });
      await audit(tx, {
        tenantId: null,
        actorId: userId,
        action: 'account.name_changed',
        targetType: 'user',
        targetId: userId,
      });
    });
  }

  changePassword(input: {
    userId: string;
    passwordHash: string;
    keepSessionId: string;
    now: Date;
  }): Promise<void> {
    const { userId, passwordHash, keepSessionId, now } = input;
    return withIdentity(this.db, { userId }, async (tx) => {
      await tx.user.update({
        where: { id: userId },
        data: { passwordHash, failedLoginCount: 0, lockedUntil: null, lastFailedLoginAt: null },
      });
      const { count } = await tx.session.updateMany({
        where: { userId, revokedAt: null, id: { not: keepSessionId } },
        data: { revokedAt: now },
      });
      await audit(tx, {
        tenantId: null,
        actorId: userId,
        action: 'account.password_changed',
        targetType: 'user',
        targetId: userId,
        metadata: { otherSessionsSignedOut: String(count) },
      });
    });
  }

  getBusiness(userId: string, tenantId: string): Promise<BusinessRecord | null> {
    return withIdentity(this.db, { userId, tenantId }, async (tx) => {
      const m = await tx.membership.findFirst({ where: { userId, tenantId, deletedAt: null } });
      if (!m) return null;
      const b = await tx.business.findUnique({ where: { id: tenantId } });
      return b ? { name: b.name, status: b.status, createdAt: b.createdAt } : null;
    });
  }

  renameBusiness(userId: string, tenantId: string, name: string): Promise<void> {
    return withIdentity(this.db, { userId, tenantId }, async (tx) => {
      await tx.business.update({ where: { id: tenantId }, data: { name } });
      await audit(tx, {
        tenantId,
        actorId: userId,
        action: 'account.business_renamed',
        targetType: 'business',
        targetId: tenantId,
      });
    });
  }

  async registerOwner(input: RegisterOwnerInput): Promise<'created' | 'exists'> {
    try {
      await withIdentity(
        this.db,
        { userId: input.userId, tenantId: input.tenantId },
        async (tx) => {
          await tx.business.create({ data: { id: input.tenantId, name: input.businessName } });
          await tx.user.create({
            data: {
              id: input.userId,
              email: input.email,
              name: input.name,
              passwordHash: input.passwordHash,
            },
          });
          await tx.membership.create({
            data: {
              id: input.membershipId,
              tenantId: input.tenantId,
              userId: input.userId,
              role: 'BUSINESS_OWNER',
            },
          });
          await tx.emailVerification.create({
            data: {
              userId: input.userId,
              tokenHash: input.verificationTokenHash,
              expiresAt: input.verificationExpiresAt,
            },
          });
          await audit(tx, {
            tenantId: input.tenantId,
            actorId: input.userId,
            action: 'auth.registered',
            targetType: 'user',
            targetId: input.userId,
            metadata: { agreementVersion: input.agreementVersion },
          });
        },
      );
      return 'created';
    } catch (err) {
      // The email unique index is the arbiter (R-DAT-08): the whole transaction rolled back.
      if (isDuplicate(err)) return 'exists';
      throw err;
    }
  }

  findLoginUser(email: string): Promise<LoginUser | null> {
    return withIdentity(this.db, { loginEmail: email }, async (tx) => {
      const u = await tx.user.findUnique({ where: { email } });
      return u
        ? {
            id: u.id,
            accountType: u.accountType,
            passwordHash: u.passwordHash,
            emailVerifiedAt: u.emailVerifiedAt,
            lockedUntil: u.lockedUntil,
          }
        : null;
    });
  }

  recordLoginFailure(email: string, now: Date): Promise<void> {
    const windowStart = new Date(now.getTime() - FAILURE_WINDOW_MS);
    return withIdentity(this.db, { loginEmail: email }, async (tx) => {
      // Atomic increment (no read-modify-write). The count restarts after a quiet 15-minute
      // window unless the account has already reached the lock threshold (progressive delay).
      const rows = await tx.$queryRaw<{ id: string; failed_login_count: number }[]>`
        UPDATE users SET
          failed_login_count = CASE
            WHEN failed_login_count < ${LOCK_THRESHOLD}
                 AND (last_failed_login_at IS NULL OR last_failed_login_at < ${windowStart})
            THEN 1 ELSE failed_login_count + 1 END,
          last_failed_login_at = ${now}
        WHERE email = ${email}
        RETURNING id, failed_login_count`;
      const row = rows[0];
      if (!row) return;
      const until = lockedUntil(row.failed_login_count, now);
      if (until)
        await tx.$executeRaw`UPDATE users SET locked_until = ${until} WHERE id = ${row.id}::uuid`;
      await setIdentityUser(tx, row.id);
      await audit(tx, {
        tenantId: null,
        actorId: row.id,
        action: until ? 'auth.account_locked' : 'auth.login_failed',
        targetType: 'user',
        targetId: row.id,
      });
    });
  }

  startSession(userId: string, session: NewSession, now: Date): Promise<MembershipSummary[]> {
    return withIdentity(this.db, { userId }, async (tx) => {
      await tx.user.update({
        where: { id: userId },
        data: { failedLoginCount: 0, lockedUntil: null, lastFailedLoginAt: null },
      });
      const memberships = await membershipsOf(tx, userId);
      const first = memberships[0];
      await tx.session.create({
        data: {
          id: session.sessionId,
          tokenHash: session.tokenHash,
          userId,
          activeTenantId: first?.tenantId ?? null,
          activeMembershipId: first?.membershipId ?? null,
          createdAt: now,
          lastSeenAt: now,
          expiresAt: session.expiresAt,
        },
      });
      await audit(tx, {
        tenantId: null,
        actorId: userId,
        action: 'auth.login_succeeded',
        targetType: 'session',
        targetId: session.sessionId,
      });
      return memberships;
    });
  }

  findSession(tokenHash: string): Promise<SessionRecord | null> {
    return withIdentity(this.db, { sessionTokenHash: tokenHash }, async (tx) => {
      const s = await tx.session.findUnique({ where: { tokenHash } });
      if (!s) return null;
      // The session identifies its owner; narrow the scope to read the user and membership.
      await setIdentityUser(tx, s.userId);
      const user = await tx.user.findUnique({ where: { id: s.userId } });
      if (!user) return null;
      const m = s.activeMembershipId
        ? await tx.membership.findFirst({
            where: { id: s.activeMembershipId, userId: s.userId, deletedAt: null },
          })
        : null;
      return {
        sessionId: s.id,
        userId: s.userId,
        tokenHash: s.tokenHash,
        lastSeenAt: s.lastSeenAt,
        expiresAt: s.expiresAt,
        revokedAt: s.revokedAt,
        user: {
          email: user.email,
          name: user.name,
          emailVerified: user.emailVerifiedAt !== null,
          accountType: user.accountType,
        },
        active: m ? { membershipId: m.id, tenantId: m.tenantId, role: m.role } : null,
      };
    });
  }

  async touchSession(userId: string, sessionId: string, now: Date): Promise<void> {
    await withIdentity(this.db, { userId }, (tx) =>
      tx.session.updateMany({
        where: { id: sessionId, userId, revokedAt: null },
        data: { lastSeenAt: now },
      }),
    );
  }

  async revokeSession(userId: string, sessionId: string, now: Date): Promise<void> {
    await withIdentity(this.db, { userId }, async (tx) => {
      const { count } = await tx.session.updateMany({
        where: { id: sessionId, userId, revokedAt: null },
        data: { revokedAt: now },
      });
      if (count > 0) {
        await audit(tx, {
          tenantId: null,
          actorId: userId,
          action: 'auth.logout',
          targetType: 'session',
          targetId: sessionId,
        });
      }
    });
  }

  rotateSession(
    userId: string,
    from: SessionRecord,
    next: NewSession,
    membershipId: string,
    now: Date,
  ): Promise<boolean> {
    return withIdentity(this.db, { userId }, async (tx) => {
      const m = await tx.membership.findFirst({
        where: { id: membershipId, userId, deletedAt: null },
      });
      if (!m) return false;
      const { count } = await tx.session.updateMany({
        where: { id: from.sessionId, userId, revokedAt: null },
        data: { revokedAt: now },
      });
      if (count !== 1) throw new UnauthenticatedError(); // lost a concurrent rotation/logout
      await tx.session.create({
        data: {
          id: next.sessionId,
          tokenHash: next.tokenHash,
          userId,
          activeTenantId: m.tenantId,
          activeMembershipId: m.id,
          createdAt: now,
          lastSeenAt: now,
          expiresAt: next.expiresAt, // rotation never extends the absolute lifetime
        },
      });
      await audit(tx, {
        tenantId: null,
        actorId: userId,
        action: 'auth.tenant_switched',
        targetType: 'membership',
        targetId: m.id,
      });
      return true;
    });
  }

  listMemberships(userId: string): Promise<MembershipSummary[]> {
    return withIdentity(this.db, { userId }, (tx) => membershipsOf(tx, userId));
  }

  consumeEmailVerification(tokenHash: string, now: Date): Promise<boolean> {
    return withIdentity(this.db, { verificationTokenHash: tokenHash }, async (tx) => {
      const v = await tx.emailVerification.findUnique({ where: { tokenHash } });
      if (!v) return false;
      await setIdentityUser(tx, v.userId);
      // Conditional update is the single-use guard: only one concurrent redeemer matches.
      const { count } = await tx.emailVerification.updateMany({
        where: { id: v.id, usedAt: null, expiresAt: { gt: now } },
        data: { usedAt: now },
      });
      if (count !== 1) return false;
      await tx.user.update({ where: { id: v.userId }, data: { emailVerifiedAt: now } });
      await audit(tx, {
        tenantId: null,
        actorId: v.userId,
        action: 'auth.email_verified',
        targetType: 'user',
        targetId: v.userId,
      });
      return true;
    });
  }
}
