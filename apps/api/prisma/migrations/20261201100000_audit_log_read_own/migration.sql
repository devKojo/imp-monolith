-- A person can read the audit entries they caused, so they can review their own account activity (sign-ins,
-- password changes, and what they did in a business). Until now audit_log was insert-only for the runtime
-- role outside a business scope: authentication events have no tenant, so no read policy matched them.
--
-- The policy matches only rows whose actor is the identity set by the server from the signed-in session
-- (app.user_id), never a value from the request. SELECT only: the table stays append-only and no grant
-- changes (SELECT and INSERT were already granted). Business-wide reads keep using tenant_select.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

CREATE POLICY identity_read_own ON "audit_log" FOR SELECT TO app_runtime
  USING ("actor_id" = app_setting('app.user_id')::uuid);

-- Own-activity listing is newest first per actor.
CREATE INDEX "audit_log_actor_id_created_at_idx" ON "audit_log"("actor_id", "created_at" DESC);
