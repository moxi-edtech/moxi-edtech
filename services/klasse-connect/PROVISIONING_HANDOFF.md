# School provisioning — P0 handoff
Status: candidate on fix/klasse-connect-school-provisioning; no production changes.

## Implemented in source
- Private pending authorization for schools without a physical modem; existing school_modem flags remain effective authority once paired.
- Transactional application on first real modem INSERT, audit of configuration and association, per-school serialization and stale-write comparison.
- Service-only RPC; API uses authenticated actor and rechecks active global profile in database. Strict payload, same-origin mutation and global feature gates.
- Super Admin activation modal, explicit school selection, four switches and one save; no additional step in school setup.
- Standalone fixture using real gateway setup code and synthetic school IDs.

## Release blockers
- Formalize incremental migration after latest repository migration via Supabase CLI; do not rewrite applied migration. Apply only in disposable staging initially.
- Execute SQL fixture and actual-schema permissions/concurrency tests, including pairing vs configuration, multiple concurrent admins, revocation and deleted/suspended school policy.
- Verify test SMS revalidation at worker START; unlike manual/finance/automation origins, test SMS appears not to check pilot_test_enabled at START. Do not approve disabling feature until this is covered. Already-authorized physical submissions cannot be recalled.
- Verify automation event preferences stay opt-in, no retroactive surprise SMS, pending work handling and global flags. No quota changes.
- Run typecheck, API auth/CSRF tests and visual desktop/mobile, installer v0.1.1, real modem, test/manual/charge/automation and history.
- Integrate tests into CI, confirm existing school-list pagination and active-school policy; add admin audit read access if required.
- Remote Mac tool call was pending; no local database/CLI was available in the execution container. No migration applied, no CI or physical test claimed.
