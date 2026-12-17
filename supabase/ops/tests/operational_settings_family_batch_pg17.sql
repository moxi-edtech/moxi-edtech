\set ON_ERROR_STOP on
\ir family_membership_atomic_pg17.sql
CREATE FUNCTION public.current_tenant_escola_id() RETURNS uuid LANGUAGE sql STABLE AS $$SELECT nullif(current_setting('request.jwt.claim.escola_id',true),'')::uuid$$;
CREATE FUNCTION public.klasse_auth_session_live() RETURNS boolean LANGUAGE sql STABLE AS $$SELECT current_setting('request.jwt.claim.live',true)='yes'$$;
GRANT USAGE ON SCHEMA auth TO authenticated;
GRANT SELECT ON public.escola_users, public.financeiro_agregados_familiares,public.financeiro_agregados_membros TO authenticated;
GRANT SELECT(id,escola_id,deleted_at) ON public.alunos TO authenticated;
ALTER TABLE public.alunos ENABLE ROW LEVEL SECURITY;
CREATE POLICY fixture_student_scope ON public.alunos FOR SELECT TO authenticated USING(escola_id=public.current_tenant_escola_id());
\ir ../candidates/operational_settings_family_batch.sql
INSERT INTO public.escola_users VALUES('10000000-0000-0000-0000-000000000001','20000000-0000-0000-0000-000000000001','admin_financeiro');
INSERT INTO public.anos_letivos(id,escola_id,ano,data_inicio,data_fim) VALUES('40000000-0000-0000-0000-000000000001','10000000-0000-0000-0000-000000000001',2026,current_date-30,current_date+365);
INSERT INTO public.alunos VALUES
 ('30000000-0000-0000-0000-000000000001','10000000-0000-0000-0000-000000000001',NULL),
 ('30000000-0000-0000-0000-000000000002','10000000-0000-0000-0000-000000000001',NULL),
 ('30000000-0000-0000-0000-000000000003','10000000-0000-0000-0000-000000000002',NULL),
 ('30000000-0000-0000-0000-000000000004','10000000-0000-0000-0000-000000000001',NULL),
 ('30000000-0000-0000-0000-000000000005','10000000-0000-0000-0000-000000000001',NULL);
SELECT set_config('request.jwt.claim.sub','20000000-0000-0000-0000-000000000001',false);
SELECT set_config('request.jwt.claim.escola_id','10000000-0000-0000-0000-000000000001',false);
SELECT set_config('request.jwt.claim.live','yes',false);
SET ROLE authenticated;
DO $$
DECLARE s uuid:='10000000-0000-0000-0000-000000000001'; a uuid:='30000000-0000-0000-0000-000000000001'; b uuid:='30000000-0000-0000-0000-000000000002'; foreign_id uuid:='30000000-0000-0000-0000-000000000003'; result jsonb; g uuid;
BEGIN
 BEGIN
  PERFORM public.klasse_associar_agregado_lote_v1(s,ARRAY[a,foreign_id],NULL,true,'Família');
  RAISE EXCEPTION 'FAIL: foreign student';
 EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
 IF EXISTS(SELECT 1 FROM public.financeiro_agregados_membros WHERE aluno_id=a) THEN RAISE EXCEPTION 'FAIL: partial association'; END IF;
 result:=public.klasse_associar_agregado_lote_v1(s,ARRAY[a,b],NULL,true,'Família');
 g:=(result->>'agregado_id')::uuid;
 IF result->>'alunos_confirmados'<>'2' OR (SELECT count(*) FROM public.financeiro_agregados_membros WHERE agregado_id=g)<>2 THEN RAISE EXCEPTION 'FAIL: batch %',result; END IF;
 BEGIN
  PERFORM public.klasse_associar_agregado_lote_v1(s,ARRAY[a,b],NULL,true,'Família');
  RAISE EXCEPTION 'FAIL: duplicated new group';
 EXCEPTION WHEN unique_violation THEN NULL; END;
 PERFORM set_config('request.jwt.claim.live','no',false);
 BEGIN
  PERFORM public.klasse_associar_agregado_lote_v1(s,ARRAY[a,b],g,true);
  RAISE EXCEPTION 'FAIL: revoked session';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 PERFORM set_config('request.jwt.claim.live','yes',false);
END $$;
RESET ROLE;
-- Force the second member to fail after the first canonical write.
ALTER TABLE public.audit_logs ADD CONSTRAINT fixture_batch_fail CHECK(action<>'FAMILY_MEMBER_CONFIRMED' OR details->>'aluno_id'<>'30000000-0000-0000-0000-000000000005') NOT VALID;
SET ROLE authenticated;
DO $$
DECLARE s uuid:='10000000-0000-0000-0000-000000000001'; a uuid:='30000000-0000-0000-0000-000000000004'; b uuid:='30000000-0000-0000-0000-000000000005'; before_count integer;
BEGIN
 SELECT count(*) INTO before_count FROM public.financeiro_agregados_familiares;
 BEGIN
  PERFORM public.klasse_associar_agregado_lote_v1(s,ARRAY[a,b],NULL,true,'Rollback');
  RAISE EXCEPTION 'FAIL: downstream failure accepted';
 EXCEPTION WHEN check_violation THEN NULL; END;
 IF EXISTS(SELECT 1 FROM public.financeiro_agregados_membros WHERE aluno_id IN(a,b)) OR (SELECT count(*) FROM public.financeiro_agregados_familiares)<>before_count
 THEN RAISE EXCEPTION 'FAIL: transaction did not rollback'; END IF;
END $$;
RESET ROLE;
