-- Candidate incremental correction. Reuse the existing protected offering
-- filter; caller's already scoped academic-year roster is authoritative.
-- No new RPC, no activation, no change to historical grades.
BEGIN;
DO $roster_history$
DECLARE ddl text;
DECLARE old_filter text := 'AND m.ativo AND m.status IN (''ativo'',''ativa'',''matriculado'',''active'')';
DECLARE new_filter text := 'AND ((m.ativo AND m.status IN (''ativo'',''ativa'',''matriculado'',''active'')) OR m.status IN (''ativo'',''ativa'',''active'',''concluido'',''reprovado'',''encerrada'',''transferido''))';
BEGIN
 IF (SELECT md5(prosrc) FROM pg_proc WHERE oid=to_regprocedure('klasse_private.professor_curricular_roster_v1(uuid,uuid,uuid[])')) IS DISTINCT FROM '249850eaceefa355c3ae5a2ab14a1dc4'
 THEN RAISE EXCEPTION 'CURRICULAR_ROSTER_BASELINE_CHANGED' USING ERRCODE='40001'; END IF;
 SELECT pg_get_functiondef('klasse_private.professor_curricular_roster_v1(uuid,uuid,uuid[])'::regprocedure) INTO ddl;
 IF strpos(ddl,old_filter)=0 THEN RAISE EXCEPTION 'CURRICULAR_ROSTER_HISTORY_ANCHOR_MISSING'; END IF;
 EXECUTE replace(ddl,old_filter,new_filter);
END $roster_history$;
COMMIT;
