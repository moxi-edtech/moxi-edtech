BEGIN;
SET LOCAL lock_timeout='5s';
-- 1. Onboarding: a escola diz quando começa a cobrar, na mesma transacção que fecha a configuração.
-- Só escreve o que ainda ninguém definiu e nunca depois de haver propinas recebidas. Devolve o que ficou a valer (nulo = não mudou nada).
CREATE FUNCTION internal.onboarding_inicio_cobranca_v1(p_escola_id uuid,p_ano_letivo_id uuid,p_actor uuid,p_inicio date)
RETURNS date LANGUAGE plpgsql SECURITY DEFINER SET search_path=''
AS $$
DECLARE y public.anos_letivos%ROWTYPE; v_pago date;
BEGIN
 IF current_setting('role',true) IS DISTINCT FROM 'service_role' OR p_actor IS NULL THEN RAISE EXCEPTION 'ONBOARDING_FORBIDDEN' USING ERRCODE='42501'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('inicio-cobranca:'||p_escola_id::text,0));
 SELECT * INTO y FROM public.anos_letivos WHERE id=p_ano_letivo_id AND escola_id=p_escola_id AND ativo;
 IF NOT FOUND THEN RAISE EXCEPTION 'ONBOARDING_YEAR_NOT_ACTIVE' USING ERRCODE='23514'; END IF;
 IF p_inicio IS NULL OR p_inicio='-infinity'::date OR (isfinite(p_inicio) AND (p_inicio<>date_trunc('month',p_inicio)::date
  OR p_inicio NOT BETWEEN date_trunc('month',y.data_inicio)::date AND date_trunc('month',y.data_fim)::date)) IS NOT FALSE
 THEN RAISE EXCEPTION 'ONBOARDING_INICIO_INVALIDO' USING ERRCODE='22023'; END IF;
 SELECT min(make_date(ano_referencia,mes_referencia,1)) INTO v_pago FROM public.mensalidades
  WHERE escola_id=p_escola_id AND ano_letivo=y.ano::text AND valor_pago_total>0 AND mes_referencia BETWEEN 1 AND 12 AND ano_referencia IS NOT NULL;
 IF v_pago<p_inicio THEN RETURN NULL; END IF;
 INSERT INTO public.financeiro_inicio_cobranca(ano_letivo_id,escola_id,inicio,definido_por) VALUES(y.id,p_escola_id,p_inicio,p_actor) ON CONFLICT(ano_letivo_id) DO NOTHING;
 IF NOT FOUND THEN RETURN NULL; END IF;
 UPDATE public.mensalidades SET antes_do_inicio=true WHERE escola_id=p_escola_id
  AND id IN(SELECT mensalidade_id FROM internal.inicio_cobranca_plano_v1(p_escola_id,y.id,p_inicio) WHERE accao='isentar');
 INSERT INTO public.audit_logs(escola_id,actor_id,action,entity,entity_id,portal,details)
 VALUES(p_escola_id,p_actor,'INICIO_COBRANCA_DEFINIDO','financeiro_inicio_cobranca',y.id::text,'admin_escola',jsonb_build_object('inicio',p_inicio,'origem','onboarding'));
 RETURN p_inicio;
END; $$;
REVOKE ALL ON FUNCTION internal.onboarding_inicio_cobranca_v1(uuid,uuid,uuid,date) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION internal.onboarding_inicio_cobranca_v1(uuid,uuid,uuid,date) TO service_role;

-- Igual à versão instalada, mais o início das cobranças.
CREATE OR REPLACE FUNCTION public.klasse_onboarding_finalize_v1(p_escola uuid, p_ano integer, p_session uuid, p_actor uuid, p_attempt uuid, p_hash text, p_action text, p_plan jsonb DEFAULT NULL::jsonb, p_finance jsonb DEFAULT NULL::jsonb, p_summary jsonb DEFAULT NULL::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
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
 -- Na mesma transacção: a escola diz quando começa a cobrar propinas.
 IF p_finance->>'inicio' IS NOT NULL THEN
  p_summary:=p_summary||jsonb_build_object('inicio_cobranca',internal.onboarding_inicio_cobranca_v1(p_escola,p_session,p_actor,(p_finance->>'inicio')::date));
 END IF;
 UPDATE public.escolas SET onboarding_finalizado=true,needs_academic_setup=false,
   onboarding_completed_at=now(),onboarding_completed_by=p_actor WHERE id=p_escola;
 INSERT INTO public.audit_logs(escola_id,actor_id,action,entity,entity_id,portal,details)
 VALUES(p_escola,p_actor,'ONBOARDING_FINALIZADO','escolas',p_escola::text,'admin_escola',
   jsonb_build_object('tipo','academico','sessionId',p_session,'plan_hash',p_hash,'summary',p_summary));
 UPDATE public.idempotency_keys SET result=jsonb_build_object('status','completed','hash',p_hash,'summary',p_summary)
 WHERE escola_id=p_escola AND scope=v_scope AND key=v_key;
 RETURN jsonb_build_object('ok',true,'completed',true,'summary',p_summary,'finance_contract',2);
END;
$function$;

-- 2. Importação: o mês deixa de ser obrigatório. Igual à versão instalada, mais o mês por omissão.
CREATE OR REPLACE FUNCTION klasse_private.execute_student_staging(p_import_id uuid, p_escola_id uuid, p_expected_revision uuid, p_modo text, p_data_inicio_financeiro date)
 RETURNS TABLE(ok boolean, imported integer, turmas_created integer, matriculas_pendentes integer, errors integer)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE m public.import_migrations%ROWTYPE; r record; v_plan text; v_max integer;
BEGIN
 IF auth.uid() IS NULL OR NOT coalesce(public.user_has_role_in_school(p_escola_id,ARRAY['secretaria','secretaria_financeiro','admin_financeiro','admin','admin_escola','staff_admin']::text[]),false)
 THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE='42501'; END IF;
 SELECT * INTO m FROM public.import_migrations WHERE id=p_import_id AND escola_id=p_escola_id FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE='42501'; END IF;

 IF NOT coalesce(public.klasse_auth_session_live(),false) OR p_escola_id IS DISTINCT FROM public.current_tenant_escola_id()
 THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE='42501'; END IF;
 IF p_modo IN ('reconcile_finance','adopt_finance') THEN
   IF m.crm_source_upload_id IS NOT NULL OR m.processed_at IS NULL OR m.status NOT IN ('imported','error')
      OR m.staging_revision IS NULL OR m.staging_revision IS DISTINCT FROM p_expected_revision
      OR (m.finance_report IS NOT NULL AND m.finance_report->>'revision' IS DISTINCT FROM p_expected_revision::text)
      OR (p_modo='reconcile_finance' AND m.finance_report IS NULL) OR p_data_inicio_financeiro IS NOT NULL
   THEN RAISE EXCEPTION 'IMPORT_FINANCE_REPORT_SCOPE' USING ERRCODE='40001'; END IF;
   -- Historical adoption is explicit and proves the batch's original migration
   -- identity from persisted staging and enrolment links. No replay or repair.
   IF m.finance_report IS NULL AND p_modo='adopt_finance' THEN
     IF m.imported_rows IS NULL OR m.imported_rows<1 OR
       (SELECT count(*) FROM public.staging_alunos s JOIN public.matriculas mt
        ON mt.escola_id=s.escola_id AND mt.aluno_id=s.resolved_aluno_id
        AND mt.ano_letivo=s.ano_letivo AND mt.import_id=s.import_id
        WHERE s.escola_id=p_escola_id AND s.import_id=p_import_id AND s.resolved_aluno_id IS NOT NULL)<>m.imported_rows
       OR EXISTS(SELECT 1 FROM public.staging_alunos s WHERE s.escola_id=p_escola_id AND s.import_id=p_import_id
         AND s.resolved_aluno_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM public.matriculas mt WHERE mt.escola_id=s.escola_id
           AND mt.aluno_id=s.resolved_aluno_id AND mt.ano_letivo=s.ano_letivo AND mt.import_id=s.import_id))
     THEN RAISE EXCEPTION 'HISTORIC_IMPORT_PROVENANCE_UNAVAILABLE' USING ERRCODE='40001'; END IF;
   END IF;
   PERFORM klasse_private.refresh_student_import_finance_report(p_import_id,p_escola_id,p_expected_revision,m.imported_rows);
   RETURN QUERY SELECT true,m.imported_rows,0,0,m.error_rows;
   RETURN;
 END IF;
 IF m.crm_source_upload_id IS NOT NULL OR m.status IS DISTINCT FROM 'validado' OR m.processed_at IS NOT NULL OR m.staging_revision IS NULL OR m.staging_revision IS DISTINCT FROM p_expected_revision
 OR p_modo IS NULL OR p_modo NOT IN ('migracao','onboarding')
 THEN RAISE EXCEPTION 'STAGING_CONFLICT' USING ERRCODE='40001'; END IF;
 IF m.total_rows IS NULL OR m.total_rows<1 OR m.total_rows<>(SELECT count(*) FROM public.staging_alunos WHERE import_id=p_import_id AND escola_id=p_escola_id)
 THEN RAISE EXCEPTION 'STAGING_CONFLICT' USING ERRCODE='40001'; END IF;
 -- The HTTP preflight is not a security boundary; serialize plan verification
 -- with the existing canonical identity writers (same lock order as v4).
 PERFORM internal.archived_identity_fence(p_escola_id);
 SELECT plano_atual::text INTO v_plan FROM public.escolas WHERE id=p_escola_id;
 IF NOT FOUND THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE='42501'; END IF;
 SELECT max_alunos INTO v_max FROM public.app_plan_limits WHERE plan::text=v_plan;
 IF NOT FOUND THEN RAISE EXCEPTION 'PLAN_NOT_CONFIRMED' USING ERRCODE='23514'; END IF;
 IF v_max IS NOT NULL AND (SELECT count(*) FROM public.alunos WHERE escola_id=p_escola_id AND deleted_at IS NULL)+m.total_rows>v_max
 THEN RAISE EXCEPTION 'PLAN_LIMIT' USING ERRCODE='23514'; END IF;
 -- Sem mês, os alunos seguem a escola: contam desde o início do ano e a escola decide desde quando cobra.
 IF p_modo='migracao' AND p_data_inicio_financeiro IS NULL THEN
  SELECT min(date_trunc('month',y.data_inicio)::date) INTO p_data_inicio_financeiro FROM public.staging_alunos sa
   JOIN public.anos_letivos y ON y.escola_id=sa.escola_id AND y.ano=sa.ano_letivo AND y.ativo
   WHERE sa.import_id=p_import_id AND sa.escola_id=p_escola_id;
 END IF;
 IF p_modo='migracao' AND p_data_inicio_financeiro IS NULL THEN
   RAISE EXCEPTION 'FINANCIAL_START_REQUIRED' USING ERRCODE='23514';
 END IF;
 IF p_modo='migracao' AND EXISTS (
   SELECT 1 FROM public.staging_alunos sa
   JOIN public.anos_letivos y ON y.escola_id=sa.escola_id AND y.ano=sa.ano_letivo AND y.ativo
   WHERE sa.import_id=p_import_id AND sa.escola_id=p_escola_id
     AND date_trunc('month',p_data_inicio_financeiro)::date NOT BETWEEN
         date_trunc('month',y.data_inicio)::date AND date_trunc('month',y.data_fim)::date
 ) THEN RAISE EXCEPTION 'FINANCIAL_START_OUTSIDE_ACADEMIC_YEAR' USING ERRCODE='23514'; END IF;

 IF m.finance_report IS NOT NULL OR EXISTS(SELECT 1 FROM public.import_financeiro_pendencias WHERE import_id=p_import_id)
    OR EXISTS(SELECT 1 FROM public.staging_alunos WHERE import_id=p_import_id AND resolved_aluno_id IS NOT NULL)
 THEN RAISE EXCEPTION 'IMPORT_FINANCE_REPORT_SCOPE' USING ERRCODE='40001'; END IF;
 SELECT * INTO STRICT r FROM public.importar_alunos_v4(p_import_id,p_escola_id,p_modo,p_data_inicio_financeiro);
 UPDATE public.import_migrations SET status=CASE WHEN r.ok AND r.errors=0 THEN 'imported' ELSE 'error' END,
 imported_rows=r.imported,error_rows=r.errors,processed_at=now() WHERE id=p_import_id AND escola_id=p_escola_id;

 IF p_modo='migracao' AND r.ok AND r.imported>0 THEN
   PERFORM klasse_private.refresh_student_import_finance_report(p_import_id,p_escola_id,p_expected_revision,r.imported);
 END IF;
 RETURN QUERY SELECT r.ok,r.imported,r.turmas_created,r.matriculas_pendentes,r.errors;
END; $function$;

-- 3. Dia de vencimento: as propinas por pagar que ainda não venceram passam para o dia novo.
-- Uma propina nunca fica vencida por causa da mudança: se o dia novo já passou este mês, essa fica como está.
CREATE FUNCTION internal.vencimento_plano_v1(p_escola_id uuid,p_ano_letivo_id uuid,p_dia integer,p_inicio date,p_hoje date)
RETURNS TABLE(mensalidade_id uuid,accao text,vence date) LANGUAGE sql STABLE SECURITY DEFINER SET search_path=''
AS $$
 SELECT b.id,
  CASE WHEN n.vence<p_hoje OR b.fiscal_documento_id IS NOT NULL OR coalesce(b.status_fiscal,'pending')<>'pending'
    OR EXISTS(SELECT 1 FROM public.pagamentos p WHERE p.escola_id=b.escola_id AND p.mensalidade_id=b.id AND p.status NOT IN ('voided','estornado','cancelado','rejeitado','rejected'))
    OR EXISTS(SELECT 1 FROM public.payment_references r WHERE r.school_id=b.escola_id AND r.obligation_id=b.id AND r.status::text IN ('pending','active'))
    OR EXISTS(SELECT 1 FROM public.finance_payment_intents i WHERE i.escola_id=b.escola_id AND i.mensalidade_id=b.id AND i.status::text='pending')
   THEN 'manter' ELSE 'mudar' END,
  n.vence
 FROM public.mensalidades b
 JOIN public.anos_letivos y ON y.id=p_ano_letivo_id AND y.escola_id=p_escola_id
 CROSS JOIN LATERAL(SELECT date_trunc('month',b.data_vencimento)::date+p_dia-1 AS vence) n
 WHERE b.escola_id=p_escola_id AND b.ano_letivo=y.ano::text AND b.status='pendente' AND coalesce(b.valor_pago_total,0)=0
  AND b.mes_referencia BETWEEN 1 AND 12 AND b.ano_referencia IS NOT NULL AND b.data_vencimento>=p_hoje AND b.data_vencimento<>n.vence
  -- As que deixam de se cobrar na mesma decisão não contam aqui.
  AND (p_inicio IS NULL OR make_date(b.ano_referencia,b.mes_referencia,1)>=p_inicio);
$$;
REVOKE ALL ON FUNCTION internal.vencimento_plano_v1(uuid,uuid,integer,date,date) FROM PUBLIC,anon,authenticated,service_role;

-- A escola decide numa só janela desde quando cobra e em que dia vence. Sem aplicar, conta; com aplicar, grava tudo ou nada.
CREATE FUNCTION public.financeiro_cobranca_escola(p_escola_id uuid,p_inicio date DEFAULT NULL,p_dia integer DEFAULT NULL,p_aplicar boolean DEFAULT false)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' SET statement_timeout='50s' SET lock_timeout='5s'
AS $$
DECLARE y public.anos_letivos%ROWTYPE; r jsonb; v_pode boolean:=true; v_dias jsonb; v_comum integer; v_regras jsonb; v_mudar uuid[]; v_manter integer;
BEGIN
 -- Confirma também a sessão, a escola e o papel.
 r:=public.financeiro_inicio_cobranca(p_escola_id);
 BEGIN PERFORM klasse_private.tuition_due_authority(p_escola_id,true); EXCEPTION WHEN insufficient_privilege THEN v_pode:=false; END;
 IF p_dia IS NOT NULL AND NOT v_pode THEN RAISE EXCEPTION 'not_allowed' USING ERRCODE='42501'; END IF;
 IF p_dia NOT BETWEEN 1 AND 28 THEN RAISE EXCEPTION 'INVALID_DAY' USING ERRCODE='22003'; END IF;
 IF p_aplicar AND p_inicio IS NULL AND p_dia IS NULL THEN RAISE EXCEPTION 'INVALID_START' USING ERRCODE='22023'; END IF;
 IF p_aplicar THEN PERFORM pg_advisory_xact_lock(hashtextextended('inicio-cobranca:'||p_escola_id::text,0)); END IF;
 SELECT * INTO STRICT y FROM public.anos_letivos WHERE escola_id=p_escola_id AND ativo ORDER BY ano DESC,id LIMIT 1;

 IF p_dia IS NOT NULL THEN
  IF p_aplicar THEN
   SELECT coalesce(jsonb_agg(jsonb_build_object('id',f.id,'updated_at',f.updated_at)),'[]') INTO v_regras FROM public.financeiro_tabelas f WHERE f.escola_id=p_escola_id AND f.ano_letivo=y.ano;
   SELECT p.dia INTO v_comum FROM klasse_private.school_tuition_due_policy p WHERE p.escola_id=p_escola_id AND p.ano_letivo=y.ano;
   -- 40001 faria o pedido repetir-se sozinho sem fim.
   BEGIN PERFORM internal.apply_school_tuition_due_policy_v1(p_escola_id,y.id,y.ano,p_dia,v_comum,v_regras,NULL);
   EXCEPTION WHEN serialization_failure THEN RAISE EXCEPTION 'VENCIMENTO_OCUPADO' USING ERRCODE='55000'; END;
   PERFORM 1 FROM public.mensalidades WHERE escola_id=p_escola_id AND ano_letivo=y.ano::text AND (antes_do_inicio OR status IN ('pendente','pago_parcial')) ORDER BY id FOR UPDATE;
  END IF;
  SELECT coalesce(array_agg(mensalidade_id) FILTER(WHERE accao='mudar'),'{}'),count(*) FILTER(WHERE accao='manter') INTO v_mudar,v_manter
   FROM internal.vencimento_plano_v1(p_escola_id,y.id,p_dia,p_inicio,(now() AT TIME ZONE 'Africa/Luanda')::date);
  IF p_aplicar THEN
   UPDATE public.mensalidades SET data_vencimento=date_trunc('month',data_vencimento)::date+p_dia-1 WHERE escola_id=p_escola_id AND id=ANY(v_mudar);
   INSERT INTO public.audit_logs(escola_id,actor_id,action,entity,entity_id,portal,details)
   VALUES(p_escola_id,auth.uid(),'DIA_VENCIMENTO_DEFINIDO','anos_letivos',y.id::text,'financeiro',jsonb_build_object('dia',p_dia,'mudam',cardinality(v_mudar),'mantidas',v_manter));
  END IF;
 END IF;

 -- Depois do dia: as propinas que voltam a cobrar-se já nascem com ele.
 IF p_inicio IS NOT NULL THEN r:=public.financeiro_inicio_cobranca(p_escola_id,p_inicio,p_aplicar);
 ELSIF p_aplicar THEN
  BEGIN
   PERFORM public.refresh_financeiro_read_models_ano();
   PERFORM public.refresh_mv_financeiro_carteira_alunos();
  EXCEPTION WHEN OTHERS THEN RAISE LOG 'VENCIMENTO_REFRESH %',SQLSTATE; END;
 END IF;
 SELECT coalesce(jsonb_agg(d ORDER BY d),'[]') INTO v_dias FROM(
  SELECT DISTINCT f.dia_vencimento d FROM public.financeiro_tabelas f WHERE f.escola_id=p_escola_id AND f.ano_letivo=y.ano AND f.dia_vencimento IS NOT NULL) x;
 r:=r||jsonb_build_object('dias',v_dias,'pode_mudar_dia',v_pode);
 IF p_dia IS NOT NULL THEN r:=r||jsonb_build_object('dia_escolhido',p_dia,'dia_mudam',cardinality(v_mudar),'dia_mantidas',v_manter); END IF;
 RETURN r;
END; $$;
REVOKE ALL ON FUNCTION public.financeiro_cobranca_escola(uuid,date,integer,boolean) FROM PUBLIC,anon,service_role;
GRANT EXECUTE ON FUNCTION public.financeiro_cobranca_escola(uuid,date,integer,boolean) TO authenticated;
COMMIT;
