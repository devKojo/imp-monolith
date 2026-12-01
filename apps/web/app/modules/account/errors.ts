import type { AppTextKey } from '../../i18n';
import type { ApiError } from '../auth/errors';

/** The message for a failed account change. The server decides; this only picks the words. */
export function accountErrorKey(err: ApiError): AppTextKey {
  switch (err.code) {
    case 'PASSWORD_CONFIRMATION_FAILED':
      return 'account.password.wrong';
    case 'WEAK_PASSWORD':
      if (err.message.includes('breach')) return 'account.password.breached';
      if (err.message.includes('different from the current')) return 'account.password.same';
      return 'account.password.rejected';
    case 'FORBIDDEN':
      return 'account.error.forbidden';
    case 'TOO_MANY_REQUESTS':
      return 'account.error.tooMany';
    default:
      return 'account.error.generic';
  }
}
