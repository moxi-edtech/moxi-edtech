-- Forward-only candidate; no historical replay.
-- Scoped notification for an existing, committed teaching assignment.
BEGIN;
CREATE OR REPLACE FUNCTION public.notify_teacher_assignment_v1(
  p_school uuid, p_recipient uuid, p_turmas uuid[]
) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO ''
AS $function$
DECLARE
  v_actor uuid := auth.uid();
  v_role text;
  v_event uuid;
  v_title text;
  v_count integer;
  v_turma_name text;
BEGIN
  IF v_actor IS NULL OR current_setting('role',true) IS DISTINCT FROM 'authenticated'
    OR NOT coalesce(public.klasse_auth_session_live(),false)
    OR public.current_tenant_escola_id() IS DISTINCT FROM p_school
    OR p_recipient IS NULL OR coalesce(cardinality(p_turmas),0) NOT BETWEEN 1 AND 30
    OR array_position(p_turmas,NULL) IS NOT NULL
    OR cardinality(p_turmas) <> (SELECT count(DISTINCT x) FROM unnest(p_turmas) x)
  THEN RAISE EXCEPTION 'ASSIGNMENT_NOTIFICATION_FORBIDDEN' USING ERRCODE='42501'; END IF;

  SELECT min(eu.papel::text) INTO v_role FROM public.escola_users eu
    WHERE eu.escola_id=p_school AND eu.user_id=v_actor AND eu.tenant_type='k12';
  IF v_role IS NULL OR v_role NOT IN ('admin','admin_escola','staff_admin','diretor','diretor_pedagogico',
      'admin_secretaria','admin_secretario','admin_financeiro','secretaria','secretaria_financeiro')
  THEN RAISE EXCEPTION 'ASSIGNMENT_NOTIFICATION_FORBIDDEN' USING ERRCODE='42501'; END IF;

  -- Reuse the installed scoped recipient contract: live session, rotation,
  -- active membership, suspension and (for the pedagogical director) scope.
  IF NOT EXISTS(SELECT 1 FROM public.get_users_by_role(p_school,ARRAY['professor']::public.user_role[]) r
    WHERE r.user_id=p_recipient)
  THEN RAISE EXCEPTION 'ASSIGNMENT_NOTIFICATION_FORBIDDEN' USING ERRCODE='42501'; END IF;

  IF v_role='diretor_pedagogico' AND NOT coalesce(
    (public.klasse_institutional_membership_authority(p_school)->'capabilities') ?| ARRAY['teachers.assign','teachers.replace'],false)
  THEN RAISE EXCEPTION 'ASSIGNMENT_NOTIFICATION_FORBIDDEN' USING ERRCODE='42501'; END IF;

  -- Every requested turma must already have the recipient assigned in the
  -- active published curriculum; never accept arbitrary content or URLs.
  SELECT count(DISTINCT t.id), min(t.nome) INTO v_count,v_turma_name
  FROM public.turmas t
  JOIN public.anos_letivos y ON y.id=t.session_id AND y.escola_id=t.escola_id AND y.ativo AND y.arquivado_em IS NULL
  JOIN public.turma_disciplinas td ON td.turma_id=t.id AND td.escola_id=t.escola_id
  JOIN public.professores pr ON pr.id=td.professor_id AND pr.escola_id=td.escola_id AND pr.profile_id=p_recipient
  JOIN public.curso_matriz cm ON cm.id=td.curso_matriz_id AND cm.escola_id=td.escola_id AND cm.ativo
    AND cm.curso_id=t.curso_id AND cm.classe_id=t.classe_id
  JOIN public.curso_curriculos cc ON cc.id=cm.curso_curriculo_id AND cc.escola_id=t.escola_id
    AND cc.ano_letivo_id=y.id AND cc.status='published'
  WHERE t.escola_id=p_school AND t.id=ANY(p_turmas)
    AND (v_role<>'diretor_pedagogico' OR coalesce(klasse_private.pedagogical_assignment_allowed(p_school,t.id,y.id),false));
  IF v_count<>cardinality(p_turmas)
  THEN RAISE EXCEPTION 'ASSIGNMENT_NOTIFICATION_FORBIDDEN' USING ERRCODE='42501'; END IF;

  -- Serialise only this recipient's notification grouping, not assignment writes.
  PERFORM pg_advisory_xact_lock(hashtextextended('klasse:assignment-notify:'||p_school::text||':'||p_recipient::text,0));
  IF EXISTS(SELECT 1 FROM public.notificacoes n WHERE n.escola_id=p_school
    AND n.destinatario_id=p_recipient AND n.agrupamento_chave='turma_atribuida_professor'
    AND NOT n.arquivada AND n.created_at>=now()-interval '12 hours') THEN RETURN NULL; END IF;

  v_title:=CASE WHEN v_count=1 THEN 'Turma '||v_turma_name||' atribuída a si'
    ELSE v_count::text||' turmas atribuídas a si' END;
  INSERT INTO public.eventos(escola_id,tipo,payload,actor_id,actor_role,entidade_tipo)
    VALUES(p_school,'turma.atribuida',jsonb_build_object('key','TURMA_ATRIBUIDA','turma_ids',p_turmas),
      v_actor,v_role,'notificacao_professor') RETURNING id INTO v_event;
  INSERT INTO public.notificacoes(escola_id,evento_id,destinatario_id,titulo,corpo,prioridade,gatilho,tipo,agrupamento_chave)
    VALUES(p_school,v_event,p_recipient,v_title,'Verifique as turmas atribuídas ao seu perfil.','info','H','I','turma_atribuida_professor');
  RETURN v_event;
END;
$function$;
REVOKE ALL ON FUNCTION public.notify_teacher_assignment_v1(uuid,uuid,uuid[]) FROM PUBLIC,anon,service_role;
GRANT EXECUTE ON FUNCTION public.notify_teacher_assignment_v1(uuid,uuid,uuid[]) TO authenticated;
COMMIT;
