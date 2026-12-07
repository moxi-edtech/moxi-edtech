-- Reuse the protected idempotency ledger; no new onboarding state table.
DROP POLICY IF EXISTS academic_onboarding_finalize_reserved_scope ON public.idempotency_keys;
CREATE POLICY academic_onboarding_finalize_reserved_scope ON public.idempotency_keys
 AS RESTRICTIVE FOR ALL TO anon,authenticated
 USING (scope <> 'academic_onboarding_finalize_v1')
 WITH CHECK (scope <> 'academic_onboarding_finalize_v1');

-- service_role cannot read auth.users directly; expose only the minimal account check.
CREATE OR REPLACE FUNCTION internal.onboarding_finalize_actor_active_v1(p_actor uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=''
AS $body$
 SELECT auth.jwt()->>'role'='service_role' AND EXISTS(
  SELECT 1 FROM auth.users u JOIN public.profiles p ON p.user_id=u.id
  WHERE u.id=p_actor AND p.deleted_at IS NULL AND (u.banned_until IS NULL OR u.banned_until<=now())
 )
$body$;
REVOKE ALL ON FUNCTION internal.onboarding_finalize_actor_active_v1(uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION internal.onboarding_finalize_actor_active_v1(uuid) TO service_role;

CREATE OR REPLACE FUNCTION public.klasse_onboarding_finalize_v1(
 p_escola uuid,p_ano integer,p_session uuid,p_actor uuid,p_attempt uuid,p_hash text,p_action text,
 p_plan jsonb DEFAULT NULL,p_finance jsonb DEFAULT NULL,p_summary jsonb DEFAULT NULL
) RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path=''
AS $$
DECLARE
 v_scope constant text:='academic_onboarding_finalize_v1';
 v_key text:=p_session::text; v_state jsonb; v_school public.escolas%ROWTYPE;
 r record; v_count integer; v_fin jsonb;
BEGIN
 IF auth.jwt()->>'role' IS DISTINCT FROM 'service_role' OR p_escola IS NULL OR p_session IS NULL
 OR p_actor IS NULL OR p_attempt IS NULL OR p_hash IS NULL OR p_hash !~ '^[a-f0-9]{64}$'
 OR p_action IS NULL OR p_action NOT IN ('begin','release','commit')
 THEN RAISE EXCEPTION 'ONBOARDING_FORBIDDEN' USING ERRCODE='42501'; END IF;
 -- The server has authenticated the request. Independently check the current actor and tenant.
 IF p_action <> 'release' AND (
 NOT coalesce(internal.onboarding_finalize_actor_active_v1(p_actor),false)
 OR NOT (EXISTS(SELECT 1 FROM public.profiles p WHERE p.user_id=p_actor AND p.deleted_at IS NULL AND p.role::text IN ('super_admin','global_admin'))
 OR EXISTS(SELECT 1 FROM public.escola_users eu WHERE eu.escola_id=p_escola AND eu.user_id=p_actor
 AND eu.papel::text IN ('admin','admin_escola','staff_admin','admin_financeiro','admin_secretaria','admin_secretario'))
 OR EXISTS(SELECT 1 FROM public.escola_administradores a WHERE a.escola_id=p_escola AND a.user_id=p_actor))
 ) THEN RAISE EXCEPTION 'ONBOARDING_FORBIDDEN' USING ERRCODE='42501'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('onboarding-finalize:'||p_escola::text,0));
 SELECT result INTO v_state FROM public.idempotency_keys WHERE escola_id=p_escola AND scope=v_scope AND key=v_key FOR UPDATE;
 IF p_action='release' THEN
   IF v_state->>'status'='running' AND v_state->>'attempt'=p_attempt::text THEN
     UPDATE public.idempotency_keys SET result=jsonb_build_object('status','retry','hash',p_hash)
       WHERE escola_id=p_escola AND scope=v_scope AND key=v_key;
   END IF;
   RETURN jsonb_build_object('ok',true);
 END IF;
 SELECT * INTO v_school FROM public.escolas WHERE id=p_escola FOR UPDATE;
 IF NOT FOUND OR v_school.status IN ('suspensa','excluida') THEN RAISE EXCEPTION 'ONBOARDING_FORBIDDEN' USING ERRCODE='42501'; END IF;
 PERFORM 1 FROM public.anos_letivos WHERE id=p_session AND escola_id=p_escola AND ano=p_ano AND ativo FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'ONBOARDING_YEAR_NOT_ACTIVE' USING ERRCODE='23514'; END IF;
 IF v_state->>'status'='completed' THEN
   IF v_state->>'hash' IS DISTINCT FROM p_hash THEN RAISE EXCEPTION 'ONBOARDING_ALREADY_COMPLETED' USING ERRCODE='23514'; END IF;
   RETURN jsonb_build_object('ok',true,'completed',true,'summary',v_state->'summary');
 END IF;
 IF p_action='begin' THEN
   -- Reserve one school/year attempt; a crashed worker can be retried after the lease.
   IF EXISTS(SELECT 1 FROM public.idempotency_keys i WHERE i.escola_id=p_escola AND i.scope=v_scope
     AND i.result->>'status'='running' AND (i.result->>'until')::timestamptz>now())
   THEN RAISE EXCEPTION 'ONBOARDING_BUSY' USING ERRCODE='55P03'; END IF;
   INSERT INTO public.idempotency_keys(escola_id,scope,key,result) VALUES(p_escola,v_scope,v_key,
      jsonb_build_object('status','running','attempt',p_attempt,'hash',p_hash,'actor',p_actor,'until',now()+interval '15 minutes'))
   ON CONFLICT(escola_id,scope,key) DO UPDATE SET result=EXCLUDED.result;
   RETURN jsonb_build_object('ok',true,'completed',false);
 END IF;
 IF v_state->>'status' IS DISTINCT FROM 'running' OR v_state->>'attempt' IS DISTINCT FROM p_attempt::text
 OR v_state->>'actor' IS DISTINCT FROM p_actor::text OR v_state->>'hash' IS DISTINCT FROM p_hash
 OR (v_state->>'until')::timestamptz<=now()
 THEN RAISE EXCEPTION 'ONBOARDING_ATTEMPT_EXPIRED' USING ERRCODE='55P03'; END IF;
 IF jsonb_typeof(p_plan) IS DISTINCT FROM 'array' OR jsonb_array_length(p_plan) NOT BETWEEN 1 AND 1000
 OR jsonb_typeof(p_finance) IS DISTINCT FROM 'object' OR jsonb_typeof(p_summary) IS DISTINCT FROM 'object'
 THEN RAISE EXCEPTION 'ONBOARDING_PLAN_INVALID' USING ERRCODE='22023'; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.configuracoes_escola WHERE escola_id=p_escola)
 OR NOT EXISTS(SELECT 1 FROM public.configuracoes_pedagogicas WHERE escola_id=p_escola)
 THEN RAISE EXCEPTION 'ONBOARDING_PREFERENCES_MISSING' USING ERRCODE='23514'; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.periodos_letivos WHERE escola_id=p_escola AND ano_letivo_id=p_session)
 OR (p_ano>=2026 AND NOT EXISTS(SELECT 1 FROM public.periodos_letivos WHERE escola_id=p_escola AND ano_letivo_id=p_session
   HAVING count(*)=3 AND sum(peso)=100 AND count(*) FILTER (WHERE tipo='TRIMESTRE' AND offering_id IS NULL AND source_template_id IS NOT NULL AND source_item_id IS NOT NULL)=3))
 THEN RAISE EXCEPTION 'ONBOARDING_CALENDAR_MISSING' USING ERRCODE='23514'; END IF;
 FOR r IN SELECT * FROM jsonb_to_recordset(p_plan) AS x(curso_id uuid,classe_id uuid,turno text,quantidade integer,choices jsonb)
 LOOP
   IF r.quantidade IS NULL OR r.quantidade NOT BETWEEN 1 AND 26 OR r.turno IS NULL OR r.turno NOT IN ('M','T','N')
   OR jsonb_typeof(r.choices) IS DISTINCT FROM 'object' OR NOT EXISTS(SELECT 1 FROM public.curso_curriculos c
      WHERE c.escola_id=p_escola AND c.ano_letivo_id=p_session AND c.curso_id=r.curso_id AND c.classe_id=r.classe_id AND c.status='published')
   THEN RAISE EXCEPTION 'ONBOARDING_CURRICULUM_MISSING' USING ERRCODE='23514'; END IF;
   SELECT count(*) INTO v_count FROM public.turmas t WHERE t.escola_id=p_escola AND t.ano_letivo_id=p_session
   AND t.curso_id=r.curso_id AND t.classe_id=r.classe_id AND t.turno=r.turno AND t.status_validacao='ativo'
   AND coalesce(t.opcoes_curriculares_turma,'{}'::jsonb)=r.choices
   AND EXISTS(SELECT 1 FROM public.turma_disciplinas td WHERE td.escola_id=p_escola AND td.turma_id=t.id)
   AND (SELECT coalesce(array_agg(td.curso_matriz_id ORDER BY td.curso_matriz_id),'{}'::uuid[])
        FROM public.turma_disciplinas td WHERE td.escola_id=p_escola AND td.turma_id=t.id)
       IS NOT DISTINCT FROM internal.curricular_cohort_matrix_ids_v1(p_escola,t.id,NULL);
   IF v_count<r.quantidade THEN RAISE EXCEPTION 'ONBOARDING_CLASSES_MISSING' USING ERRCODE='23514'; END IF;
   IF p_ano>=2026 AND NOT EXISTS(SELECT 1 FROM public.school_education_offerings o JOIN public.calendario_templates ct ON ct.id=o.calendar_profile_id
      WHERE o.escola_id=p_escola AND o.course_id=r.curso_id AND o.status='active'
      AND ct.calendario_canonico_ano=p_ano AND ct.estado='PUBLICADO')
   THEN RAISE EXCEPTION 'ONBOARDING_OFFERING_CALENDAR_MISSING' USING ERRCODE='23514'; END IF;
 END LOOP;
 -- The finance write, completion marker, immutable receipt and audit share one transaction.
 v_fin:=public.klasse_onboarding_finance_v1(p_escola,p_ano,p_finance->>'iban',
   (p_finance->>'matricula')::numeric,(p_finance->>'mensalidade')::numeric,
   (p_finance->>'dia')::integer,coalesce(p_finance->'prices','[]'::jsonb));
 IF v_fin->>'ok' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'ONBOARDING_FINANCE_FAILED'; END IF;
 UPDATE public.escolas SET onboarding_finalizado=true,needs_academic_setup=false,
   onboarding_completed_at=now(),onboarding_completed_by=p_actor WHERE id=p_escola;
 INSERT INTO public.audit_logs(escola_id,actor_id,action,entity,entity_id,portal,details)
 VALUES(p_escola,p_actor,'ONBOARDING_FINALIZADO','escolas',p_escola::text,'admin_escola',
   jsonb_build_object('tipo','academico','sessionId',p_session,'plan_hash',p_hash,'summary',p_summary));
 UPDATE public.idempotency_keys SET result=jsonb_build_object('status','completed','hash',p_hash,'summary',p_summary)
 WHERE escola_id=p_escola AND scope=v_scope AND key=v_key;
 RETURN jsonb_build_object('ok',true,'completed',true,'summary',p_summary);
END;
$$;
REVOKE ALL ON FUNCTION public.klasse_onboarding_finalize_v1(uuid,integer,uuid,uuid,uuid,text,text,jsonb,jsonb,jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.klasse_onboarding_finalize_v1(uuid,integer,uuid,uuid,uuid,text,text,jsonb,jsonb,jsonb) TO service_role;
