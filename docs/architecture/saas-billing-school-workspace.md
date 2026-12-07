# Billing KLASSE — school subscription workspace

Stacked on #561; do not merge until the two SQL contracts are installed and verified together.

## Existing authorities
- `assinaturas` stores the contracted plan and price. `pagamentos_saas` remains the only payment ledger. Do not reuse pupil tuition or Formação invoices.
- `saas_billing_charges` is the missing contractual period obligation. `saas_billing_allocations` links each real payment to one or more obligations. Rejected attempts remain; charge state is derived from confirmed/pending allocations.
- The existing private `billing-proofs` bucket is reused in a distinct tenant/saas/payment namespace. Use signed URLs, no public links. Bank coordinates come from `super_admin_commercial_settings`, never sample bank accounts.
- Existing scheduled Vercel job `/api/jobs/subscriptions/reminders` issues the next obligations (independent of email preference); the unscheduled legacy renewal route is not a second issuer; the explicit start command is required. First due date is a negotiated calendar date, not inferred from a receipt or school creation date. No retrospective bulk initialization.

## Activation / reconciliation
- K12 bank transfer only in this candidate; Formação and external gateway operations are not migrated.
- Existing legacy payments or multiple current subscriptions require review. Multiple CRM receipts can be explicitly mapped to full consecutive charges and imported atomically with the existing commission writer. No inference from payment dates; activation fees are not yet billed here.
- Monthly and annual due dates are anchored to the original date (month-end clamped by PostgreSQL). Generation is bounded; duplicate retries are serialized on the subscription.
- Selection is one or more full charge amounts, maximum 60. Partial payments are prohibited; multiple proof files, fiscal receipts, amendments and reversals remain follow-up work.
- School reads only explicit fields, verified membership and rotation state; admins use canonical CRM admin authority. New financial writes use RPCs. Legacy writers must not mutate managed payments or overwrite contracted price.
- Review is atomic with the commission and renewal pointer; rejection keeps existing subscription status and reopens charge. Reason is required. UI uses the existing school subscription page and Super Admin details; non-transfer and legacy flows need explicit compatibility homologation before release.

## Homologation
Apply the two incremental candidates only on isolated schema first. Check role isolation, actual private storage upload, confirmation/rejection retry, concurrent submissions, CRM ownership and amount, end-of-month, ledger and commission rollback. No historical migration replay and no production writes. The hosted homologation currently lacks a real synthetic Super Admin; SQL DDL rollback alone is not E2E evidence.

### Verified in PostgreSQL 17.12

Candidate DDL and disposable transaction fixture passed: generated month-end cycles (31 Oct → 30 Nov → 31 Dec), repeat without duplicate, renewal pointer to oldest open charge, immutable contracted price, duplicate-current-subscription denial and no authenticated direct writes to allocations. Entire transaction rolled back. This is not yet a real Auth/Storage acceptance result.

## Fixed contractual term
The existing CRM publication carries an optional explicit calendar (start, duration in months, first due). A linked subscription inherits the published terms and rejects inconsistent overrides. Onboarding auto-starts only when the published schedule is complete and there is no previous payment to allocate; an operator confirms an earlier CRM receipt against the first period. All contractual charges are generated once, including future instalments, and no due date reaches or exceeds the exclusive contract end. Monthly dates retain their original anchor; if a trial or delayed first due shortens the paid portion, only due dates inside the agreed term are charged at the agreed price (no automatic proration). Amendments and authenticated renewal/CRM acceptance remain pending. School sees the term, future and due balances separately, and can prepay selected obligations. Bank coordinates use the existing singleton, with copy actions and a stable school reference. No real Zinga dates or payments modified.

## Full settlement and renewal

No partial payments. Allocations must equal the complete contractual charge; one transfer can settle consecutive unpaid months, oldest first. Pending proof does not unlock later months; rejection releases the reservation. CRM reconciliation requires explicit full-charge mapping of each unvoided confirmation, with totals matching exactly. Incompatible historical records remain pending review, never fabricated or adjusted. Renewal only after expiry and full settlement with no pending proofs. No debt carry-over. Authenticated HTTP, Storage, real concurrency and receipt issuance remain pending.

## Billing communications and non-fiscal payment confirmation
The existing /api/jobs/outbox daily worker enqueues and claims saas_billing_email. Only oldest outstanding charge; reminders 7/3/0 days before/on due date, 1/7 days overdue, renewal 30 days before end. Respect global reminder setting; transactional review events are independent. Recheck authoritative state and current eligible verified Auth recipient before sending; prefer finance then school admin; no synthetic address or unverified CRM contact fallback. Provider idempotency plus durable first-attempt marker: ambiguous delivery after 23 hours requires manual review. Daily cadence means review emails are queued immediately but delivered on next worker run; no historical CRM email replay. One recipient per school/event. PDF uses frozen confirmed payment snapshot (school, NIF, plan, dates, full allocation details, reference, amount) and the same database access check; no fiscal issuance or public URL. Existing mail service and outbox reused, no new scheduler or table. SQL fixture and CI are not real email/PDF HTTP homologation.
