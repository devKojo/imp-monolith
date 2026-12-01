import type { DiscoveryCampaign } from '../discovery/types';

/** Most participations read to decide what to hide; the API caps one page at 50. */
export const HIDE_LOOKUP_LIMIT = 50;

/**
 * The open campaigns the person has not already completed. A campaign they started but did not
 * finish stays, so they can carry on; a finished one is in "Your participation" instead.
 */
export function withoutCompleted(
  campaigns: readonly DiscoveryCampaign[],
  participations: ReadonlyArray<{ campaignId: string; status: 'in_progress' | 'completed' }>,
): DiscoveryCampaign[] {
  const done = new Set(
    participations.filter((p) => p.status === 'completed').map((p) => p.campaignId),
  );
  return campaigns.filter((c) => !done.has(c.id));
}
