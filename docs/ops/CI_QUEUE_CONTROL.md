# CI queue control — first rollout

## Scope and safety
This isolated infrastructure PR changes sixteen high-frequency workflows. It adds missing PR concurrency to the visual portal, roster, daily close, AI browser/usability and professor-assignment checks. Existing PR locks remain; cancellation of manual runs is not introduced. Cloudflare retains the production concurrency group and never cancels an in-flight main deployment. No database migration, replay, deployment or runner configuration is performed.

The original workflow-level path filters and existing check/job names are preserved. In three expensive workflows (AI chat, AI usability, Balcao performance) a small draft-only scope job refines the broad visual-harness trigger using the verified complete merge-commit diff. Shared and unknown dependencies fail open. Non-draft PRs, manual runs, scope failures and unverified diffs execute the original jobs. Do not interpret a draft skipped check as passing pre-merge validation. The ready_for_review event explicitly reruns the applicable workflows in this first rollout.

Cloudflare validate retains its existing four-app typechecks, targeted security/session checks and four production-shape PR builds. For every non-draft PR targeting main it additionally runs all web unit spec files (including TSX/MJS/CJS), and the CI scope-policy tests. It does not skip any existing validation. SQL/RLS/security/integration gates are not weakened.

## Operating protocol
- One branch per independent deliverable; use a draft PR during iterations.
- Batch related edits in one commit before updating the remote ref. Avoid empty commits and retries of queued runs.
- Before moving to ready, reconcile with current main. The ready event re-executes applicable checks; do not merge until the current HEAD and merge base have full required evidence.
- Preserve required check names, and verify actual main branch protection requires up-to-date checks, Cloudflare validate and builds, plus the existing security/SQL checks. Do not turn off required checks to clear a queue.
- Review queue depth and cancellations before expanding scope to the remaining workflows. Do not cancel unrelated or active deployment jobs.
- If any gate is missing, skipped unexpectedly, stale, failed or cancelled, block the merge.

## Verification limit
Branch protection GET returned 403 under the connected GitHub App. The repository rulesets list was empty; this does NOT establish that no branch protection exists. The admin must verify/require the check set and strict freshness in Settings. This PR deliberately does not change settings, remove existing checks or pretend all 110 workflows were audited. Review required-check behavior, especially ready_for_review reruns with existing path filters, on the actual GitHub Actions run before enabling this policy on main.
