-- Proposed incremental contract: keep the existing canonical writer/signature,
-- owner and ACL. No new privileged writer, no replay of historical migrations.
BEGIN;
SET LOCAL lock_timeout='5s';
DO $preflight$
BEGIN
 IF (SELECT md5(btrim(prosrc)) FROM pg_proc WHERE oid=to_regprocedure('public.upsert_frequencias_batch(uuid,uuid,uuid,date,jsonb)')) IS DISTINCT FROM '639705eb7274d5cf5698a41f7b58a3d6'
 OR NOT EXISTS(SELECT 1 FROM pg_proc WHERE oid=to_regprocedure('public.upsert_frequencias_batch(uuid,uuid,uuid,date,jsonb)') AND prosecdef AND pg_get_userbyid(proowner)='postgres')
 OR has_function_privilege('anon','public.upsert_frequencias_batch(uuid,uuid,uuid,date,jsonb)','EXECUTE')
 OR NOT has_function_privilege('authenticated','public.upsert_frequencias_batch(uuid,uuid,uuid,date,jsonb)','EXECUTE')
 OR NOT (SELECT relrowsecurity FROM pg_class WHERE oid='public.idempotency_keys'::regclass)
 OR to_regprocedure('public.klasse_auth_session_live()') IS NULL
 OR to_regprocedure('internal.matricula_curricular_eligible_v1(uuid,uuid,uuid)') IS NULL
 OR to_regprocedure('cc_security.allowed_turma(uuid,uuid,integer)') IS NULL
 OR EXISTS(SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='idempotency_keys' AND policyname='attendance_atomic_reserved_scope')
 THEN RAISE EXCEPTION 'ATTENDANCE_ATOMIC_BASELINE_CHANGED'; END IF;
END $preflight$;

-- The existing postgres-owned function alone writes this reserved scope.
-- Prevent authenticated clients from forging or resetting receipts.
CREATE POLICY attendance_atomic_reserved_scope ON public.idempotency_keys AS RESTRICTIVE FOR ALL TO authenticated
 USING (scope <> 'professor_attendance_atomic_v1')
 WITH CHECK (scope <> 'professor_attendance_atomic_v1');

CREATE OR REPLACE FUNCTION public.upsert_frequencias_batch(
 p_escola_id uuid,p_turma_id uuid,p_disciplina_id uuid,p_data date,p_presencas jsonb
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $attendance$
DECLARE
 v_actor uuid:=auth.uid();
 v_school uuid:=public.current_tenant_escola_id();
 v_td uuid; v_professor uuid; v_year uuid; v_period uuid; v_aula uuid;
 v_portal boolean:=jsonb_typeof(p_presencas)='object';
 v_rows jsonb; v_normalized jsonb; v_key text; v_hash text; v_receipt jsonb; v_result jsonb;
 v_expected integer; v_distinct integer; v_roster integer; v_matched integer; v_inserted integer; v_updated integer;
 v_eligible uuid[];
 v_mode text:=coalesce(p_presencas->>'mode','write');
 v_base text; v_day_key text; v_day_revision text; v_official jsonb; v_closed boolean;
 v_scope constant text:='professor_attendance_atomic_v1';
BEGIN
 IF v_actor IS NULL OR public.klasse_auth_session_live() IS DISTINCT FROM true
 OR v_school IS NULL OR p_escola_id IS DISTINCT FROM v_school
 OR public.user_has_role_in_school(v_school,ARRAY['professor','admin','admin_escola']) IS DISTINCT FROM true
 THEN RAISE EXCEPTION 'ATTENDANCE_SCOPE_DENIED' USING ERRCODE='42501'; END IF;
 IF p_turma_id IS NULL OR p_disciplina_id IS NULL OR p_data IS NULL THEN
 RAISE EXCEPTION 'ATTENDANCE_CONTEXT_INVALID' USING ERRCODE='22023'; END IF;
 IF v_mode NOT IN ('write','snapshot','receipt') OR (v_mode<>'write' AND NOT v_portal) THEN
  RAISE EXCEPTION 'ATTENDANCE_MODE_INVALID' USING ERRCODE='22023'; END IF;
 IF v_portal AND (p_presencas->>'actor_id')::uuid IS DISTINCT FROM v_actor THEN
  RAISE EXCEPTION 'ATTENDANCE_SCOPE_DENIED' USING ERRCODE='42501'; END IF;
 IF v_mode<>'snapshot' THEN
 v_rows:=CASE WHEN v_portal THEN p_presencas->'presencas' ELSE p_presencas END;
 IF jsonb_typeof(v_rows) IS DISTINCT FROM 'array' THEN RAISE EXCEPTION 'ATTENDANCE_PAYLOAD_INVALID' USING ERRCODE='22023'; END IF;
 IF jsonb_array_length(v_rows) NOT BETWEEN 1 AND 1000 THEN RAISE EXCEPTION 'ATTENDANCE_PAYLOAD_INVALID' USING ERRCODE='22023'; END IF;
 IF EXISTS(SELECT 1 FROM jsonb_array_elements(v_rows) e
   WHERE jsonb_typeof(e) IS DISTINCT FROM 'object' OR e->>'aluno_id' IS NULL OR e->>'status' IS NULL
   OR e->>'status' NOT IN ('presente','falta','atraso')) THEN
 RAISE EXCEPTION 'ATTENDANCE_MARK_REQUIRED' USING ERRCODE='22023'; END IF;
 SELECT count(*),count(DISTINCT r.aluno_id),jsonb_agg(jsonb_build_object('aluno_id',r.aluno_id,'status',r.status) ORDER BY r.aluno_id)
 INTO v_expected,v_distinct,v_normalized FROM jsonb_to_recordset(v_rows) r(aluno_id uuid,status text);
 IF v_expected<>v_distinct THEN RAISE EXCEPTION 'ATTENDANCE_DUPLICATE_STUDENT' USING ERRCODE='22023'; END IF;
 IF v_portal THEN
  IF length(coalesce(p_presencas->>'mutation_id','')) NOT BETWEEN 1 AND 200
  OR coalesce(p_presencas->>'base_version','') !~ '^[a-f0-9]{64}$'
  THEN RAISE EXCEPTION 'ATTENDANCE_BASE_REQUIRED' USING ERRCODE='22023'; END IF;
  v_key:='mutation:'||v_actor::text||':'||(p_presencas->>'mutation_id');
  -- Bind the original request, not the current academic state. A receipt is
  -- readable by its live actor even after closure, but never grants a new write.
  v_hash:=encode(sha256(convert_to(jsonb_build_array(v_school,v_actor,p_presencas->>'professor_id',p_presencas->>'ano_letivo_id',p_turma_id,coalesce(p_presencas->>'requested_disciplina_id',p_disciplina_id::text),p_data,p_presencas->>'base_version',v_normalized)::text,'UTF8')),'hex');
  PERFORM pg_advisory_xact_lock(hashtextextended(v_scope||':'||v_school::text||':'||v_key,0));
  SELECT result INTO v_receipt FROM public.idempotency_keys WHERE escola_id=v_school AND scope=v_scope AND key=v_key;
  IF FOUND THEN
   IF v_receipt->>'hash' IS DISTINCT FROM v_hash OR v_receipt->'response' IS NULL
   THEN RAISE EXCEPTION 'ATTENDANCE_MUTATION_CONFLICT' USING ERRCODE='40001'; END IF;
   RETURN (v_receipt->'response')||jsonb_build_object('replayed',true);
  END IF;
  IF v_mode='receipt' THEN RETURN jsonb_build_object('found',false); END IF;
 END IF;
 END IF;


 -- Scope the exact canonical published offering; reject ambiguous offerings.
 BEGIN
  SELECT td.id,td.professor_id,y.id INTO STRICT v_td,v_professor,v_year
  FROM public.turma_disciplinas td JOIN public.turmas t ON t.id=td.turma_id AND t.escola_id=td.escola_id
  JOIN public.anos_letivos y ON y.id=t.session_id AND y.id=t.ano_letivo_id AND y.escola_id=t.escola_id
  JOIN public.curso_matriz cm ON cm.id=td.curso_matriz_id AND cm.escola_id=td.escola_id AND cm.curso_id=t.curso_id AND cm.classe_id=t.classe_id
  JOIN public.curso_curriculos cc ON cc.id=cm.curso_curriculo_id AND cc.escola_id=cm.escola_id AND cc.ano_letivo_id=y.id
  WHERE td.escola_id=v_school AND td.turma_id=p_turma_id AND cm.disciplina_id=p_disciplina_id
    AND cm.ativo AND cc.status='published' AND y.ativo AND y.arquivado_em IS NULL
    AND t.status_fecho='ABERTO' AND t.status_validacao='ativo'
    AND cc_security.allowed_turma(v_school,t.id,t.ano_letivo)
  FOR SHARE OF td,t,y,cm,cc;
 EXCEPTION WHEN no_data_found THEN RAISE EXCEPTION 'ATTENDANCE_OFFERING_DENIED' USING ERRCODE='42501';
 WHEN too_many_rows THEN RAISE EXCEPTION 'ATTENDANCE_OFFERING_AMBIGUOUS' USING ERRCODE='40001'; END;
 IF v_portal OR public.user_has_role_in_school(v_school,ARRAY['admin','admin_escola']) IS DISTINCT FROM true THEN
  IF public.user_has_role_in_school(v_school,ARRAY['professor']) IS DISTINCT FROM true
  OR NOT EXISTS(SELECT 1 FROM public.professores pr WHERE pr.id=v_professor AND pr.escola_id=v_school AND pr.profile_id=v_actor)
  THEN RAISE EXCEPTION 'ATTENDANCE_TEACHER_DENIED' USING ERRCODE='42501'; END IF;
 END IF;
 IF v_portal THEN
  IF (p_presencas->>'professor_id')::uuid IS DISTINCT FROM v_professor
  OR (p_presencas->>'ano_letivo_id')::uuid IS DISTINCT FROM v_year
  OR (p_presencas->>'turma_disciplina_id')::uuid IS DISTINCT FROM v_td
  THEN RAISE EXCEPTION 'ATTENDANCE_CONTEXT_CHANGED' USING ERRCODE='42501'; END IF;
 END IF;

 BEGIN
  SELECT p.id INTO STRICT v_period FROM public.periodos_letivos p
  JOIN public.anos_letivos y ON y.id=p.ano_letivo_id AND y.escola_id=p.escola_id
  WHERE p.escola_id=v_school AND p.ano_letivo_id=v_year AND p.tipo::text='TRIMESTRE' AND p.offering_id IS NULL
    AND p_data BETWEEN p.data_inicio AND p.data_fim
    AND (y.ano<2026 OR EXISTS(
      SELECT 1 FROM public.calendario_templates ct JOIN public.calendario_template_items ci ON ci.template_id=ct.id
      JOIN public.calendarios_oficiais_anos c ON c.ano_base=y.ano
      WHERE ct.id=p.source_template_id AND ci.id=p.source_item_id AND ct.ano_base=y.ano AND ct.calendario_canonico_ano=y.ano
        AND ct.is_oficial AND ct.estado='PUBLICADO' AND c.estado='PUBLICADO'
        AND p.source_version=c.versao_documento AND ct.versao_documento=c.versao_documento
        AND ci.tipo::text='PERIODO_LETIVO' AND ci.numero=p.numero AND ci.data_inicio=p.data_inicio
        AND ci.data_fim=p.data_fim AND ci.peso IS NOT DISTINCT FROM p.peso
        AND ct.data_inicio=c.data_inicio AND ct.data_fim=c.data_fim AND y.data_inicio=c.data_inicio AND y.data_fim=c.data_fim
    )) FOR SHARE OF p;
 EXCEPTION WHEN no_data_found OR too_many_rows THEN RAISE EXCEPTION 'ATTENDANCE_PERIOD_INVALID' USING ERRCODE='40001'; END;
 IF v_portal AND (p_presencas->>'periodo_letivo_id')::uuid IS DISTINCT FROM v_period
 THEN RAISE EXCEPTION 'ATTENDANCE_PERIOD_CHANGED' USING ERRCODE='40001'; END IF;
 -- Serialize this canonical writer for a daily occurrence.
 PERFORM pg_advisory_xact_lock(hashtextextended('attendance-day:'||v_school::text||':'||v_td::text||':'||p_data::text,0));
 PERFORM pg_advisory_xact_lock_shared(hashtextextended('attendance-period:'||v_school::text||':'||p_turma_id::text||':'||v_period::text,0));
 v_closed:=EXISTS(SELECT 1 FROM public.frequencia_status_periodo f WHERE f.escola_id=v_school AND f.turma_id=p_turma_id AND f.periodo_letivo_id=v_period);
 IF v_closed AND v_mode<>'snapshot' THEN RAISE EXCEPTION 'ATTENDANCE_PERIOD_CLOSED' USING ERRCODE='40001'; END IF;
 SELECT array_agg(m.id ORDER BY m.id),count(*) INTO v_eligible,v_roster
 FROM public.matriculas m
 WHERE m.escola_id=v_school AND m.turma_id=p_turma_id AND m.session_id=v_year
 AND m.ativo AND m.status IN ('ativo','ativa','active')
 AND internal.matricula_curricular_eligible_v1(v_school,m.id,v_td);
 BEGIN
  SELECT a.id INTO STRICT v_aula FROM public.aulas a
  WHERE a.escola_id=v_school AND a.turma_disciplina_id=v_td AND a.data=p_data
  FOR UPDATE;
 EXCEPTION WHEN no_data_found THEN v_aula:=NULL;
 WHEN too_many_rows THEN RAISE EXCEPTION 'ATTENDANCE_LESSON_AMBIGUOUS' USING ERRCODE='40001'; END;

 v_day_key:='day:'||v_td::text||':'||p_data::text;
 SELECT result->>'revision' INTO v_day_revision FROM public.idempotency_keys WHERE escola_id=v_school AND scope=v_scope AND key=v_day_key;
 SELECT coalesce(jsonb_agg(jsonb_build_object('matricula_id',f.matricula_id,'status',f.status) ORDER BY f.matricula_id),'[]'::jsonb)
 INTO v_official FROM public.frequencias f WHERE f.escola_id=v_school AND f.aula_id=v_aula AND f.data=p_data;
 v_base:=encode(sha256(convert_to(jsonb_build_array(v_td,v_period,v_aula,v_eligible,v_official,v_day_revision)::text,'UTF8')),'hex');
 IF v_mode='snapshot' THEN
  RETURN jsonb_build_object('ok',true,'base_version',v_base,'closed',v_closed,'marks',
    coalesce((SELECT jsonb_object_agg(m.aluno_id,f.status) FROM public.frequencias f JOIN public.matriculas m ON m.id=f.matricula_id
    WHERE f.escola_id=v_school AND f.aula_id=v_aula AND f.data=p_data AND m.id=ANY(v_eligible)),'{}'::jsonb));
 END IF;
 IF v_portal AND p_presencas->>'base_version' IS DISTINCT FROM v_base THEN
  RAISE EXCEPTION 'ATTENDANCE_VERSION_CONFLICT' USING ERRCODE='40001'; END IF;
 SELECT count(*) INTO v_matched FROM public.matriculas m JOIN jsonb_to_recordset(v_normalized) r(aluno_id uuid,status text) ON r.aluno_id=m.aluno_id
 WHERE m.id=ANY(v_eligible);
 IF v_matched<>v_expected OR (v_portal AND v_roster<>v_expected)
 OR EXISTS(SELECT 1 FROM public.matriculas m WHERE m.id=ANY(v_eligible) GROUP BY m.aluno_id HAVING count(*)>1)
 THEN RAISE EXCEPTION 'ATTENDANCE_ROSTER_CHANGED' USING ERRCODE='40001'; END IF;


 IF v_aula IS NULL THEN
  INSERT INTO public.aulas(escola_id,turma_disciplina_id,data,created_by,professor_id)
  VALUES(v_school,v_td,p_data,v_actor,v_professor) RETURNING id INTO v_aula;
 END IF;

 WITH written AS (
  INSERT INTO public.frequencias(escola_id,matricula_id,data,aula_id,status,periodo_letivo_id)
  SELECT v_school,m.id,p_data,v_aula,r.status,v_period FROM public.matriculas m
  JOIN jsonb_to_recordset(v_normalized) r(aluno_id uuid,status text) ON r.aluno_id=m.aluno_id WHERE m.id=ANY(v_eligible)
  ON CONFLICT(escola_id,matricula_id,data,aula_id) DO UPDATE SET status=EXCLUDED.status
  RETURNING (xmax=0) AS inserted
 )
 SELECT count(*) FILTER(WHERE inserted),count(*) FILTER(WHERE NOT inserted) INTO v_inserted,v_updated FROM written;
 IF v_inserted+v_updated<>v_expected THEN RAISE EXCEPTION 'ATTENDANCE_WRITE_INCOMPLETE' USING ERRCODE='40001'; END IF;
 INSERT INTO public.audit_logs(escola_id,actor_id,action,entity,portal,details)
 VALUES(v_school,v_actor,'FREQUENCIA_UPSERT_BATCH','frequencias','professor',
 jsonb_build_object('aula_id',v_aula,'turma_id',p_turma_id,'disciplina_id',p_disciplina_id,'data',p_data,'inserted_count',v_inserted,'updated_count',v_updated));
 -- Each canonical write changes the version, including legacy partial writes.
 INSERT INTO public.idempotency_keys(escola_id,scope,key,result)
 VALUES(v_school,v_scope,v_day_key,jsonb_build_object('revision',gen_random_uuid()))
 ON CONFLICT(escola_id,scope,key) DO UPDATE SET result=EXCLUDED.result;
 v_result:=jsonb_build_object('ok',true,'inserted',v_inserted,'updated',v_updated,'replayed',false);
 IF v_portal THEN
  INSERT INTO public.idempotency_keys(escola_id,scope,key,result)
  VALUES(v_school,v_scope,v_key,jsonb_build_object('hash',v_hash,'response',v_result));
 END IF;
 RETURN v_result;
END $attendance$;
COMMIT;
