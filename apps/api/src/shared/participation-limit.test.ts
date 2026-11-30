import type { Request, Response } from 'express';
import { describe, expect, it, vi } from 'vitest';
import { TooManyJoinsError, limitJoins, type JoinLimit } from './participation-limit';

/** In-memory stand-in for the database counter: the same "more than max throws" rule. */
function fakeLimit(max: number): JoinLimit & { keys: string[] } {
  const counts = new Map<string, number>();
  const keys: string[] = [];
  return {
    keys,
    hit(key) {
      keys.push(key);
      const n = (counts.get(key) ?? 0) + 1;
      counts.set(key, n);
      return n > max ? Promise.reject(new TooManyJoinsError(60)) : Promise.resolve();
    },
  };
}

const req = (slug: string, userId?: string) =>
  ({ params: { slug }, ...(userId ? { auth: { userId } } : {}) }) as unknown as Request;
const res = {} as Response;

describe('limitJoins', () => {
  it('lets the first three joins through and refuses the fourth with 429 RATE_LIMITED', async () => {
    const step = limitJoins(fakeLimit(3));
    const next = vi.fn();
    for (let i = 0; i < 3; i++) await step(req('quiz-1', 'u1'), res, next);
    expect(next).toHaveBeenCalledTimes(3);
    const err = await Promise.resolve(step(req('quiz-1', 'u1'), res, next)).catch((e) => e);
    expect(err).toBeInstanceOf(TooManyJoinsError);
    expect(err).toMatchObject({ status: 429, code: 'RATE_LIMITED', retryAfterSeconds: 60 });
    expect(next).toHaveBeenCalledTimes(3);
  });

  it('counts per person and per campaign, never per network', async () => {
    const limit = fakeLimit(3);
    const step = limitJoins(limit);
    const next = vi.fn();
    for (let i = 0; i < 3; i++) await step(req('quiz-1', 'u1'), res, next);
    await step(req('quiz-1', 'u2'), res, next);
    await step(req('quiz-2', 'u1'), res, next);
    expect(next).toHaveBeenCalledTimes(5);
    expect(limit.keys).toContain('quiz-2:u1');
  });

  it('leaves a request without a session to the session check', async () => {
    const limit = fakeLimit(3);
    const next = vi.fn();
    await limitJoins(limit)(req('quiz-1'), res, next);
    expect(next).toHaveBeenCalledOnce();
    expect(limit.keys).toEqual([]);
  });
});
