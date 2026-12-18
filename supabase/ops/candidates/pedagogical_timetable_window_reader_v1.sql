BEGIN;
-- Forward only from the reader installed with #755; keep ownership and ACL.
DO $guard$
BEGIN
 IF (SELECT md5(prosrc) FROM pg_proc WHERE oid='public.pedagogical_timetable_editor_v1(uuid,uuid,uuid)'::regprocedure)
   IS DISTINCT FROM '1d9e7c15ef2e035ad06cc80029f02818' THEN RAISE EXCEPTION 'pedagogical timetable reader drift'; END IF;
END $guard$;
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
  WHERE hs.escola_id=p_escola_id AND NOT coalesce(hs.is_intervalo,false)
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
   JOIN public.horario_slots s ON s.escola_id=o.escola_id AND NOT coalesce(s.is_intervalo,false)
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
COMMIT;
