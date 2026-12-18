-- Candidate: current configuration and historical references are intentionally distinct.
BEGIN;
CREATE OR REPLACE FUNCTION public.teacher_period_minutes(p_escola_id uuid, p_turma_id uuid)
 RETURNS integer
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  SELECT COALESCE(t.tempo_lectivo_minutos, (
    SELECT CASE WHEN count(*) > 0 AND min(extract(epoch FROM (s.fim-s.inicio))) =
      max(extract(epoch FROM (s.fim-s.inicio))) AND min(extract(epoch FROM (s.fim-s.inicio))) > 0
      AND mod(min(extract(epoch FROM (s.fim-s.inicio)))::numeric,60)=0
      THEN (min(extract(epoch FROM (s.fim-s.inicio)))/60)::integer END
    FROM public.horario_slots s
    WHERE s.escola_id=t.escola_id AND s.retired_at IS NULL AND NOT COALESCE(s.is_intervalo,false)
      AND s.turno_id=CASE upper(t.turno) WHEN 'M' THEN 'matinal' WHEN 'T' THEN 'tarde' WHEN 'N' THEN 'noite' END
  )) FROM public.turmas t WHERE t.id=p_turma_id AND t.escola_id=p_escola_id
$function$;
CREATE OR REPLACE FUNCTION public.prepare_base_horarios(p_escola_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_turmas jsonb;
  v_published jsonb;
  v_subjects jsonb;
  v_slots jsonb;
BEGIN
  PERFORM public.horario_assert_writer(p_escola_id);
  -- Same school-level exclusion used by the canonical timetable writer.
  PERFORM public.horario_guard_row_lock(p_escola_id);

  -- Create the default week once per turno that still has no slots. The
  -- previous route did this inside the per-turma loop.
  WITH turnos AS (
    SELECT DISTINCT
      CASE upper(COALESCE(t.turno, 'M'))
        WHEN 'T' THEN 'tarde'
        WHEN 'N' THEN 'noite'
        ELSE 'matinal'
      END AS turno_id
    FROM public.turmas t
    WHERE t.escola_id = p_escola_id
  ),
  missing AS (
    SELECT tu.turno_id
    FROM turnos tu
    WHERE NOT EXISTS (
      SELECT 1
      FROM public.horario_slots hs
      WHERE hs.escola_id = p_escola_id AND hs.retired_at IS NULL
        AND hs.turno_id = tu.turno_id
    )
  ),
  cfg(turno_id, ordem, inicio, fim, is_intervalo) AS (
    VALUES
      ('matinal', 1, '07:30'::time, '08:20'::time, false),
      ('matinal', 2, '08:20'::time, '09:10'::time, false),
      ('matinal', 3, '09:10'::time, '10:00'::time, false),
      ('matinal', 4, '10:00'::time, '10:20'::time, true),
      ('matinal', 5, '10:20'::time, '11:10'::time, false),
      ('matinal', 6, '11:10'::time, '12:00'::time, false),
      ('tarde', 1, '13:00'::time, '13:50'::time, false),
      ('tarde', 2, '13:50'::time, '14:40'::time, false),
      ('tarde', 3, '14:40'::time, '15:30'::time, false),
      ('tarde', 4, '15:30'::time, '15:50'::time, true),
      ('tarde', 5, '15:50'::time, '16:40'::time, false),
      ('tarde', 6, '16:40'::time, '17:30'::time, false),
      ('noite', 1, '18:00'::time, '18:50'::time, false),
      ('noite', 2, '18:50'::time, '19:40'::time, false),
      ('noite', 3, '19:40'::time, '20:30'::time, false),
      ('noite', 4, '20:30'::time, '20:45'::time, true),
      ('noite', 5, '20:45'::time, '21:35'::time, false),
      ('noite', 6, '21:35'::time, '22:25'::time, false)
  )
  INSERT INTO public.horario_slots (
    escola_id, turno_id, dia_semana, ordem, inicio, fim, is_intervalo
  )
  SELECT
    p_escola_id, m.turno_id, d.dia, c.ordem, c.inicio, c.fim, c.is_intervalo
  FROM cfg c
  JOIN missing m ON m.turno_id = c.turno_id
  CROSS JOIN generate_series(1, 5) AS d(dia);

  SELECT COALESCE(
    jsonb_agg(
      jsonb_build_object('id', t.id, 'nome', t.nome, 'turno', t.turno)
      ORDER BY t.nome, t.id
    ),
    '[]'::jsonb
  )
  INTO v_turmas
  FROM public.turmas t
  WHERE t.escola_id = p_escola_id;

  SELECT COALESCE(jsonb_agg(DISTINCT hv.turma_id), '[]'::jsonb)
  INTO v_published
  FROM public.horario_versoes hv
  WHERE hv.escola_id = p_escola_id
    AND hv.status = 'publicada';

  SELECT COALESCE(
    jsonb_agg(
      jsonb_build_object(
        'turma_id', td.turma_id,
        'disciplina_id', cm.disciplina_id,
        'professor_id', td.professor_id,
        'carga_semanal', COALESCE(td.carga_horaria_semanal, cm.carga_horaria_semanal, 0),
        'disciplina_nome', d.nome
      )
      ORDER BY td.turma_id, cm.disciplina_id
    ),
    '[]'::jsonb
  )
  INTO v_subjects
  FROM public.turma_disciplinas td
  JOIN public.turmas t
    ON t.id = td.turma_id
   AND t.escola_id = td.escola_id
  LEFT JOIN public.curso_matriz cm
    ON cm.id = td.curso_matriz_id
   AND cm.escola_id = td.escola_id
  LEFT JOIN public.disciplinas_catalogo d
    ON d.id = cm.disciplina_id
  WHERE td.escola_id = p_escola_id
    AND COALESCE(td.entra_no_horario, cm.entra_no_horario, true)
    AND cm.disciplina_id IS NOT NULL;

  SELECT COALESCE(
    jsonb_agg(
      jsonb_build_object(
        'id', hs.id,
        'turno_id', hs.turno_id,
        'dia_semana', hs.dia_semana,
        'ordem', hs.ordem,
        'is_intervalo', COALESCE(hs.is_intervalo, false)
      )
      ORDER BY hs.turno_id, hs.dia_semana, hs.ordem
    ),
    '[]'::jsonb
  )
  INTO v_slots
  FROM public.horario_slots hs
  WHERE hs.escola_id = p_escola_id AND hs.retired_at IS NULL;

  RETURN jsonb_build_object(
    'ok', true,
    'turmas', v_turmas,
    'published_turma_ids', v_published,
    'subjects', v_subjects,
    'slots', v_slots
  );
END;
$function$;
CREATE OR REPLACE FUNCTION public.pedagogical_timetable_editor_v1(p_escola_id uuid, p_turma_id uuid, p_ano_letivo_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE v_authority jsonb; v_snapshot jsonb; v_turn text; v_slots jsonb; v_subjects jsonb; v_rooms jsonb; v_joint jsonb;
BEGIN
 IF current_setting('role',true) IS DISTINCT FROM 'authenticated' OR auth.uid() IS NULL
 OR NOT coalesce(public.klasse_auth_session_live(),false)
 OR public.current_tenant_escola_id() IS DISTINCT FROM p_escola_id
 THEN RAISE EXCEPTION 'HORARIO_UPSERT_FORBIDDEN' USING ERRCODE='42501'; END IF;
 IF klasse_private.pedagogical_domain_restricted(p_escola_id) THEN
 IF NOT coalesce(klasse_private.pedagogical_assignment_allowed(p_escola_id,p_turma_id,p_ano_letivo_id),false)
 OR NOT coalesce((public.klasse_institutional_membership_authority(p_escola_id)->'capabilities') ? 'schedules.manage',false)
 THEN RAISE EXCEPTION 'HORARIO_UPSERT_FORBIDDEN' USING ERRCODE='42501'; END IF;
 ELSE
   v_authority:=public.klasse_institutional_membership_authority(p_escola_id);
   IF v_authority->>'user_id' IS DISTINCT FROM auth.uid()::text OR v_authority->>'school_id' IS DISTINCT FROM p_escola_id::text
   OR NOT coalesce(v_authority->>'membership_role' IN ('admin','admin_escola','staff_admin','admin_financeiro','admin_secretaria','diretor','secretaria','admin_secretario','secretaria_financeiro'),false)
   THEN RAISE EXCEPTION 'HORARIO_UPSERT_FORBIDDEN' USING ERRCODE='42501'; END IF;
   PERFORM public.horario_assert_writer(p_escola_id);
 END IF;
 IF NOT EXISTS(SELECT 1 FROM public.turmas t JOIN public.anos_letivos y ON y.id=t.ano_letivo_id AND y.id=t.session_id
    AND y.escola_id=t.escola_id AND y.ano=t.ano_letivo
    WHERE t.id=p_turma_id AND t.escola_id=p_escola_id AND y.id=p_ano_letivo_id
    AND y.ativo AND y.arquivado_em IS NULL AND t.status_validacao='ativo' AND t.status_fecho='ABERTO'
    AND cc_security.allowed_turma(p_escola_id,p_turma_id,t.ano_letivo))
 THEN RAISE EXCEPTION 'HORARIO_UPSERT_FORBIDDEN' USING ERRCODE='42501'; END IF;
 SELECT CASE upper(turno) WHEN 'M' THEN 'matinal' WHEN 'T' THEN 'tarde' WHEN 'N' THEN 'noite' END INTO v_turn FROM public.turmas WHERE escola_id=p_escola_id AND id=p_turma_id;
 IF v_turn IS NULL THEN RAISE EXCEPTION 'HORARIO_INVALID_YEAR_OR_SHIFT' USING ERRCODE='23514'; END IF;
 v_snapshot:=klasse_private.pedagogical_timetable_snapshot(p_escola_id,p_turma_id);
 SELECT coalesce(jsonb_agg(to_jsonb(d) ORDER BY d.nome,d.id),'[]'::jsonb) INTO v_subjects FROM (
 SELECT cm.disciplina_id id,dc.nome,td.curso_matriz_id,td.professor_id,te.nome_completo professor,
 coalesce(td.carga_horaria_semanal,cm.carga_horaria_semanal) carga,coalesce(w.janela_horario,'turno_da_turma') janela_horario
 FROM public.turma_disciplinas td LEFT JOIN public.turma_disciplina_janelas w ON w.turma_disciplina_id=td.id
 JOIN public.turmas t ON t.id=td.turma_id AND t.escola_id=td.escola_id
 JOIN public.curso_matriz cm ON cm.id=td.curso_matriz_id AND cm.escola_id=td.escola_id AND cm.ativo AND cm.curso_id=t.curso_id AND cm.classe_id=t.classe_id
 JOIN public.curso_curriculos cc ON cc.id=cm.curso_curriculo_id AND cc.escola_id=td.escola_id AND cc.ano_letivo_id=p_ano_letivo_id AND cc.status='published'
 JOIN public.disciplinas_catalogo dc ON dc.id=cm.disciplina_id AND dc.escola_id=td.escola_id
 LEFT JOIN public.professores pr ON pr.id=td.professor_id AND pr.escola_id=td.escola_id
 LEFT JOIN public.teachers te ON te.profile_id=pr.profile_id AND te.escola_id=pr.escola_id
 WHERE td.escola_id=p_escola_id AND td.turma_id=p_turma_id AND coalesce(td.entra_no_horario,cm.entra_no_horario,true)
 ORDER BY dc.nome,cm.disciplina_id LIMIT 501) d;
 -- Always show own-turn times; expose weekday opposite-turn times only
 -- for an actual published offering whose persisted window permits them.
 SELECT coalesce(jsonb_agg(to_jsonb(s) ORDER BY s.dia_semana,s.inicio,s.id),'[]'::jsonb) INTO v_slots FROM (
  SELECT hs.id,hs.dia_semana,hs.inicio,hs.fim,hs.ordem,hs.turno_id
  FROM public.horario_slots hs
  WHERE hs.escola_id=p_escola_id AND hs.retired_at IS NULL AND NOT coalesce(hs.is_intervalo,false)
    AND (hs.turno_id=v_turn OR EXISTS (
      SELECT 1 FROM jsonb_array_elements(v_subjects) e
      WHERE e->>'janela_horario'='turno_oposto'
        AND klasse_private.timetable_slot_matches_window(v_turn,e->>'janela_horario',hs.turno_id,hs.dia_semana)
    ))
  ORDER BY hs.dia_semana,hs.inicio,hs.id LIMIT 501
 ) s;
 SELECT coalesce(jsonb_agg(to_jsonb(r) ORDER BY r.nome,r.id),'[]'::jsonb) INTO v_rooms FROM
 (SELECT id,nome FROM public.salas WHERE escola_id=p_escola_id ORDER BY nome,id LIMIT 501) r;
 IF greatest(jsonb_array_length(v_slots),jsonb_array_length(v_subjects),jsonb_array_length(v_rooms))>500
 OR (SELECT count(DISTINCT x->>'id') FROM jsonb_array_elements(v_subjects) x)<>jsonb_array_length(v_subjects)
 THEN RAISE EXCEPTION 'HORARIO_EDITOR_INCOMPLETE' USING ERRCODE='PT409'; END IF;
 SELECT coalesce(jsonb_agg(to_jsonb(j) ORDER BY j.slot_id,j.disciplina_id,j.turma_id),'[]'::jsonb) INTO v_joint FROM (
   SELECT DISTINCT s.id slot_id,o.disciplina_id,o.professor_id,o.sala_id,t.id turma_id,t.nome turma_nome,coalesce(o.aula_conjunta_turma_id=p_turma_id,false) joint_with_current
   FROM public.turmas t JOIN public.horario_versoes hv ON hv.escola_id=t.escola_id AND hv.turma_id=t.id AND hv.status='publicada'
   JOIN public.quadro_horarios o ON o.escola_id=t.escola_id AND o.turma_id=t.id AND o.versao_id=hv.id
   JOIN public.horario_slots os ON os.escola_id=o.escola_id AND os.id=o.slot_id AND NOT coalesce(os.is_intervalo,false)
   JOIN public.horario_slots s ON s.escola_id=o.escola_id AND s.retired_at IS NULL AND NOT coalesce(s.is_intervalo,false)
     AND s.dia_semana=os.dia_semana AND s.inicio=os.inicio AND s.fim=os.fim
   JOIN jsonb_array_elements(v_slots) vs ON (vs->>'id')::uuid=s.id
   JOIN jsonb_array_elements(v_subjects) d ON (d->>'id')::uuid=o.disciplina_id AND (d->>'professor_id')::uuid=o.professor_id
   WHERE t.escola_id=p_escola_id AND t.id<>p_turma_id AND t.ano_letivo_id=p_ano_letivo_id AND t.session_id=p_ano_letivo_id
     AND t.status_validacao='ativo' AND t.status_fecho='ABERTO' AND cc_security.allowed_turma(t.escola_id,t.id,t.ano_letivo)
     AND (NOT klasse_private.pedagogical_domain_restricted(p_escola_id) OR klasse_private.pedagogical_assignment_allowed(p_escola_id,t.id,p_ano_letivo_id))
   ORDER BY s.id,o.disciplina_id,t.id LIMIT 501
 ) j;
 IF jsonb_array_length(v_joint)>500 THEN v_joint:='[]'::jsonb; END IF;
 RETURN v_snapshot||jsonb_build_object('joint_candidates',v_joint,'slots',v_slots,'turno_turma',v_turn,'subjects',v_subjects,'rooms',v_rooms,'versions',
   (SELECT coalesce(jsonb_agg(to_jsonb(v) ORDER BY v.created_at DESC,v.id),'[]'::jsonb) FROM
    (SELECT id,status,created_at,publicado_em FROM public.horario_versoes WHERE escola_id=p_escola_id AND turma_id=p_turma_id ORDER BY created_at DESC,id LIMIT 101) v));
END $function$;
CREATE OR REPLACE FUNCTION public.school_timetable_planning_snapshot_v1(p_escola_id uuid, p_year uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE v_year int; v_result jsonb;
BEGIN
 IF auth.uid() IS NULL OR NOT coalesce(public.klasse_auth_session_live(),false)
 OR p_escola_id IS DISTINCT FROM public.current_tenant_escola_id()
 THEN RAISE EXCEPTION 'PLANNING_FORBIDDEN' USING ERRCODE='42501'; END IF;
 PERFORM public.horario_assert_writer(p_escola_id);
 -- Do not expose school-wide teacher availability to narrower operational roles.
 IF NOT EXISTS(SELECT 1 FROM public.escola_users eu WHERE eu.escola_id=p_escola_id AND eu.user_id=auth.uid()
   AND lower(btrim(coalesce(eu.papel,eu.role))) IN ('admin','admin_escola','admin_financeiro','admin_secretaria','diretor'))
 AND NOT EXISTS(SELECT 1 FROM public.profiles p WHERE p.user_id=auth.uid() AND p.deleted_at IS NULL AND p.role IN ('super_admin','global_admin'))
 THEN RAISE EXCEPTION 'PLANNING_FORBIDDEN' USING ERRCODE='42501'; END IF;
 SELECT y.ano INTO v_year FROM public.anos_letivos y WHERE y.id=p_year AND y.escola_id=p_escola_id AND y.ativo AND y.arquivado_em IS NULL;
 IF NOT FOUND THEN RAISE EXCEPTION 'PLANNING_SCOPE' USING ERRCODE='PT409'; END IF;
 IF (SELECT count(*) FROM public.turmas t WHERE t.escola_id=p_escola_id AND (t.session_id=p_year OR t.ano_letivo_id=p_year))>150
 OR (SELECT count(*) FROM public.horario_slots WHERE escola_id=p_escola_id AND retired_at IS NULL)>500
 OR (SELECT count(*) FROM public.teachers WHERE escola_id=p_escola_id)>500
 OR (SELECT count(*) FROM public.turma_disciplinas td JOIN public.turmas t ON t.id=td.turma_id AND t.escola_id=td.escola_id WHERE td.escola_id=p_escola_id AND (t.session_id=p_year OR t.ano_letivo_id=p_year))>8000
 OR (SELECT count(*) FROM public.professor_disponibilidade WHERE escola_id=p_escola_id)>10000
 OR (SELECT count(*) FROM public.quadro_horarios q JOIN public.horario_versoes v ON v.id=q.versao_id AND v.escola_id=q.escola_id AND v.turma_id=q.turma_id JOIN public.turmas t ON t.id=v.turma_id AND t.escola_id=v.escola_id WHERE q.escola_id=p_escola_id AND v.status IN ('draft','publicada') AND (t.session_id=p_year OR t.ano_letivo_id=p_year))>40000
 THEN RAISE EXCEPTION 'PLANNING_LIMIT' USING ERRCODE='54000'; END IF;
 WITH classes AS MATERIALIZED (
  SELECT t.id,t.nome,t.turno,t.sala,t.regime_docencia,t.professor_titular_id,
   t.status_validacao='ativo' AND t.status_fecho='ABERTO' AND t.session_id=p_year AND t.ano_letivo_id=p_year AND t.ano_letivo=v_year AS eligible
  FROM public.turmas t WHERE t.escola_id=p_escola_id AND (t.session_id=p_year OR t.ano_letivo_id=p_year)
 ), versions AS MATERIALIZED (
  SELECT v.id,v.turma_id,v.status FROM public.horario_versoes v JOIN classes t ON t.id=v.turma_id
  WHERE v.escola_id=p_escola_id AND v.status IN ('draft','publicada')
 ), needs AS MATERIALIZED (
  SELECT t.id turma_id,cm.disciplina_id,td.curso_matriz_id,dc.nome,
    coalesce(td.carga_horaria_semanal,cm.carga_horaria_semanal,0) carga,
    CASE WHEN NOT coalesce(ambiguous.value,false) AND td.professor_id IS NOT NULL AND td.professor_id=x.professor_id
     AND (t.regime_docencia<>'monodocencia' OR td.professor_id=t.professor_titular_id)
     THEN td.professor_id END professor_id,
    NOT coalesce(ambiguous.value,false) AND td.professor_id IS NULL AND x.professor_id IS NULL AND x.id IS NULL AS unassigned,coalesce(ambiguous.value,false) AS ambiguous
  FROM classes t JOIN public.turmas tu ON tu.id=t.id AND tu.escola_id=p_escola_id
  JOIN public.turma_disciplinas td ON td.turma_id=t.id AND td.escola_id=p_escola_id
  JOIN public.curso_matriz cm ON cm.id=td.curso_matriz_id AND cm.escola_id=p_escola_id AND cm.ativo AND cm.curso_id=tu.curso_id AND cm.classe_id=tu.classe_id
  JOIN public.curso_curriculos cc ON cc.id=cm.curso_curriculo_id AND cc.escola_id=p_escola_id AND cc.ano_letivo_id=p_year AND cc.status='published'
  JOIN public.disciplinas_catalogo dc ON dc.id=cm.disciplina_id AND dc.escola_id=p_escola_id
  LEFT JOIN public.turma_disciplinas_professores x ON x.escola_id=p_escola_id AND x.turma_id=t.id AND x.disciplina_id=cm.disciplina_id
  CROSS JOIN LATERAL (SELECT EXISTS(SELECT 1 FROM public.turma_disciplinas old JOIN public.curso_matriz m ON m.id=old.curso_matriz_id AND m.escola_id=p_escola_id
    WHERE old.escola_id=p_escola_id AND old.turma_id=t.id AND m.disciplina_id=cm.disciplina_id AND old.id<>td.id) AS value) ambiguous
  WHERE t.eligible AND coalesce(td.entra_no_horario,cm.entra_no_horario,true)
  AND NOT EXISTS(SELECT 1 FROM versions v WHERE v.turma_id=t.id)

 ), faculty AS MATERIALIZED (
  SELECT pr.id,te.id teacher_id,te.nome_completo nome,te.turnos_disponiveis,te.carga_horaria_maxima,te.carga_lectiva_limite_minutos,w.tempos,w.minutos
  FROM public.professores pr JOIN public.teachers te ON te.escola_id=pr.escola_id AND te.profile_id=pr.profile_id
  JOIN public.profiles pf ON pf.user_id=pr.profile_id AND pf.deleted_at IS NULL
  CROSS JOIN LATERAL public.teacher_weekly_load_internal(p_escola_id,p_year,pr.id) w
  WHERE pr.escola_id=p_escola_id AND EXISTS(SELECT 1 FROM public.escola_users eu WHERE eu.escola_id=p_escola_id AND eu.user_id=pr.profile_id AND eu.papel='professor')
 ), owner_links AS (
  SELECT td.turma_id,cm.disciplina_id,td.professor_id FROM public.turma_disciplinas td
  JOIN classes t ON t.id=td.turma_id JOIN public.curso_matriz cm ON cm.id=td.curso_matriz_id AND cm.escola_id=td.escola_id
  WHERE td.escola_id=p_escola_id AND td.professor_id IS NOT NULL
  UNION
  SELECT x.turma_id,x.disciplina_id,x.professor_id FROM public.turma_disciplinas_professores x
  JOIN classes t ON t.id=x.turma_id WHERE x.escola_id=p_escola_id AND x.professor_id IS NOT NULL
 ), owners_by_subject AS MATERIALIZED (
  SELECT turma_id,disciplina_id,array_agg(professor_id ORDER BY professor_id) ids FROM owner_links GROUP BY 1,2
 ), reserved_rows AS MATERIALIZED (
  SELECT q.turma_id,current_slot.id AS slot_id,q.disciplina_id,
   ARRAY(SELECT DISTINCT id FROM unnest(coalesce(o.ids,ARRAY[]::uuid[])||ARRAY[q.professor_id]) id WHERE id IS NOT NULL ORDER BY id) professor_ids,
   ARRAY(SELECT DISTINCT id FROM unnest(ARRAY(SELECT r.id FROM public.salas r WHERE r.escola_id=p_escola_id AND r.nome=t.sala)||ARRAY[q.sala_id]) id WHERE id IS NOT NULL ORDER BY id) room_ids
  FROM public.quadro_horarios q JOIN versions v ON v.id=q.versao_id AND v.turma_id=q.turma_id
  JOIN public.horario_slots historic ON historic.id=q.slot_id AND historic.escola_id=q.escola_id
  JOIN public.horario_slots current_slot ON current_slot.escola_id=q.escola_id AND current_slot.retired_at IS NULL AND NOT coalesce(current_slot.is_intervalo,false) AND current_slot.dia_semana=historic.dia_semana AND current_slot.inicio<historic.fim AND historic.inicio<current_slot.fim
  JOIN classes t ON t.id=q.turma_id LEFT JOIN owners_by_subject o ON o.turma_id=q.turma_id AND o.disciplina_id=q.disciplina_id
  WHERE q.escola_id=p_escola_id
 ), reservations AS (
  SELECT r.turma_id,r.slot_id,r.disciplina_id,r.professor_ids[1] professor_id,r.room_ids[1] sala_id FROM reserved_rows r
  UNION ALL
  SELECT r.turma_id,r.slot_id,r.disciplina_id,p.id,NULL::uuid FROM reserved_rows r CROSS JOIN LATERAL unnest(r.professor_ids[2:]) p(id)
  UNION ALL
  SELECT r.turma_id,r.slot_id,r.disciplina_id,NULL::uuid,s.id FROM reserved_rows r CROSS JOIN LATERAL unnest(r.room_ids[2:]) s(id)
 )
 SELECT jsonb_build_object('ok',true,'yearId',p_year,
 'unknownTeacherLessons',(SELECT count(*) FROM reserved_rows WHERE cardinality(professor_ids)=0),
 'unknownRoomLessons',(SELECT count(*) FROM reserved_rows WHERE cardinality(room_ids)=0),
 'classes',(SELECT coalesce(jsonb_agg(to_jsonb(t)||jsonb_build_object('protected',EXISTS(SELECT 1 FROM versions v WHERE v.turma_id=t.id)) ORDER BY t.id),'[]') FROM classes t),
 'needs',(SELECT coalesce(jsonb_agg(to_jsonb(n) ORDER BY n.turma_id,n.disciplina_id),'[]') FROM needs n),
 'faculty',(SELECT coalesce(jsonb_agg(to_jsonb(f)||jsonb_build_object('skills',(SELECT coalesce(jsonb_agg(sk.disciplina_id ORDER BY sk.disciplina_id),'[]') FROM public.teacher_skills sk WHERE sk.escola_id=p_escola_id AND sk.teacher_id=f.teacher_id)) ORDER BY f.id),'[]') FROM faculty f),
 'slots',(SELECT coalesce(jsonb_agg(jsonb_build_object('id',h.id,'day',h.dia_semana,'ordem',h.ordem,'start',h.inicio,'end',h.fim,'turno',h.turno_id,'is_intervalo',coalesce(h.is_intervalo,false)) ORDER BY h.dia_semana,h.ordem,h.id),'[]') FROM public.horario_slots h WHERE h.escola_id=p_escola_id AND h.retired_at IS NULL),
 'rooms',(SELECT coalesce(jsonb_agg(jsonb_build_object('id',r.id,'name',r.nome) ORDER BY r.id),'[]') FROM public.salas r WHERE r.escola_id=p_escola_id),
 'availability',(SELECT coalesce(jsonb_agg(jsonb_build_object('professor_id',a.professor_id,'dia_semana',a.dia_semana,'periodo_inicio',a.periodo_inicio,'periodo_fim',a.periodo_fim,'tipo',a.tipo) ORDER BY a.professor_id,a.dia_semana,a.periodo_inicio),'[]') FROM public.professor_disponibilidade a JOIN faculty f ON f.id=a.professor_id WHERE a.escola_id=p_escola_id),
 'occupied',(SELECT coalesce(jsonb_agg(to_jsonb(q) ORDER BY q.turma_id,q.slot_id,q.professor_id,q.sala_id),'[]') FROM reservations q)
 ) INTO v_result;
 RETURN v_result;
END $function$;
CREATE OR REPLACE FUNCTION public.trg_horario_publication_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_year uuid;
  v_turno text;
  v_classe uuid;
  v_curso uuid;
BEGIN
  IF NEW.status <> 'publicada' THEN RETURN NEW; END IF;
  IF TG_OP = 'UPDATE' THEN
    IF OLD.status = 'publicada' THEN RETURN NEW; END IF;
  END IF;
  PERFORM public.horario_guard_row_lock(NEW.escola_id);
  SELECT t.ano_letivo_id, CASE upper(t.turno) WHEN 'M' THEN 'matinal' WHEN 'T' THEN 'tarde' WHEN 'N' THEN 'noite' END,
         t.classe_id, t.curso_id
    INTO v_year, v_turno, v_classe, v_curso
    FROM public.turmas t JOIN public.anos_letivos a ON a.id=t.ano_letivo_id AND a.escola_id=t.escola_id
   WHERE t.id=NEW.turma_id AND t.escola_id=NEW.escola_id AND a.ativo
     AND t.status_validacao='ativo';
  IF v_year IS NULL OR v_turno IS NULL THEN
    RAISE EXCEPTION 'HORARIO_INVALID_YEAR_OR_SHIFT' USING ERRCODE='23514';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.quadro_horarios q WHERE q.versao_id=NEW.id AND q.escola_id=NEW.escola_id AND q.turma_id=NEW.turma_id) THEN
    RAISE EXCEPTION 'HORARIO_EMPTY' USING ERRCODE='23514';
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.quadro_horarios q
    LEFT JOIN public.horario_slots s ON s.id=q.slot_id AND s.escola_id=q.escola_id
    LEFT JOIN LATERAL (
      SELECT coalesce(w.janela_horario,'turno_da_turma') AS janela_horario
      FROM public.turma_disciplinas td
      LEFT JOIN public.turma_disciplina_janelas w ON w.turma_disciplina_id=td.id
      JOIN public.curso_matriz cm ON cm.id=td.curso_matriz_id AND cm.escola_id=td.escola_id
      JOIN public.curso_curriculos cc ON cc.id=cm.curso_curriculo_id AND cc.escola_id=cm.escola_id
      WHERE td.escola_id=q.escola_id AND td.turma_id=q.turma_id
        AND cm.disciplina_id=q.disciplina_id AND cm.ativo AND cm.classe_id=v_classe AND cm.curso_id=v_curso
        AND cc.ano_letivo_id=v_year AND cc.curso_id=v_curso AND cc.status='published'
        AND (cc.classe_id IS NULL OR cc.classe_id=v_classe)
        AND COALESCE(td.entra_no_horario,cm.entra_no_horario,true)
      LIMIT 1
    ) offering ON true
    WHERE q.versao_id=NEW.id AND q.escola_id=NEW.escola_id AND q.turma_id=NEW.turma_id
      AND (s.id IS NULL OR s.retired_at IS NOT NULL OR COALESCE(s.is_intervalo,false) OR offering.janela_horario IS NULL
       OR NOT klasse_private.timetable_slot_matches_window(v_turno,offering.janela_horario,s.turno_id,s.dia_semana))
  ) THEN RAISE EXCEPTION 'HORARIO_INVALID_CURRICULUM_OR_SLOT' USING ERRCODE='23514'; END IF;
  IF EXISTS (
    SELECT 1 FROM public.quadro_horarios q JOIN public.horario_slots s ON s.id=q.slot_id AND s.escola_id=q.escola_id
    WHERE q.escola_id=NEW.escola_id AND q.turma_id=NEW.turma_id AND q.versao_id=NEW.id AND q.aula_conjunta_turma_id IS NOT NULL
    AND NOT EXISTS (
      SELECT 1 FROM public.quadro_horarios o JOIN public.horario_versoes ov ON ov.id=o.versao_id AND ov.escola_id=o.escola_id AND ov.turma_id=o.turma_id AND ov.status='publicada'
      JOIN public.turmas ot ON ot.id=o.turma_id AND ot.escola_id=o.escola_id AND ot.ano_letivo_id=v_year AND ot.session_id=v_year AND ot.status_validacao='ativo'
      JOIN public.horario_slots os ON os.id=o.slot_id AND os.escola_id=o.escola_id
      WHERE o.escola_id=q.escola_id AND o.turma_id=q.aula_conjunta_turma_id AND o.turma_id<>q.turma_id
        AND o.disciplina_id=q.disciplina_id AND o.professor_id=q.professor_id AND o.sala_id IS NOT DISTINCT FROM q.sala_id
        AND os.dia_semana=s.dia_semana AND os.inicio=s.inicio AND os.fim=s.fim
        AND cc_security.allowed_turma(ot.escola_id,ot.id,ot.ano_letivo)
    )
  ) THEN RAISE EXCEPTION 'HORARIO_CONFLICT: aula conjunta alterada; reveja o vínculo' USING ERRCODE='23514'; END IF;
  IF EXISTS (
    SELECT 1
      FROM public.quadro_horarios q
      JOIN public.horario_slots s ON s.id=q.slot_id AND s.escola_id=q.escola_id
      JOIN public.quadro_horarios other ON other.escola_id=q.escola_id AND other.id<>q.id
      JOIN public.horario_versoes hv ON hv.id=other.versao_id AND hv.escola_id=other.escola_id AND hv.turma_id=other.turma_id
      JOIN public.turmas t ON t.id=other.turma_id AND t.escola_id=other.escola_id AND t.ano_letivo_id=v_year
      JOIN public.horario_slots os ON os.id=other.slot_id AND os.escola_id=other.escola_id
     WHERE q.versao_id=NEW.id AND q.escola_id=NEW.escola_id AND q.turma_id=NEW.turma_id
       AND (other.versao_id=NEW.id OR (other.turma_id<>NEW.turma_id AND hv.status='publicada'))
       AND s.dia_semana=os.dia_semana AND s.inicio<os.fim AND os.inicio<s.fim
       AND (other.versao_id=NEW.id OR other.sala_id=q.sala_id OR other.professor_id=q.professor_id)
       AND NOT coalesce((q.turma_id<>other.turma_id AND (q.aula_conjunta_turma_id=other.turma_id OR other.aula_conjunta_turma_id=q.turma_id) AND q.disciplina_id=other.disciplina_id AND q.professor_id IS NOT NULL AND q.professor_id=other.professor_id AND q.sala_id IS NOT DISTINCT FROM other.sala_id AND s.dia_semana=os.dia_semana AND s.inicio=os.inicio AND s.fim=os.fim),false)
  ) THEN RAISE EXCEPTION 'HORARIO_CONFLICT: sobreposição de turma, sala ou professor' USING ERRCODE='23514'; END IF;
  RETURN NEW;
END;
$function$;
CREATE OR REPLACE FUNCTION public.get_turmas_pedagogico_stats(p_escola_id uuid)
 RETURNS TABLE(turma_id uuid, media_presenca numeric, media_notas numeric, alunos_abaixo_presenca bigint, alunos_abaixo_notas bigint, is_desescoberta boolean, decomposicao_saude jsonb, candidatos_espera bigint)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'extensions'
AS $function$
DECLARE
  v_active_periodo_id uuid;
  v_day_of_week int := EXTRACT(DOW FROM NOW());
BEGIN
  IF v_day_of_week = 0 THEN
    v_day_of_week := 7;
  END IF;

  SELECT id INTO v_active_periodo_id
  FROM periodos_letivos
  WHERE escola_id = p_escola_id
    AND data_inicio <= CURRENT_DATE
    AND data_fim >= CURRENT_DATE
  ORDER BY data_inicio DESC
  LIMIT 1;

  RETURN QUERY
  WITH presenca_stats AS (
    SELECT
      fsp.turma_id,
      AVG(fsp.percentual_presenca) AS avg_presenca,
      COUNT(*) FILTER (WHERE fsp.abaixo_minimo) AS count_abaixo_presenca
    FROM frequencia_status_periodo fsp
    WHERE fsp.escola_id = p_escola_id
      AND (v_active_periodo_id IS NULL OR fsp.periodo_letivo_id = v_active_periodo_id)
    GROUP BY fsp.turma_id
  ),
  notas_stats AS (
    SELECT
      ap.turma_id,
      AVG(ap.media_geral) AS avg_notas,
      COUNT(DISTINCT ap.disciplina_id) FILTER (WHERE ap.media_geral < 50) AS count_disciplinas_criticas
    FROM aggregates_pedagogico ap
    WHERE ap.escola_id = p_escola_id
      AND (v_active_periodo_id IS NULL OR ap.periodo_letivo_id = v_active_periodo_id)
    GROUP BY ap.turma_id
  ),
  desescoberta_stats AS (
    SELECT
      t.id AS t_id,
      EXISTS (
        SELECT 1
        FROM horario_slots s
        JOIN horario_versoes v ON v.turma_id = t.id AND v.status = 'publicada'
        LEFT JOIN quadro_horarios q ON q.slot_id = s.id AND q.versao_id = v.id
        WHERE s.escola_id = p_escola_id
          AND s.turno_id = (
            CASE t.turno
              WHEN 'M' THEN 'matinal'
              WHEN 'T' THEN 'tarde'
              WHEN 'N' THEN 'noturno'
              ELSE NULL
            END
          )
          AND s.dia_semana = v_day_of_week
          AND CURRENT_TIME BETWEEN s.inicio AND s.fim
          AND (
            q.id IS NOT NULL OR (s.retired_at IS NULL AND NOT EXISTS (
              SELECT 1 FROM public.quadro_horarios historic_q JOIN public.horario_slots historic_s
                ON historic_s.id=historic_q.slot_id AND historic_s.escola_id=historic_q.escola_id
              WHERE historic_q.versao_id=v.id AND historic_q.escola_id=p_escola_id
                AND historic_s.turno_id=s.turno_id AND historic_s.dia_semana=s.dia_semana AND historic_s.retired_at IS NOT NULL
            ))
          )
          AND (q.professor_id IS NULL OR q.id IS NULL)
      ) AS t_is_desescoberta
    FROM turmas t
    WHERE t.escola_id = p_escola_id
  ),
  candidaturas_stats AS (
    SELECT
      c.turma_preferencial_id,
      COUNT(*) AS count_espera
    FROM candidaturas c
    WHERE c.escola_id = p_escola_id
      AND c.status NOT IN ('matriculado', 'convertida', 'arquivado', 'rejeitado', 'rascunho')
      AND c.turma_preferencial_id IS NOT NULL
    GROUP BY c.turma_preferencial_id
  )
  SELECT
    t.id,
    COALESCE(ps.avg_presenca, 100)::numeric,
    COALESCE(ns.avg_notas, 0)::numeric,
    COALESCE(ps.count_abaixo_presenca, 0)::bigint,
    COALESCE(ns.count_disciplinas_criticas, 0)::bigint,
    COALESCE(ds.t_is_desescoberta, false),
    jsonb_build_object(
      'presenca_media', ROUND(COALESCE(ps.avg_presenca, 100)::numeric, 1),
      'notas_media', ROUND(COALESCE(ns.avg_notas, 0)::numeric, 1),
      'alunos_abaixo_presenca', COALESCE(ps.count_abaixo_presenca, 0),
      'disciplinas_abaixo_media', COALESCE(ns.count_disciplinas_criticas, 0),
      'periodo_referencia', v_active_periodo_id,
      'is_desescoberta', COALESCE(ds.t_is_desescoberta, false),
      'candidatos_espera', COALESCE(cs.count_espera, 0)
    ),
    COALESCE(cs.count_espera, 0)::bigint
  FROM turmas t
  LEFT JOIN presenca_stats ps ON ps.turma_id = t.id
  LEFT JOIN notas_stats ns ON ns.turma_id = t.id
  LEFT JOIN desescoberta_stats ds ON ds.t_id = t.id
  LEFT JOIN candidaturas_stats cs ON cs.turma_preferencial_id = t.id
  WHERE t.escola_id = p_escola_id;
END;
$function$;

-- Readiness measures the current weekly template, not preserved historical slots.
-- Match only exact catalogue profiles from production and the disposable fixture.
DO $readiness_cutover$
DECLARE
 f regprocedure := 'klasse_private.school_operational_readiness_core(uuid,integer,boolean)'::regprocedure;
 definition text := pg_get_functiondef(f);
 counter constant text := E'  FROM public.horario_slots hs\n  WHERE hs.escola_id = p_escola_id;';
 coverage constant text := E'      SELECT hs.turno_id FROM public.horario_slots hs\n      WHERE hs.escola_id=p_escola_id AND hs.dia_semana BETWEEN 1 AND 5';
BEGIN
 IF coalesce((SELECT md5(prosrc) FROM pg_proc WHERE oid=f),'') NOT IN
   ('d59aefbd1b41e9f3511cfcfd646fdc14','f36ee264437b63ae36893b982f825737')
 OR length(definition)-length(replace(definition,counter,''))<>length(counter)
 OR length(definition)-length(replace(definition,coverage,''))<>length(coverage)
 THEN RAISE EXCEPTION 'TEMPORAL_READINESS_BASELINE_CHANGED'; END IF;
 EXECUTE replace(replace(definition,counter,
    E'  FROM public.horario_slots hs\n  WHERE hs.escola_id = p_escola_id AND hs.retired_at IS NULL;'),coverage,
    E'      SELECT hs.turno_id FROM public.horario_slots hs\n      WHERE hs.escola_id=p_escola_id AND hs.retired_at IS NULL AND hs.dia_semana BETWEEN 1 AND 5');
END $readiness_cutover$;
COMMIT;
