# School approval authority — release hold

This is a candidate, not an approved migration. Do not merge or deploy until all
writers and consumers pass the same PostgreSQL 17 and signed HTTP contracts.

## Hosted verification (rollback only)

The following was executed against klasse-homologacao, with synthetic school
memberships and synthetic auth.sessions, in one transaction ending in ROLLBACK:

- Core candidate: missing/blank reason, teacher denial, cross-tenant denial,
  stale plan revision, direct approval insert, generic audit RPC and direct audit
  forgery denied; free-document approval succeeded, second decision rejected,
  evidence before/after/actor/role/reason recorded; evidence update denied;
  revoked session denied.
- Existing writer candidate: fourteen invalid-reason calls to fecho, single and
  batch payment validation, exams (approve/return/archive), admission approve,
  archive, reopen, reject, unsubmit, mark pending and accept resubmitted documents
  rejected with SCHOOL_APPROVAL_REASON_REQUIRED. Cross-tenant and revoked-session
  tests passed. Production-only ADMISSION_CHECKOUT_STALE_REVIEW preserved in
  admissao_reject.
- No candidate DDL or test data was committed in either environment.

## Remaining release conditions

- Generate the next forward migration from both candidates, pin exact SHA-256,
  review fiscal scope and approve the exact hash. Do not modify the six earlier
  increments or replay history.
- Homologation lacks admissao_checkout_financeiro_v1 (present in production).
  The browser/API now transmit the actual receiving decision reason using
  p_observacao, but the checkout DB authority and its legacy finalization path
  still need a mandatory-reason, transactional-evidence contract on the exact
  production baseline and full financial settlement regression.
- Review all legacy admission mutation callers and educator draft-edit flows,
  including positive decisions, ownership, concurrency, rollback on audit
  failure, and director access across all six inbox domains. Do not broaden
  payment/ledger privileges or relax self-approval checks.
- Run full CI and signed hosted HTTP positive/negative cases with realistic
  academic and finance fixtures.
- Production currently has no classe-plan/governance writer. The authorized
  governance migration revokes direct write authority that deployed clients
  still use. Coordinate the schema/application release only after these gates.
  Production also has student_access_delivery_contract (20280129063500),
  outside the six-migration set; preserve it.
