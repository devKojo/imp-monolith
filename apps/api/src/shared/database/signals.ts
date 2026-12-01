import { uuidv7 } from '@/shared/uuid';
import { flagsToRaise, type FlagKind } from '../duplicate-detection';
import { currentSignals } from '../request-signals';
import type { TenantTx } from './with-tenant';

export type SignalInput = {
  tenantId: string;
  campaignId: string;
  userId: string;
  kind: 'JOIN' | 'CLAIM';
};

/**
 * Records the current request's abuse-detection signals in the caller's transaction, so a signal exists
 * exactly when the participation does. Hashes only (see `request-signals`). Insert-only for the runtime role.
 *
 * A join is then compared with the others who joined the same campaign from the same network, and any
 * account that matches is raised for platform review (see `duplicate-detection`). That never blocks the join.
 */
export const recordSignal = async (tx: TenantTx, s: SignalInput): Promise<void> => {
  const { ipHash, uaHash } = currentSignals();
  await tx.$executeRaw`INSERT INTO participation_signals (id, tenant_id, campaign_id, user_id, kind, ip_hash, ua_hash)
    VALUES (${uuidv7()}::uuid, ${s.tenantId}::uuid, ${s.campaignId}::uuid, ${s.userId}::uuid,
            ${s.kind}::"SignalKind", ${ipHash}, ${uaHash})`;
  if (s.kind === 'JOIN' && ipHash) await raiseFlags(tx, s, ipHash, uaHash);
};

async function raiseFlags(tx: TenantTx, s: SignalInput, ipHash: string, uaHash: string | null) {
  const sameNetwork = await tx.$queryRaw<Array<{ userId: string; uaHash: string | null }>>`
    SELECT DISTINCT user_id::text AS "userId", ua_hash AS "uaHash"
    FROM participation_signals
    WHERE tenant_id = ${s.tenantId}::uuid AND campaign_id = ${s.campaignId}::uuid
      AND kind = 'JOIN'::"SignalKind" AND ip_hash = ${ipHash}`;
  const raise = flagsToRaise({ userId: s.userId, uaHash, sameNetwork });
  for (const kind of Object.keys(raise) as FlagKind[]) {
    for (const userId of raise[kind]) {
      // The runtime role cannot read flags, so a repeat is skipped by the unique index (no conflict target).
      await tx.$executeRaw`INSERT INTO activity_flags (id, tenant_id, campaign_id, user_id, kind)
        VALUES (${uuidv7()}::uuid, ${s.tenantId}::uuid, ${s.campaignId}::uuid, ${userId}::uuid,
                ${kind}::"FlagKind")
        ON CONFLICT DO NOTHING`;
    }
  }
}
