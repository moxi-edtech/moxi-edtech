# GitHub main → Cloudflare production

Production recovery remains active on Cloudflare. No database migrations or additional paid resources were created by this follow-up.

## One-time configuration
The GitHub environment `cloudflare-production` exists and permits only the main branch. Configure its environment secrets in GitHub Settings > Environments > cloudflare-production:

- `CLOUDFLARE_API_TOKEN`: account-scoped deployment credential for this Cloudflare account. Required access: Workers Scripts Write and Account Settings Read; for the klasse.ao zone, Workers Routes Write and Zone Read. Do not grant billing, token administration, or unrelated zone permissions. Set an expiry and rotate before it lapses.
- `KLASSE_PUBLIC_SUPABASE_KEY`: the production project's publishable API key. Never use the privileged server key for this value.

The deployment credential was not created or transferred automatically; the environment currently has no secrets. Do not put credentials into repository files, workflow inputs, or chat.

## Release contract
PRs run typechecks, unit/integration contracts, and production-shape builds with dummy public settings. A push to main or dispatch from main builds all active Workers using production public settings, then deploys sequentially with the pinned cf CLI. Existing secret bindings remain in Cloudflare. The release script validates target names, ownership of canonical domains, existing secret binding names/types and single-version traffic; rejects stale main commits; checks live HTTP health and anonymous access controls; restores previous Worker versions on detected failure. Rollback is code-version only and does not undo external side effects or database changes. No database replay or automatic migration. Do not enable independent deploy mechanisms concurrently.

The release script's five unit tests and HTTP smoke probes passed locally. Auth, Web, Landing typechecks and 31 selected contracts passed. The first full CI run is not complete. Main currently lacks branch protection: configure required status checks after the new workflow's check names are confirmed. Merge only after checks pass and credential/authorization setup is complete.

## Remaining closure gates
- Formação: pinned vinext build, typecheck, unit and integration tests passed (34 total after Turnstile hardening; final changed form requires CI). Production-shape dry-run succeeded before Turnstile hardening. The domain is not yet migrated. A real Turnstile widget for formacao.klasse.ao and its site key / encrypted server secret are required; no hardcoded test keys and no optional server verification. Confirm all existing runtime bindings, authenticated role isolation and production HTTP probes before adding this Worker to the automatic deploy set.
- Downloads: the only GitHub release identified is Windows 0.1.1 prerelease. The installer is 61,622,063 bytes, larger than Workers Static Assets' individual file allowance. Confirm a production-approved immutable installer and checksum before routing or storage selection. Do not publish prerelease as production.
- Cron: live Supabase cron inventory contains database-only jobs; none match the three former Vercel HTTP paths. Anonymous requests to those paths return 401. Preserve the schedules (outbox 05 06 UTC, AI calendar 00 07 UTC, subscriptions 00 08 UTC) only after single ownership and DB outbox/idempotency verification. No schedule activated.
- Inngest GET responds 200 at production; not proof of signed registration or functioning jobs. Confirm sync, signing, backlog and single consumer before enabling workers.
- Native documents: existing Docker service requires native dependencies. Keep fail-closed behavior; select and budget runtime before provisioning. Validate PDF/ZIP/SAF-T without touching real school data.
- Authenticated production session/role matrix remains pending; anonymous guards are not full acceptance. No customer credentials requested or synthetic users created in production.
- Vercel's four relevant projects reported live=false. Formation and Downloads still point there. Do not delete the Vercel account/projects before completing those workloads and confirming no legacy job can execute.
