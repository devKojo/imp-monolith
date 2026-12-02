import type { Fetcher } from '../auth/api';
import { useAuth } from '../auth/composables/useAuth';
import { toApiError } from '../auth/errors';
import { createTeamApi } from './api';
import type { TeamRole, TeamView } from './types';

/** The API client wired to $fetch. Client-side only: no per-person data passes through SSR. */
export function useTeamApi() {
  return createTeamApi(((url, opts) => $fetch(url, opts as never)) as Fetcher);
}

/**
 * The business's members and pending invitations for the team page. Client-rendered; a failed load
 * is reported, never hidden. Each change uses the session's CSRF token and reloads the lists.
 */
export function useTeam() {
  const api = useTeamApi();
  const auth = useAuth();

  const { data, pending, error, refresh } = useAsyncData<TeamView | null>(
    'team:list',
    () => api.team(),
    { server: false, default: () => null },
  );

  const csrf = () => {
    const token = auth.session.value?.csrfToken;
    if (!token) throw toApiError({ statusCode: 401, response: { status: 401 } });
    return token;
  };

  async function invite(email: string, role: TeamRole) {
    await api.invite(email, role, csrf());
    await refresh();
  }
  async function resend(invitationId: string) {
    await api.resend(invitationId, csrf());
    await refresh();
  }
  async function revoke(invitationId: string) {
    await api.revoke(invitationId, csrf());
    await refresh();
  }

  return { team: data, pending, error, refresh, invite, resend, revoke };
}
