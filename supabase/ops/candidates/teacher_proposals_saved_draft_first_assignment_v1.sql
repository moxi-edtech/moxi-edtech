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
  d:=replace(d,before_sql,after_sql);
  -- Keep conflict detection global, but reveal a timetable location only
  -- when this actor is authorized to read that class and year.
  before_sql:=$text$SELECT DISTINCT d.curso_matriz_id, other.professor_id$text$;
  after_sql:=$text$SELECT DISTINCT d.curso_matriz_id, other.professor_id,
    CASE WHEN cc_security.allowed_turma(ot.escola_id,ot.id,ot.ano_letivo)
      AND klasse_private.pedagogical_assignment_allowed(ot.escola_id,ot.id,p_year) THEN ot.nome END AS turma_nome,
    CASE WHEN cc_security.allowed_turma(ot.escola_id,ot.id,ot.ano_letivo)
      AND klasse_private.pedagogical_assignment_allowed(ot.escola_id,ot.id,p_year) THEN os.inicio END AS inicio,
    CASE WHEN cc_security.allowed_turma(ot.escola_id,ot.id,ot.ano_letivo)
      AND klasse_private.pedagogical_assignment_allowed(ot.escola_id,ot.id,p_year) THEN os.dia_semana END AS dia$text$;
  IF strpos(d,before_sql)=0 THEN RAISE EXCEPTION 'Teacher proposal conflict projection drift'; END IF;
  d:=replace(d,before_sql,after_sql);
  before_sql:=$text$AS timetable_conflict
  FROM targets d$text$;
  after_sql:=$text$AS timetable_conflict,
    (SELECT jsonb_build_object('turma',tc.turma_nome,'inicio',tc.inicio,'dia',tc.dia)
       FROM timetable_conflicts tc
       WHERE tc.curso_matriz_id=d.curso_matriz_id AND tc.professor_id=e.id AND tc.turma_nome IS NOT NULL
       ORDER BY tc.dia,tc.inicio,tc.turma_nome LIMIT 1) AS timetable_conflict_detail
  FROM targets d$text$;
  IF strpos(d,before_sql)=0 THEN RAISE EXCEPTION 'Teacher proposal conflict detail drift'; END IF;
  d:=replace(d,before_sql,after_sql);
  before_sql:=$text
END $patch$;
COMMIT;
timetableConflict',r.timetable_conflict)$text$;
  after_sql:=$text
END $patch$;
COMMIT;
timetableConflict',r.timetable_conflict,'timetableConflictDetail',r.timetable_conflict_detail)$text$;
  IF strpos(d,before_sql)=0 THEN RAISE EXCEPTION 'Teacher proposal conflict JSON drift'; END IF;
  EXECUTE replace(d,before_sql,after_sql);
END $patch$;
COMMIT;
