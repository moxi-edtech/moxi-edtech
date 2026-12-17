-- Candidate only. Install incrementally after 20280209000100 and the actor/matrix guard.
-- Coordinate frontend deployment: legacy callers lacking a CAS snapshot fail closed.
-- No data changes at installation, no billing/replay, no second policy writer.
BEGIN;
CREATE FUNCTION internal.apply_school_tuition_due_policy_v1(p_school uuid,p_session uuid,p_year integer,p_day integer,p_expected_day integer,p_expected_rules jsonb,p_actor uuid)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=''
AS $fn$
DECLARE before_day integer; snapshot jsonb; expected jsonb; changed integer;
 is_onboarding boolean := current_setting('role',true)='service_role' AND auth.jwt()->>'role'='service_role';
BEGIN
 IF is_onboarding IS TRUE THEN
  IF p_actor IS NULL OR NOT coalesce(internal.onboarding_finalize_actor_active_v1(p_actor),false)
  OR NOT (EXISTS(SELECT 1 FROM public.profiles p WHERE p.user_id=p_actor AND p.deleted_at IS NULL AND p.role::text IN ('super_admin','global_admin'))
  OR EXISTS(SELECT 1 FROM public.escola_users eu WHERE eu.escola_id=p_school AND eu.user_id=p_actor
     AND eu.papel::text IN ('admin','admin_escola','staff_admin','admin_financeiro','admin_secretaria','admin_secretario'))
  OR EXISTS(SELECT 1 FROM public.escola_administradores a WHERE a.escola_id=p_school AND a.user_id=p_actor))
  THEN RAISE EXCEPTION 'TUITION_DUE_FORBIDDEN' USING ERRCODE='42501'; END IF;
 ELSE
  PERFORM klasse_private.tuition_due_authority(p_school,true);
 END IF;
 IF (p_day IS NOT NULL AND p_day NOT BETWEEN 1 AND 28)
 OR jsonb_typeof(p_expected_rules) IS DISTINCT FROM 'array'
 OR jsonb_array_length(p_expected_rules)>50000
 THEN RAISE EXCEPTION 'TUITION_DUE_INVALID' USING ERRCODE='22023'; END IF;
 PERFORM klasse_private.tuition_due_lock(p_school,p_year);
 IF is_onboarding IS TRUE THEN
  IF p_actor IS NULL OR NOT coalesce(internal.onboarding_finalize_actor_active_v1(p_actor),false)
  OR NOT (EXISTS(SELECT 1 FROM public.profiles p WHERE p.user_id=p_actor AND p.deleted_at IS NULL AND p.role::text IN ('super_admin','global_admin'))
  OR EXISTS(SELECT 1 FROM public.escola_users eu WHERE eu.escola_id=p_school AND eu.user_id=p_actor
     AND eu.papel::text IN ('admin','admin_escola','staff_admin','admin_financeiro','admin_secretaria','admin_secretario'))
  OR EXISTS(SELECT 1 FROM public.escola_administradores a WHERE a.escola_id=p_school AND a.user_id=p_actor))
  THEN RAISE EXCEPTION 'TUITION_DUE_FORBIDDEN' USING ERRCODE='42501'; END IF;
 ELSE
  PERFORM klasse_private.tuition_due_authority(p_school,true);
 END IF;
 PERFORM 1 FROM public.anos_letivos y WHERE y.id=p_session AND y.escola_id=p_school AND y.ano=p_year AND y.ativo FOR SHARE;
 IF NOT FOUND OR (SELECT count(*) FROM public.anos_letivos y WHERE y.escola_id=p_school AND y.ano=p_year)<>1
 THEN RAISE EXCEPTION 'TUITION_DUE_YEAR_INVALID' USING ERRCODE='22023'; END IF;
 IF EXISTS(SELECT 1 FROM klasse_private.school_tuition_due_policy p WHERE p.escola_id=p_school AND p.ano_letivo=p_year AND p.session_id<>p_session)
 THEN RAISE EXCEPTION 'TUITION_DUE_SESSION_DRIFT' USING ERRCODE='40001'; END IF;
 SELECT p.dia INTO before_day FROM klasse_private.school_tuition_due_policy p WHERE p.escola_id=p_school AND p.ano_letivo=p_year AND p.session_id=p_session;
 IF before_day IS DISTINCT FROM p_expected_day OR EXISTS(SELECT 1 FROM public.financeiro_tabelas f WHERE f.escola_id=p_school AND f.ano_letivo=p_year AND f.session_id IS DISTINCT FROM p_session)
 THEN RAISE EXCEPTION 'TUITION_DUE_STALE' USING ERRCODE='40001'; END IF;
 SELECT coalesce(jsonb_agg(jsonb_build_object('id',f.id,'updated_at',f.updated_at) ORDER BY f.id),'[]'::jsonb)
 INTO snapshot FROM public.financeiro_tabelas f WHERE f.escola_id=p_school AND f.ano_letivo=p_year;
 SELECT coalesce(jsonb_agg(jsonb_build_object('id',e.id,'updated_at',e.updated_at) ORDER BY e.id),'[]'::jsonb)
 INTO expected FROM jsonb_to_recordset(p_expected_rules) AS e(id uuid,updated_at timestamptz);
 IF snapshot IS DISTINCT FROM expected THEN RAISE EXCEPTION 'TUITION_DUE_STALE' USING ERRCODE='40001'; END IF;
 IF p_day IS NULL THEN
  DELETE FROM klasse_private.school_tuition_due_policy p WHERE p.escola_id=p_school AND p.ano_letivo=p_year AND p.session_id=p_session;
  RETURN jsonb_build_object('ok',true,'common_day',NULL,'changed_rules',0);
 END IF;
 INSERT INTO klasse_private.school_tuition_due_policy(escola_id,ano_letivo,session_id,dia) VALUES(p_school,p_year,p_session,p_day)
 ON CONFLICT(escola_id,ano_letivo) DO UPDATE SET dia=excluded.dia WHERE school_tuition_due_policy.session_id=excluded.session_id;
 IF NOT FOUND THEN RAISE EXCEPTION 'TUITION_DUE_SESSION_DRIFT' USING ERRCODE='40001'; END IF;
 -- Preserve money, confirmed gratuity, scopes and all issued charges.
 UPDATE public.financeiro_tabelas SET dia_vencimento=p_day WHERE escola_id=p_school AND ano_letivo=p_year AND session_id=p_session AND dia_vencimento IS DISTINCT FROM p_day;
 GET DIAGNOSTICS changed=ROW_COUNT;
 -- Synchronize only the existing school default, never create unrelated defaults.
 UPDATE public.configuracoes_financeiro SET dia_vencimento_padrao=p_day WHERE escola_id=p_school AND dia_vencimento_padrao IS DISTINCT FROM p_day;
 RETURN jsonb_build_object('ok',true,'common_day',p_day,'changed_rules',changed);
END $fn$;

CREATE OR REPLACE FUNCTION klasse_private.save_school_tuition_due_policy(p_school uuid,p_session uuid,p_year integer,p_day integer,p_expected_day integer,p_expected_rules jsonb)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=''
AS $fn$
BEGIN
 PERFORM klasse_private.tuition_due_authority(p_school,true);
 RETURN internal.apply_school_tuition_due_policy_v1(p_school,p_session,p_year,p_day,p_expected_day,p_expected_rules,NULL);
END $fn$;
REVOKE ALL ON FUNCTION internal.apply_school_tuition_due_policy_v1(uuid,uuid,integer,integer,integer,jsonb,uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION internal.apply_school_tuition_due_policy_v1(uuid,uuid,integer,integer,integer,jsonb,uuid) TO service_role;
-- Reuse the existing internal schema; do not grant access to klasse_private.

-- Preserve the installed policy trigger and add the authenticated active-year fence from #709.
DO $due_guard$
BEGIN
 IF md5(pg_get_functiondef('klasse_private.enforce_tuition_due_policy()'::regprocedure)) IS DISTINCT FROM 'e0b21084c2001af44d40e01eb5abd2ff'
 THEN RAISE EXCEPTION 'TUITION_DUE_TRIGGER_BASELINE_DRIFT'; END IF;
END $due_guard$;
CREATE OR REPLACE FUNCTION klasse_private.enforce_tuition_due_policy()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=''
AS $fn$
DECLARE policy klasse_private.school_tuition_due_policy%ROWTYPE;
BEGIN
 IF TG_OP='DELETE' THEN
  PERFORM klasse_private.tuition_due_lock(OLD.escola_id,OLD.ano_letivo);
  RETURN OLD;
 END IF;
 PERFORM klasse_private.tuition_due_lock(NEW.escola_id,NEW.ano_letivo);
 -- Price writes through a user JWT must hold an active-year row lock
 -- until commit. Privileged historical maintenance is not reclassified.
 IF current_setting('role',true)='authenticated' THEN
  BEGIN
   PERFORM 1 FROM public.anos_letivos y WHERE y.id=NEW.session_id AND y.escola_id=NEW.escola_id AND y.ano=NEW.ano_letivo AND y.ativo FOR SHARE NOWAIT;
   IF NOT FOUND THEN RAISE EXCEPTION 'PRICE_YEAR_NOT_ACTIVE' USING ERRCODE='23514'; END IF;
  EXCEPTION WHEN lock_not_available THEN RAISE EXCEPTION 'TUITION_DUE_CONCURRENT_CHANGE' USING ERRCODE='40001';
  END;
 END IF;
 SELECT * INTO policy FROM klasse_private.school_tuition_due_policy p
 WHERE p.escola_id=NEW.escola_id AND p.ano_letivo=NEW.ano_letivo;
 IF FOUND THEN
  IF NEW.session_id IS DISTINCT FROM policy.session_id THEN
   RAISE EXCEPTION 'TUITION_DUE_SESSION_DRIFT' USING ERRCODE='40001';
  END IF;
  IF TG_OP='INSERT' AND NEW.dia_vencimento IS NULL THEN NEW.dia_vencimento:=policy.dia;
  ELSIF NEW.dia_vencimento IS DISTINCT FROM policy.dia THEN
   RAISE EXCEPTION 'TUITION_DUE_COMMON_ACTIVE' USING ERRCODE='40001';
  END IF;
 END IF;
 RETURN NEW;
END $fn$;

-- Only the server-side onboarding operation may invoke this writer.
-- Existing school pricing and penalties are preserved unless explicitly edited.
CREATE OR REPLACE FUNCTION public.klasse_onboarding_finance_v1(
  p_escola_id uuid,p_ano integer,p_iban text,p_matricula numeric,p_mensalidade numeric,
  p_dia integer,p_prices jsonb
) RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path=''
AS $$
DECLARE v_session uuid; v_price_id uuid; v_count integer; r record;
 v_mode text; v_common integer; v_default_day integer; v_rules jsonb; v_expected jsonb; v_policy jsonb; v_general_day integer; v_actor uuid;
BEGIN
  IF auth.jwt()->>'role' IS DISTINCT FROM 'service_role' OR current_setting('role',true) IS DISTINCT FROM 'service_role' THEN
    RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE='42501';
  END IF;
  -- The signature stays unchanged; prices now carry the confirmed plan and CAS snapshot.
  IF p_escola_id IS NULL OR p_ano IS NULL OR (p_dia IS NOT NULL AND p_dia NOT BETWEEN 1 AND 28)
     OR p_matricula<0 OR p_mensalidade<0 OR jsonb_typeof(p_prices) IS DISTINCT FROM 'object'
  THEN RAISE EXCEPTION 'INVALID_PRICING' USING ERRCODE='22023'; END IF;
  v_mode:=p_prices->'due'->>'mode';
  v_rules:=p_prices->'rules';
  v_expected:=p_prices->'expected';
  v_actor:=(p_prices->>'actor_id')::uuid;
  IF v_actor IS NULL OR v_mode IS NULL OR v_mode NOT IN ('common','specific')
    OR jsonb_typeof(v_rules) IS DISTINCT FROM 'array' OR jsonb_array_length(v_rules)>1000
    OR jsonb_typeof(v_expected) IS DISTINCT FROM 'object'
    OR NOT (v_expected ? 'common_day') OR jsonb_typeof(v_expected->'rules') IS DISTINCT FROM 'array'
  THEN RAISE EXCEPTION 'INVALID_PRICING' USING ERRCODE='22023'; END IF;
  IF v_mode='common' THEN
    v_common:=(p_prices->'due'->>'common_day')::integer;
    IF v_common IS NULL OR v_common NOT BETWEEN 1 AND 28 OR (p_dia IS NOT NULL AND p_dia<>v_common)
    THEN RAISE EXCEPTION 'INVALID_PRICING' USING ERRCODE='22023'; END IF;
  ELSE
    IF jsonb_array_length(v_rules)=0 OR p_prices->'due' ? 'common_day'
    THEN RAISE EXCEPTION 'INVALID_PRICING' USING ERRCODE='22023'; END IF;
  END IF;
  IF EXISTS(SELECT 1 FROM jsonb_to_recordset(v_rules) x(curso_id uuid,classe_id uuid,valor_matricula numeric,valor_mensalidade numeric,dia_vencimento integer)
      WHERE x.curso_id IS NULL OR x.classe_id IS NULL OR x.valor_matricula IS NULL OR x.valor_mensalidade IS NULL
      OR x.valor_matricula<0 OR x.valor_mensalidade<0 OR (v_mode='specific' AND (x.dia_vencimento IS NULL OR x.dia_vencimento NOT BETWEEN 1 AND 28))
      OR (v_mode='common' AND x.dia_vencimento IS NOT NULL AND x.dia_vencimento<>v_common))
     OR EXISTS(SELECT 1 FROM jsonb_to_recordset(v_rules) x(curso_id uuid,classe_id uuid) GROUP BY x.curso_id,x.classe_id HAVING count(*)<>1)
  THEN RAISE EXCEPTION 'INVALID_CLASS_PRICE' USING ERRCODE='22023'; END IF;
  PERFORM 1 FROM public.escolas WHERE id=p_escola_id AND status::text NOT IN ('excluida','suspensa') FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'SCHOOL_UNAVAILABLE' USING ERRCODE='42501'; END IF;
  SELECT id INTO v_session FROM public.anos_letivos WHERE escola_id=p_escola_id AND ano=p_ano AND ativo;
  IF v_session IS NULL OR v_session IS DISTINCT FROM (p_prices->>'session_id')::uuid
  THEN RAISE EXCEPTION 'ACADEMIC_YEAR_NOT_ACTIVE' USING ERRCODE='22023'; END IF;
  -- Same canonical policy writer and nonblocking tenant/year fence as the preçário.
  -- Apply CAS before any price mutation. All subsequent errors roll this back too.
  v_policy:=internal.apply_school_tuition_due_policy_v1(p_escola_id,v_session,p_ano,v_common,
     (v_expected->>'common_day')::integer,v_expected->'rules',v_actor);
  IF v_policy->>'ok' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'ONBOARDING_FINANCE_FAILED'; END IF;
  SELECT count(*),min(id::text)::uuid,min(dia_vencimento) INTO v_count,v_price_id,v_general_day
  FROM public.financeiro_tabelas WHERE escola_id=p_escola_id AND ano_letivo=p_ano AND curso_id IS NULL AND classe_id IS NULL;
  IF v_count>1 THEN RAISE EXCEPTION 'PRICING_RECONCILIATION_REQUIRED' USING ERRCODE='23514'; END IF;
  v_default_day:=CASE WHEN v_mode='common' THEN v_common ELSE coalesce(p_dia,v_general_day) END;
  -- Specific mode does not choose an arbitrary general due day from the class list.
  IF (p_matricula IS NOT NULL OR p_mensalidade IS NOT NULL OR p_dia IS NOT NULL OR v_mode='common')
    AND (v_default_day IS NULL OR v_default_day NOT BETWEEN 1 AND 28)
  THEN RAISE EXCEPTION 'ONBOARDING_GENERAL_DUE_REQUIRED' USING ERRCODE='22023'; END IF;
  IF nullif(btrim(p_iban),'') IS NOT NULL THEN
    UPDATE public.escolas SET dados_pagamento=coalesce(dados_pagamento,'{}'::jsonb)||jsonb_build_object('iban',btrim(p_iban)) WHERE id=p_escola_id;
  END IF;
  IF p_dia IS NOT NULL OR p_matricula IS NOT NULL OR p_mensalidade IS NOT NULL OR v_mode='common' THEN
    IF v_count=0 THEN
      INSERT INTO public.financeiro_tabelas(escola_id,ano_letivo,session_id,curso_id,classe_id,dia_vencimento,valor_matricula,valor_mensalidade)
      VALUES(p_escola_id,p_ano,v_session,NULL,NULL,v_default_day,coalesce(p_matricula,0),coalesce(p_mensalidade,0));
    ELSE
      UPDATE public.financeiro_tabelas SET dia_vencimento=v_default_day,
        valor_matricula=coalesce(p_matricula,valor_matricula),valor_mensalidade=coalesce(p_mensalidade,valor_mensalidade),
        session_id=v_session,updated_at=now() WHERE id=v_price_id AND escola_id=p_escola_id;
    END IF;
    INSERT INTO public.configuracoes_financeiro(escola_id,dia_vencimento_padrao,moeda,multa_atraso_percent,juros_diarios_percent)
    VALUES(p_escola_id,v_default_day,'AOA',0,0)
    ON CONFLICT(escola_id) DO UPDATE SET dia_vencimento_padrao=v_default_day,updated_at=now();
  END IF;
  FOR r IN SELECT * FROM jsonb_to_recordset(v_rules) AS x(curso_id uuid,classe_id uuid,valor_matricula numeric,valor_mensalidade numeric,dia_vencimento integer)
  LOOP
    IF r.valor_matricula IS NULL OR r.valor_mensalidade IS NULL OR r.valor_matricula<0 OR r.valor_mensalidade<0 OR NOT EXISTS (
      SELECT 1 FROM public.classes c JOIN public.cursos cu ON cu.id=c.curso_id AND cu.escola_id=c.escola_id
      WHERE c.id=r.classe_id AND c.curso_id=r.curso_id AND c.escola_id=p_escola_id
    ) THEN RAISE EXCEPTION 'INVALID_CLASS_PRICE' USING ERRCODE='22023'; END IF;
    INSERT INTO public.financeiro_tabelas(escola_id,ano_letivo,session_id,curso_id,classe_id,dia_vencimento,valor_matricula,valor_mensalidade)
    VALUES(p_escola_id,p_ano,v_session,r.curso_id,r.classe_id,CASE WHEN v_mode='common' THEN v_common ELSE r.dia_vencimento END,r.valor_matricula,r.valor_mensalidade)
    ON CONFLICT(escola_id,ano_letivo,curso_id,classe_id) DO UPDATE SET
      session_id=EXCLUDED.session_id,dia_vencimento=EXCLUDED.dia_vencimento,
      valor_matricula=EXCLUDED.valor_matricula,valor_mensalidade=EXCLUDED.valor_mensalidade,updated_at=now();
  END LOOP;
  RETURN jsonb_build_object('ok',true,'due',jsonb_build_object('mode',v_mode,'common_day',v_common,'general_day',v_default_day,
    'scopes',(SELECT coalesce(jsonb_agg(jsonb_build_object('curso_id',x.curso_id,'classe_id',x.classe_id,'dia_vencimento',CASE WHEN v_mode='common' THEN v_common ELSE x.dia_vencimento END) ORDER BY x.curso_id,x.classe_id),'[]'::jsonb) FROM jsonb_to_recordset(v_rules) x(curso_id uuid,classe_id uuid,dia_vencimento integer))),
    'changed_rules',v_policy->'changed_rules','price_rules_written',jsonb_array_length(v_rules));
END;
$$;
REVOKE ALL ON FUNCTION public.klasse_onboarding_finance_v1(uuid,integer,text,numeric,numeric,integer,jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.klasse_onboarding_finance_v1(uuid,integer,text,numeric,numeric,integer,jsonb) TO service_role;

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
 IF auth.jwt()->>'role' IS DISTINCT FROM 'service_role' OR current_setting('role',true) IS DISTINCT FROM 'service_role' OR p_escola IS NULL OR p_session IS NULL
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
   RETURN jsonb_build_object('ok',true,'completed',true,'summary',v_state->'summary','finance_contract',2);
 END IF;
 IF p_action='begin' THEN
   -- Reserve one school/year attempt; a crashed worker can be retried after the lease.
   IF EXISTS(SELECT 1 FROM public.idempotency_keys i WHERE i.escola_id=p_escola AND i.scope=v_scope
     AND i.result->>'status'='running' AND (i.result->>'until')::timestamptz>now())
   THEN RAISE EXCEPTION 'ONBOARDING_BUSY' USING ERRCODE='55P03'; END IF;
   INSERT INTO public.idempotency_keys(escola_id,scope,key,result) VALUES(p_escola,v_scope,v_key,
      jsonb_build_object('status','running','attempt',p_attempt,'hash',p_hash,'actor',p_actor,'until',now()+interval '15 minutes'))
   ON CONFLICT(escola_id,scope,key) DO UPDATE SET result=EXCLUDED.result;
   RETURN jsonb_build_object('ok',true,'completed',false,'finance_contract',2);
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
   (p_finance->>'dia')::integer,jsonb_build_object('rules',p_finance->'prices','due',p_finance->'due','expected',p_finance->'expected','actor_id',p_actor,'session_id',p_session));
 IF v_fin->>'ok' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'ONBOARDING_FINANCE_FAILED'; END IF;
 p_summary:=p_summary||jsonb_build_object('finance',v_fin);
 UPDATE public.escolas SET onboarding_finalizado=true,needs_academic_setup=false,
   onboarding_completed_at=now(),onboarding_completed_by=p_actor WHERE id=p_escola;
 INSERT INTO public.audit_logs(escola_id,actor_id,action,entity,entity_id,portal,details)
 VALUES(p_escola,p_actor,'ONBOARDING_FINALIZADO','escolas',p_escola::text,'admin_escola',
   jsonb_build_object('tipo','academico','sessionId',p_session,'plan_hash',p_hash,'summary',p_summary));
 UPDATE public.idempotency_keys SET result=jsonb_build_object('status','completed','hash',p_hash,'summary',p_summary)
 WHERE escola_id=p_escola AND scope=v_scope AND key=v_key;
 RETURN jsonb_build_object('ok',true,'completed',true,'summary',p_summary,'finance_contract',2);
END;
$$;
REVOKE ALL ON FUNCTION public.klasse_onboarding_finalize_v1(uuid,integer,uuid,uuid,uuid,text,text,jsonb,jsonb,jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.klasse_onboarding_finalize_v1(uuid,integer,uuid,uuid,uuid,text,text,jsonb,jsonb,jsonb) TO service_role;

COMMIT;
