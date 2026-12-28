-- A grade deadline (periodos_letivos.trava_notas_em) is normal school operation,
-- not an unreconciled MED calendar. The activation validator rejects it, which is
-- right for activation/cutover but blocked every pedagogical document batch with
-- DOCUMENT_CALENDAR_NOT_READY as soon as a school set a deadline.
-- One validator body, two entry points: med_year_readiness(uuid,uuid) keeps its
-- exact behaviour; only the document writers accept existing grade deadlines.
-- Not a migration: apply only with explicit rollout authorisation.
BEGIN;
SET LOCAL lock_timeout='3s';
DO $fix$
DECLARE v_ready text; v_core text; v_job regprocedure; v_def text; v_new text;
BEGIN
 IF (SELECT md5(btrim(prosrc)) FROM pg_proc WHERE oid=to_regprocedure('internal.med_year_readiness(uuid,uuid)')) IS DISTINCT FROM '3d1ec438461f0a982786a9f30968c1c9'
 OR (SELECT md5(btrim(prosrc)) FROM pg_proc WHERE oid=to_regprocedure('public.klasse_pedagogical_document_job_v1(uuid,uuid,text,uuid,uuid[])')) IS DISTINCT FROM '46ee02bafe17cd3d2780d8da5d3210e7'
 OR (SELECT md5(btrim(prosrc)) FROM pg_proc WHERE oid=to_regprocedure('public.klasse_pedagogical_quarterly_job_v1(uuid,uuid,text,uuid,uuid[],uuid)')) IS DISTINCT FROM '8c9aca443f0648929b130b28af8ecc30'
 OR (SELECT md5(pg_get_functiondef(oid)) FROM pg_proc WHERE oid=to_regprocedure('internal.med_year_readiness(uuid,uuid)')) IS DISTINCT FROM 'fc18e4c1c757ed25162ae6187b884a56'
 OR (SELECT md5(pg_get_functiondef(oid)) FROM pg_proc WHERE oid=to_regprocedure('klasse_pedagogical_document_job_v1(uuid,uuid,text,uuid,uuid[])')) IS DISTINCT FROM 'bbb5d00a503a69fc7c828e4b1bbff3b0'
 OR (SELECT md5(pg_get_functiondef(oid)) FROM pg_proc WHERE oid=to_regprocedure('klasse_pedagogical_quarterly_job_v1(uuid,uuid,text,uuid,uuid[],uuid)')) IS DISTINCT FROM '61bd28e9ece1a6a4ec62ceb4a895dd57'
 OR (SELECT proowner = 'postgres'::regrole AND proacl::text = '{postgres=X/postgres}' FROM pg_proc WHERE oid=to_regprocedure('internal.med_year_readiness(uuid,uuid)')) IS NOT TRUE
 OR (SELECT proowner = 'postgres'::regrole AND proacl::text = '{postgres=X/postgres,authenticated=X/postgres}' FROM pg_proc WHERE oid=to_regprocedure('klasse_pedagogical_document_job_v1(uuid,uuid,text,uuid,uuid[])')) IS NOT TRUE
 OR (SELECT proowner = 'postgres'::regrole AND proacl::text = '{postgres=X/postgres,authenticated=X/postgres}' FROM pg_proc WHERE oid=to_regprocedure('klasse_pedagogical_quarterly_job_v1(uuid,uuid,text,uuid,uuid[],uuid)')) IS NOT TRUE
 OR to_regprocedure('internal.med_year_readiness_core_v1(uuid,uuid,boolean)') IS NOT NULL
 THEN RAISE EXCEPTION 'DOCUMENT_DEADLINE_BASELINE_CHANGED'; END IF;

 v_ready:=pg_get_functiondef('internal.med_year_readiness(uuid,uuid)'::regprocedure);
 v_core:=replace(v_ready,'internal.med_year_readiness(p_escola_id uuid, p_ano_letivo_id uuid)',
  'internal.med_year_readiness_core_v1(p_escola_id uuid, p_ano_letivo_id uuid, p_accept_grade_deadline boolean)');
 v_new:=replace(v_core,'OR p.trava_notas_em IS NOT NULL','OR (p.trava_notas_em IS NOT NULL AND p_accept_grade_deadline IS NOT TRUE)');
 IF v_core=v_ready OR v_new=v_core THEN RAISE EXCEPTION 'DOCUMENT_DEADLINE_PATCH_FAILED'; END IF;
 EXECUTE v_new;

 FOREACH v_job IN ARRAY ARRAY[
  'public.klasse_pedagogical_document_job_v1(uuid,uuid,text,uuid,uuid[])'::regprocedure,
  'public.klasse_pedagogical_quarterly_job_v1(uuid,uuid,text,uuid,uuid[],uuid)'::regprocedure] LOOP
  v_def:=pg_get_functiondef(v_job);
  v_new:=replace(v_def,'internal.med_year_readiness(p_school,p_year)','internal.med_year_readiness_core_v1(p_school,p_year,true)');
  IF v_new=v_def THEN RAISE EXCEPTION 'DOCUMENT_DEADLINE_PATCH_FAILED'; END IF;
  EXECUTE v_new; -- CREATE OR REPLACE preserves owner and grants.
 END LOOP;
END $fix$;
REVOKE ALL ON FUNCTION internal.med_year_readiness_core_v1(uuid,uuid,boolean) FROM PUBLIC,anon,authenticated,service_role;
CREATE OR REPLACE FUNCTION internal.med_year_readiness(p_escola_id uuid,p_ano_letivo_id uuid)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $strict$
 SELECT internal.med_year_readiness_core_v1(p_escola_id,p_ano_letivo_id,false)
$strict$;
DO $verify$ BEGIN
 IF (SELECT md5(pg_get_functiondef(oid)) = '196c022e4b1ed05073f6e135d8069877' AND proowner = 'postgres'::regrole AND proacl::text = '{postgres=X/postgres}' FROM pg_proc WHERE oid=to_regprocedure('internal.med_year_readiness(uuid,uuid)')) IS NOT TRUE
 OR (SELECT md5(pg_get_functiondef(oid)) = '33708005abf517a20b067f666724d708' AND proowner = 'postgres'::regrole AND proacl::text = '{postgres=X/postgres,authenticated=X/postgres}' FROM pg_proc WHERE oid=to_regprocedure('public.klasse_pedagogical_document_job_v1(uuid,uuid,text,uuid,uuid[])')) IS NOT TRUE
 OR (SELECT md5(pg_get_functiondef(oid)) = 'a2d1adcd0e2208910a3703e3d6d9aae4' AND proowner = 'postgres'::regrole AND proacl::text = '{postgres=X/postgres,authenticated=X/postgres}' FROM pg_proc WHERE oid=to_regprocedure('public.klasse_pedagogical_quarterly_job_v1(uuid,uuid,text,uuid,uuid[],uuid)')) IS NOT TRUE
 OR (SELECT md5(pg_get_functiondef(oid)) = '8975dfc2dbac9b8a3b368f4eeed3f8e7' AND proowner = 'postgres'::regrole AND proacl::text = '{postgres=X/postgres}' FROM pg_proc WHERE oid=to_regprocedure('internal.med_year_readiness_core_v1(uuid,uuid,boolean)')) IS NOT TRUE
 THEN RAISE EXCEPTION 'DOCUMENT_DEADLINE_POSTCONDITION_FAILED'; END IF;
END $verify$;
COMMIT;
