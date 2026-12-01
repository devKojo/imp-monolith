# account-activity

Read-only views of the audit trail for a signed-in person: their own activity, and for a business owner the
activity inside the business. Writes nothing and owns no table; entries are written by the modules that cause
them (`identity`, `campaigns`) with `writeAudit` or the identity repository's audit helper.

## Endpoints (`/api/v1/account/activity`)

| Route           | Requirement | Notes                                                                                                                                                                                 |
| --------------- | ----------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /me`       | session     | Entries the person caused, newest first (`?limit=` 1-50, default 20, `?offset=`). Sign-ins and sign-outs, failed attempts, password and name changes, campaign changes                |
| `GET /business` | session     | Entries inside the active business, newest first. 403 unless the active role is Owner; 409 with no active business. Each entry names its actor as `you`, a role, `system` or `former` |

Entries carry an id, an action code and a time. Metadata, names and addresses are never returned.

## Data access

- `/me` uses `withIdentity` and the `identity_read_own` policy (migration `20261201100000_audit_log_read_own`):
  rows whose `actor_id` is the signed-in user.
- `/business` uses `withTenant` and the existing `tenant_select` policy.

The table stays append-only: the new policy is SELECT only and no grants changed.
