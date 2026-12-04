# Mandatory password rotation — P0 release contract

Status: foundation / draft, **not approved for deployment**.

## Implemented in this draft

- Privileged Auth password writes issue a unique server-owned generation marker, including the previously unmarked explicit Super Admin reset. Metadata-only writes do not create a generation.
- Canonical rotation history lives in a non-exposed PostgreSQL schema, not in client-editable user metadata or a JWT snapshot. Old markers cannot re-arm old generations.
- Backfill recognizes legacy true flags; false or missing flags do not prove that a password was changed.
- Service-only compare-and-set completion is serialized against the Auth user row. It cannot complete a newer generation by using an older one.
- After completion, the authorization status requires a real session created after completion; old JWTs do not satisfy the status check even if they are unexpired.
- A PostgREST pre-request guard is prepared but **not installed**. Installing it before the real completion flow is ready would lock users out.
- Staff-issued Formation signups are moved onto the privileged creation job. Public self-registration using a personal password remains distinct. The staff-issued path now confirms email as existing privileged provisioning does; validate this workflow and identity ownership before release.

## Blocking release requirements

1. Integrate a single trusted completion endpoint. Verify the session with Auth; confirm the current credential for the temporary-password flow or verify an actual recovery/invite session; validate the new password server-side; perform the Auth password update; only then call the service-only completion with the originally observed generation. Re-read the status; require fresh login after completion. Do not authorize using client metadata or a client-asserted password change. No password/token logging. Handle partial failure, retries, recovery links, simultaneous resets and attempts to reuse the temporary password. Verify actual Auth version and SDK support for current_password before relying on atomic verification; lock or reject races rather than clearing a newer reset.
2. Remove legacy user_metadata authorization readers and client-side flag clearing. Central Auth login must check live status *before* tenant selection/profile queries. K12 and Formation direct portal requests must check live status before any cache/fast path. Allow only password setup/recovery and logout while pending. Preserve existing SSO/cookie handoff and existing-account enrollment without resetting the identity unless explicitly requested.
3. Guard all user-facing API routes including service-role-backed handlers, direct Bearer callers, Next server actions, integrations, and Formation. Return 403 for pending/stale sessions, fail closed for unavailable authority. Check every entrypoint; avoid relying solely on a middleware matcher. Preserve trusted internal jobs, webhooks and genuinely public routes without turning them into an authenticated bypass.
4. Activate the pre-request hook only after verifying the existing PostgREST configuration and all RPC exceptions. It covers PostgREST only. Inventory GraphQL, security-definer RPCs/views, Storage policies (including signed URLs), active Realtime connections, Edge Functions and any other service-key paths. Add restrictive RLS or equivalent authorization and prove that pre-existing live subscriptions cannot continue receiving protected data; do not claim universal enforcement from a PostgREST hook.
5. Reconcile legacy accounts without assuming that missing/false user flags prove completion. Do not mass-reset existing staff or students. Use explicit evidence and a staged recovery strategy. Review invite-only accounts (no temporary password) separately.
6. Validate against a disposable real Supabase Auth/PostgreSQL 17 environment and an incremental clone of the current schema; verify trigger compatibility with GoTrue, role grants, postgrest hook path and claims, session creation timestamps, concurrency, audit events, role/tenant isolation and all legitimate first-login/recovery paths. Run complete builds/typecheck/CI. No historical migration replay or old financial migration edits.
7. Coordinate migration, Auth/web/Formation deployment and guard activation. No production activation until the preceding gates pass.

## Local verification

The disposable PostgreSQL 17 fixture exercises the authority, legacy backfill, metadata tamper resistance, old-generation replay, direct grants, prepared guard, service-only compare-and-set, and stale/fresh session distinction. It is not an integration test of GoTrue or a test of the effective production schema.

## Production read-only inventory (2026-12-04)

The current production database reports PostgreSQL 17.6; the three required auth.users and auth.sessions columns exist. There are 69 legacy true flags, zero trusted markers, 34 Storage policies, no Realtime policies, 405 public SECURITY DEFINER functions executable by authenticated, and no pgrst.db_pre_request setting in pg_db_role_setting. These counts are inventory only, not proof of vulnerability in each function. No production data or configuration was changed.
