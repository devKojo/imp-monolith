// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { ApiError } from '../auth/errors';
import { accountErrorKey } from './errors';

const err = (status: number, code: string, message = '') => new ApiError(status, code, message);

describe('accountErrorKey', () => {
  it('names a wrong current password', () => {
    expect(accountErrorKey(err(403, 'PASSWORD_CONFIRMATION_FAILED'))).toBe(
      'account.password.wrong',
    );
  });

  it('tells apart the reasons a new password is refused', () => {
    expect(accountErrorKey(err(422, 'WEAK_PASSWORD', 'Password rejected: too short'))).toBe(
      'account.password.rejected',
    );
    expect(
      accountErrorKey(
        err(422, 'WEAK_PASSWORD', 'Password rejected: has appeared in a known data breach'),
      ),
    ).toBe('account.password.breached');
    expect(
      accountErrorKey(
        err(422, 'WEAK_PASSWORD', 'Password rejected: must be different from the current password'),
      ),
    ).toBe('account.password.same');
  });

  it('maps permission and rate-limit failures, and falls back to a generic message', () => {
    expect(accountErrorKey(err(403, 'FORBIDDEN'))).toBe('account.error.forbidden');
    expect(accountErrorKey(err(429, 'TOO_MANY_REQUESTS'))).toBe('account.error.tooMany');
    expect(accountErrorKey(err(500, 'UNKNOWN'))).toBe('account.error.generic');
  });
});
