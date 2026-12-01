-- Suspicious-activity flags and duplicate-participation detection (platform review only).
--
-- When someone joins a campaign, the join signals already stored (keyed hashes of network and browser) are
-- compared with the other people who joined the same campaign. A match raises a flag on each account involved:
--
--   DUPLICATE_DEVICE  another account joined this campaign from the same network and the same browser
--   SHARED_NETWORK    at least three accounts joined this campaign from the same network
--
-- A flag never blocks or changes a participation; it only puts the account in front of platform staff. The
-- table holds no counts and no names of other people: staff see how many accounts match by reading the
-- signals through the platform role.
--
-- Access: the runtime role may only INSERT (the join transaction raises the flag) and has no SELECT, so a
-- business can never read its flags. app_platform (BYPASSRLS, administration module) reads and resolves them.
-- Additive only.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

CREATE TYPE "FlagKind" AS ENUM ('DUPLICATE_DEVICE', 'SHARED_NETWORK');
CREATE TYPE "FlagStatus" AS ENUM ('OPEN', 'REVIEWED', 'DISMISSED');

CREATE TABLE "activity_flags" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "campaign_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "kind" "FlagKind" NOT NULL,
    "status" "FlagStatus" NOT NULL DEFAULT 'OPEN',
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "resolved_by" UUID,
    "resolved_at" TIMESTAMPTZ,
    "resolution" TEXT NOT NULL DEFAULT '',

    CONSTRAINT "activity_flags_pkey" PRIMARY KEY ("id")
);

-- One flag of each kind per person per campaign, so raising it again is a no-op.
CREATE UNIQUE INDEX "activity_flags_tenant_id_campaign_id_user_id_kind_key"
  ON "activity_flags"("tenant_id", "campaign_id", "user_id", "kind");
CREATE INDEX "activity_flags_status_created_at_idx" ON "activity_flags"("status", "created_at");

ALTER TABLE "activity_flags" ADD CONSTRAINT "activity_flags_tenant_id_campaign_id_fkey"
  FOREIGN KEY ("tenant_id", "campaign_id") REFERENCES "campaigns"("tenant_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "activity_flags" ADD CONSTRAINT "activity_flags_user_id_fkey"
  FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "activity_flags" ADD CONSTRAINT "activity_flags_resolved_by_fkey"
  FOREIGN KEY ("resolved_by") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "activity_flags" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "activity_flags" FORCE ROW LEVEL SECURITY;
-- Insert only, and only inside the business the join belongs to. There is deliberately no SELECT policy.
CREATE POLICY tenant_insert ON "activity_flags" FOR INSERT TO app_runtime
  WITH CHECK ("tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid);

GRANT INSERT ON "activity_flags" TO app_runtime;
GRANT SELECT, UPDATE ON "activity_flags" TO app_platform;
