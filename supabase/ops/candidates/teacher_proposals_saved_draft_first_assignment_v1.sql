-- Reconcile the reader with the canonical first-assignment writer installed by
-- #755/#759. Do not relax replacement, tenant/polo scope, or timetable guards.
BEGIN;
SET LOCAL lock_timeout='5s';
DO $patch$
DECLARE
  f regprocedure:='public.school_teacher_proposals_v1(uuid,uuid,uuid)'::regprocedure;
  d text; before_sql text; after_sql text;
BEGIN
  IF (SELECT md5(prosrc) FROM pg_proc WHERE oid=f) IS DISTINCT FROM 'c50c5fe383e053f91db0bc18c97b74c6' THEN
    RAISE EXCEPTION 'Teacher proposal reader drift; review before installation';
  END IF;
  before_sql:=$text$(hv.status='draft' AND EXISTS(SELECT 1 FROM public.horario_versoes official WHERE official.escola_id=p_escola_id AND official.turma_id=p_turma AND official.status='publicada'))$text$;
  after_sql:=$text$(hv.status='draft' AND NOT (v_dp AND v_sync AND td.professor_id IS NULL) AND EXISTS(SELECT 1 FROM public.horario_versoes official WHERE official.escola_id=p_escola_id AND official.turma_id=p_turma AND official.status='publicada'))$text$;
  d:=pg_get_functiondef(f);
  IF strpos(d,before_sql)=0 THEN RAISE EXCEPTION 'Teacher proposal draft gate drift'; END IF;
  EXECUTE replace(d,before_sql,after_sql);
END $patch$;
COMMIT;
