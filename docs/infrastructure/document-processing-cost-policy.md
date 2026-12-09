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
