import type { Fetcher } from '../auth/api';
import {
  ACTIVITY_PAGE_SIZE,
  createActivityApi,
  type ActivityEntry,
  type ActivityPage,
  type BusinessActivityEntry,
} from './activity';

/**
 * One page of the audit trail at a time, from the API (newest first). Client-rendered: it is the signed-in
 * person's own data. `data` stays on the previous page while the next loads, so the list does not flash,
 * and a failed load is reported, never hidden.
 */
export function useActivity<K extends 'mine' | 'business'>(kind: K) {
  type Entry = K extends 'mine' ? ActivityEntry : BusinessActivityEntry;
  const api = createActivityApi(((url, opts) => $fetch(url, opts as never)) as Fetcher);
  const page = ref(1);
  const { data, pending, error, refresh } = useAsyncData<ActivityPage<Entry>>(
    `account:activity:${kind}`,
    () =>
      api[kind](ACTIVITY_PAGE_SIZE, (page.value - 1) * ACTIVITY_PAGE_SIZE) as Promise<
        ActivityPage<Entry>
      >,
    { server: false, default: () => ({ items: [], total: 0 }), watch: [page] },
  );
  return { page, data, pending, error, refresh };
}
