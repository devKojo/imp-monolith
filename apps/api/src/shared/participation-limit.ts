import type { RequestHandler } from 'express';
import type { PrismaClient } from '@/generated/prisma/client';
import { AppError } from './errors';

/**
 * Limits how often one person can start or enter the same campaign, so participation stays fair
 * (repeated starts, retakes, votes and entries cannot be hammered). The count is per person and per
 * campaign, so a busy person in one campaign never blocks them in another.
 *
 * The network is deliberately not limited here: a shared address (a household, an office, a mobile
 * carrier) is no proof of abuse. Network signals are recorded at join time and only feed the rewards
 * risk score.
 */

/** Joins (start, retake, vote, enter) one person may make in one campaign per window. */
export const JOIN_LIMIT = 3;
export const JOIN_WINDOW_MS = 60 * 60 * 1000;

export class TooManyJoinsError extends AppError {
  constructor(public readonly retryAfterSeconds: number) {
    super('Too many attempts, try again later', 429, 'RATE_LIMITED');
  }
}

/** Counts one hit for a key, or throws `TooManyJoinsError` when the key is over its limit. */
export interface JoinLimit {
  hit(key: string): Promise<void>;
}

/**
 * A fixed-window limit kept in PostgreSQL so it holds across server instances. One atomic upsert counts
 * the hit and returns the new count, so concurrent requests cannot slip past. Fails closed: if the store
 * is unreachable the request fails rather than going unlimited. Keys are opaque ids, no personal data.
 */
export class PgJoinLimit implements JoinLimit {
  constructor(
    private readonly db: PrismaClient,
    private readonly max: number = JOIN_LIMIT,
    private readonly windowMs: number = JOIN_WINDOW_MS,
    private readonly clock: () => Date = () => new Date(),
  ) {}

  async hit(key: string): Promise<void> {
    const now = this.clock().getTime();
    const start = new Date(Math.floor(now / this.windowMs) * this.windowMs);
    const rows = await this.db.$queryRaw<Array<{ count: number }>>`
      INSERT INTO rate_limit_counters (key, window_start, count)
      VALUES (${`join:${key}`}, ${start}, 1)
      ON CONFLICT (key, window_start) DO UPDATE SET count = rate_limit_counters.count + 1
      RETURNING count`;
    if ((rows[0]?.count ?? 1) > this.max) {
      throw new TooManyJoinsError(
        Math.max(1, Math.ceil((start.getTime() + this.windowMs - now) / 1000)),
      );
    }
  }
}

/**
 * Express step for the routes that join a campaign: place it after the session and csrf checks so the
 * person is known. Keyed by the campaign's public address and the person's id.
 */
export function limitJoins(limit: JoinLimit): RequestHandler {
  return async (req, _res, next) => {
    const slug = typeof req.params.slug === 'string' ? req.params.slug : '';
    if (!req.auth) return next();
    await limit.hit(`${slug}:${req.auth.userId}`);
    next();
  };
}

/** The steps to put on a join route: the limit when there is one, nothing otherwise. */
export const joinSteps = (limit: RequestHandler | undefined): RequestHandler[] =>
  limit ? [limit] : [];
