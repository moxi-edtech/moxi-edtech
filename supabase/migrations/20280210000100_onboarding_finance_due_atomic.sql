-- Forward-only: unify onboarding and annual due policy in the existing transaction.
-- No data rewrite at install. The private core is reachable only by owner-run
-- existing authorized policy writer or the pre-existing service-only finance writer.
CREATE FUNCTION klasse_private.apply_school_tuition_due_policy(p_school uuid,p_session uuid,p_year integer,p_day integer,p_expected_day integer,p_expected_rules jsonb)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path=''
AS $fn$
DECLARE before_day integer; snapshot jsonb; expected jsonb; changed integer;
BEGIN
 IF (p_day IS NOT NULL AND p_day NOT BETWEEN 1 AND 28)
 OR jsonb_typeof(p_expected_rules) IS DISTINCT FROM 'array'
 OR jsonb_array_length(p_expected_rules)>50000
 THEN RAISE EXCEPTION 'TUITION_DUE_INVALID' USING ERRCODE='22023'; END IF;
 PERFORM klasse_private.tuition_due_lock(p_school,p_year);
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

REVOKE ALL ON FUNCTION klasse_private.apply_school_tuition_due_policy(uuid,uuid,integer,integer,integer,jsonb) FROM PUBLIC,anon,authenticated,service_role;
CREATE OR REPLACE FUNCTION klasse_private.save_school_tuition_due_policy(p_school uuid,p_session uuid,p_year integer,p_day integer,p_expected_day integer,p_expected_rules jsonb)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=''
AS $fn$
BEGIN
 PERFORM klasse_private.tuition_due_authority(p_school,true);
 PERFORM klasse_private.tuition_due_lock(p_school,p_year);
 PERFORM klasse_private.tuition_due_authority(p_school,true);
 RETURN klasse_private.apply_school_tuition_due_policy(p_school,p_session,p_year,p_day,p_expected_day,p_expected_rules);
END $fn$;
REVOKE ALL ON FUNCTION klasse_private.save_school_tuition_due_policy(uuid,uuid,integer,integer,integer,jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION klasse_private.save_school_tuition_due_policy(uuid,uuid,integer,integer,integer,jsonb) TO authenticated;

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
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=''
AS $$
DECLARE v_session uuid; v_price_id uuid; v_count integer; r record;
 v_rules jsonb; v_mode text; v_expected_day integer; v_current_day integer; v_expected_rules jsonb; v_explicit boolean; v_policy jsonb;
BEGIN
  IF auth.jwt()->>'role' IS DISTINCT FROM 'service_role' OR current_setting('role',true) IS DISTINCT FROM 'service_role' THEN
    RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE='42501';
  END IF;
  IF p_escola_id IS NULL OR p_ano IS NULL OR (p_dia IS NOT NULL AND p_dia NOT BETWEEN 1 AND 28)
     OR p_matricula<0 OR p_mensalidade<0 OR jsonb_typeof(p_prices) NOT IN ('object','array') OR p_prices IS NULL
  THEN RAISE EXCEPTION 'INVALID_PRICING' USING ERRCODE='22023'; END IF;
  -- The same signature supports legacy explicit-day requests during rollout.
  -- New callers supply a versioned object, including their reviewed CAS snapshot.
  v_explicit:=jsonb_typeof(p_prices)='object';
  IF v_explicit THEN
    v_mode:=p_prices->>'due_mode'; v_rules:=p_prices->'rules';
    v_expected_day:=(p_prices->>'expected_day')::integer; v_expected_rules:=p_prices->'expected_rules';
    IF v_mode IS NULL OR v_mode NOT IN ('common','specific') OR p_dia IS NULL
      OR NOT (p_prices ? 'expected_day') OR jsonb_typeof(v_expected_rules) IS DISTINCT FROM 'array'
      OR (v_mode='specific' AND v_expected_day IS NOT NULL)
    THEN RAISE EXCEPTION 'ONBOARDING_DUE_CHOICE_REQUIRED' USING ERRCODE='22023'; END IF;
  ELSE
    v_rules:=p_prices;
  END IF;
  IF jsonb_typeof(v_rules) IS DISTINCT FROM 'array' OR jsonb_array_length(v_rules)>1000
  THEN RAISE EXCEPTION 'INVALID_PRICING' USING ERRCODE='22023'; END IF;
  IF p_dia IS NULL AND (p_matricula IS NOT NULL OR p_mensalidade IS NOT NULL OR jsonb_array_length(v_rules)>0)
  THEN RAISE EXCEPTION 'ONBOARDING_DUE_CHOICE_REQUIRED' USING ERRCODE='22023'; END IF;
  PERFORM 1 FROM public.escolas WHERE id=p_escola_id AND status::text NOT IN ('excluida','suspensa') FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'SCHOOL_UNAVAILABLE' USING ERRCODE='42501'; END IF;
  SELECT id INTO v_session FROM public.anos_letivos WHERE escola_id=p_escola_id AND ano=p_ano AND ativo FOR SHARE;
  IF v_session IS NULL OR (SELECT count(*) FROM public.anos_letivos WHERE escola_id=p_escola_id AND ano=p_ano)<>1 THEN RAISE EXCEPTION 'ACADEMIC_YEAR_NOT_ACTIVE' USING ERRCODE='22023'; END IF;
  PERFORM klasse_private.tuition_due_lock(p_escola_id,p_ano);
  SELECT dia INTO v_current_day FROM klasse_private.school_tuition_due_policy WHERE escola_id=p_escola_id AND ano_letivo=p_ano AND session_id=v_session;
  IF EXISTS(SELECT 1 FROM klasse_private.school_tuition_due_policy WHERE escola_id=p_escola_id AND ano_letivo=p_ano AND session_id<>v_session)
  THEN RAISE EXCEPTION 'TUITION_DUE_SESSION_DRIFT' USING ERRCODE='40001'; END IF;
  IF (v_mode='specific' AND v_current_day IS NOT NULL) OR (NOT v_explicit AND v_current_day IS NOT NULL AND p_dia IS DISTINCT FROM v_current_day)
  THEN RAISE EXCEPTION 'TUITION_DUE_COMMON_ACTIVE' USING ERRCODE='40001'; END IF;
  IF EXISTS(SELECT 1 FROM jsonb_to_recordset(v_rules) AS x(curso_id uuid,classe_id uuid) GROUP BY curso_id,classe_id HAVING count(*)>1)
  THEN RAISE EXCEPTION 'INVALID_CLASS_PRICE' USING ERRCODE='22023'; END IF;
  IF EXISTS(SELECT 1 FROM jsonb_to_recordset(v_rules) AS x(dia_vencimento integer)
    WHERE (dia_vencimento IS NOT NULL AND dia_vencimento NOT BETWEEN 1 AND 28)
       OR (v_mode='common' AND dia_vencimento IS NOT NULL AND dia_vencimento<>p_dia)
       OR (NOT v_explicit AND dia_vencimento IS NOT NULL AND dia_vencimento<>p_dia))
  THEN RAISE EXCEPTION 'INVALID_PRICING' USING ERRCODE='22023'; END IF;
  IF v_explicit THEN
    -- Shared implementation, same CAS/fence as the ordinary price workspace.
    -- The finalize caller already validated the actor; service_role is the
    -- only role that can enter this pre-existing finance writer.
    v_policy:=klasse_private.apply_school_tuition_due_policy(p_escola_id,v_session,p_ano,
      CASE WHEN v_mode='common' THEN p_dia ELSE NULL END,v_expected_day,v_expected_rules);
  END IF;
  IF nullif(btrim(p_iban),'') IS NOT NULL THEN
    UPDATE public.escolas SET dados_pagamento=coalesce(dados_pagamento,'{}'::jsonb)||jsonb_build_object('iban',btrim(p_iban)) WHERE id=p_escola_id;
  END IF;
  IF p_dia IS NOT NULL OR p_matricula IS NOT NULL OR p_mensalidade IS NOT NULL OR jsonb_array_length(v_rules)>0 THEN
    SELECT count(*),min(id::text)::uuid INTO v_count,v_price_id FROM public.financeiro_tabelas
    WHERE escola_id=p_escola_id AND ano_letivo=p_ano AND curso_id IS NULL AND classe_id IS NULL;
    IF v_count>1 THEN RAISE EXCEPTION 'PRICING_RECONCILIATION_REQUIRED' USING ERRCODE='23514'; END IF;
    IF v_count=0 THEN
      INSERT INTO public.financeiro_tabelas(escola_id,ano_letivo,session_id,curso_id,classe_id,dia_vencimento,valor_matricula,valor_mensalidade)
      VALUES(p_escola_id,p_ano,v_session,NULL,NULL,p_dia,coalesce(p_matricula,0),coalesce(p_mensalidade,0));
    ELSE
      UPDATE public.financeiro_tabelas SET dia_vencimento=coalesce(p_dia,dia_vencimento),
        valor_matricula=coalesce(p_matricula,valor_matricula),valor_mensalidade=coalesce(p_mensalidade,valor_mensalidade),
        session_id=v_session,updated_at=now() WHERE id=v_price_id AND escola_id=p_escola_id;
    END IF;
    INSERT INTO public.configuracoes_financeiro(escola_id,dia_vencimento_padrao,moeda,multa_atraso_percent,juros_diarios_percent)
    VALUES(p_escola_id,p_dia,'AOA',0,0)
    ON CONFLICT(escola_id) DO UPDATE SET dia_vencimento_padrao=coalesce(p_dia,configuracoes_financeiro.dia_vencimento_padrao),updated_at=now();
  END IF;
  FOR r IN SELECT * FROM jsonb_to_recordset(v_rules) AS x(curso_id uuid,classe_id uuid,valor_matricula numeric,valor_mensalidade numeric,dia_vencimento integer)
  LOOP
    IF r.valor_matricula IS NULL OR r.valor_mensalidade IS NULL OR r.valor_matricula<0 OR r.valor_mensalidade<0 OR NOT EXISTS (
      SELECT 1 FROM public.classes c JOIN public.cursos cu ON cu.id=c.curso_id AND cu.escola_id=c.escola_id
      WHERE c.id=r.classe_id AND c.curso_id=r.curso_id AND c.escola_id=p_escola_id
    ) THEN RAISE EXCEPTION 'INVALID_CLASS_PRICE' USING ERRCODE='22023'; END IF;
    INSERT INTO public.financeiro_tabelas(escola_id,ano_letivo,session_id,curso_id,classe_id,dia_vencimento,valor_matricula,valor_mensalidade)
    VALUES(p_escola_id,p_ano,v_session,r.curso_id,r.classe_id,coalesce(r.dia_vencimento,p_dia),r.valor_matricula,r.valor_mensalidade)
    ON CONFLICT(escola_id,ano_letivo,curso_id,classe_id) DO UPDATE SET
      session_id=EXCLUDED.session_id,dia_vencimento=EXCLUDED.dia_vencimento,
      valor_matricula=EXCLUDED.valor_matricula,valor_mensalidade=EXCLUDED.valor_mensalidade,updated_at=now();
  END LOOP;
  RETURN jsonb_build_object('ok',true,'common_day',CASE WHEN v_explicit AND v_mode='common' THEN p_dia ELSE v_current_day END);
END;
$$;
REVOKE ALL ON FUNCTION public.klasse_onboarding_finance_v1(uuid,integer,text,numeric,numeric,integer,jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.klasse_onboarding_finance_v1(uuid,integer,text,numeric,numeric,integer,jsonb) TO service_role;

