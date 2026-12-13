-- Forward-only idempotency orchestration. The existing grade writer owns ALL
-- grade DML, revision validation and academic audit. No direct DELETE grant.
BEGIN;
SET LOCAL lock_timeout='5s';
DO $preflight$
BEGIN
 IF (SELECT md5(btrim(prosrc)) FROM pg_proc WHERE oid=to_regprocedure('public.lancar_notas_batch(uuid,uuid,uuid,uuid,integer,text,jsonb,boolean)')) IS DISTINCT FROM '86e5a85534eab4f854f9181efe1ef84d'
 THEN RAISE EXCEPTION 'GRADE_ATOMIC_BASELINE_CHANGED'; END IF;
END $preflight$;
CREATE POLICY professor_grade_atomic_reserved_scope ON public.idempotency_keys
 AS RESTRICTIVE FOR ALL TO authenticated
 -- Install together with the new API; the legacy HTTP lock must no longer be used.
 USING (scope NOT IN ('professor_notas','professor_notas_atomic_v1'))
 WITH CHECK (scope NOT IN ('professor_notas','professor_notas_atomic_v1'));

CREATE FUNCTION public.lancar_notas_batch(
 p_escola_id uuid,p_turma_id uuid,p_disciplina_id uuid,p_turma_disciplina_id uuid,
 p_trimestre integer,p_tipo_avaliacao text,p_notas jsonb,p_is_isento boolean,
 p_ano_letivo_id uuid,p_request_key text
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $atomic$
DECLARE
 v_actor uuid:=auth.uid();
 v_key text;
 v_result jsonb;
 v_rotation jsonb;
 v_active boolean;
 v_scope constant text:='professor_notas_atomic_v1';
BEGIN
 IF current_setting('role',true) IS DISTINCT FROM 'authenticated' OR v_actor IS NULL
 OR NOT coalesce(public.klasse_auth_session_live(),false)
 OR p_escola_id IS NULL OR public.current_tenant_escola_id() IS DISTINCT FROM p_escola_id
 THEN RAISE EXCEPTION 'AUTH: sessão ou escola inválida.' USING ERRCODE='42501'; END IF;
 v_rotation:=public.klasse_password_rotation_status();
 IF v_rotation->>'required' IS DISTINCT FROM 'false' OR v_rotation->>'session_stale' IS DISTINCT FROM 'false'
 OR NOT EXISTS(SELECT 1 FROM public.escola_users eu JOIN public.profiles p ON p.user_id=eu.user_id AND p.deleted_at IS NULL
   JOIN public.escolas e ON e.id=eu.escola_id AND e.tenant_type='k12' AND e.status='ativa'
   WHERE eu.escola_id=p_escola_id AND eu.user_id=v_actor AND eu.tenant_type='k12' AND eu.papel::text='professor'
   AND NOT EXISTS(SELECT 1 FROM klasse_presence_private.school_staff_suspensions s WHERE s.school_id=p_escola_id AND s.user_id=v_actor))
 THEN RAISE EXCEPTION 'AUTH: professor sem vínculo activo.' USING ERRCODE='42501'; END IF;
 IF p_request_key IS NULL OR p_request_key !~ '^[a-f0-9]{64}$' OR p_is_isento IS DISTINCT FROM false
 OR p_notas IS NULL OR jsonb_typeof(p_notas) IS DISTINCT FROM 'array'
 THEN RAISE EXCEPTION 'DATA: requisição inválida.' USING ERRCODE='22023'; END IF;
 IF jsonb_array_length(p_notas) NOT BETWEEN 1 AND 50
 OR EXISTS(SELECT 1 FROM jsonb_array_elements(p_notas) n WHERE NOT (n ? 'expected') OR nullif(n->>'matricula_id','') IS NULL)
 THEN RAISE EXCEPTION 'GRADE_REVISION_REQUIRED: recarregue a pauta.' USING ERRCODE='40001'; END IF;
 -- Bind the reservation to the authenticated actor AND complete canonical payload.
 v_key:=encode(sha256(convert_to(jsonb_build_array(v_actor,p_request_key,p_escola_id,p_turma_id,p_disciplina_id,
 p_turma_disciplina_id,p_trimestre,p_tipo_avaliacao,p_notas,p_is_isento,p_ano_letivo_id)::text,'UTF8')),'hex');
 PERFORM pg_advisory_xact_lock(hashtextextended(v_scope||':'||p_escola_id::text||':'||v_key,0));
 -- Recheck live scope after waiting, including the current teacher assignment.
 v_rotation:=public.klasse_password_rotation_status();
 IF NOT coalesce(public.klasse_auth_session_live(),false)
 OR v_rotation->>'required' IS DISTINCT FROM 'false' OR v_rotation->>'session_stale' IS DISTINCT FROM 'false'
 OR public.current_tenant_escola_id() IS DISTINCT FROM p_escola_id
 OR NOT EXISTS(SELECT 1 FROM public.escola_users eu JOIN public.profiles p ON p.user_id=eu.user_id AND p.deleted_at IS NULL
   WHERE eu.escola_id=p_escola_id AND eu.user_id=v_actor AND eu.tenant_type='k12' AND eu.papel::text='professor'
   AND NOT EXISTS(SELECT 1 FROM klasse_presence_private.school_staff_suspensions s WHERE s.school_id=p_escola_id AND s.user_id=v_actor))
 THEN RAISE EXCEPTION 'AUTH: vínculo indisponível.' USING ERRCODE='42501'; END IF;
 SELECT y.ativo INTO v_active FROM public.turmas t
 JOIN public.anos_letivos y ON y.id=t.session_id AND y.escola_id=t.escola_id AND y.ano=t.ano_letivo
 JOIN public.turma_disciplinas td ON td.turma_id=t.id AND td.escola_id=t.escola_id
 JOIN public.curso_matriz cm ON cm.id=td.curso_matriz_id AND cm.escola_id=td.escola_id AND cm.disciplina_id=p_disciplina_id
 WHERE t.id=p_turma_id AND t.escola_id=p_escola_id AND y.id=p_ano_letivo_id AND t.ano_letivo_id=y.id
 AND td.id=p_turma_disciplina_id AND EXISTS(SELECT 1 FROM public.professores pr
   WHERE pr.escola_id=p_escola_id AND pr.profile_id=v_actor AND (td.professor_id=pr.id OR EXISTS(
      SELECT 1 FROM public.turma_disciplinas_professores tdp WHERE tdp.escola_id=p_escola_id
       AND tdp.turma_id=p_turma_id AND tdp.disciplina_id=p_disciplina_id AND tdp.professor_id=pr.id)));
 IF NOT FOUND THEN RAISE EXCEPTION 'AUTH: professor não atribuído.' USING ERRCODE='42501'; END IF;
 -- Historical authorization is still decided by the existing writer; replay
 -- must not release cached grade results after a historic authorization expires.
 IF NOT coalesce(v_active,false) AND (jsonb_array_length(p_notas)<>1 OR NOT coalesce(public.can_write_historical_grade(
  p_escola_id,(p_notas->0->>'matricula_id')::uuid,v_actor),false))
 THEN RAISE EXCEPTION 'ACADEMIC_YEAR_READ_ONLY' USING ERRCODE='42501'; END IF;
 SELECT result INTO v_result FROM public.idempotency_keys WHERE escola_id=p_escola_id AND scope=v_scope AND key=v_key;
 IF FOUND THEN
   IF v_result IS NULL THEN RAISE EXCEPTION 'GRADE_IDEMPOTENCY_INVALID' USING ERRCODE='40001'; END IF;
   RETURN v_result;
 END IF;
 v_result:=public.lancar_notas_batch(p_escola_id,p_turma_id,p_disciplina_id,p_turma_disciplina_id,
 p_trimestre,p_tipo_avaliacao,p_notas,p_is_isento);
 IF v_result IS NULL OR v_result->>'ok' IS DISTINCT FROM 'true'
 THEN RAISE EXCEPTION 'GRADE_ATOMIC_FAILED' USING ERRCODE='40001'; END IF;
 INSERT INTO public.idempotency_keys(escola_id,scope,key,result) VALUES(p_escola_id,v_scope,v_key,v_result);
 RETURN v_result;
END $atomic$;
REVOKE ALL ON FUNCTION public.lancar_notas_batch(uuid,uuid,uuid,uuid,integer,text,jsonb,boolean,uuid,text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.lancar_notas_batch(uuid,uuid,uuid,uuid,integer,text,jsonb,boolean,uuid,text) TO authenticated;
NOTIFY pgrst,'reload schema';
COMMIT;
