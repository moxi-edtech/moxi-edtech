# Reconciliation of the five remaining operational issues

Base: 12c3daad05150640578cd79073510700051cce11.

- Occupancy: production MV refreshed concurrently, 27 Zinga classes and 827 active enrollments verified through the existing scoped RPC with Óscar's live-session context. Other school denied. Existing pg_cron now refreshes at minutes 26/56; lock/statement budgets 3s/30s. No new worker or resource. Candidate records exact cron state, idempotent and refuses drift.
- Atomic curriculum: hosted rollback test with Óscar's live-session context changed only the selected official load via curriculo_atomic_edit_v1, checked publishedId, and denied a foreign tenant. Existing client and server gates now included in the Web build/runtime and release guard. No new writer. Full CI and deployment pending.
- Documents/archive: approved document/agenda Storage policies, archive scope and archive readers installed in one incremental production migration. Transactional reservation/verification/metadata/cancellation of a trimester bulletin job passed, foreign job verification denied and unfinished artifact rejected; no lasting synthetic job. Privacy attestation true. Direct authenticated Storage HTTP download and negative signed URL/upload verification remain required before domain activation.
- Closing: reconcile the exact current production predecessor a52f5921e21e049482d7490e5b5d21ce with the proposed canonical period writer. Preserve the exclusive attendance-period lock that was absent from the older proposal. Fixture updated to current predecessor and assert the actual transaction-scoped advisory lock. Trusted queue and hosted acceptance still required; do not remove full-profile release stop or activate blindly.
- Finalists: approval b75156fb-cd4e-43d1-9838-c0e4ac4295be was explicitly for homologation. View is installed there, not in production. No-login/no-bypass owner and exact SELECT projection must be validated with positive two-school/polo data, then specifically approved for production. Do not expose the menu until verified.

No migration history replay; no portal redesign.

Hosted Zinga scope check also identified one archived class with no enrollments or grades. The existing full-school selector now excludes only archived empty classes, rejects archived classes with enrollment evidence and rejects explicit archived selections. Strict preflight and trusted queue use the same eligibility semantics. No archived class reactivation or data modification.
