import { createApiSource, type JsonFetcher } from '../discovery/source';
import { sortByEnding } from '../discovery/logic';
import { EMPTY_QUERY, type DiscoveryCampaign } from '../discovery/types';
import { HIDE_LOOKUP_LIMIT, withoutCompleted } from './logic';
import type { MyParticipation } from './useMyParticipations';

/** Most campaigns shown in the participant carousel; the rest are one click away in Discover. */
export const CAROUSEL_LIMIT = 6;

/**
 * The campaigns open right now, soonest to close first, from the public listing. The hub is
 * client-rendered, so this loads in the browser only; a failed load is reported, never hidden.
 * With `hideCompleted` (the participant hub), campaigns the person has already finished are left
 * out before the list is cut, so the carousel is filled from what they can still do. If their
 * participation cannot be read, nothing is hidden.
 */
export function useOpenCampaigns(options: { hideCompleted?: boolean } = {}) {
  const source = createApiSource(((url, opts) => $fetch(url, opts as never)) as JsonFetcher);
  const now = ref(Date.now());

  const { data, pending, error, refresh } = useAsyncData<DiscoveryCampaign[]>(
    'participant:open-campaigns',
    async () => {
      now.value = Date.now();
      const [list, mine] = await Promise.all([
        source.list(EMPTY_QUERY),
        options.hideCompleted ? completedParticipations() : Promise.resolve([]),
      ]);
      return withoutCompleted(sortByEnding(list), mine).slice(0, CAROUSEL_LIMIT);
    },
    { server: false, default: () => [] },
  );

  return { campaigns: data, pending, error, refresh, now };
}

async function completedParticipations(): Promise<MyParticipation[]> {
  try {
    const page = await $fetch<{ items: MyParticipation[] }>('/api/v1/me/participations', {
      query: { limit: HIDE_LOOKUP_LIMIT, offset: 0 },
    });
    return page.items;
  } catch {
    return [];
  }
}
