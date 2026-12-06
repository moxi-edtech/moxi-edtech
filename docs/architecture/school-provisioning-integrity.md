# School provisioning integrity — P0

Initial application hardening, based on main 1523ea319c4bd97c9c3bb0623bec1ff0cc080c67.

- Manual school creation requires a valid NIF and principal administrator; existing email or reused NIF must not silently mutate accounts or school plan.
- CRM uses its existing create-and-provision RPC; the manual form links to onboarding instead of discarding the selected request.
- Shared identity finalizer checks every DB write, never implicitly reassigns an existing identity, avoids access emails on failure, and uses cryptographic randomness.
- Manual creation reports a persisted school with pending admin instead of claiming success.

## Remaining release gates (not production-ready)
- Reconcile all direct SQL callers of create_escola_with_admin and the CRM RPC: remove implicit NIF reuse, legacy profile changes and stale authorization; verify actual DB constraints and concurrency under PostgreSQL 17.
- Define a durable resumable operation using existing provisioning/authorization mechanisms; Auth creation and separate DB writes are still not atomic. Do not retry by creating a new tenant; do not delete partially provisioned users without evidence.
- Confirm CRM UI handles adminProvisioned/adminError and curriculum/logo outcomes; reconcile selected plan and subscription, including commercial terms.
- Investigate active K12 school without administrator registry entry before any repair. Existing repair-admins endpoint must be audited first; it may silently ignore write errors.
- Add automated tests: duplicate NIF and email, unauthorized/stale actor, failure at each write, email failure, concurrent requests, explicit recovery, CRM linked retry, password rotation, RLS. Run CI and isolated HTTP homologation; no production migration or activation.
