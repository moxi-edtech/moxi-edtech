# Billing KLASSE — school subscription workspace

Stacked on #561; do not merge until the two SQL contracts are installed and verified together.

## Existing authorities
- `assinaturas` stores the contracted plan and price. `pagamentos_saas` remains the only payment ledger. Do not reuse pupil tuition or Formação invoices.
- `saas_billing_charges` is the missing contractual period obligation. `saas_billing_allocations` links each real payment to one or more obligations. Rejected attempts remain; charge state is derived from confirmed/pending allocations.
- The existing private `billing-proofs` bucket is reused in a distinct tenant/saas/payment namespace. Use signed URLs, no public links. Bank coordinates come from `super_admin_commercial_settings`, never sample bank accounts.
- Existing scheduled Vercel job `/api/jobs/subscriptions/reminders` issues the next obligations (independent of email preference); the unscheduled legacy renewal route is not a second issuer; the explicit start command is required. First due date is a negotiated calendar date, not inferred from a receipt or school creation date. No retrospective bulk initialization.

## Activation / reconciliation
- K12 bank transfer only in this candidate; Formação and external gateway operations are not migrated.
- A subscription with an existing legacy payment, multiple current subscriptions, or more than one CRM monthly receipt fails closed. Review those records before enabling. One equal-amount CRM monthly receipt can be mapped explicitly to the first charge and imported atomically, with the existing commission writer. No inference from payment dates; activation fees are not yet billed here.
- Monthly and annual due dates are anchored to the original date (month-end clamped by PostgreSQL). Generation is bounded; duplicate retries are serialized on the subscription.
- Selection is one or more full charge amounts, maximum 24. Partial amounts, several proof files per transfer, fiscal receipts, contract amendments, reversals and automatic CRM enrollment are separate follow-up work; do not display them as implemented.
- School reads only explicit fields, verified membership and rotation state; admins use canonical CRM admin authority. New financial writes use RPCs. Legacy writers must not mutate managed payments or overwrite contracted price.
- Review is atomic with the commission and renewal pointer; rejection keeps existing subscription status and reopens charge. Reason is required. UI uses the existing school subscription page and Super Admin details; non-transfer and legacy flows need explicit compatibility homologation before release.

## Homologation
Apply the two incremental candidates only on isolated schema first. Check role isolation, actual private storage upload, confirmation/rejection retry, concurrent submissions, CRM ownership and amount, end-of-month, ledger and commission rollback. No historical migration replay and no production writes. The hosted homologation currently lacks a real synthetic Super Admin; SQL DDL rollback alone is not E2E evidence.

### Verified in PostgreSQL 17.12

Candidate DDL and disposable transaction fixture passed: generated month-end cycles (31 Oct → 30 Nov → 31 Dec), repeat without duplicate, renewal pointer to oldest open charge, immutable contracted price, duplicate-current-subscription denial and no authenticated direct writes to allocations. Entire transaction rolled back. This is not yet a real Auth/Storage acceptance result.

## Fixed contractual term
The existing CRM publication carries an optional explicit calendar (start, duration in months, first due). A linked subscription inherits the published terms and rejects inconsistent overrides. Onboarding auto-starts only when the published schedule is complete and there is no previous payment to allocate; an operator confirms an earlier CRM receipt against the first period. All contractual charges are generated once, including future instalments, and no due date reaches or exceeds the exclusive contract end. Monthly dates retain their original anchor; if a trial or delayed first due shortens the paid portion, only due dates inside the agreed term are charged at the agreed price (no automatic proration). Renewal/amendments and multiple prior receipts remain pending. School sees the term, future and due balances separately, and can prepay selected obligations. Bank coordinates use the existing singleton, with copy actions and a stable school reference. No real Zinga dates or payments modified.

## Partial settlement, historical CRM mapping and renewal
Allocations carry integer Kz amounts. Confirmed allocations reduce debt; pending allocations reserve capacity and rejected ones release it without deleting evidence. All writers serialize per subscription. The school can enter an amount per selected charge, bounded by its available balance. A payment can cover several charges. The CRM initialization requires an explicit allocation of every unvoided monthly confirmation; the total must equal the original transfer, with no repeated payment or overpayment. Activation fees, existing orphan partner commissions and legacy SaaS payment records are not silently converted. Prior CRM payment import and allocation occur in one transaction. Renewal is explicitly authorized by Super Admin after expiry, for settled monthly-transfer contracts only; the new start/first due, term, price, plan and agreement reference are recorded. The previous row and history stay intact, with the legacy cancelled status used for retired terms and a unique predecessor link. No automatic renewal, no silent historic debt, no cancellation of outstanding charges. This policy is deliberately conservative pending a carry-over/debt and early-renewal business decision. Receipt issuance/reversals remain out of scope. Authenticated HTTP and Storage integration remain unverified.

SQL fixture includes partial settlement, reservation, overpayment denial, release after rejection, allocation-total rollback and multi-charge allocation. The renewal and CRM endpoints require a real authorized synthetic operator before asserting end-to-end success.
