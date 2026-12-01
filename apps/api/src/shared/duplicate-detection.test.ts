import { describe, expect, it } from 'vitest';
import {
  FLAG_WHOLE_GROUP_UP_TO,
  SHARED_NETWORK_MIN_ACCOUNTS,
  flagsToRaise,
  type JoinFact,
} from './duplicate-detection';

const fact = (userId: string, uaHash: string | null = 'ua-1'): JoinFact => ({ userId, uaHash });
const none = { DUPLICATE_DEVICE: [], SHARED_NETWORK: [] };

describe('flagsToRaise', () => {
  it('raises nothing when the person is alone on their network', () => {
    expect(flagsToRaise({ userId: 'a', uaHash: 'ua-1', sameNetwork: [fact('a')] })).toEqual(none);
  });

  it('flags both accounts when two share a network and a browser', () => {
    const r = flagsToRaise({
      userId: 'b',
      uaHash: 'ua-1',
      sameNetwork: [fact('a', 'ua-1'), fact('b', 'ua-1')],
    });
    expect([...r.DUPLICATE_DEVICE].sort()).toEqual(['a', 'b']);
    expect(r.SHARED_NETWORK).toEqual([]); // two accounts are not yet a shared network
  });

  it('does not call a different browser on the same network a duplicate device', () => {
    const r = flagsToRaise({
      userId: 'b',
      uaHash: 'ua-2',
      sameNetwork: [fact('a', 'ua-1'), fact('b', 'ua-2')],
    });
    expect(r).toEqual(none);
  });

  it('flags a network once enough accounts share it, whatever their browsers', () => {
    const joined = Array.from({ length: SHARED_NETWORK_MIN_ACCOUNTS }, (_, i) =>
      fact(`u${i}`, `ua-${i}`),
    );
    const r = flagsToRaise({
      userId: 'u2',
      uaHash: 'ua-2',
      sameNetwork: joined,
    });
    expect(r.SHARED_NETWORK).toHaveLength(SHARED_NETWORK_MIN_ACCOUNTS);
    expect(r.DUPLICATE_DEVICE).toEqual([]);
  });

  it('cannot match devices when the browser is unknown', () => {
    const r = flagsToRaise({
      userId: 'b',
      uaHash: null,
      sameNetwork: [fact('a', null), fact('b', null)],
    });
    expect(r.DUPLICATE_DEVICE).toEqual([]);
  });

  it('counts one account once, however many times it joined', () => {
    const r = flagsToRaise({
      userId: 'a',
      uaHash: 'ua-1',
      sameNetwork: [fact('a'), fact('a'), fact('a')],
    });
    expect(r).toEqual(none);
  });

  it('flags only the newcomer once a group is large', () => {
    const many = Array.from({ length: FLAG_WHOLE_GROUP_UP_TO + 1 }, (_, i) => fact(`u${i}`));
    const r = flagsToRaise({ userId: 'u0', uaHash: 'ua-1', sameNetwork: many });
    expect(r.SHARED_NETWORK).toEqual(['u0']);
    expect(r.DUPLICATE_DEVICE).toEqual(['u0']);
  });
});
