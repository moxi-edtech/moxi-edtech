-- Exact production predecessor, captured 2026-12-22; no school data.
-- Reuses the role/authority and academic year stubs in horario_slot_stale_pg17_fixture.sql.
CREATE OR REPLACE FUNCTION public.school_teacher_repair_v1(p_escola_id uuid, p_year uuid, p_action text, p_kind text DEFAULT NULL::text, p_target uuid DEFAULT NULL::uuid, p_owner uuid DEFAULT NULL::uuid, p_expected jsonb DEFAULT NULL::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE v_actor uuid:=auth.uid(); v_profile uuid; v_turma uuid; v_matrix uuid; v_subject uuid; v_owner uuid; v_mirror uuid; v_teacher uuid; v_count int; v_rows jsonb; v_new uuid; v_pair record; v_token jsonb; v_before jsonb;
BEGIN
 IF v_actor IS NULL OR NOT coalesce(public.klasse_auth_session_live(),false)
 OR p_escola_id IS DISTINCT FROM public.current_tenant_escola_id()
 THEN RAISE EXCEPTION 'TEACHER_REPAIR_FORBIDDEN' USING ERRCODE='42501'; END IF;
 PERFORM public.horario_assert_writer(p_escola_id);
 IF NOT EXISTS(SELECT 1 FROM public.anos_letivos y WHERE y.id=p_year AND y.escola_id=p_escola_id AND y.ativo AND y.arquivado_em IS NULL)
 THEN RAISE EXCEPTION 'TEACHER_REPAIR_SCOPE' USING ERRCODE='40001'; END IF;
 IF p_action='list' THEN
   WITH candidates AS (
     SELECT 'academic_mirror'::text kind,t.id target,t.profile_id owner,t.nome_completo professor,NULL::text turma,NULL::text disciplina,NULL::jsonb expected
     FROM public.teachers t JOIN public.profiles p ON p.user_id=t.profile_id AND p.deleted_at IS NULL
     WHERE t.escola_id=p_escola_id AND EXISTS(SELECT 1 FROM public.escola_users eu WHERE eu.escola_id=p_escola_id AND eu.user_id=t.profile_id AND eu.papel='professor')
       AND NOT EXISTS(SELECT 1 FROM public.professores pr WHERE pr.escola_id=t.escola_id AND pr.profile_id=t.profile_id)
     UNION ALL
     SELECT 'assignment',td.id,coalesce(td.professor_id,tdp.professor_id),te.nome_completo,t.nome,dc.nome,NULL::jsonb
     FROM public.turma_disciplinas td JOIN public.turmas t ON t.id=td.turma_id AND t.escola_id=td.escola_id
     JOIN public.curso_matriz cm ON cm.id=td.curso_matriz_id AND cm.escola_id=td.escola_id AND cm.ativo AND cm.curso_id=t.curso_id AND cm.classe_id=t.classe_id
     JOIN public.curso_curriculos cc ON cc.id=cm.curso_curriculo_id AND cc.escola_id=td.escola_id AND cc.ano_letivo_id=p_year AND cc.status='published'
     JOIN public.disciplinas_catalogo dc ON dc.id=cm.disciplina_id AND dc.escola_id=td.escola_id
     LEFT JOIN public.turma_disciplinas_professores tdp ON tdp.escola_id=td.escola_id AND tdp.turma_id=t.id AND tdp.disciplina_id=cm.disciplina_id
     JOIN public.professores pr ON pr.id=coalesce(td.professor_id,tdp.professor_id) AND pr.escola_id=td.escola_id
     JOIN public.teachers te ON te.escola_id=pr.escola_id AND te.profile_id=pr.profile_id
     WHERE td.escola_id=p_escola_id AND t.session_id=p_year AND t.ano_letivo_id=p_year AND t.status_validacao='ativo' AND t.status_fecho='ABERTO'
       AND ((td.professor_id IS NULL AND tdp.professor_id IS NOT NULL) OR (td.professor_id IS NOT NULL AND tdp.professor_id IS NULL))
       AND NOT EXISTS(SELECT 1 FROM public.turma_disciplinas x JOIN public.curso_matriz xm ON xm.id=x.curso_matriz_id AND xm.escola_id=x.escola_id
         WHERE x.escola_id=td.escola_id AND x.turma_id=t.id AND xm.disciplina_id=cm.disciplina_id AND x.professor_id IS NOT NULL AND x.professor_id<>pr.id)
     UNION ALL
     SELECT 'conflict',td.id,pr.id,te.nome_completo,t.nome,dc.nome,
       jsonb_build_object('direct',td.professor_id,'mirror',tdp.professor_id,'mirror_id',tdp.id,
         'titular',t.professor_titular_id,'regime',t.regime_docencia,'matrix',cm.id)
     FROM public.turma_disciplinas td
     JOIN public.turmas t ON t.id=td.turma_id AND t.escola_id=td.escola_id
     JOIN public.curso_matriz cm ON cm.id=td.curso_matriz_id AND cm.escola_id=td.escola_id AND cm.ativo AND cm.curso_id=t.curso_id AND cm.classe_id=t.classe_id
     JOIN public.curso_curriculos cc ON cc.id=cm.curso_curriculo_id AND cc.escola_id=td.escola_id AND cc.ano_letivo_id=p_year AND cc.status='published'
     JOIN public.disciplinas_catalogo dc ON dc.id=cm.disciplina_id AND dc.escola_id=td.escola_id
     JOIN public.turma_disciplinas_professores tdp ON tdp.escola_id=td.escola_id AND tdp.turma_id=t.id AND tdp.disciplina_id=cm.disciplina_id
     JOIN public.professores pr ON pr.escola_id=td.escola_id AND
       ((t.regime_docencia='monodocencia' AND pr.id=t.professor_titular_id)
       OR (t.regime_docencia<>'monodocencia' AND pr.id IN(td.professor_id,tdp.professor_id)))
     JOIN public.teachers te ON te.escola_id=pr.escola_id AND te.profile_id=pr.profile_id
     JOIN public.profiles pf ON pf.user_id=pr.profile_id AND pf.deleted_at IS NULL
     WHERE td.escola_id=p_escola_id AND t.session_id=p_year AND t.ano_letivo_id=p_year AND t.status_validacao='ativo' AND t.status_fecho='ABERTO'
       AND td.professor_id IS NOT NULL AND tdp.professor_id IS NOT NULL
       AND EXISTS(SELECT 1 FROM public.professores a WHERE a.escola_id=td.escola_id AND a.id=td.professor_id)
       AND EXISTS(SELECT 1 FROM public.professores b WHERE b.escola_id=td.escola_id AND b.id=tdp.professor_id)
       AND (td.professor_id<>tdp.professor_id OR (t.regime_docencia='monodocencia' AND td.professor_id IS DISTINCT FROM t.professor_titular_id))
       AND EXISTS(SELECT 1 FROM public.escola_users eu WHERE eu.escola_id=pr.escola_id AND eu.user_id=pr.profile_id AND eu.papel='professor')
       AND NOT EXISTS(SELECT 1 FROM public.quadro_horarios q JOIN public.horario_versoes hv ON hv.id=q.versao_id AND hv.escola_id=q.escola_id AND hv.turma_id=q.turma_id
         WHERE q.escola_id=td.escola_id AND q.turma_id=t.id AND q.disciplina_id=cm.disciplina_id AND hv.status='publicada' AND q.professor_id IS DISTINCT FROM pr.id)
       AND NOT EXISTS(SELECT 1 FROM public.turma_disciplinas x JOIN public.curso_matriz xm ON xm.id=x.curso_matriz_id AND xm.escola_id=x.escola_id
         WHERE x.escola_id=td.escola_id AND x.turma_id=t.id AND xm.disciplina_id=cm.disciplina_id AND x.id<>td.id)
       AND (tdp.professor_id=pr.id OR (tdp.horarios IS NULL AND tdp.planejamento IS NULL AND tdp.syllabus_id IS NULL))
     UNION ALL
     SELECT DISTINCT 'skill',tdp.id,te.id,te.nome_completo,t.nome,dc.nome,NULL::jsonb
     FROM public.turma_disciplinas_professores tdp JOIN public.turmas t ON t.id=tdp.turma_id AND t.escola_id=tdp.escola_id
     JOIN public.professores pr ON pr.id=tdp.professor_id AND pr.escola_id=tdp.escola_id
     JOIN public.teachers te ON te.escola_id=pr.escola_id AND te.profile_id=pr.profile_id
     JOIN public.disciplinas_catalogo dc ON dc.id=tdp.disciplina_id AND dc.escola_id=tdp.escola_id
     WHERE tdp.escola_id=p_escola_id AND t.session_id=p_year AND t.ano_letivo_id=p_year AND t.status_validacao='ativo' AND t.status_fecho='ABERTO'
       AND NOT EXISTS(SELECT 1 FROM public.teacher_skills sk WHERE sk.teacher_id=te.id AND sk.escola_id=p_escola_id AND sk.disciplina_id=dc.id)
   )
   SELECT coalesce(jsonb_agg(to_jsonb(c) ORDER BY c.kind,c.professor,c.target),'[]'::jsonb) INTO v_rows
   FROM (SELECT * FROM candidates ORDER BY kind,professor,target LIMIT 100) c;
   RETURN jsonb_build_object('ok',true,'items',v_rows);
 END IF;
 IF p_action IS DISTINCT FROM 'repair' OR p_target IS NULL OR p_owner IS NULL THEN RAISE EXCEPTION 'TEACHER_REPAIR_INVALID' USING ERRCODE='22023'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('klasse:teacher-assign:'||p_escola_id::text,0));
 PERFORM public.horario_guard_row_lock(p_escola_id);
 PERFORM 1 FROM public.anos_letivos y WHERE y.id=p_year AND y.escola_id=p_escola_id AND y.ativo AND y.arquivado_em IS NULL FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'TEACHER_REPAIR_SCOPE' USING ERRCODE='40001'; END IF;
 IF p_kind='academic_mirror' THEN
   SELECT t.profile_id INTO STRICT v_profile FROM public.teachers t
   WHERE t.id=p_target AND t.escola_id=p_escola_id AND t.profile_id=p_owner FOR UPDATE;
   IF NOT EXISTS(SELECT 1 FROM public.profiles p WHERE p.user_id=v_profile AND p.deleted_at IS NULL)
   OR NOT EXISTS(SELECT 1 FROM public.escola_users eu WHERE eu.escola_id=p_escola_id AND eu.user_id=v_profile AND eu.papel='professor')
   OR EXISTS(SELECT 1 FROM public.professores pr WHERE pr.escola_id=p_escola_id AND pr.profile_id=v_profile)
   THEN RAISE EXCEPTION 'TEACHER_REPAIR_CHANGED' USING ERRCODE='40001'; END IF;
   INSERT INTO public.professores(escola_id,profile_id) VALUES(p_escola_id,v_profile) RETURNING id INTO v_new;
 ELSIF p_kind='assignment' THEN
   SELECT td.turma_id,td.curso_matriz_id,cm.disciplina_id,td.professor_id
   INTO STRICT v_turma,v_matrix,v_subject,v_owner FROM public.turma_disciplinas td
   JOIN public.turmas t ON t.id=td.turma_id AND t.escola_id=td.escola_id
   JOIN public.curso_matriz cm ON cm.id=td.curso_matriz_id AND cm.escola_id=td.escola_id AND cm.ativo AND cm.curso_id=t.curso_id AND cm.classe_id=t.classe_id
   JOIN public.curso_curriculos cc ON cc.id=cm.curso_curriculo_id AND cc.escola_id=td.escola_id AND cc.ano_letivo_id=p_year AND cc.status='published'
   WHERE td.id=p_target AND td.escola_id=p_escola_id AND t.session_id=p_year AND t.ano_letivo_id=p_year AND t.status_validacao='ativo' AND t.status_fecho='ABERTO'
   FOR UPDATE OF td,t;
   SELECT tdp.professor_id INTO v_mirror FROM public.turma_disciplinas_professores tdp WHERE tdp.escola_id=p_escola_id AND tdp.turma_id=v_turma AND tdp.disciplina_id=v_subject FOR UPDATE;
   IF ((v_owner=p_owner AND v_mirror IS NULL) OR (v_mirror=p_owner AND v_owner IS NULL)) IS DISTINCT FROM TRUE
   THEN RAISE EXCEPTION 'TEACHER_REPAIR_CHANGED' USING ERRCODE='40001'; END IF;
   IF NOT EXISTS(SELECT 1 FROM public.professores pr JOIN public.teachers te ON te.escola_id=pr.escola_id AND te.profile_id=pr.profile_id
     JOIN public.profiles p ON p.user_id=pr.profile_id AND p.deleted_at IS NULL
     JOIN public.escola_users eu ON eu.escola_id=pr.escola_id AND eu.user_id=pr.profile_id AND eu.papel='professor'
     WHERE pr.escola_id=p_escola_id AND pr.id=p_owner)
   THEN RAISE EXCEPTION 'TEACHER_REPAIR_CHANGED' USING ERRCODE='40001'; END IF;
   PERFORM public.assign_professor_turma_disciplina_atomic(p_escola_id,v_turma,v_matrix,p_owner,NULL,NULL);
   v_new:=p_target;
 ELSIF p_kind='conflict' THEN
   -- Explicit choice with a full compare-and-set. Never rewrite a published
   -- timetable, a second offering or another teacher's planning metadata.
   SELECT td.id td_id,td.turma_id,td.curso_matriz_id,cm.disciplina_id,
     td.professor_id direct_owner,tdp.professor_id mirror_owner,tdp.id mirror_id,
     t.professor_titular_id titular,t.regime_docencia regime,
     tdp.horarios,tdp.planejamento,tdp.syllabus_id
   INTO STRICT v_pair FROM public.turma_disciplinas td
   JOIN public.turmas t ON t.id=td.turma_id AND t.escola_id=td.escola_id
   JOIN public.curso_matriz cm ON cm.id=td.curso_matriz_id AND cm.escola_id=td.escola_id AND cm.ativo AND cm.curso_id=t.curso_id AND cm.classe_id=t.classe_id
   JOIN public.curso_curriculos cc ON cc.id=cm.curso_curriculo_id AND cc.escola_id=td.escola_id AND cc.ano_letivo_id=p_year AND cc.status='published'
   JOIN public.turma_disciplinas_professores tdp ON tdp.escola_id=td.escola_id AND tdp.turma_id=t.id AND tdp.disciplina_id=cm.disciplina_id
   WHERE td.id=p_target AND td.escola_id=p_escola_id AND t.session_id=p_year AND t.ano_letivo_id=p_year AND t.status_validacao='ativo' AND t.status_fecho='ABERTO'
   FOR UPDATE OF td,tdp,t;
   v_token:=jsonb_build_object('direct',v_pair.direct_owner,'mirror',v_pair.mirror_owner,'mirror_id',v_pair.mirror_id,
     'titular',v_pair.titular,'regime',v_pair.regime,'matrix',v_pair.curso_matriz_id);
   IF p_expected IS DISTINCT FROM v_token OR v_pair.direct_owner IS NULL OR v_pair.mirror_owner IS NULL
     OR NOT EXISTS(SELECT 1 FROM public.professores a WHERE a.escola_id=p_escola_id AND a.id=v_pair.direct_owner)
     OR NOT EXISTS(SELECT 1 FROM public.professores b WHERE b.escola_id=p_escola_id AND b.id=v_pair.mirror_owner)
     OR NOT (v_pair.direct_owner<>v_pair.mirror_owner OR (v_pair.regime='monodocencia' AND v_pair.direct_owner IS DISTINCT FROM v_pair.titular))
     OR NOT coalesce((v_pair.regime='monodocencia' AND p_owner=v_pair.titular) OR
       (v_pair.regime<>'monodocencia' AND p_owner IN(v_pair.direct_owner,v_pair.mirror_owner)),false)
     OR NOT EXISTS(SELECT 1 FROM public.professores pr JOIN public.teachers te ON te.escola_id=pr.escola_id AND te.profile_id=pr.profile_id
       JOIN public.profiles pf ON pf.user_id=pr.profile_id AND pf.deleted_at IS NULL
       JOIN public.escola_users eu ON eu.escola_id=pr.escola_id AND eu.user_id=pr.profile_id AND eu.papel='professor'
       WHERE pr.escola_id=p_escola_id AND pr.id=p_owner)
     OR EXISTS(SELECT 1 FROM public.turma_disciplinas x JOIN public.curso_matriz xm ON xm.id=x.curso_matriz_id AND xm.escola_id=x.escola_id
       WHERE x.escola_id=p_escola_id AND x.turma_id=v_pair.turma_id AND xm.disciplina_id=v_pair.disciplina_id AND x.id<>p_target)
     OR EXISTS(SELECT 1 FROM public.quadro_horarios q JOIN public.horario_versoes hv ON hv.id=q.versao_id AND hv.escola_id=q.escola_id AND hv.turma_id=q.turma_id
       WHERE q.escola_id=p_escola_id AND q.turma_id=v_pair.turma_id AND q.disciplina_id=v_pair.disciplina_id AND hv.status='publicada' AND q.professor_id IS DISTINCT FROM p_owner)
     OR (v_pair.mirror_owner<>p_owner AND (v_pair.horarios IS NOT NULL OR v_pair.planejamento IS NOT NULL OR v_pair.syllabus_id IS NOT NULL))
   THEN RAISE EXCEPTION 'TEACHER_REPAIR_CHANGED' USING ERRCODE='40001'; END IF;
   -- Narrow reconciliation of the inconsistent pair; existing row IDs,
   -- triggers, audit and canonical assignment validation remain in force.
   UPDATE public.turma_disciplinas SET professor_id=p_owner WHERE id=p_target AND escola_id=p_escola_id AND professor_id IS DISTINCT FROM p_owner;
   UPDATE public.turma_disciplinas_professores SET professor_id=p_owner,updated_at=now()
   WHERE id=v_pair.mirror_id AND escola_id=p_escola_id AND professor_id IS DISTINCT FROM p_owner;
   PERFORM public.assign_professor_turma_disciplina_atomic(p_escola_id,v_pair.turma_id,v_pair.curso_matriz_id,p_owner,NULL,NULL);
   v_before:=v_token;v_new:=p_target;
 ELSIF p_kind='skill' THEN
   SELECT te.id,tdp.disciplina_id INTO STRICT v_teacher,v_subject FROM public.turma_disciplinas_professores tdp
   JOIN public.turmas t ON t.id=tdp.turma_id AND t.escola_id=tdp.escola_id
   JOIN public.professores pr ON pr.id=tdp.professor_id AND pr.escola_id=tdp.escola_id
   JOIN public.teachers te ON te.escola_id=pr.escola_id AND te.profile_id=pr.profile_id
   JOIN public.disciplinas_catalogo dc ON dc.id=tdp.disciplina_id AND dc.escola_id=tdp.escola_id
   WHERE tdp.id=p_target AND tdp.escola_id=p_escola_id AND te.id=p_owner
     AND t.session_id=p_year AND t.ano_letivo_id=p_year AND t.status_validacao='ativo' AND t.status_fecho='ABERTO'
   FOR UPDATE OF tdp,te,t;
   IF NOT EXISTS(SELECT 1 FROM public.teachers te JOIN public.profiles p ON p.user_id=te.profile_id AND p.deleted_at IS NULL
     JOIN public.escola_users eu ON eu.escola_id=te.escola_id AND eu.user_id=te.profile_id AND eu.papel='professor'
     WHERE te.escola_id=p_escola_id AND te.id=v_teacher)
   OR EXISTS(SELECT 1 FROM public.teacher_skills sk WHERE sk.teacher_id=v_teacher AND sk.disciplina_id=v_subject)
   THEN RAISE EXCEPTION 'TEACHER_REPAIR_CHANGED' USING ERRCODE='40001'; END IF;
   INSERT INTO public.teacher_skills(escola_id,teacher_id,disciplina_id) VALUES(p_escola_id,v_teacher,v_subject) RETURNING id INTO v_new;
 ELSE RAISE EXCEPTION 'TEACHER_REPAIR_INVALID' USING ERRCODE='22023'; END IF;
 INSERT INTO public.audit_logs(escola_id,actor_id,action,entity,entity_id,portal,details,before,after)
 VALUES(p_escola_id,v_actor,'TEACHER_LINK_RECONCILED','teacher_repair',v_new::text,'admin',jsonb_build_object('kind',p_kind,'target',p_target,'owner',p_owner,'year',p_year),v_before,jsonb_build_object('owner',p_owner));
 RETURN jsonb_build_object('ok',true,'id',v_new);
EXCEPTION WHEN no_data_found OR too_many_rows OR unique_violation THEN
 RAISE EXCEPTION 'TEACHER_REPAIR_CHANGED' USING ERRCODE='40001';
END $function$;
REVOKE ALL ON FUNCTION public.school_teacher_repair_v1(uuid,uuid,text,text,uuid,uuid,jsonb) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.school_teacher_repair_v1(uuid,uuid,text,text,uuid,uuid,jsonb) TO authenticated;
DO $$ BEGIN
  IF (SELECT md5(prosrc) FROM pg_proc WHERE oid='public.school_teacher_repair_v1(uuid,uuid,text,text,uuid,uuid,jsonb)'::regprocedure) <> '6fc1ade873b49075e9f818c4101073b2' THEN
    RAISE EXCEPTION 'teacher repair fixture predecessor differs';
  END IF;
END $$;
