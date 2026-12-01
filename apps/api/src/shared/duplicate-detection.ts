/**
 * Duplicate-participation detection. When someone joins a campaign, the join signals already kept (keyed
 * hashes of the network and the browser, never the raw values) are compared with everyone else who joined it
 * from the same network. Pure, so the rules are tested without a database.
 *
 * Flags only ever put an account in front of platform staff. Nothing here blocks or changes a participation:
 * shared Wi-Fi, a household or a school can legitimately look like a match.
 */

export type JoinFact = { userId: string; uaHash: string | null };

export type FlagKind = 'DUPLICATE_DEVICE' | 'SHARED_NETWORK';

/** Accounts joining from one network before it counts as shared (a household of three is common, four less so). */
export const SHARED_NETWORK_MIN_ACCOUNTS = 3;

/** Past this many accounts in a group, only the person who just joined is flagged, so one busy network
 * (a school, an office) does not make every join touch every earlier member. */
export const FLAG_WHOLE_GROUP_UP_TO = 10;

/**
 * Who to flag after `userId` joined. `sameNetwork` holds the join facts of everyone who joined this campaign
 * from the same network, including the person who just joined.
 *
 *   DUPLICATE_DEVICE  two or more accounts on the same network with the same browser
 *   SHARED_NETWORK    at least SHARED_NETWORK_MIN_ACCOUNTS accounts on the same network
 */
export function flagsToRaise(input: {
  userId: string;
  uaHash: string | null;
  sameNetwork: readonly JoinFact[];
}): Record<FlagKind, string[]> {
  const { userId, uaHash } = input;
  const network = [...new Set([userId, ...input.sameNetwork.map((f) => f.userId)])];
  const device =
    uaHash === null
      ? []
      : [
          ...new Set([
            userId,
            ...input.sameNetwork.filter((f) => f.uaHash === uaHash).map((f) => f.userId),
          ]),
        ];

  const whom = (group: string[]): string[] =>
    group.length <= FLAG_WHOLE_GROUP_UP_TO ? group : [userId];

  return {
    DUPLICATE_DEVICE: device.length >= 2 ? whom(device) : [],
    SHARED_NETWORK: network.length >= SHARED_NETWORK_MIN_ACCOUNTS ? whom(network) : [],
  };
}
