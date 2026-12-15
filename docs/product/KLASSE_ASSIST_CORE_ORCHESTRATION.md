# KLASSE Assist — Core & Orchestration

Base: e3893ab (PR #694). Integration target: refactor/canonical-operational-assistance, not main.

- Host owns live scope, pinned academic session, opt-in queue of existing codes, recheck, focus return and guard. No automatic writes, permission changes or task persistence.
- Queue entry: standalone school status only, existing host availability, canonical mandatory findings. Embedded radar and Director presentation keep existing paths. A skipped item remains in its domain.
- Experience agent: own visual presentation and copy; preserve host callback contract (open(codes, {queue:true}), onSaved/onComplete/onRefresh). Core owns queue state. Domain agent: own authoritative impact and operation-specific evidence; do not duplicate host state or pricing mutations.
- Metrics: in-memory per mounted actor/school/auth epoch, aggregate only, no collector or identifiers. Recurred means a previously cleared requested code appears again upon verified read; not a false-positive label. Confirmed false-alert reporting and durable aggregation require a separately approved privacy-safe sink. No new network requests for telemetry.
- Deferral: 2/4/8 hours within the mounted session; explicit only. No polling.
- Before promotion: reconcile parallel branches, test real JWT of permitted and denied roles/schools, verify actual operation eligibility, queue skip/close/refresh and pinned year, mobile keyboard/focus and performance budgets. No historical replay, no production writes, no legacy deletion. Prior CI must be rechecked.
