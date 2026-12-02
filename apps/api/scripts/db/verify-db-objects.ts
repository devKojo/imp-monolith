/**
 * R-DAT-02: raw-SQL objects Prisma does not track exist and grants are as specified
 * (R-TEN-02, R-SEC-04). Run against a freshly migrated database.
 */
import { config } from 'dotenv';
import pg from 'pg';
import { fail } from './lib/schema';

config({ path: ['.env', '../../.env'], quiet: true });

const url = process.env.MIGRATE_DATABASE_URL ?? process.env.DATABASE_URL;
if (!url) {
  console.error('FAIL: MIGRATE_DATABASE_URL or DATABASE_URL is not set');
  process.exit(1);
}

const EXPECTED_INDEXES = [
  'memberships_active_user_key',
  'sessions_token_hash_key',
  'email_verifications_token_hash_key',
  'password_resets_token_hash_key',
  'business_invitations_token_hash_key',
  'business_invitations_pending_email_key',
  'outbox_pending_idx',
  'outbox_dispatched_idx',
  'templates_tenant_id_id_key',
  'template_fields_tenant_id_template_id_key_key',
  'campaigns_slug_key',
  'campaigns_tenant_id_id_key',
  'memberships_tenant_id_id_key',
  'campaign_prizes_tenant_id_id_key',
  'reward_awards_slot_key',
  'reward_awards_prize_user_key',
  'reward_awards_pool_user_key',
  'points_ledger_tenant_id_idempotency_key_key',
  'reward_draws_tenant_id_campaign_id_key',
  'reward_claims_tenant_id_award_id_key',
  'scam_reports_tenant_id_award_id_user_id_reason_key',
  'outbox_events_aggregate_id_aggregate_version_key',
];
const EXPECTED_POLICIES: Array<[string, string]> = [
  ['businesses', 'tenant_isolation'],
  ['memberships', 'tenant_isolation'],
  ['users', 'tenant_member_select'],
  ['users', 'tenant_participant_select'],
  ['outbox_events', 'tenant_insert'],
  ['outbox_events', 'system_all'],
  ['audit_log', 'tenant_select'],
  ['audit_log', 'tenant_insert'],
  ['audit_log', 'identity_insert'],
  ['users', 'identity_select'],
  ['users', 'identity_insert'],
  ['users', 'identity_update'],
  ['memberships', 'identity_select'],
  ['businesses', 'identity_member_select'],
  ['sessions', 'session_select'],
  ['sessions', 'session_insert'],
  ['sessions', 'session_update'],
  ['sessions', 'session_delete'],
  ['email_verifications', 'verification_select'],
  ['email_verifications', 'verification_insert'],
  ['email_verifications', 'verification_update'],
  ['password_resets', 'reset_select'],
  ['password_resets', 'reset_insert'],
  ['password_resets', 'reset_update'],
  ['business_invitations', 'tenant_isolation'],
  ['business_invitations', 'invite_by_token'],
  ['templates', 'tenant_isolation'],
  ['template_fields', 'tenant_isolation'],
  ['campaigns', 'tenant_isolation'],
  ['campaign_prizes', 'tenant_isolation'],
  ['campaign_fields', 'tenant_isolation'],
  ['quiz_attempts', 'tenant_isolation'],
  ['quiz_answers', 'tenant_isolation'],
  ['survey_responses', 'tenant_isolation'],
  ['survey_answers', 'tenant_isolation'],
  ['votes', 'tenant_isolation'],
  ['giveaway_entries', 'tenant_isolation'],
  ['reward_awards', 'tenant_isolation'],
  ['reward_events', 'tenant_isolation'],
  ['points_ledger', 'tenant_isolation'],
  ['reward_draws', 'tenant_isolation'],
  ['reward_draws', 'public_read'],
  ['reward_claims', 'tenant_isolation'],
  ['reward_awards', 'participant_read'],
  ['points_ledger', 'participant_read'],
  ['reward_claims', 'participant_read'],
  ['reward_events', 'participant_read'],
  ['scam_reports', 'tenant_insert'],
  ['scam_reports', 'participant_read'],
  ['participation_signals', 'tenant_isolation'],
  ['campaigns', 'public_read'],
  ['campaign_prizes', 'public_read'],
  ['templates', 'public_read'],
  ['businesses', 'public_read'],
];
// [role, table, privilege, expected]
const EXPECTED_GRANTS: Array<[string, string, string, boolean]> = [
  ['app_runtime', 'outbox_events', 'INSERT', true],
  ['app_runtime', 'outbox_events', 'SELECT', false],
  ['app_runtime', 'outbox_events', 'UPDATE', false],
  ['app_system', 'outbox_events', 'SELECT', true],
  ['app_system', 'outbox_events', 'UPDATE', true],
  ['app_system', 'memberships', 'SELECT', false],
  ['app_system', 'businesses', 'SELECT', false],
  ['app_runtime', 'audit_log', 'INSERT', true],
  ['app_runtime', 'audit_log', 'UPDATE', false],
  ['app_runtime', 'audit_log', 'DELETE', false],
  ['app_runtime', 'audit_log', 'TRUNCATE', false],
  ['app_system', 'audit_log', 'INSERT', false],
  ['app_platform', 'audit_log', 'UPDATE', false],
  ['app_platform', 'audit_log', 'DELETE', false],
  ['app_runtime', 'businesses', 'DELETE', false],
  ['app_runtime', 'memberships', 'DELETE', true],
  ['app_runtime', 'sessions', 'DELETE', true],
  ['app_system', 'sessions', 'SELECT', false],
  ['app_system', 'email_verifications', 'SELECT', false],
  ['app_system', 'password_resets', 'SELECT', false],
  ['app_runtime', 'users', 'DELETE', false],
  ['app_runtime', 'templates', 'DELETE', false],
  ['app_runtime', 'templates', 'UPDATE', true],
  ['app_runtime', 'template_fields', 'DELETE', true],
  ['app_system', 'templates', 'SELECT', false],
  ['app_system', 'template_fields', 'SELECT', false],
  ['app_runtime', 'campaigns', 'DELETE', false],
  ['app_runtime', 'campaigns', 'UPDATE', true],
  ['app_runtime', 'campaign_prizes', 'DELETE', true],
  ['app_runtime', 'campaign_fields', 'DELETE', true],
  ['app_runtime', 'campaign_templates', 'SELECT', true],
  ['app_runtime', 'campaign_templates', 'INSERT', false],
  ['app_runtime', 'campaign_templates', 'UPDATE', false],
  ['app_runtime', 'campaign_templates', 'DELETE', false],
  ['app_runtime', 'campaign_template_fields', 'INSERT', false],
  ['app_runtime', 'quiz_attempts', 'DELETE', false],
  ['app_runtime', 'quiz_answers', 'DELETE', false],
  ['app_runtime', 'survey_responses', 'DELETE', false],
  ['app_runtime', 'votes', 'UPDATE', false],
  ['app_runtime', 'votes', 'DELETE', false],
  ['app_runtime', 'giveaway_entries', 'UPDATE', false],
  ['app_runtime', 'giveaway_entries', 'DELETE', false],
  ['app_runtime', 'reward_awards', 'DELETE', false],
  ['app_runtime', 'reward_claims', 'UPDATE', false],
  ['app_runtime', 'reward_claims', 'DELETE', false],
  ['app_runtime', 'reward_events', 'UPDATE', false],
  ['app_runtime', 'reward_events', 'DELETE', false],
  ['app_runtime', 'points_ledger', 'UPDATE', false],
  // Reports are inserted by the winner's claim path and never changed or removed by the runtime role.
  ['app_runtime', 'scam_reports', 'INSERT', true],
  ['app_runtime', 'scam_reports', 'UPDATE', false],
  ['app_runtime', 'scam_reports', 'DELETE', false],
  // Platform staff are read only through the platform role; the runtime role cannot even see who they are.
  ['app_runtime', 'platform_staff', 'SELECT', false],
  ['app_runtime', 'platform_staff', 'INSERT', false],
  ['app_runtime', 'points_ledger', 'DELETE', false],
  ['app_runtime', 'participation_signals', 'UPDATE', false],
  ['app_runtime', 'participation_signals', 'DELETE', false],
  ['app_system', 'campaigns', 'SELECT', false],
  ['app_system', 'campaign_prizes', 'SELECT', false],
];

const client = new pg.Client({ connectionString: url });
await client.connect();
const problems: string[] = [];
try {
  const { rows: idx } = await client.query<{ indexname: string }>(
    "SELECT indexname FROM pg_indexes WHERE schemaname = 'public'",
  );
  for (const name of EXPECTED_INDEXES) {
    if (!idx.some((i) => i.indexname === name)) problems.push(`missing index ${name}`);
  }
  const { rows: pol } = await client.query<{ tablename: string; policyname: string }>(
    "SELECT tablename, policyname FROM pg_policies WHERE schemaname = 'public'",
  );
  for (const [t, p] of EXPECTED_POLICIES) {
    if (!pol.some((r) => r.tablename === t && r.policyname === p))
      problems.push(`missing policy ${p} on ${t}`);
  }
  for (const [role, table, priv, expected] of EXPECTED_GRANTS) {
    const { rows } = await client.query<{ ok: boolean }>(
      'SELECT has_table_privilege($1, $2, $3) AS ok',
      [role, `public.${table}`, priv],
    );
    if (rows[0]?.ok !== expected) {
      problems.push(`${role} ${expected ? 'lacks' : 'must not have'} ${priv} on ${table}`);
    }
  }
} finally {
  await client.end();
}

fail('verify-db-objects', problems);
