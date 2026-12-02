import type { AppTextKey } from '../../i18n';
import type { ApiError } from '../auth/errors';

/** The message for a failed team change. The server decides; this only picks the words. */
export function teamErrorKey(err: ApiError): AppTextKey {
  switch (err.code) {
    case 'ALREADY_MEMBER':
      return 'team.error.alreadyMember';
    case 'FORBIDDEN':
      return 'team.error.forbidden';
    case 'NOT_FOUND':
      return 'team.error.notFound';
    case 'TOO_MANY_REQUESTS':
      return 'team.error.tooMany';
    default:
      return 'team.error.generic';
  }
}

/** What went wrong when someone accepts an invitation. */
export type AcceptFailure = 'invalid' | 'signin' | 'weak' | 'breached' | 'wrong-address' | 'other';

export function classifyAcceptError(err: ApiError): AcceptFailure {
  switch (err.code) {
    case 'INVALID_TOKEN':
      return 'invalid';
    case 'EMAIL_TAKEN':
      return 'signin';
    case 'WEAK_PASSWORD':
      return err.message.includes('breach') ? 'breached' : 'weak';
    case 'FORBIDDEN':
      return 'wrong-address';
    default:
      return 'other';
  }
}
