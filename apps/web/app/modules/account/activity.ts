import type { AppTextKey } from '../../i18n';
import { toApiError } from '../auth/errors';
import type { Fetcher } from '../auth/api';

/** One audit entry as the API returns it: an id, a stable action code and a time. */
export type ActivityEntry = { id: string; action: string; createdAt: string };
/** An entry in the business trail also says who did it: `you`, a role, `system` or `former`. */
export type BusinessActivityEntry = ActivityEntry & { actor: string };
export type ActivityPage<T> = { items: T[]; total: number };

/** Rows per page on the profile page. */
export const ACTIVITY_PAGE_SIZE = 10;

const LABELS: Record<string, AppTextKey> = {
  'auth.login_succeeded': 'activity.auth.login_succeeded',
  'auth.logout': 'activity.auth.logout',
  'auth.login_failed': 'activity.auth.login_failed',
  'auth.account_locked': 'activity.auth.account_locked',
  'auth.registered': 'activity.auth.registered',
  'auth.participant_registered': 'activity.auth.participant_registered',
  'auth.email_verified': 'activity.auth.email_verified',
  'auth.verification_resent': 'activity.auth.verification_resent',
  'auth.password_reset_requested': 'activity.auth.password_reset_requested',
  'auth.password_reset_completed': 'activity.auth.password_reset_completed',
  'auth.tenant_switched': 'activity.auth.tenant_switched',
  'account.name_changed': 'activity.account.name_changed',
  'account.password_changed': 'activity.account.password_changed',
  'account.business_renamed': 'activity.account.business_renamed',
  'campaign.created': 'activity.campaign.created',
  'campaign.updated': 'activity.campaign.updated',
  'campaign.launched': 'activity.campaign.launched',
  'campaign.returned_to_draft': 'activity.campaign.returned_to_draft',
  'campaign.paused': 'activity.campaign.paused',
  'campaign.resumed': 'activity.campaign.resumed',
  'campaign.republished': 'activity.campaign.republished',
  'campaign.ended': 'activity.campaign.ended',
  'campaign.cancelled': 'activity.campaign.cancelled',
  'campaign.archived': 'activity.campaign.archived',
  'campaign.unarchived': 'activity.campaign.unarchived',
  'campaign.duplicated': 'activity.campaign.duplicated',
  'campaign.deleted': 'activity.campaign.deleted',
};

/** The words for an action code; a code the page does not know yet still reads sensibly. */
export const activityLabelKey = (action: string): AppTextKey =>
  LABELS[action] ?? 'activity.unknown';

/** Actions a person should look at twice if they did not do them. */
const ATTENTION = new Set([
  'auth.login_failed',
  'auth.account_locked',
  'auth.password_reset_requested',
  'auth.password_reset_completed',
  'account.password_changed',
]);
export const needsAttention = (action: string): boolean => ATTENTION.has(action);

const ROLE_KEYS: Record<string, AppTextKey> = {
  you: 'activity.actor.you',
  system: 'activity.actor.system',
  former: 'activity.actor.former',
};
/** The key for an actor label from the business trail, or null when it is a role (use ROLE_LABELS). */
export const actorLabelKey = (actor: string): AppTextKey | null => ROLE_KEYS[actor] ?? null;

/** Same-origin client for /api/v1/account/activity. Every failure is thrown as an ApiError. */
export function createActivityApi(fetcher: Fetcher, base = '/api/v1/account/activity') {
  async function get<T>(path: string, limit: number, offset: number): Promise<T> {
    try {
      return await fetcher<T>(`${base}${path}?limit=${limit}&offset=${offset}`, {
        method: 'GET',
      });
    } catch (err) {
      throw toApiError(err);
    }
  }
  return {
    mine: (limit: number, offset: number) => get<ActivityPage<ActivityEntry>>('/me', limit, offset),
    business: (limit: number, offset: number) =>
      get<ActivityPage<BusinessActivityEntry>>('/business', limit, offset),
  };
}
