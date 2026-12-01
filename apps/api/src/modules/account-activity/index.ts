// Public surface of the account-activity module. Other modules import ONLY from here.
import { randomUUID } from 'node:crypto';
import { Router, type RequestHandler } from 'express';
import { z } from 'zod';
import type { PrismaClient } from '@/generated/prisma/client';
import { requireSession, type IdentityModule } from '@/modules/identity';
import { createTenantContext, withIdentity, withTenant } from '@/shared/database';
import { AppError } from '@/shared/errors';
import { parse } from '@/shared/http';

/** One audit entry as shown to the person. Identifiers only: no metadata, no addresses, no names. */
export type ActivityEntry = {
  id: string;
  /** A stable code such as `auth.login_succeeded`; the page turns it into words. */
  action: string;
  createdAt: string;
};

/** Who did it, as seen by a business owner: yourself, a role, or someone no longer in the business. */
export type BusinessActivityEntry = ActivityEntry & { actor: string };

export type ActivityPage<T> = { items: T[]; total: number };

export type AccountActivityConfig = {
  /** app_runtime client; own activity uses the identity scope, business activity the tenant scope. */
  db: PrismaClient;
  identity: Pick<IdentityModule, 'guards'>;
};

const querySchema = z
  .object({
    limit: z.coerce.number().int().min(1).max(50).default(20),
    offset: z.coerce.number().int().min(0).max(5_000).default(0),
  })
  .strict();

class ActivityForbiddenError extends AppError {
  constructor() {
    super('Only the business owner can see the business activity', 403, 'FORBIDDEN');
  }
}
class NoBusinessError extends AppError {
  constructor() {
    super('No active business', 409, 'NO_ACTIVE_BUSINESS');
  }
}

export function createAccountActivityModule(cfg: AccountActivityConfig) {
  /** Everything this person did, newest first: sign-ins, password changes, account and campaign changes. */
  const mine = (
    userId: string,
    limit: number,
    offset: number,
  ): Promise<ActivityPage<ActivityEntry>> =>
    withIdentity(cfg.db, { userId }, async (tx) => {
      const where = { actorId: userId };
      const [total, rows] = await Promise.all([
        tx.auditLog.count({ where }),
        tx.auditLog.findMany({
          where,
          orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
          take: limit,
          skip: offset,
          select: { id: true, action: true, createdAt: true },
        }),
      ]);
      return {
        total,
        items: rows.map((r) => ({
          id: r.id,
          action: r.action,
          createdAt: r.createdAt.toISOString(),
        })),
      };
    });

  /**
   * What happened inside the business, newest first, for its owner. People are shown by role, not by name
   * or email, so reading the trail does not expose colleagues' personal data.
   */
  const business = (
    userId: string,
    tenantId: string,
    limit: number,
    offset: number,
  ): Promise<ActivityPage<BusinessActivityEntry>> =>
    withTenant(
      cfg.db,
      createTenantContext({ tenantId, actorId: userId, requestId: randomUUID() }),
      async (tx) => {
        const where = { tenantId };
        const [total, rows] = await Promise.all([
          tx.auditLog.count({ where }),
          tx.auditLog.findMany({
            where,
            orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
            take: limit,
            skip: offset,
            select: { id: true, action: true, createdAt: true, actorId: true },
          }),
        ]);
        const actorIds = [...new Set(rows.map((r) => r.actorId).filter((a): a is string => !!a))];
        const roles = new Map(
          (
            await tx.membership.findMany({
              where: { tenantId, userId: { in: actorIds }, deletedAt: null },
              select: { userId: true, role: true },
            })
          ).map((m) => [m.userId, m.role as string]),
        );
        return {
          total,
          items: rows.map((r) => ({
            id: r.id,
            action: r.action,
            createdAt: r.createdAt.toISOString(),
            actor: !r.actorId
              ? 'system'
              : r.actorId === userId
                ? 'you'
                : (roles.get(r.actorId) ?? 'former'),
          })),
        };
      },
    );

  const noStore: RequestHandler = (_req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    next();
  };
  const router = Router();
  router.use(...cfg.identity.guards);
  router.use(noStore);
  // GET /me        session   the signed-in person's own activity, newest first (?limit=&offset=)
  // GET /business  session   the business's activity, for its owner only
  router.get('/me', requireSession, async (req, res) => {
    const { limit, offset } = parse(querySchema, req.query);
    res.json(await mine(req.auth!.userId, limit, offset));
  });
  router.get('/business', requireSession, async (req, res) => {
    const active = req.auth!.active;
    if (!active) throw new NoBusinessError();
    if (active.role !== 'BUSINESS_OWNER') throw new ActivityForbiddenError();
    const { limit, offset } = parse(querySchema, req.query);
    res.json(await business(req.auth!.userId, active.tenantId, limit, offset));
  });

  return { basePath: '/api/v1/account/activity', router, mine, business };
}

export type AccountActivityModule = ReturnType<typeof createAccountActivityModule>;
