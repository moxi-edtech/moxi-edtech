-- Candidate: #946 changes only scoped revalidation authority in concluir_pauta_trimestral.
-- Restore the #918 reader/report contract without changing its computation or weakening the hash guard.
-- Exact production increment only. No data, historical replay, RLS, ACL or grant changes.
BEGIN;
SET LOCAL lock_timeout = '3s';
SET LOCAL statement_timeout = '25s';
DO $repair$
DECLARE
 writer_body text;
 reader_sql text;
 reader_hash text;
 expected_old constant text := '73ccad71a3e23cc4436c249026db4d8d';
 expected_new constant text := '86d08a343ab08b9ee4ddc988e9dc5062';
 scope_line constant text := E'  v_assigned := v_assigned OR coalesce(internal.course_transfer_revalidation_allowed_v1(p_escola_id,p_turma_disciplina_id,p_periodo_letivo_id,v_uid),false);\n';
 reader_oid regprocedure := to_regprocedure('klasse_private.school_grade_progress_impl_v2(uuid,uuid,uuid,text,text,integer,uuid,boolean,integer)');
BEGIN
 SELECT prosrc INTO STRICT writer_body FROM pg_proc
  WHERE oid=to_regprocedure('public.concluir_pauta_trimestral(uuid,uuid,uuid)');
 IF md5(btrim(writer_body)) IS DISTINCT FROM expected_new
 OR md5(btrim(replace(writer_body,scope_line,''))) IS DISTINCT FROM expected_old
 OR length(writer_body)-length(replace(writer_body,scope_line,''))<>length(scope_line)
 OR md5(pg_get_functiondef(to_regprocedure('public.concluir_pauta_trimestral(uuid,uuid,uuid)'))) IS DISTINCT FROM '9ae2412498ef970c0fb9b2896a5b4be4'
 OR md5(pg_get_functiondef(to_regprocedure('internal.course_transfer_revalidation_allowed_v1(uuid,uuid,uuid,uuid)'))) IS DISTINCT FROM '0a0d82b40dde60983205da5613845c35'
 OR md5(pg_get_functiondef(to_regprocedure('klasse_private.school_grade_progress_core_v1(uuid,uuid,uuid,text,text,integer,uuid,boolean)'))) IS DISTINCT FROM '35c0fda416914b3de62f72d85b7fb7ec'
 THEN RAISE EXCEPTION 'GRADE_PROGRESS_946_WRITER_CONTRACT_DRIFT'; END IF;
 IF reader_oid IS NULL OR EXISTS (SELECT 1 FROM pg_proc WHERE oid=reader_oid AND (proowner IS DISTINCT FROM 'postgres'::regrole OR NOT prosecdef OR provolatile <> 's' OR proconfig IS DISTINCT FROM ARRAY['search_path=""'])) 
 OR has_function_privilege('anon',reader_oid,'EXECUTE') OR has_function_privilege('authenticated',reader_oid,'EXECUTE') OR has_function_privilege('service_role',reader_oid,'EXECUTE')
 THEN RAISE EXCEPTION 'GRADE_PROGRESS_946_READER_BOUNDARY_DRIFT'; END IF;
 reader_sql:=pg_get_functiondef(reader_oid);
 reader_hash:=md5(reader_sql);
 IF reader_hash='55a7cd500fe91d38b86a67ffb7b349db' THEN
   IF length(reader_sql)-length(replace(reader_sql,expected_old,''))<>length(expected_old)
   THEN RAISE EXCEPTION 'GRADE_PROGRESS_946_READER_ANCHOR_CHANGED'; END IF;
   EXECUTE replace(reader_sql,expected_old,expected_new);
 ELSIF reader_hash IS DISTINCT FROM 'cce00f89f4ae6fd42da96dac7930c800' THEN
   RAISE EXCEPTION 'GRADE_PROGRESS_946_READER_CONTRACT_DRIFT';
 END IF;
 IF md5(pg_get_functiondef(reader_oid)) IS DISTINCT FROM 'cce00f89f4ae6fd42da96dac7930c800'
 OR has_function_privilege('anon',reader_oid,'EXECUTE') OR has_function_privilege('authenticated',reader_oid,'EXECUTE') OR has_function_privilege('service_role',reader_oid,'EXECUTE') THEN
   RAISE EXCEPTION 'GRADE_PROGRESS_946_POSTCONDITIONS_FAILED';
 END IF;
END $repair$;
COMMIT;
