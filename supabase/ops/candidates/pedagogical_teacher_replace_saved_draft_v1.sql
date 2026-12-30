-- Reuse the transactional teacher replacement writer (and its existing historic
-- publication mechanism). Only the DP with both replacement and scoped sync may
-- select a current subject that already occurs in the saved working version.
-- Removal, other roles, and direct writes keep all existing protections.
BEGIN;
SET LOCAL lock_timeout='5s';
DO $delta$
DECLARE
  guard regprocedure:='klasse_private.assert_pedagogical_assignment_change(uuid,uuid,uuid,text)'::regprocedure;
  reader regprocedure:='public.school_teacher_proposals_v1(uuid,uuid,uuid)'::regprocedure;
  flush regprocedure:='internal.flush_teacher_timetable_sync()'::regprocedure;
  ensure regprocedure:='public.ensure_horario_versao(uuid,uuid,uuid,text)'::regprocedure;
  src text; old_sql text; new_sql text;
BEGIN
  -- The deferred writer must already synchronize ONLY the previous/current
  -- owner in the working version and use a separate version for publication.
  IF NOT EXISTS (SELECT 1 FROM pg_proc WHERE oid=flush
      AND strpos(prosrc,'q.professor_id IS NULL OR q.professor_id=v_queued.old_canonical')>0
      AND strpos(prosrc,'q.professor_id IS DISTINCT FROM v_queued.old_canonical')>0
      AND strpos(prosrc,'professor ocupado no horário do rascunho')>0
      AND strpos(prosrc,'sync_source_version=v_version,sync_actor_id=auth.uid(),sync_payload=v_items')>0
      AND strpos(prosrc,'v_new:=public.ensure_horario_versao(NEW.escola_id,NEW.turma_id,NULL,''draft'')')>0)
    OR NOT EXISTS (SELECT 1 FROM pg_proc WHERE oid=ensure
      AND strpos(prosrc,'IF NOT v_sync AND NOT v_manual AND current_setting')>0
      AND strpos(prosrc,'INSERT INTO public.horario_versoes(escola_id,turma_id,status)')>0)
  THEN RAISE EXCEPTION 'Pedagogical teacher swap: scoped synchronizer baseline changed'; END IF;

  src:=pg_get_functiondef(guard);
  old_sql:=$fragment$(hv.status='draft' AND EXISTS(SELECT 1 FROM public.horario_versoes official WHERE official.escola_id=p_school AND official.turma_id=p_turma AND official.status='publicada'))$fragment$;
  new_sql:=$fragment$(hv.status='draft' AND NOT (p_cap='teachers.replace' AND coalesce((a->'capabilities') ? 'schedules.sync_assignments',false)) AND EXISTS(SELECT 1 FROM public.horario_versoes official WHERE official.escola_id=p_school AND official.turma_id=p_turma AND official.status='publicada'))$fragment$;
  IF length(src)-length(replace(src,old_sql,''))<>length(old_sql)
    OR strpos(src,'a->>''membership_role''=''diretor_pedagogico'' AND (a->''capabilities'' ? p_cap)')=0
  THEN RAISE EXCEPTION 'Pedagogical teacher swap: replacement guard baseline changed'; END IF;
  EXECUTE replace(src,old_sql,new_sql);

  src:=pg_get_functiondef(reader);
  old_sql:=$fragment$NOT (v_dp AND v_sync AND td.professor_id IS NULL)$fragment$;
  new_sql:=$fragment$NOT (v_dp AND v_sync AND (td.professor_id IS NULL OR v_manage))$fragment$;
  IF length(src)-length(replace(src,old_sql,''))<>length(old_sql)
    OR strpos(src,'v_manage:=coalesce((public.klasse_institutional_membership_authority(p_escola_id)->''capabilities'') ? ''teachers.replace'',false)')=0
  THEN RAISE EXCEPTION 'Pedagogical teacher swap: proposal reader baseline changed'; END IF;
  EXECUTE replace(src,old_sql,new_sql);
END $delta$;
COMMIT;
