-- Run only on a fresh isolated PostgreSQL 17 database, never production.
\set ON_ERROR_STOP on
\ir bolsa_integral_pg17_fixture.sql
CREATE TABLE public.alunos(id uuid PRIMARY KEY, escola_id uuid NOT NULL, deleted_at timestamptz);
ALTER TABLE public.matriculas ADD COLUMN bolsa_integral boolean NOT NULL DEFAULT false,
  ADD COLUMN bolsa_parcial_periodos jsonb NOT NULL DEFAULT '[]';
ALTER TABLE public.financeiro_agregados_familiares ALTER COLUMN id SET DEFAULT gen_random_uuid(),
  ADD COLUMN nome text, ADD COLUMN telefone text;
ALTER TABLE public.financeiro_agregados_membros ADD PRIMARY KEY(agregado_id,aluno_id), ADD UNIQUE(aluno_id);
CREATE TABLE public.documentos_emitidos(id uuid DEFAULT gen_random_uuid(),escola_id uuid,mensalidade_id uuid);
CREATE TABLE public.financeiro_pagamento_alocacoes(escola_id uuid,mensalidade_id uuid);
CREATE TABLE public.financeiro_cobrancas(escola_id uuid,mensalidade_id uuid);
CREATE TABLE public.financeiro_contratos(escola_id uuid,matricula_id uuid,desconto_percentual numeric);
CREATE FUNCTION public.user_has_role_in_school(uuid,text[]) RETURNS boolean LANGUAGE sql STABLE AS $$
 SELECT EXISTS(SELECT 1 FROM public.escola_users WHERE escola_id=$1 AND user_id=auth.uid() AND papel=ANY($2))
$$;
GRANT SELECT,INSERT,UPDATE,DELETE ON public.financeiro_agregados_familiares,public.financeiro_agregados_membros TO authenticated;
\ir ../../migrations/20280127000500_family_membership_atomic.sql
DO $$
DECLARE
 s uuid:=gen_random_uuid(); other_school uuid:=gen_random_uuid(); actor uuid:=gen_random_uuid();
 a uuid:=gen_random_uuid(); b uuid:=gen_random_uuid(); c uuid:=gen_random_uuid();
 y uuid:=gen_random_uuid(); ma uuid:=gen_random_uuid(); mb uuid:=gen_random_uuid();
 bill_a uuid:=gen_random_uuid(); bill_b uuid:=gen_random_uuid(); protected_bill uuid:=gen_random_uuid();
 group_id uuid; r jsonb; groups_before int; failed boolean;
BEGIN
 INSERT INTO public.escola_users VALUES(s,actor,'admin_financeiro');
 INSERT INTO public.anos_letivos(id,escola_id,ano,data_inicio,data_fim) VALUES(y,s,2026,current_date-30,current_date+365);
 INSERT INTO public.alunos VALUES(a,s,NULL),(b,s,NULL),(c,other_school,NULL);
 INSERT INTO public.matriculas(id,escola_id,aluno_id,ano_letivo,session_id) VALUES(ma,s,a,2026,y),(mb,s,b,2026,y);
 INSERT INTO public.financeiro_politicas_desconto_familiar VALUES(s,y,true,2,10);
 INSERT INTO public.mensalidades(id,escola_id,aluno_id,matricula_id,valor,valor_previsto,valor_original,data_vencimento)
 VALUES(bill_a,s,a,ma,10000,10000,10000,current_date),(bill_b,s,b,mb,10000,10000,10000,current_date),
 (protected_bill,s,b,mb,10000,10000,10000,current_date+30);
 INSERT INTO public.documentos_emitidos(escola_id,mensalidade_id) VALUES(s,protected_bill);
 PERFORM set_config('request.jwt.claim.sub',actor::text,false);
 IF has_table_privilege('authenticated','public.financeiro_agregados_membros','INSERT') THEN RAISE EXCEPTION 'FAIL: direct membership write'; END IF;
 BEGIN
  PERFORM public.klasse_alterar_agregado_v1(s,a,NULL,false,false,'Família');
  RAISE EXCEPTION 'FAIL: no confirmation';
 EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
 r:=public.klasse_alterar_agregado_v1(s,a,NULL,true,false,'Família');
 group_id:=(r->>'agregado_id')::uuid;
 BEGIN
  PERFORM public.klasse_alterar_agregado_v1(s,c,group_id,true);
  RAISE EXCEPTION 'FAIL: cross tenant';
 EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
 BEGIN
  PERFORM public.klasse_alterar_agregado_v1(other_school,c,NULL,true,false,'Outro');
  RAISE EXCEPTION 'FAIL: role';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 r:=public.klasse_alterar_agregado_v1(s,b,group_id,true);
 IF (SELECT valor FROM public.mensalidades WHERE id=bill_a)<>9000
 OR (SELECT valor FROM public.mensalidades WHERE id=bill_b)<>9000
 OR (SELECT valor FROM public.mensalidades WHERE id=protected_bill)<>10000
 OR r->'aplicacao'->>'mensalidades_preservadas' <> '1' THEN RAISE EXCEPTION 'FAIL: discount or fiscal protection %',r; END IF;
 r:=public.klasse_alterar_agregado_v1(s,b,group_id,true);
 IF r->'aplicacao'->>'mensalidades_atualizadas' <> '0' THEN RAISE EXCEPTION 'FAIL: replay'; END IF;
 r:=public.klasse_alterar_agregado_v1(s,b,group_id,true,true);
 IF EXISTS(SELECT 1 FROM public.financeiro_agregados_membros WHERE aluno_id=b)
 OR (SELECT valor FROM public.mensalidades WHERE id=bill_a)<>10000
 OR (SELECT valor FROM public.mensalidades WHERE id=bill_b)<>10000 THEN RAISE EXCEPTION 'FAIL: removal'; END IF;
 -- Force a downstream error and assert that creation and membership are rolled back.
 SELECT count(*) INTO groups_before FROM public.financeiro_agregados_familiares;
 ALTER TABLE public.audit_logs ADD CONSTRAINT fixture_fail CHECK(action<>'FAMILY_MEMBER_CONFIRMED') NOT VALID;
 failed:=false;
 BEGIN
  PERFORM public.klasse_alterar_agregado_v1(s,b,NULL,true,false,'Rollback');
 EXCEPTION WHEN check_violation THEN failed:=true; END;
 IF NOT failed OR (SELECT count(*) FROM public.financeiro_agregados_familiares)<>groups_before
 OR EXISTS(SELECT 1 FROM public.financeiro_agregados_membros WHERE aluno_id=b) THEN RAISE EXCEPTION 'FAIL: rollback'; END IF;
 ALTER TABLE public.audit_logs DROP CONSTRAINT fixture_fail;
 RAISE NOTICE 'OK: confirmed association, discount, fiscal protection, removal, replay, tenant and rollback';
END $$;
