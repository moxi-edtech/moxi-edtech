# Document processing cost policy

No new paid resources, plan upgrades, or metered external processors without explicit approval.
Inngest remains the existing asynchronous orchestrator; do not introduce parallel queues.
Workers release uses existing Workers and --no-provision, with an allowlist of build configuration
and bindings, and rejects increases in per-request CPU/subrequest budgets. External native HTTP
processing is denied in production even if URL/token are accidentally configured. Only isolated
loopback tests may call the native HTTP service. Keep the official SAF-T XSD check fail-closed;
do not disable required native processing to restore a green status.

These controls do not cap provider-wide usage or guarantee zero overages on the existing
Workers/Supabase/Inngest plans. Provider quotas and billing controls must be reviewed separately.
No Container, additional subscription, paid queue, or new infrastructure is created by this change.

Receipt printing is independent of the native service. The new SQL writer requires a coordinated
incremental migration before the app is deployed; historic counts are preserved. The browser
records requested prints, not proof of paper output. Do not replay historical migrations.

## Initial capacity: 5,000 users across all schools

This is a design and load-test target, not an account or enrollment limit.
Do not reject users, disable RLS or discard financial records when it is exceeded.
For a 31-day month, plan around 30% daily active, 40 dynamic requests per active
user per day and 10 ms mean CPU per request. This estimates 1.86M requests and
18.6M CPU-ms. It leaves room below the 70% planning threshold of the currently
assumed 10M requests / 30M CPU-ms inclusions; actual account use is not measured.
At 100 requests and 13 ms, the model instead estimates 60.45M CPU-ms.

The CRM and school welcome recovery schedules run every 15 minutes, up to
15 minutes of scheduling delay before processing. Push retains event-triggered
delivery and the existing 5-minute recovery schedule. The three schedules
produce 14,880 starts in 31 days instead of 26,784. A conservative allowance
of two units per empty cycle reserves 29,760 of 50,000 planning units; actual
provider accounting and additional events/retries are not capped by this model.
Document batches have two concurrent Inngest steps globally for the function
and one per job; no new queue. This is a concurrency limit, not a monthly quota.

Before declaring capacity proven: test representative synthetic 5,000-user
data in an isolated environment, measure actual CPU, DB query latency and
Inngest usage, and test finance and cross-school authorization. Never load-test
production or activate metered infrastructure without explicit approval.
