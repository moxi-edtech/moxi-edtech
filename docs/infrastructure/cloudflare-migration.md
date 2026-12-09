# KLASSE — migração de hosting para Cloudflare Workers

Status: inventário inicial, 2026-12-05. Nenhum DNS, deploy ou esquema de dados alterado. Esta branch não autoriza cutover.

## Escopo e invariantes
- Manter Supabase PostgreSQL, Auth, Storage, Realtime, RLS, RPC e transacções existentes; não introduzir D1 nem acesso directo privilegiado por Hyperdrive.
- Preservar Next.js 15.5.7, pnpm workspace, pipelines Vercel e contratos dos portais até homologação. Não actualizar React ou Next incidentalmente.
- Workers independentes: `klasse-landing`, `klasse-auth`, `klasse-app`. Downloads e formação são fases posteriores; confirmar o repositório e o projecto de origem de cada serviço.
- Não alterar FEXA, WAHA, MX, SPF, DKIM, TXT ou outros domínios.
- Não copiar segredos para Git/logs; mapear nomes e escopos build/runtime por aplicação. Staging com Supabase e credenciais isolados, dados sintéticos e acesso restrito. Nenhuma escrita de testes em produção.

## Inventário confirmado
| Host | Origem DNS actual | Proxy |
| --- | --- | --- |
| klasse.ao | A 216.198.79.1 | DNS only |
| app.klasse.ao | cedc39c336a8219c.vercel-dns-017.com | DNS only |
| auth.klasse.ao | 23c1bcb45a8c93c7.vercel-dns-017.com | DNS only |
| www.klasse.ao | cedc39c336a8219c.vercel-dns-017.com | DNS only |
| downloads.klasse.ao | f7c246af78995326.vercel-dns-017.com | DNS only |
| formacao.klasse.ao | f1bdc05b7a3a4d2a.vercel-dns-017.com | DNS only |

Cloudflare zone active; zero Workers routes on klasse.ao; existing account Workers belong to FEXA. Vercel projects identified: moxi-edtech, moxi-edtech-auth, moxi-edtech-landing, klasse-downloads, moxi-formacao. Web uses Node 22 on Vercel; auth and landing Node 24. Confirm actual project domain assignments and snapshot full DNS records/TTL immediately before cutover.

## Runtime compatibility — first gate
Official guide: https://developers.cloudflare.com/workers/static-assets/migration-guides/vercel-to-workers/nextjs/
Evaluate vinext (current Cloudflare default) on a disposable worktree with a reviewed, pinned version; compare OpenNext if critical contracts fail. Do not initialize either adapter until the compatibility check is reviewed.
- Run `vinext check` for apps/landing, apps/auth, apps/web; record report and versions. Inspect all workspace package imports, middleware matcher, redirects, rewrites, headers, Server Actions/RSC, caching, Node-only routes and public assets.
- Confirm `sharp` actual call sites: native modules cannot be assumed to run in Workers. Verify @react-pdf/renderer, archiver, pdf-lib, xlsx, AWS KMS, postgres, web-push, Inngest and Sentry. Dependencies alone do not prove runtime incompatibility.
- Landing imports @vercel/analytics; replace or disable provider-specific analytics only after verification. Web next.config wraps Sentry and uses custom Webpack/Turbopack settings; verify equivalent behavior.
- Audit direct database connections, request body/CPU/memory/bundle limits, streaming and generated PDF/ZIP outputs. If unsuitable for Workers, keep specific workloads on a compatible runtime behind authenticated service interfaces.
- Inspect middleware's per-isolate rate limit fallback; ensure global enforcement via approved shared limiter or WAF and correct trusted IP handling. Keep application auth and database RLS as primary enforcement.
- Do not enable global cache for authenticated APIs, pages, RSC, invoices, reports, onboarding tokens, cookies or signed URLs; only public immutable assets. Verify session isolation and cache headers with two tenants.
- Verify cross-host cookie scope, Supabase auth callback URLs, password rotation, stale JWT revocation, native app links, CORS and CSRF; staging must not share production cookie namespace.

## Jobs confirmed in root and apps/web/vercel.json
| Endpoint | UTC schedule |
| --- | --- |
| /api/jobs/outbox | 5 6 * * * |
| /api/jobs/subscriptions/reminders | 0 8 * * * |
| /api/cron/ai/calendar-alerts | 0 7 * * * |

Audit existing authorization, idempotency, locks, retries and Inngest callback routing. Use Cloudflare Cron Triggers with a dedicated scheduled handler after approval and testing. Preserve schedules, never execute old and new schedules concurrently without verified database deduplication. Record missed/duplicate job recovery. Keep jobs disabled on preview.

## Release gates
1. Compatibility report and dependency replacement plan; existing Next build and typecheck green.
2. Deploy isolated staging without production custom domains, cron or secrets; verify built Worker (not only next dev).
3. Two-tenant authorization matrix across all portals, student data, payments, receipts, documents, exams, teacher assignment, CRM/onboarding and password rotation; verify concurrency, idempotency and session boundaries. No PII in logs.
4. Compare Vercel vs Workers request success, p50/p95/p99 latency, CPU, error rates, cold starts, downloads and cost; measure representative Angola network conditions where feasible; configure compute placement based on actual Supabase region and measurements. Set explicit acceptance thresholds against baseline.
5. Enable logs/traces with redaction; approve cutover and rollback runbook. Migrate public landing first, then auth and web as a coordinated release. Downloads/formação separately after confirmation.
6. Preserve Vercel deploys, existing DNS snapshot and restore instructions; no Vercel project deletion. Coordinate job owner switch, verify SSL/TLS, cache bypass, authentication and smoke tests immediately after cutover. Roll back DNS/routes and scheduler ownership if regressions; verify no duplicate writes.

## Outstanding
No adapter, lockfile, Worker, cron, secrets, environment, DNS or production deployment has been changed. Compatibility checks/builds not yet run. No merge until review and staging evidence.
