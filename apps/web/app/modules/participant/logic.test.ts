// @vitest-environment node
import { describe, expect, it } from 'vitest';
import type { DiscoveryCampaign } from '../discovery/types';
import { withoutCompleted } from './logic';

const campaign = (id: string): DiscoveryCampaign => ({
  id,
  slug: id,
  title: id,
  summary: '',
  businessName: 'Acme',
  type: 'quiz',
  endsAt: '2027-01-31T12:00:00Z',
  timeZone: 'UTC',
});

describe('withoutCompleted', () => {
  const open = [campaign('a'), campaign('b'), campaign('c')];

  it('drops campaigns the person has completed', () => {
    const left = withoutCompleted(open, [{ campaignId: 'b', status: 'completed' }]);
    expect(left.map((c) => c.id)).toEqual(['a', 'c']);
  });

  it('keeps a campaign that was started but not finished', () => {
    const left = withoutCompleted(open, [{ campaignId: 'a', status: 'in_progress' }]);
    expect(left.map((c) => c.id)).toEqual(['a', 'b', 'c']);
  });

  it('keeps everything when there is no participation', () => {
    expect(withoutCompleted(open, [])).toEqual(open);
  });
});
