// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { createPlatformApi } from './api';

describe('platform flags client', () => {
  it('asks for one page of flags by status', async () => {
    const calls: Array<{ url: string; method: string }> = [];
    const api = createPlatformApi((async (url: string, opts: { method: string }) => {
      calls.push({ url, method: opts.method });
      return { items: [], total: 0 };
    }) as never);
    await api.flags('OPEN', 20, 40);
    expect(calls).toEqual([
      { url: '/api/v1/platform/flags?status=OPEN&limit=20&offset=40', method: 'GET' },
    ]);
  });

  it('resolves a flag with the csrf token', async () => {
    let seen: {
      url: string;
      opts: { method: string; headers?: Record<string, string>; body?: unknown };
    } | null = null;
    const api = createPlatformApi((async (url: string, opts: never) => {
      seen = { url, opts };
      return { flagId: 'f1', status: 'REVIEWED' };
    }) as never);
    await api.resolveFlag('f1', { status: 'REVIEWED', note: '' }, 'tok');
    expect(seen).toMatchObject({
      url: '/api/v1/platform/flags/f1/resolve',
      opts: {
        method: 'POST',
        headers: { 'X-CSRF-Token': 'tok' },
        body: { status: 'REVIEWED', note: '' },
      },
    });
  });
});
