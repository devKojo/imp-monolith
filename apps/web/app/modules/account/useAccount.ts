import { toApiError } from '../auth/errors';
import { useAuth } from '../auth/composables/useAuth';
import type { Fetcher } from '../auth/api';
import { createAccountApi } from './api';
import type { AccountView } from './types';

/**
 * The signed-in person's account for the profile pages. Client-rendered (no per-user data on the
 * server); a failed load is reported, never hidden. Changes use the session's CSRF token and
 * refresh the session summary so the name in the header stays current.
 */
export function useAccount() {
  const api = createAccountApi(((url, opts) => $fetch(url, opts as never)) as Fetcher);
  const auth = useAuth();

  const { data, pending, error, refresh } = useAsyncData<AccountView | null>(
    'account:profile',
    () => api.get(),
    { server: false, default: () => null },
  );

  const csrf = () => {
    const token = auth.session.value?.csrfToken;
    if (!token) throw toApiError({ statusCode: 401, response: { status: 401 } });
    return token;
  };

  async function updateName(name: string) {
    await api.updateName(name, csrf());
    await Promise.all([refresh(), auth.refresh()]);
  }
  async function renameBusiness(name: string) {
    await api.renameBusiness(name, csrf());
    await Promise.all([refresh(), auth.refresh()]);
  }
  const changePassword = (current: string, next: string) =>
    api.changePassword(current, next, csrf());

  return { account: data, pending, error, refresh, updateName, renameBusiness, changePassword };
}
