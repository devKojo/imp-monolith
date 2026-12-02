import type { Fetcher } from '../auth/api';
import { toApiError } from '../auth/errors';
import type { InvitationView, TeamRole, TeamView } from './types';

/**
 * Same-origin client for the team and invitation endpoints under /api/v1/auth. Calls made while
 * signed in carry the session-bound X-CSRF-Token; the invitation link calls (preview, accept) are
 * public and carry the emailed token in the body instead. Every failure is thrown as an ApiError.
 */
export function createTeamApi(fetcher: Fetcher, base = '/api/v1/auth') {
  async function call<T>(
    method: 'GET' | 'POST' | 'DELETE',
    path: string,
    opts: { body?: unknown; csrf?: string } = {},
  ): Promise<T> {
    try {
      return await fetcher<T>(`${base}${path}`, {
        method,
        body: opts.body,
        headers: opts.csrf ? { 'X-CSRF-Token': opts.csrf } : undefined,
      });
    } catch (err) {
      throw toApiError(err);
    }
  }

  return {
    team: () => call<TeamView>('GET', '/team'),
    invite: (email: string, role: TeamRole, csrf: string) =>
      call<{ invitationId: string }>('POST', '/team/invitations', { body: { email, role }, csrf }),
    resend: (invitationId: string, csrf: string) =>
      call<void>('POST', `/team/invitations/${encodeURIComponent(invitationId)}/resend`, { csrf }),
    revoke: (invitationId: string, csrf: string) =>
      call<void>('DELETE', `/team/invitations/${encodeURIComponent(invitationId)}`, { csrf }),
    preview: (token: string) =>
      call<InvitationView>('POST', '/invitations/preview', { body: { token } }),
    accept: (token: string, name: string, password: string) =>
      call<{ status: string }>('POST', '/invitations/accept', { body: { token, name, password } }),
    join: (token: string, csrf: string) =>
      call<{ membershipId: string }>('POST', '/invitations/join', { body: { token }, csrf }),
  };
}

export type TeamApi = ReturnType<typeof createTeamApi>;
