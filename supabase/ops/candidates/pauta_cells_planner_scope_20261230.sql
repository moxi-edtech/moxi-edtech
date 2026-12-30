-- Incremental repair applied in homologation and production 2026-12-30.
-- Existing implementation, SECURITY/ACL/search_path unchanged.
-- PostgreSQL generic plan estimated 1 row, rescanned the 9,618-row roster
-- for 17,147 recorded grade rows. Each real class-list RPC timed out.
-- Zinga read-only benchmark all 26 classes: >12s old vs 249.892ms installed,
-- 1,596 cells; first trimester 265.476ms; all terms 217.134ms preflight.
-- Homologation Alfa/Beta EXCEPT ALL: 492 vs 492, zero differences.
-- Real largest Zinga class, read-only EXCEPT ALL: 54 vs 54, zero differences.
-- Exact source hash and ACL preserved; installed hash 77f2024e407a080f6c7becc61744dfdc.
-- Rollback only if installed hash matches: ALTER FUNCTION klasse_private.pauta_cells_v2(uuid,uuid,uuid[],uuid,uuid) RESET enable_nestloop;
-- No historical replay. Already installed: do not rerun this file.
BEGIN;
DO $$ BEGIN IF md5(pg_get_functiondef('klasse_private.pauta_cells_v2(uuid,uuid,uuid[],uuid,uuid)'::regprocedure)) IS DISTINCT FROM '1c23ffe77f948e3a1351af48c3f5788f' THEN RAISE EXCEPTION 'PAUTA_CELLS_CONTRACT_CHANGED'; END IF; END $$;
ALTER FUNCTION klasse_private.pauta_cells_v2(uuid,uuid,uuid[],uuid,uuid) SET enable_nestloop TO off;
COMMIT;
