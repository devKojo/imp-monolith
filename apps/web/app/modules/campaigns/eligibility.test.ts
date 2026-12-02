// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { computeEligibility, type EligibilityInput } from './eligibility';

const NOW = new Date('2026-11-16T12:00:00Z').getTime();
const base: EligibilityInput = {
  enterable: true,
  standing: 'none',
  startsAt: null,
  endsAt: '2026-12-01T00:00:00Z',
  spotsLeft: null,
  now: NOW,
};
const reason = (o: Partial<EligibilityInput>) => computeEligibility({ ...base, ...o }).reason;

describe('computeEligibility', () => {
  it('is eligible for a signed-in participant on an open campaign', () => {
    expect(computeEligibility(base)).toEqual({
      reason: 'eligible',
      eligible: true,
      unknown: false,
    });
  });
  it('cannot tell a signed-out visitor yet, and says so', () => {
    expect(computeEligibility({ ...base, standing: 'signedOut' })).toEqual({
      reason: 'signIn',
      eligible: false,
      unknown: true,
    });
  });
  it('is not for a business account', () => {
    expect(reason({ standing: 'business' })).toBe('business');
  });
  it('is closed once the end time has passed, for everyone', () => {
    for (const standing of ['signedOut', 'none', 'done', 'business'] as const) {
      expect(reason({ standing, endsAt: '2026-11-16T12:00:00Z' })).toBe('closed');
    }
  });
  it('is not open before the start', () => {
    expect(reason({ startsAt: '2026-11-20T00:00:00Z' })).toBe('notStarted');
    expect(reason({ startsAt: '2026-11-10T00:00:00Z' })).toBe('eligible');
  });
  it('is unavailable when there is nothing to enter', () => {
    expect(reason({ enterable: false })).toBe('unavailable');
  });
  it('is full when no places are left, but people already in keep theirs', () => {
    expect(reason({ spotsLeft: 0 })).toBe('full');
    expect(reason({ spotsLeft: 0, standing: 'signedOut' })).toBe('full');
    expect(computeEligibility({ ...base, spotsLeft: 0, standing: 'inProgress' }).eligible).toBe(
      true,
    );
    expect(reason({ spotsLeft: 0, standing: 'done' })).toBe('taken');
    expect(reason({ spotsLeft: 3 })).toBe('eligible');
  });
  it('tells a finished entry from one in progress', () => {
    expect(reason({ standing: 'done' })).toBe('taken');
    expect(reason({ standing: 'inProgress' })).toBe('inProgress');
  });
});
