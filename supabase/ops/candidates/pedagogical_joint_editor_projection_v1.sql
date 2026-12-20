-- Forward-only candidate. No installation implied. Keep one editor body,
-- including all authority, scope, integrity, and size checks.
BEGIN;
SET LOCAL lock_timeout='4s';
DO $patch$
DECLARE
  editor constant regprocedure:='public.pedagogical_timetable_editor_v1(uuid,uuid,uuid)'::regprocedure;
  preview constant regprocedure:='public.pedagogical_joint_coordinated_v1(uuid,uuid,uuid,uuid,text)'::regprocedure;
  writer constant regprocedure:='internal.pedagogical_joint_coordinated_apply_v1(uuid,uuid,uuid,uuid,uuid,uuid,jsonb,jsonb)'::regprocedure;
  signature constant text:='internal.pedagogical_timetable_editor_projection_v1(uuid,uuid,uuid,boolean)';
  pivot constant text:=$pivot$ SELECT coalesce(jsonb_agg(to_jsonb(j) ORDER BY j.slot_id,j.disciplina_id,j.turma_id),$pivot$;
  before text; after text; original_meta jsonb; reader_body text; caller record;
BEGIN
  IF (SELECT md5(prosrc) FROM pg_proc WHERE oid=editor) IS DISTINCT FROM '586199501321d4ea49befe713e4d5faf'
     OR (SELECT md5(prosrc) FROM pg_proc WHERE oid=preview) IS DISTINCT FROM '5c9fc81778c63f9beefaf371ce729f9c'
     OR (SELECT md5(prosrc) FROM pg_proc WHERE oid=writer) IS DISTINCT FROM 'fd619e29d0914c06ccf59215bdb9603d'
     OR EXISTS (SELECT 1 FROM pg_proc WHERE oid IN (editor,preview,writer) AND proowner<>'postgres'::regrole)
     OR current_user<>'postgres'
     OR to_regprocedure(signature) IS NOT NULL THEN
     RAISE EXCEPTION 'Joint editor projection predecessor or authority changed; do not install';
  END IF;
  SELECT prosrc,to_jsonb(p)-'prosrc' INTO before,original_meta FROM pg_proc p WHERE oid=editor;
  IF length(before)-length(replace(before,pivot,''))<>length(pivot) THEN
    RAISE EXCEPTION 'Joint editor projection pivot changed; do not install';
  END IF;
  -- Everything above the pivot stays identical. The full projection used by
  -- the public editor is unchanged; only private callers may skip display data.
  reader_body:=replace(before,pivot,E' IF NOT p_full THEN RETURN v_snapshot; END IF;\n'||pivot);
  EXECUTE format(
    'CREATE FUNCTION internal.pedagogical_timetable_editor_projection_v1(p_escola_id uuid,p_turma_id uuid,p_ano_letivo_id uuid,p_full boolean) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path=%L AS %L',
    '',reader_body);
  REVOKE ALL ON FUNCTION internal.pedagogical_timetable_editor_projection_v1(uuid,uuid,uuid,boolean)
    FROM PUBLIC,anon,authenticated,service_role;
  after:=$body$
BEGIN
 RETURN internal.pedagogical_timetable_editor_projection_v1(p_escola_id,p_turma_id,p_ano_letivo_id,true);
END
$body$;
  EXECUTE replace(pg_get_functiondef(editor),before,after);
  IF (SELECT to_jsonb(p)-'prosrc' FROM pg_proc p WHERE oid=editor) IS DISTINCT FROM original_meta
     OR (SELECT prosrc FROM pg_proc WHERE oid=editor) IS DISTINCT FROM after THEN
    RAISE EXCEPTION 'Public editor definition or metadata changed unexpectedly';
  END IF;
  FOR caller IN SELECT oid,prosrc,to_jsonb(p)-'prosrc' meta,
    CASE WHEN oid=preview THEN 'public.pedagogical_timetable_editor_v1(p_school,v_t,v_year)'
         ELSE 'public.pedagogical_timetable_editor_v1(p_school,v_t,p_year)' END old_call,
    CASE WHEN oid=preview THEN 'internal.pedagogical_timetable_editor_projection_v1(p_school,v_t,v_year,false)'
         ELSE 'internal.pedagogical_timetable_editor_projection_v1(p_school,v_t,p_year,false)' END new_call
    FROM pg_proc p WHERE oid IN (preview,writer)
  LOOP
    IF length(caller.prosrc)-length(replace(caller.prosrc,caller.old_call,''))<>length(caller.old_call) THEN
      RAISE EXCEPTION 'Unexpected editor call count for %',caller.oid::regprocedure;
    END IF;
    after:=replace(caller.prosrc,caller.old_call,caller.new_call);
    EXECUTE replace(pg_get_functiondef(caller.oid),caller.prosrc,after);
    IF (SELECT to_jsonb(p)-'prosrc' FROM pg_proc p WHERE oid=caller.oid) IS DISTINCT FROM caller.meta
       OR (SELECT prosrc FROM pg_proc WHERE oid=caller.oid) IS DISTINCT FROM after THEN
      RAISE EXCEPTION 'Joint caller definition or metadata changed: %',caller.oid::regprocedure;
    END IF;
  END LOOP;
  IF has_function_privilege('authenticated',signature,'EXECUTE')
     OR has_function_privilege('anon',signature,'EXECUTE')
     OR has_function_privilege('service_role',signature,'EXECUTE') THEN
     RAISE EXCEPTION 'Joint editor projection is not private';
  END IF;
END $patch$;
COMMIT;
