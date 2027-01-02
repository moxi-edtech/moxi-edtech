-- School 1 private/tuition, 2 public/budget, 3 public/budget with authorised services,
-- 4 public/emoluments_only, 5 private/mixed, 6 left without profile after the installation.
\set ON_ERROR_STOP on
CREATE SCHEMA qa;
CREATE FUNCTION qa.id(k text,n int) RETURNS uuid LANGUAGE sql IMMUTABLE AS $$SELECT (k||substr('000000-0000-4000-8000-00000000000',1,length('000000-0000-4000-8000-00000000000'))||n)::uuid$$;
CREATE FUNCTION qa.school(n int) RETURNS uuid LANGUAGE sql IMMUTABLE AS $$SELECT qa.id('e0',n)$$;
CREATE FUNCTION qa.fails(p_sql text,p_error text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
 EXECUTE p_sql;
 RAISE EXCEPTION 'NOT_REFUSED: % (%)',p_sql,p_error;
EXCEPTION WHEN OTHERS THEN
 IF SQLERRM LIKE 'NOT_REFUSED%' OR strpos(SQLERRM,p_error)=0 THEN RAISE EXCEPTION 'expected % got % in %',p_error,SQLERRM,p_sql; END IF;
END; $$;
CREATE FUNCTION qa.ok(p boolean,p_name text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN IF p IS DISTINCT FROM true THEN RAISE EXCEPTION 'FAILED: %',p_name; END IF; RAISE NOTICE 'ok: %',p_name; END; $$;
CREATE FUNCTION qa.enrol(k int,n int) RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE m uuid:=qa.id('2'||k,n);
BEGIN
 INSERT INTO public.matriculas(id,escola_id,aluno_id,turma_id,session_id,ano_letivo,status,ativo,data_matricula)
 VALUES(m,qa.school(n),qa.id('1'||k,n),qa.id('f0',n),qa.id('b0',n),extract(year FROM now())::int,'ativo',true,current_date);
 RETURN m;
END; $$;
CREATE FUNCTION qa.pay(n int,p_meta jsonb,p_status text DEFAULT 'pending',p_bill uuid DEFAULT NULL) RETURNS uuid LANGUAGE sql AS $$
 INSERT INTO public.pagamentos(escola_id,aluno_id,mensalidade_id,valor_pago,status,metodo,meta,settled_at,settled_by)
 VALUES(qa.school(n),qa.id('11',n),p_bill,1000,p_status::text,'cash',p_meta,CASE p_status WHEN 'settled' THEN now() END,CASE p_status WHEN 'settled' THEN 'a0000000-0000-4000-8000-000000000002'::uuid END) RETURNING id;
$$;
CREATE FUNCTION qa.service(n int) RETURNS jsonb LANGUAGE sql AS $$
 SELECT jsonb_build_object('itens_pagamento',jsonb_build_array(jsonb_build_object('id',qa.id('90',n),'nome','Declaração','preco',1000,'tipo','servico')));
$$;

-- Backfill: nothing is inferred, a wrong count or a repeated list changes nothing.
SELECT qa.fails($$SELECT internal.school_profile_backfill_v1(ARRAY[qa.school(1)],2,'Lista verificada QA')$$,'PROFILE_BACKFILL_INVALID');
SELECT qa.fails($$SELECT internal.school_profile_backfill_v1(ARRAY[qa.school(1)],1,'curto')$$,'PROFILE_BACKFILL_INVALID');
SELECT qa.ok(internal.school_profile_backfill_v1(ARRAY[qa.school(1)],1,'Lista verificada QA')=1,'backfill of a listed private school');
SELECT qa.fails($$SELECT internal.school_profile_backfill_v1(ARRAY[qa.school(1)],1,'Lista verificada QA')$$,'PROFILE_BACKFILL_STALE_LIST');
SELECT qa.ok((SELECT count(*)=5 FROM internal.school_profile_readiness_v1()),'the unlisted schools stay pending');
SELECT qa.ok((SELECT count(*)=1 FROM public.school_profile_audit_logs WHERE school_id=qa.school(1)),'backfill is audited');
INSERT INTO public.school_operating_profiles(school_id,school_sector,regulatory_profile,finance_model,assessment_policy,document_profile,effective_from,status)
 SELECT qa.school(n),CASE WHEN n=5 THEN 'private' ELSE 'public' END,'unspecified',CASE n WHEN 4 THEN 'emoluments_only' WHEN 5 THEN 'mixed' ELSE 'budget' END,'custom','unspecified',current_date,'active'
 FROM generate_series(2,6) n;
SELECT qa.ok(NOT EXISTS(SELECT 1 FROM internal.school_profile_readiness_v1()),'every school has a profile');
-- Baseline of the private school before the installation.
CREATE TABLE qa.before AS SELECT qa.enrol(1,1) AS id;
CREATE TABLE qa.defs AS SELECT p.oid::regprocedure::text f,md5(pg_get_functiondef(p.oid)) h,p.proacl::text acl FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
 WHERE p.prokind='f' AND n.nspname IN ('public','financeiro','internal') AND p.proname IN ('gerar_carnet_anual','gerar_mensalidades_nova_matricula','admissao_finalizar_matricula','admissao_checkout_financeiro_v1','prevent_rematricula_grant_with_origin_debt','rematricula_em_massa','_assert_rematricula_payment_proof','aluno_iniciar_rematricula');
SELECT qa.ok((SELECT count(*)>=8 FROM public.mensalidades WHERE matricula_id=qa.id('21',1)),'baseline: private enrolment generates the year');

\ir ../candidates/school_finance_capabilities_v1.sql
SELECT qa.ok((SELECT bool_and(d.acl IS NOT DISTINCT FROM p.proacl::text) FROM qa.defs d JOIN pg_proc p ON p.oid=d.f::regprocedure),'grants of the changed functions are kept');

UPDATE public.school_operating_profiles SET emoluments_authorized=true WHERE school_id=qa.school(3);
DELETE FROM public.school_operating_profiles WHERE school_id=qa.school(6);

-- Private regression: same number of months, same amounts.
SELECT qa.enrol(2,1);
SELECT qa.ok((SELECT count(*) FROM public.mensalidades WHERE matricula_id=qa.id('22',1))=(SELECT count(*) FROM public.mensalidades WHERE matricula_id=qa.id('21',1))
 AND NOT EXISTS(SELECT 1 FROM public.mensalidades WHERE escola_id=qa.school(1) AND valor<>30000),'private enrolment is unchanged');
SELECT qa.ok((financeiro.gerar_carnet_anual(qa.id('22',1))->>'ok')::boolean,'private yearly generation still answers');
SELECT qa.pay(1,'{}','settled',(SELECT id FROM public.mensalidades WHERE matricula_id=qa.id('21',1) ORDER BY ano_referencia,mes_referencia LIMIT 1)) IS NOT NULL AS private_fee_paid;
SELECT qa.pay(1,'{}') IS NOT NULL AS private_loose_payment;

-- No school without tuition receives a monthly fee, whatever old prices it has.
SELECT qa.enrol(1,n) FROM generate_series(2,5) n;
SELECT qa.ok((SELECT count(*)=4 FROM public.matriculas WHERE escola_id IN (SELECT qa.school(n) FROM generate_series(2,5) n)),'enrolment works without tuition');
SELECT qa.ok(NOT EXISTS(SELECT 1 FROM public.mensalidades WHERE escola_id<>qa.school(1)),'zero monthly fees outside tuition');
SELECT qa.ok((SELECT bool_and((x->>'ok')::boolean AND (x->>'mensalidades')::int=0) FROM (SELECT financeiro.gerar_carnet_anual(qa.id('21',n)) x FROM generate_series(2,5) n) z),'yearly generation answers zero');
SELECT qa.fails(format($$INSERT INTO public.mensalidades(escola_id,aluno_id,matricula_id,turma_id,ano_letivo,mes_referencia,ano_referencia,valor,valor_previsto,status,data_vencimento)
 VALUES(qa.school(%1$s),qa.id('11',%1$s),qa.id('21',%1$s),qa.id('f0',%1$s),extract(year FROM now())::text,10,extract(year FROM now())::int,1,1,'pendente',current_date)$$,n),'FINANCE_MODEL_NOT_SUPPORTED') FROM generate_series(2,5) n;
SELECT qa.fails($$SELECT qa.enrol(1,6)$$,'SCHOOL_PROFILE_REQUIRED');

-- One-off payments: identified services only where the school authorises them.
SELECT qa.fails($$SELECT qa.pay(2,qa.service(2))$$,'FINANCE_MODEL_NOT_SUPPORTED');
SELECT qa.fails($$SELECT qa.pay(2,'{}')$$,'FINANCE_MODEL_NOT_SUPPORTED');
SELECT qa.pay(3,qa.service(3)) IS NOT NULL AS budget_authorised_service;
SELECT qa.fails($$SELECT qa.pay(3,'{}')$$,'FINANCE_MODEL_NOT_SUPPORTED');
SELECT qa.pay(4,qa.service(4)) IS NOT NULL AS emoluments_service;
SELECT qa.pay(5,qa.service(5)) IS NOT NULL AS mixed_service;
SELECT qa.fails($$SELECT qa.pay(4,'{"itens_pagamento":[{"id":"x","tipo":"mensalidade"}]}')$$,'FINANCE_MODEL_NOT_SUPPORTED');
SELECT qa.fails($$SELECT qa.pay(6,qa.service(6))$$,'SCHOOL_PROFILE_REQUIRED');
SELECT qa.fails($$INSERT INTO public.financeiro_lancamentos(escola_id,aluno_id,tipo,origem,descricao,valor_original) VALUES(qa.school(3),qa.id('11',3),'debito','mensalidade','x',1)$$,'FINANCE_MODEL_NOT_SUPPORTED');
SELECT qa.fails($$INSERT INTO public.financeiro_lancamentos(escola_id,aluno_id,tipo,origem,descricao,valor_original) VALUES(qa.school(2),qa.id('11',2),'debito','venda_avulsa','x',1)$$,'FINANCE_MODEL_NOT_SUPPORTED');
SELECT qa.ok((SELECT count(*)=0 FROM public.pagamentos WHERE escola_id IN (qa.school(2),qa.school(6))),'nothing was charged where it is not allowed');

-- Profile change: stale screens, pending money, idempotent repeat, permission.
SELECT qa.fails($$SELECT public.set_school_operating_profile_v2(qa.school(4),NULL,'public','budget',false,'QA')$$,'permission denied');
SELECT set_config('request.jwt.claims','{"sub":"a0000000-0000-4000-8000-000000000001","role":"authenticated","session_id":"70000000-0000-4000-8000-000000000001"}',false);
GRANT USAGE ON SCHEMA qa TO authenticated;
SET ROLE authenticated;
SELECT qa.fails($$SELECT public.set_school_operating_profile_v2(qa.school(4),NULL,'public','budget',false,'Teste QA')$$,'PROFILE_STALE');
SELECT qa.fails($$SELECT public.set_school_operating_profile_v2(qa.school(4),NULL,'public','tuition',false,'Teste QA')$$,'PROFILE_INVALID');
RESET ROLE;
CREATE TABLE qa.p4 AS SELECT id FROM public.school_operating_profiles WHERE school_id=qa.school(4) AND status='active';
GRANT SELECT ON qa.p4 TO authenticated;
SET ROLE authenticated;
SELECT qa.fails($$SELECT public.set_school_operating_profile_v2(qa.school(4),(SELECT id FROM qa.p4),'public','budget',false,'Teste QA')$$,'PROFILE_PENDING_PAYMENTS');
SELECT qa.ok(public.set_school_operating_profile_v2(qa.school(4),(SELECT id FROM qa.p4),'public','emoluments_only',true,'Teste QA')->>'id'=(SELECT id::text FROM qa.p4),'same choice creates no new version');
SELECT qa.ok((public.set_school_operating_profile_v2(qa.school(4),(SELECT id FROM qa.p4),'public','budget',true,'Teste QA')->>'emoluments_authorized')::boolean,'budget with services accepts pending services');
SELECT qa.ok(public.set_school_operating_profile_v2(qa.school(6),NULL,'public','budget',false,'Primeiro perfil QA')->>'finance_model'='budget','first profile of a new school');
SELECT qa.fails($$SELECT internal.school_finance_allows_v1(qa.school(2),'emolument')$$,'permission denied');
SELECT qa.fails($$INSERT INTO public.school_operating_profiles(school_id,school_sector,finance_model,status) VALUES(qa.school(2),'private','tuition','active')$$,'permission denied');
RESET ROLE;
SELECT qa.ok((SELECT count(*)=1 FROM public.school_operating_profiles WHERE school_id=qa.school(4) AND status='active')
 AND (SELECT count(*)=1 FROM public.school_operating_profiles WHERE school_id=qa.school(4) AND status='archived'),'one active profile, history kept');
SELECT qa.ok((SELECT before->>'id'=(SELECT id::text FROM qa.p4) AND actor_id='a0000000-0000-4000-8000-000000000001' FROM public.school_profile_audit_logs WHERE school_id=qa.school(4) ORDER BY created_at DESC LIMIT 1),'the change is audited with the person');
SELECT qa.fails($$UPDATE public.school_operating_profiles SET school_sector='public' WHERE school_id=qa.school(1)$$,'school_operating_profiles_public_no_tuition');

-- Enrolment fee rule.
SELECT qa.ok(internal.school_enrolment_fee_v1(qa.school(1),0) IS NULL AND internal.school_enrolment_fee_v1(qa.school(1),4000)=4000
 AND internal.school_enrolment_fee_v1(qa.school(2),4000)=0 AND internal.school_enrolment_fee_v1(qa.school(3),4000)=4000 AND internal.school_enrolment_fee_v1(qa.school(3),NULL)=0,'enrolment fee follows the profile');
SELECT set_config('request.jwt.claims','',false);

-- Full flows that only exist in the complete schema are in school_finance_capabilities_flows.sql.
