// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import type { Fetcher } from '../auth/api';
import { ApiError } from '../auth/errors';
import { canManageTeam, consoleNav } from '../business/nav';
import { createTeamApi } from './api';
import { classifyAcceptError, teamErrorKey } from './errors';

const err = (status: number, code: string, message = '') => new ApiError(status, code, message);

describe('team API client', () => {
  function client(result: unknown = {}) {
    const fetcher = vi.fn(async () => result);
    return { api: createTeamApi(fetcher as unknown as Fetcher), fetcher };
  }

  it('invites with the CSRF token and the chosen role', async () => {
    const { api, fetcher } = client({ invitationId: 'i1' });
    await api.invite('ben@example.com', 'ANALYST', 'csrf-1');
    expect(fetcher).toHaveBeenCalledWith('/api/v1/auth/team/invitations', {
      method: 'POST',
      body: { email: 'ben@example.com', role: 'ANALYST' },
      headers: { 'X-CSRF-Token': 'csrf-1' },
    });
  });

  it('resends and revokes by id, encoding it into the path', async () => {
    const { api, fetcher } = client();
    await api.resend('a/b', 'c');
    await api.revoke('x', 'c');
    expect(fetcher).toHaveBeenNthCalledWith(1, '/api/v1/auth/team/invitations/a%2Fb/resend', {
      method: 'POST',
      body: undefined,
      headers: { 'X-CSRF-Token': 'c' },
    });
    expect(fetcher).toHaveBeenNthCalledWith(2, '/api/v1/auth/team/invitations/x', {
      method: 'DELETE',
      body: undefined,
      headers: { 'X-CSRF-Token': 'c' },
    });
  });

  it('sends the emailed token in the body, without a CSRF header, for preview and accept', async () => {
    const { api, fetcher } = client();
    await api.preview('tok');
    await api.accept('tok', 'Ben', 'a long passphrase here');
    expect(fetcher).toHaveBeenNthCalledWith(1, '/api/v1/auth/invitations/preview', {
      method: 'POST',
      body: { token: 'tok' },
      headers: undefined,
    });
    expect(fetcher).toHaveBeenNthCalledWith(2, '/api/v1/auth/invitations/accept', {
      method: 'POST',
      body: { token: 'tok', name: 'Ben', password: 'a long passphrase here' },
      headers: undefined,
    });
  });

  it('throws failures as ApiError', async () => {
    const api = createTeamApi((async () => {
      throw {
        statusCode: 409,
        response: { status: 409, _data: { error: { code: 'ALREADY_MEMBER' } } },
      };
    }) as Fetcher);
    await expect(api.invite('a@b.co', 'ANALYST', 'c')).rejects.toMatchObject({
      status: 409,
      code: 'ALREADY_MEMBER',
    });
  });
});

describe('error wording', () => {
  it('names the reasons an invitation could not be sent', () => {
    expect(teamErrorKey(err(409, 'ALREADY_MEMBER'))).toBe('team.error.alreadyMember');
    expect(teamErrorKey(err(403, 'FORBIDDEN'))).toBe('team.error.forbidden');
    expect(teamErrorKey(err(404, 'NOT_FOUND'))).toBe('team.error.notFound');
    expect(teamErrorKey(err(429, 'TOO_MANY_REQUESTS'))).toBe('team.error.tooMany');
    expect(teamErrorKey(err(500, 'UNKNOWN'))).toBe('team.error.generic');
  });

  it('tells apart what went wrong when accepting', () => {
    expect(classifyAcceptError(err(400, 'INVALID_TOKEN'))).toBe('invalid');
    expect(classifyAcceptError(err(409, 'EMAIL_TAKEN'))).toBe('signin');
    expect(
      classifyAcceptError(err(422, 'WEAK_PASSWORD', 'has appeared in a known data breach')),
    ).toBe('breached');
    expect(classifyAcceptError(err(422, 'WEAK_PASSWORD', 'too short'))).toBe('weak');
    expect(classifyAcceptError(err(403, 'FORBIDDEN'))).toBe('wrong-address');
    expect(classifyAcceptError(err(0, 'NETWORK'))).toBe('other');
  });
});

describe('console menu', () => {
  const labels = (role?: string) => consoleNav('overview', role).map((i) => i.label);

  it('shows Team only to owners and administrators', () => {
    expect(canManageTeam('BUSINESS_OWNER')).toBe(true);
    expect(canManageTeam('BUSINESS_ADMINISTRATOR')).toBe(true);
    for (const r of ['CAMPAIGN_MANAGER', 'CAMPAIGN_OPERATOR', 'ANALYST', 'MODERATOR', undefined]) {
      expect(canManageTeam(r)).toBe(false);
    }
    expect(labels('BUSINESS_OWNER')).toContain('Team');
    expect(labels('BUSINESS_ADMINISTRATOR')).toContain('Team');
    expect(labels('ANALYST')).not.toContain('Team');
    expect(labels()).not.toContain('Team');
  });

  it('marks the current section', () => {
    const team = consoleNav('team', 'BUSINESS_OWNER').find((i) => i.label === 'Team');
    expect(team?.current).toBe(true);
    expect(team?.to).toBe('/app/team');
  });
});
