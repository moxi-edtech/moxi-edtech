-- Forward-only candidate. No historical replay; no writer, owner, grants or RLS changes.
BEGIN;
SET LOCAL lock_timeout='5s';
DO $guard$
BEGIN
 IF (SELECT md5(prosrc) FROM pg_proc WHERE oid='public.school_teacher_proposals_v1(uuid,uuid,uuid)'::regprocedure) IS DISTINCT FROM '3d32869efad91899126ca43643cf7a02'
 OR (SELECT md5(prosrc) FROM pg_proc WHERE oid='internal.flush_teacher_timetable_sync()'::regprocedure) IS DISTINCT FROM '980ffa62128dec4dd3f8bc78b6a9e38e'
 THEN RAISE EXCEPTION 'Teacher proposal/writer drift: review candidate before installation'; END IF;
END;
$guard$;
CREATE OR REPLACE FUNCTION public.school_teacher_proposals_v1(p_escola_id uuid, p_year uuid, p_turma uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE v_turn text; v_regime text; v_titular uuid; v_items jsonb; v_dp boolean; v_manage boolean:=false; v_assigned jsonb; v_sync boolean:=false;
BEGIN
 IF auth.uid() IS NULL OR NOT coalesce(public.klasse_auth_session_live(),false)
 OR p_escola_id IS DISTINCT FROM public.current_tenant_escola_id()
 THEN RAISE EXCEPTION 'TEACHER_PROPOSAL_FORBIDDEN' USING ERRCODE='42501'; END IF;
 v_dp:=klasse_private.pedagogical_domain_restricted(p_escola_id);
 IF v_dp THEN
   v_sync:=coalesce((public.klasse_institutional_membership_authority(p_escola_id)->'capabilities') ? 'schedules.sync_assignments',false);
   v_manage:=coalesce((public.klasse_institutional_membership_authority(p_escola_id)->'capabilities') ? 'teachers.replace',false);
   IF NOT klasse_private.pedagogical_assignment_allowed(p_escola_id,p_turma,p_year) THEN
     RAISE EXCEPTION 'PEDAGOGICAL_ASSIGNMENT_FORBIDDEN' USING ERRCODE='42501';
   END IF;
 ELSE
   PERFORM public.horario_assert_writer(p_escola_id);
   v_manage:=true;
 END IF;
 SELECT t.turno,t.regime_docencia,t.professor_titular_id INTO v_turn,v_regime,v_titular
 FROM public.turmas t JOIN public.anos_letivos y ON y.id=t.session_id AND y.id=t.ano_letivo_id
 AND y.escola_id=t.escola_id AND y.ano=t.ano_letivo
 WHERE t.escola_id=p_escola_id AND t.id=p_turma AND y.id=p_year AND y.ativo AND y.arquivado_em IS NULL
 AND t.status_validacao='ativo' AND t.status_fecho='ABERTO'
 AND cc_security.allowed_turma(t.escola_id,t.id,t.ano_letivo);
 IF NOT FOUND THEN RAISE EXCEPTION 'TEACHER_PROPOSAL_SCOPE' USING ERRCODE='PT409'; END IF;
 WITH targets AS MATERIALIZED (
  SELECT td.curso_matriz_id,cm.disciplina_id,dc.nome,td.professor_id owner_id,coalesce(td.carga_horaria_semanal,cm.carga_horaria_semanal) carga
  FROM public.turma_disciplinas td JOIN public.turmas t ON t.id=td.turma_id AND t.escola_id=td.escola_id
  JOIN public.curso_matriz cm ON cm.id=td.curso_matriz_id AND cm.escola_id=td.escola_id
    AND cm.curso_id=t.curso_id AND cm.classe_id=t.classe_id AND cm.ativo
  JOIN public.curso_curriculos cc ON cc.id=cm.curso_curriculo_id AND cc.escola_id=td.escola_id AND cc.ano_letivo_id=p_year AND cc.status='published'
  JOIN public.disciplinas_catalogo dc ON dc.id=cm.disciplina_id AND dc.escola_id=td.escola_id
  WHERE td.escola_id=p_escola_id AND td.turma_id=p_turma
  AND ((td.professor_id IS NULL AND NOT EXISTS(SELECT 1 FROM public.turma_disciplinas_professores x WHERE x.escola_id=p_escola_id AND x.turma_id=p_turma AND x.disciplina_id=cm.disciplina_id))
    OR (v_manage AND v_regime<>'monodocencia' AND td.professor_id IS NOT NULL AND td.professor_id IS DISTINCT FROM v_titular
       AND EXISTS(SELECT 1 FROM public.turma_disciplinas_professores x WHERE x.escola_id=p_escola_id AND x.turma_id=p_turma AND x.disciplina_id=cm.disciplina_id AND x.professor_id=td.professor_id)))
  AND NOT EXISTS(SELECT 1 FROM public.turma_disciplinas x JOIN public.curso_matriz xm ON xm.id=x.curso_matriz_id AND xm.escola_id=x.escola_id
    WHERE x.escola_id=p_escola_id AND x.turma_id=p_turma AND xm.disciplina_id=cm.disciplina_id AND x.id<>td.id)
  -- Drafts remain protected; official versions can be synchronized only under the separate rollout.
  AND NOT EXISTS(SELECT 1 FROM public.quadro_horarios q JOIN public.horario_versoes hv ON hv.id=q.versao_id AND hv.escola_id=q.escola_id AND hv.turma_id=q.turma_id
    WHERE q.escola_id=p_escola_id AND q.turma_id=p_turma AND q.disciplina_id=cm.disciplina_id AND ((hv.status='draft' AND EXISTS(SELECT 1 FROM public.horario_versoes official WHERE official.escola_id=p_escola_id AND official.turma_id=p_turma AND official.status='publicada')) OR (hv.status='publicada' AND NOT v_sync)))
 ), eligible AS MATERIALIZED (
  SELECT DISTINCT pr.id,pr.profile_id,te.nome_completo,te.carga_horaria_maxima,te.carga_lectiva_limite_minutos,
    pr.id IS NOT DISTINCT FROM v_titular AS titular,
    te.id AS teacher_id,te.turnos_disponiveis
  FROM public.teachers te JOIN public.professores pr ON pr.escola_id=te.escola_id AND pr.profile_id=te.profile_id
  JOIN public.profiles p ON p.user_id=pr.profile_id AND p.deleted_at IS NULL
  WHERE te.escola_id=p_escola_id
  AND EXISTS(SELECT 1 FROM public.escola_users eu WHERE eu.escola_id=p_escola_id AND eu.user_id=pr.profile_id AND eu.papel='professor')
  AND EXISTS(SELECT 1 FROM public.escola_users eu WHERE eu.escola_id=p_escola_id AND eu.user_id=pr.profile_id AND eu.tenant_type='k12' AND eu.papel='professor')
  AND NOT EXISTS(SELECT 1 FROM klasse_presence_private.school_staff_suspensions x WHERE x.school_id=p_escola_id AND x.user_id=pr.profile_id)
  AND (v_regime<>'monodocencia' OR pr.id=v_titular)

 ), loads AS MATERIALIZED (
  SELECT ids.id,w.tempos,w.minutos FROM (SELECT DISTINCT id FROM eligible) ids
  CROSS JOIN LATERAL public.teacher_weekly_load_internal(p_escola_id,p_year,ids.id) w
 ), timetable_conflicts AS MATERIALIZED (
  SELECT DISTINCT d.curso_matriz_id, other.professor_id
  FROM targets d
  JOIN public.quadro_horarios q ON q.escola_id=p_escola_id AND q.turma_id=p_turma AND q.disciplina_id=d.disciplina_id
  JOIN public.horario_versoes hv ON hv.id=q.versao_id AND hv.escola_id=q.escola_id AND hv.turma_id=q.turma_id
  JOIN public.horario_slots qs ON qs.id=q.slot_id AND qs.escola_id=q.escola_id
  JOIN public.quadro_horarios other ON other.escola_id=q.escola_id AND other.id<>q.id
  JOIN public.horario_versoes ov ON ov.id=other.versao_id AND ov.escola_id=other.escola_id AND ov.turma_id=other.turma_id
  JOIN public.horario_slots os ON os.id=other.slot_id AND os.escola_id=other.escola_id
  JOIN public.turmas ot ON ot.id=other.turma_id AND ot.escola_id=other.escola_id AND ot.session_id=p_year AND ot.ano_letivo_id=p_year AND ot.status_validacao='ativo'
  WHERE v_dp AND hv.status IN ('draft','publicada') AND other.professor_id IS NOT NULL
    AND (other.versao_id=q.versao_id OR (other.turma_id<>q.turma_id AND ov.status='publicada'))
    AND qs.dia_semana=os.dia_semana AND qs.inicio<os.fim AND os.inicio<qs.fim
 ), candidates AS (
  SELECT d.curso_matriz_id,e.id,e.profile_id,e.nome_completo,e.titular,l.tempos,l.minutos,
    e.carga_horaria_maxima,e.carga_lectiva_limite_minutos,
    EXISTS(SELECT 1 FROM public.teacher_skills sk WHERE sk.escola_id=p_escola_id AND sk.teacher_id=e.teacher_id AND sk.disciplina_id=d.disciplina_id) AS recommended,
    EXISTS(SELECT 1 FROM unnest(e.turnos_disponiveis) shift WHERE lower(btrim(shift))=ANY(CASE upper(v_turn) WHEN 'M' THEN ARRAY['m','manhã','manha','matinal'] WHEN 'T' THEN ARRAY['t','tarde','vespertino'] WHEN 'N' THEN ARRAY['n','noite','noturno','nocturno'] ELSE ARRAY[]::text[] END)) AS preferred_shift,
    CASE WHEN d.carga IS NULL OR d.carga<=0 THEN 'unknown'
      WHEN e.carga_lectiva_limite_minutos IS NOT NULL THEN
        CASE WHEN l.minutos IS NULL OR public.teacher_period_minutes(p_escola_id,p_turma) IS NULL THEN 'unknown'
          WHEN l.minutos+d.carga::bigint*public.teacher_period_minutes(p_escola_id,p_turma)>e.carga_lectiva_limite_minutos THEN 'above' ELSE 'within' END
      WHEN e.carga_horaria_maxima>0 THEN CASE WHEN l.tempos+d.carga>e.carga_horaria_maxima THEN 'above' ELSE 'within' END
      ELSE 'unknown' END AS capacity,
    EXISTS(SELECT 1 FROM public.professor_disponibilidade a WHERE a.escola_id=p_escola_id AND a.professor_id=e.id) AS has_time_restrictions,
    EXISTS(SELECT 1 FROM timetable_conflicts tc WHERE tc.curso_matriz_id=d.curso_matriz_id AND tc.professor_id=e.id) AS timetable_conflict
  FROM targets d JOIN eligible e ON e.id IS DISTINCT FROM d.owner_id JOIN loads l ON l.id=e.id
 ), ranked AS (
  SELECT c.*,row_number() OVER(PARTITION BY c.curso_matriz_id ORDER BY c.titular DESC,c.recommended DESC,c.preferred_shift DESC,
    CASE c.capacity WHEN 'within' THEN 0 WHEN 'unknown' THEN 1 ELSE 2 END,
    c.has_time_restrictions,c.tempos,c.id) AS pos FROM candidates c
 )
 SELECT coalesce(jsonb_agg(jsonb_build_object('matrixId',d.curso_matriz_id,'subject',d.nome,'weeklyPeriods',d.carga,
   'subjectId',d.disciplina_id,'currentProfessorId',d.owner_id,'synchronizesOfficial',v_sync AND EXISTS(
     SELECT 1 FROM public.quadro_horarios q JOIN public.horario_versoes hv ON hv.id=q.versao_id AND hv.escola_id=q.escola_id AND hv.turma_id=q.turma_id
     WHERE q.escola_id=p_escola_id AND q.turma_id=p_turma AND q.disciplina_id=d.disciplina_id AND hv.status='publicada'),
   'currentProfessorName',
   (SELECT te.nome_completo FROM public.professores pr JOIN public.teachers te ON te.escola_id=pr.escola_id AND te.profile_id=pr.profile_id WHERE pr.escola_id=p_escola_id AND pr.id=d.owner_id LIMIT 1),
   'candidates',coalesce((SELECT jsonb_agg(jsonb_build_object('professorId',r.id,'profileId',r.profile_id,'name',r.nome_completo,
      'titular',r.titular,'assignedPeriods',r.tempos,'assignedMinutes',r.minutos,'limitPeriods',r.carga_horaria_maxima,
      'limitMinutes',r.carga_lectiva_limite_minutos,'capacity',r.capacity,'hasTimeRestrictions',r.has_time_restrictions,'recommended',r.recommended,'preferredShift',r.preferred_shift,'timetableConflict',r.timetable_conflict) ORDER BY r.pos)
      FROM ranked r WHERE r.curso_matriz_id=d.curso_matriz_id),'[]'::jsonb)) ORDER BY d.nome,d.curso_matriz_id),'[]'::jsonb)
 INTO v_items FROM targets d;
 SELECT coalesce(jsonb_agg(x - CASE WHEN v_sync THEN ARRAY[]::text[] ELSE ARRAY['synchronizesOfficial'] END ORDER BY ord),'[]'::jsonb) INTO v_assigned FROM jsonb_array_elements(v_items) WITH ORDINALITY AS q(x,ord) WHERE x->>'currentProfessorId' IS NOT NULL;
 SELECT coalesce(jsonb_agg((x-ARRAY['subjectId','currentProfessorId','currentProfessorName']) - CASE WHEN v_sync THEN ARRAY[]::text[] ELSE ARRAY['synchronizesOfficial'] END ORDER BY ord),'[]'::jsonb) INTO v_items FROM jsonb_array_elements(v_items) WITH ORDINALITY AS q(x,ord) WHERE x->>'currentProfessorId' IS NULL;
 RETURN jsonb_build_object('ok',true,'items',v_items,'turmaId',p_turma,'yearId',p_year)
   || CASE WHEN v_manage THEN jsonb_build_object('assignedItems',v_assigned) ELSE '{}'::jsonb END;
END $function$;
COMMIT;
