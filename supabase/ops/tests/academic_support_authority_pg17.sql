\set ON_ERROR_STOP on
-- Disposable PostgreSQL 17; synthetic authority only, not an HTTP login test.
CREATE ROLE anon NOLOGIN;
CREATE ROLE authenticated NOLOGIN;
CREATE ROLE service_role NOLOGIN;
CREATE SCHEMA auth;
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$SELECT nullif(current_setting('fixture.actor',true),'')::uuid$$;
CREATE FUNCTION public.klasse_auth_session_live() RETURNS boolean LANGUAGE sql STABLE AS $$SELECT current_setting('fixture.live',true)='yes'$$;
CREATE FUNCTION public.check_super_admin_role() RETURNS boolean LANGUAGE sql STABLE AS $$SELECT auth.uid()='00000000-0000-4000-8000-000000000001'::uuid$$;
CREATE TABLE public.escolas(id uuid PRIMARY KEY);
CREATE TABLE public.anos_letivos(id uuid PRIMARY KEY,escola_id uuid,ano int,ativo boolean,data_inicio date,data_fim date);
CREATE TABLE public.turmas(id uuid PRIMARY KEY,escola_id uuid,ano_letivo int,ano_letivo_id uuid,session_id uuid);
CREATE TABLE public.matriculas(id uuid PRIMARY KEY,escola_id uuid,turma_id uuid,ano_letivo int,session_id uuid,ativo boolean,status text);
CREATE TABLE public.historico_snapshot_locks(escola_id uuid,matricula_id uuid);
CREATE TABLE public.mensalidades(id uuid PRIMARY KEY,escola_id uuid,matricula_id uuid,ano_letivo text,ano_referencia integer,mes_referencia smallint,valor numeric);
CREATE TABLE public.fechamento_academico_jobs(escola_id uuid,estado text,created_at timestamptz);
CREATE TABLE public.pautas_lote_jobs(escola_id uuid,status text,created_at timestamptz);
CREATE TABLE public.audit_logs(escola_id uuid,actor_id uuid,action text,entity text,entity_id text,portal text,details jsonb);
CREATE FUNCTION public.fix_academic_session_ids(uuid) RETURNS jsonb LANGUAGE sql SECURITY DEFINER AS $$SELECT '{}'::jsonb$$;
CREATE FUNCTION public.remediate_cutover_gaps(uuid,text,boolean) RETURNS jsonb LANGUAGE sql SECURITY DEFINER AS $$SELECT '{}'::jsonb$$;
GRANT EXECUTE ON FUNCTION public.fix_academic_session_ids(uuid),public.remediate_cutover_gaps(uuid,text,boolean) TO authenticated,anon,service_role;
INSERT INTO public.escolas VALUES('10000000-0000-4000-8000-000000000001'),('10000000-0000-4000-8000-000000000002');
INSERT INTO public.anos_letivos VALUES
('20000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000001',2026,true,'2026-09-01','2027-08-31'),
('20000000-0000-4000-8000-000000000002','10000000-0000-4000-8000-000000000002',2026,true,'2026-09-01','2027-08-31'),
('20000000-0000-4000-8000-000000000003','10000000-0000-4000-8000-000000000001',2025,false,'2025-09-01','2026-08-31');
INSERT INTO public.turmas VALUES
('30000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000001',2026,'20000000-0000-4000-8000-000000000001',NULL),
('30000000-0000-4000-8000-000000000002','10000000-0000-4000-8000-000000000001',2026,'20000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000001'),
('30000000-0000-4000-8000-000000000003','10000000-0000-4000-8000-000000000002',2026,'20000000-0000-4000-8000-000000000002',NULL),
('30000000-0000-4000-8000-000000000004','10000000-0000-4000-8000-000000000001',2025,'20000000-0000-4000-8000-000000000003',NULL),
('30000000-0000-4000-8000-000000000005','10000000-0000-4000-8000-000000000001',2026,'20000000-0000-4000-8000-000000000002',NULL);
INSERT INTO public.matriculas VALUES
('40000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000001','30000000-0000-4000-8000-000000000002',2026,NULL,true,'ativo'),
('40000000-0000-4000-8000-000000000002','10000000-0000-4000-8000-000000000001','30000000-0000-4000-8000-000000000002',2026,NULL,true,'ativo'),
('40000000-0000-4000-8000-000000000003','10000000-0000-4000-8000-000000000001','30000000-0000-4000-8000-000000000003',2026,NULL,true,'ativo'),
('40000000-0000-4000-8000-000000000004','10000000-0000-4000-8000-000000000001','30000000-0000-4000-8000-000000000002',2026,NULL,false,'concluido');
INSERT INTO public.historico_snapshot_locks VALUES('10000000-0000-4000-8000-000000000001','40000000-0000-4000-8000-000000000002');
INSERT INTO public.mensalidades VALUES('50000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000001',NULL,'2026',2026,1,10000);
\ir ../candidates/academic_support_authority.sql
\ir ../candidates/academic_support_http_conflict.sql
DO $$
BEGIN
 IF EXISTS(SELECT 1 FROM unnest(ARRAY['anon','authenticated','service_role']) r WHERE has_function_privilege(r,'public.fix_academic_session_ids(uuid)','EXECUTE') OR has_function_privilege(r,'public.remediate_cutover_gaps(uuid,text,boolean)','EXECUTE')) THEN RAISE EXCEPTION 'legacy grants remain'; END IF;
 IF has_function_privilege('anon','public.klasse_admin_academic_integrity_v1(uuid,uuid,boolean,text,integer,integer)','EXECUTE') OR has_function_privilege('service_role','public.klasse_admin_academic_integrity_v1(uuid,uuid,boolean,text,integer,integer)','EXECUTE') THEN RAISE EXCEPTION 'unexpected grants'; END IF;
END $$;
SET ROLE authenticated;
SELECT set_config('fixture.actor','00000000-0000-4000-8000-000000000002',false),set_config('fixture.live','yes',false);
DO $$ BEGIN
 BEGIN PERFORM public.klasse_admin_academic_integrity_v1('10000000-0000-4000-8000-000000000001'); RAISE EXCEPTION 'school allowed'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
SELECT set_config('fixture.actor','00000000-0000-4000-8000-000000000001',false),set_config('fixture.live','no',false);
DO $$ BEGIN
 BEGIN PERFORM public.klasse_admin_academic_integrity_v1('10000000-0000-4000-8000-000000000001'); RAISE EXCEPTION 'stale session allowed'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
SELECT set_config('fixture.live','yes',false);
DO $$
DECLARE r jsonb; s uuid:='10000000-0000-4000-8000-000000000001'; y uuid:='20000000-0000-4000-8000-000000000001';
BEGIN
 r:=public.klasse_admin_academic_integrity_v1(s);
 IF r->>'eligible_turmas'<>'1' OR r->>'eligible_matriculas'<>'1' OR r->>'financial_orphans'<>'1' THEN RAISE EXCEPTION 'bad preview %',r; END IF;
 BEGIN PERFORM public.klasse_admin_academic_integrity_v1(s,'20000000-0000-4000-8000-000000000002',true,'Confirmacao de suporte',1,1); RAISE EXCEPTION 'foreign year allowed'; EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
 BEGIN PERFORM public.klasse_admin_academic_integrity_v1(s,y,true,'Confirmacao de suporte',2,1); RAISE EXCEPTION 'stale preview allowed'; EXCEPTION WHEN SQLSTATE 'PT409' THEN NULL; END;
 r:=public.klasse_admin_academic_integrity_v1(s,y,true,'Confirmacao de suporte',1,1);
 IF r->>'fixed_turmas'<>'1' OR r->>'fixed_matriculas'<>'1' THEN RAISE EXCEPTION 'bad repair %',r; END IF;
END $$;
RESET ROLE;
DO $$ BEGIN
 IF (SELECT count(*) FROM public.turmas WHERE session_id IS NULL)<>3 THEN RAISE EXCEPTION 'foreign or historical class changed'; END IF;
 IF (SELECT count(*) FROM public.matriculas WHERE session_id IS NULL)<>3 THEN RAISE EXCEPTION 'locked, foreign, or final enrolment changed'; END IF;
 IF (SELECT count(*) FROM public.mensalidades WHERE valor=10000 AND matricula_id IS NULL)<>1 THEN RAISE EXCEPTION 'financial title modified'; END IF;
 IF (SELECT count(*) FROM public.audit_logs WHERE actor_id='00000000-0000-4000-8000-000000000001' AND portal='super_admin')<>1 THEN RAISE EXCEPTION 'audit missing'; END IF;
END $$;
SELECT 'PASS: scoped maintenance, stale session, legacy ACL, preview conflict, finance/history protection and audit' AS result;
