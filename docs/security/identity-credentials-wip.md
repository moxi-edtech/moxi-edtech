# Identity Core — credential WIP quarantine

The canonical development branch is feat/institutional-access-foundation (PR #550).
Original credential experiment commit 49137c722553136f1276f9f3e16b0dc12d471461
is retained in this branch's ancestry. Its changes are deliberately reverted
in the active tree pending review; no credential runtime paths, migration,
or hosted feature flags are enabled by this consolidation.

Recover the original proposal for selective review with:
`git show 49137c722553136f1276f9f3e16b0dc12d471461`.
Do not blindly revert the quarantine or install the candidate SQL.

Required before reintroducing code:
- Preserve the trusted-origin transport from PR #620; recovery links must use
  an explicitly trusted configured public origin rather than the request URL.
- Prove least privilege and live institutional authority for every credential
  writer, including teacher email updates, and cross-school identities.
- Prove email mirroring against real GoTrue, failure recovery, concurrency and
  session revocation; review trigger ownership and privileges.
- Resolve numeric identifier collisions across legacy writers without
  weakening the existing personal-profile phone checks or changing unrelated
  legacy login behaviour before homologation.
- Verify audit outcomes, run targeted PG17 and authenticated HTTP contracts,
  and retain the NO-GO for hosted activation until the review is complete.

Keep all subsequent Identity Core work on PR #550. Historical backup refs
remain recovery points only; no parallel development or merge to main.
