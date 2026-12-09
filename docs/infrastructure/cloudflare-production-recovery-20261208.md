# Cloudflare emergency production recovery — 2026-12-08 (BRT)

User explicitly authorized production cutover after Vercel Hobby suspension and Workers Paid activation. Scope: K12 App, central Auth, institutional website. No new paid service, database migration, schema change, or scheduler activation.

## Evidence
- Source main: 1c065592e; reconciliation a23d79291; production configuration 465f0ae83; app artifact 19cb0e90d; landing redirects 5eceaf145; www config a69e27ea3.
- Node 24.21.0, pnpm 10.15.1, vinext 1.4.7. Frozen install and production builds of web/auth/landing succeeded.
- Initial App upload rejected 10021 (source map aggregate > 60 MiB). Production sourcemaps disabled using Vite configuration; rebuilt and deployed successfully.
- Cloudflare active versions: klasse-auth da358817-c08e-47b5-b8dd-5d94d95b9c85; klasse-app 41b48f19-0e3c-44a7-af60-910b91ae84fc; klasse-landing 70617a22-32ef-4387-93fb-b7bab98da3c0.
- Production Supabase project verified by read-only Data API requests with both existing keys (HTTP 200); no keys committed. Server bindings secret_text, no service role key on Auth. Browser build used only public configuration.
- Production worker previews and workers.dev disabled. CPU cap 1000 ms, subrequest cap 100, sampled/redacted observability. No native processor or scheduler provisioned.
- Custom domains enabled: app.klasse.ao, auth.klasse.ao, klasse.ao, www.klasse.ao. Only the superseded A/CNAME records were removed; email DNS untouched. www redirects 308 to apex. Legacy admissions/activation redirects restored in Next config.

## HTTP smoke checks
- Auth /login 200; /redirect and /select-context 307 to /login.
- App /api/health 200, correct production project, Auth upstream 200; / and /secretaria 307 to central Auth.
- App /reset-password 200 with no-store; unauthorized GET on method-restricted password rotation endpoint 405.
- Super-admin escolas, escolas/list, infra/usage 401 without session. /super-admin streams a NEXT_REDIRECT to /redirect (HTTP 200 shell), no dashboard/private metrics marker.
- Landing / 200; www / 308; admissions/activation legacy paths 307 to app.

## Outstanding gates
- Not a full production acceptance: authenticated login/handoff/cookie lifecycle, role and cross-tenant RLS matrix, academic/finance flows, all PDF/ZIP/fiscal paths and full CI still need validation. Native processor required flag preserves fail-closed behavior until native runtime is provisioned; CRM notifications and Connect queues remain disabled. Inngest and cron ownership remain pending; do not duplicate jobs.
- formacao.klasse.ao and downloads.klasse.ao remain on Vercel DNS; they are separate workloads. Migrate them with correct source/artifact and verification before retiring Vercel account.
- Production domains are recorded in Cloudflare config for future deployments. Build with production public env only; pass server credentials by protected local secrets file to deployment, never commit or print them. Re-check actual configured bindings and route response after each deployment.
- Do not merge this migration into main solely on the emergency smoke checks. Reconcile and validate CI plus authenticated production flows. No replay of migrations.
