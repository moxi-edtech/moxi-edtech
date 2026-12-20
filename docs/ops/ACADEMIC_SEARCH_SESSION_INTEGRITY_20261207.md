# Academic search and live session reconciliation (2026-12-07)

## Production evidence (read-only)
- Zinga: 11 classes, 4 courses, 27 turmas, all 27 linked to the active academic year, matching course/class and published curriculum; 26 active rows in both source and materialized admission view.
- Curtume: 10 classes, 3 courses, 22 turmas, all 22 matching the same identity checks; 13 active rows in both source and materialized admission view.
- The class global search text matched 3 Zinga classes for 10ª Classe but no Zinga turmas; Curtume had 1 class and 6 turma matches for 7ª Classe. The current turma search view does not include class or course names.
- Runtime: 42501 SESSION_REVOKED in Zinga turma endpoint; middleware TypeError and session absent at the same time. A new auth handoff followed. This establishes a failure, not proof of the full causal chain.
- The admin turma endpoint resolved the year without explicit school; legacy class readers suppressed errors and sometimes discarded course filter. Classes are timeless (ano_letivo_id NULL in both schools), so filtering that column alone is wrong.

## Validation gates
- No grants, restrictive session guard, RLS, or SECURITY DEFINER authority change is intended.
- Test explicit school / selected year even if a multi-school user's default differs, and reject a foreign year.
- Test 10ª/11ª/12ª in Zinga with distinct class ids/courses; compare 7ª in Curtume.
- Verify authorization errors produce 401/403, upstream outages produce non-success, and no unrelated student fallback on class searches.
- Compare candidate view column contract, owner, ACL, reloptions and actual RPC role checks before/after on PostgreSQL 17; test live session and revoked session, cross-tenant, multiple courses, pagination, and EXPLAIN.
- SQL is a candidate under supabase/ops, not an installed migration. No production changes or deploy.
- The global search retains historic results until an explicit academic-year filter is introduced in its existing contract.
- HTTP authenticated validation and CI are required before merge.
