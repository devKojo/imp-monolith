-- Team invitations: an owner or administrator invites someone to join the business with a role.
-- The token is single-use and expiring; only its SHA-256 hash is stored (like password resets).
-- Tenant-scoped (RLS), plus read-by-token so the invited person can open their link before they
-- have a session.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

-- CreateTable
CREATE TABLE "business_invitations" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "email" TEXT NOT NULL,
    "role" "MembershipRole" NOT NULL,
    "token_hash" TEXT NOT NULL,
    "invited_by" UUID NOT NULL,
    "expires_at" TIMESTAMPTZ NOT NULL,
    "accepted_at" TIMESTAMPTZ,
    "revoked_at" TIMESTAMPTZ,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "business_invitations_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "business_invitations_token_hash_key" ON "business_invitations"("token_hash");

-- CreateIndex
CREATE UNIQUE INDEX "business_invitations_tenant_id_id_key" ON "business_invitations"("tenant_id", "id");

-- CreateIndex
CREATE INDEX "business_invitations_tenant_id_idx" ON "business_invitations"("tenant_id");

-- One pending invitation per address and business (re-inviting replaces the pending one).
CREATE UNIQUE INDEX "business_invitations_pending_email_key"
  ON "business_invitations"("tenant_id", "email")
  WHERE "accepted_at" IS NULL AND "revoked_at" IS NULL;

-- AddForeignKey
ALTER TABLE "business_invitations" ADD CONSTRAINT "business_invitations_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "businesses"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "business_invitations" ADD CONSTRAINT "business_invitations_invited_by_fkey" FOREIGN KEY ("invited_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- ---------------------------------------------------------------------------
-- Row-level security
-- ---------------------------------------------------------------------------

ALTER TABLE "business_invitations" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "business_invitations" FORCE ROW LEVEL SECURITY;

-- The business sees and manages its own invitations.
CREATE POLICY tenant_isolation ON "business_invitations" TO app_runtime
  USING      ("tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK ("tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid);

-- The invited person reaches only the one row whose token they hold.
CREATE POLICY invite_by_token ON "business_invitations" FOR SELECT TO app_runtime
  USING ("token_hash" = app_setting('app.invite_hash'));

-- ---------------------------------------------------------------------------
-- Grants (explicit per table; no defaults)
-- ---------------------------------------------------------------------------

GRANT SELECT, INSERT, UPDATE ON "business_invitations" TO app_runtime;
GRANT SELECT, INSERT, UPDATE, DELETE ON "business_invitations" TO app_platform;
