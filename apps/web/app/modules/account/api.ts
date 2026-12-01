import { toApiError } from '../auth/errors';
import type { Fetcher } from '../auth/api';
import type { AccountView } from './types';

/**
 * Same-origin client for the account endpoints under /api/v1/auth. Changes carry the session-bound
 * X-CSRF-Token; every failure is thrown as an ApiError.
 */
export function createAccountApi(fetcher: Fetcher, base = '/api/v1/auth') {
  async function call<T>(
    method: 'GET' | 'PATCH' | 'POST',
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
    get: () => call<AccountView>('GET', '/account'),
    updateName: (name: string, csrf: string) =>
      call<void>('PATCH', '/account', { body: { name }, csrf }),
    changePassword: (currentPassword: string, newPassword: string, csrf: string) =>
      call<void>('POST', '/account/password', { body: { currentPassword, newPassword }, csrf }),
    renameBusiness: (name: string, csrf: string) =>
      call<void>('PATCH', '/account/business', { body: { name }, csrf }),
  };
}

export type AccountApi = ReturnType<typeof createAccountApi>;
