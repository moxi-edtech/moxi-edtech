# KLASSE ID — laboratory (PR #550)

Canonical branch: `feat/institutional-access-foundation`. No merge to main.
The first lab is a **synthetic visual review**, not an Auth/RLS homologation.
It compiles the real GlobalProfileEditor, AuthorityProfileModal and existing
institutional access preview with two fictional school memberships, five
editor sections, local-only saves and deliberately disabled recovery delivery.
No live API fallback, Supabase key, production data, session or outbound
notification. The build does not copy the web application's public directory.

## Permanent visual workflow

On every push to the canonical branch and manual dispatch, the dedicated
workflow builds an isolated static bundle, validates its deployment fence,
executes Chromium at mobile and desktop widths and uploads the bundle and
screenshots. No main/production deploy or historical migration replay.

The reserved `klasse-app-homologacao` Worker is the **temporary static
visual host** until the actual hosted application is ready. No other Worker
or hostname is targeted. The `cloudflare-identity-lab` GitHub environment
accepts the canonical branch only. Publication is opt-in and fail-closed:

1. In Cloudflare Zero Trust, complete Access onboarding on the Free plan
   (no paid upgrade). Under the reserved app Worker > Domains, enable Access
   on the exact workers.dev hostname. Use a dedicated self-hosted app with
   explicit email allow rules, no bypass or public include. Keep preview
   URLs off. Never select all Workers or change production domains.
2. Store a separate lab-only Cloudflare API token in the GitHub environment
   secret `KLASSE_ID_LAB_CF_TOKEN`. Limit permissions to required Workers
   deployment/rollback and Access read; do not reuse the production token.
3. Enable the repository variable `KLASSE_ID_VISUAL_PUBLISH=true`.
   Dispatch the visual workflow on the canonical branch. The release script
   verifies exact branch and account, current branch SHA, dedicated Worker,
   absence of runtime bindings/custom domains, Access policies and anonymous
   redirect on every entry point before and after publication. A failed
   post-deployment gate disables the hostname and rolls back the Worker.
4. After verification, the protected URL is
   `https://klasse-app-homologacao.fornet069.workers.dev/identity-lab.html`.
   Do not assume it is accessible until the workflow is successful.

## Real hosted application — separate gate

Supabase project `hjmcxqchhqrjxdwrootk` is the existing isolated staging
target. Verified on 2026-12-09: PG17; 360 public tables, 1196 policies, two
schools, six profiles/Auth accounts with .invalid addresses, zero pupils,
zero Storage objects, no cron schema, no klasse_identity schema. Counts
are not proof of full schema parity or isolation. No hosted candidate
installation performed in this increment.

Before switching the visual host to the real app: disable the visual publish
variable; resolve failing authenticated HTTP and complete unit CI; audit
staging schema/prerequisites, credentials, outbound integration settings and
synthetic fixtures; apply reviewed forward Identity candidates only to
staging, preserving rollback and negative RLS/session tests. Use private
app/auth Workers with staging-only origins and credentials, no production
cookie domain or host fallback, no public preview URL, no scheduled jobs.
Use the actual supported cross-host session/redirect contract and test it
in Chromium before activation. Start with read-only candidate opt-in;
credential WIP remains quarantined. Do not point a preview at production.
The static release refuses to overwrite a Worker with runtime bindings.
