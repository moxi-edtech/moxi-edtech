-- Disposable PostgreSQL 17 only. Reuse actual Balcão definitions and schema fixture.
\set ON_ERROR_STOP on
\ir balcao_academic_resolution/audit_fixture.sql
\ir ../../migrations/20271105002000_balcao_secretaria_actions_audit.sql
\ir ../../migrations/20271105003000_balcao_guided_resolution_attendance.sql
-- Metadata tables not used by the existing reduced Balcao test.
CREATE TABLE public.profiles(id uuid);
CREATE TABLE public.cursos(id uuid);
CREATE TABLE public.classes(id uuid);
CREATE TABLE public.curso_curriculos(id uuid);
CREATE TABLE public.configuracoes_escola(id uuid);
CREATE TABLE public.modelos_avaliacao(id uuid);
CREATE TABLE public.notas(id uuid,valor numeric);
CREATE TABLE internal.matricula_curricular_opcoes(id uuid);
CREATE TABLE internal.boletim_refresh_state(singleton boolean PRIMARY KEY,dirty_version bigint,refreshed_version bigint);
INSERT INTO internal.boletim_refresh_state VALUES(true,1,1);
CREATE FUNCTION internal.matricula_curricular_enabled_v1() RETURNS boolean LANGUAGE sql IMMUTABLE AS $$ SELECT true $$;
-- Simulated authenticated identity; actual live-auth helper tested separately.
CREATE FUNCTION internal.student_private_access_v1(p_school uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$ SELECT EXISTS(SELECT 1 FROM public.escola_users eu WHERE eu.escola_id=p_school AND eu.user_id=auth.uid() AND eu.papel IN('admin','admin_escola','diretor','secretaria')) $$;
ALTER TABLE storage.objects ENABLE ROW LEVEL SECURITY;
GRANT USAGE ON SCHEMA storage TO authenticated;
GRANT ALL ON storage.objects TO authenticated;
CREATE POLICY fixture_storage_all ON storage.objects FOR ALL TO authenticated USING(true) WITH CHECK(true);
GRANT ALL ON public.pautas_oficiais TO authenticated,service_role;
\ir ../../migration_candidates/pauta_publication_source_fence_v1.sql
INSERT INTO auth.users VALUES('10000000-0000-4000-8000-000000000001'),('10000000-0000-4000-8000-000000000002');
INSERT INTO public.escolas VALUES('20000000-0000-4000-8000-000000000001'),('20000000-0000-4000-8000-000000000002');
INSERT INTO public.escola_users VALUES('20000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000001','diretor'),('20000000-0000-4000-8000-000000000002','10000000-0000-4000-8000-000000000002','diretor');
INSERT INTO public.anos_letivos VALUES('30000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000001',2026,true,'2026-01-01','2026-12-31');
INSERT INTO public.turmas VALUES('40000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000001',2026,'{"nivel_ensino":"secundario","escala":"quantitativa_secundario","classe_num":10}');
INSERT INTO public.alunos VALUES('50000000-0000-4000-8000-000000000001');
INSERT INTO public.matriculas VALUES('60000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000001','50000000-0000-4000-8000-000000000001','40000000-0000-4000-8000-000000000001','30000000-0000-4000-8000-000000000001','ativo',true,2026);
INSERT INTO public.periodos_letivos VALUES('90000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000001','30000000-0000-4000-8000-000000000001','TRIMESTRE',1,'2026-01-01','2026-04-01');
CREATE TABLE internal.fixture_claims(key uuid PRIMARY KEY,claim jsonb);
GRANT SELECT,INSERT ON internal.fixture_claims TO authenticated;
SELECT set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000001',false);
SET ROLE authenticated;
INSERT INTO internal.fixture_claims
 SELECT 'a0000000-0000-4000-8000-000000000001',public.balcao_resolver_academico('20000000-0000-4000-8000-000000000001','60000000-0000-4000-8000-000000000001','preparar_publicacao','{"motivo":"Emissão oficial da pauta da turma","periodo_id":"90000000-0000-4000-8000-000000000001","tipo":"trimestral","reuse_existing":true}','a0000000-0000-4000-8000-000000000001');
RESET ROLE;
-- A committed mutation after the reservation makes the artifact obsolete.
INSERT INTO public.notas VALUES(gen_random_uuid(),15);
SET ROLE authenticated;
DO $$ BEGIN
 BEGIN INSERT INTO storage.objects SELECT 'pautas_oficiais_fechadas',claim->>'pdf_path','{"size":1200,"mimetype":"application/pdf"}' FROM internal.fixture_claims;
 RAISE EXCEPTION 'CLIENT_PDF_INJECTION_ALLOWED'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
RESET ROLE;
-- Represents server-only upload; metadata stub, not Storage HTTP.
INSERT INTO storage.objects SELECT 'pautas_oficiais_fechadas',claim->>'pdf_path','{"size":1200,"mimetype":"application/pdf"}' FROM internal.fixture_claims;
SET ROLE authenticated;
DO $$DECLARE c jsonb; BEGIN
 SELECT claim INTO c FROM internal.fixture_claims LIMIT 1;
 IF c->>'source_version' IS NULL THEN RAISE EXCEPTION 'SOURCE_VERSION_MISSING'; END IF;
 BEGIN
  PERFORM public.balcao_concluir_publicacao('20000000-0000-4000-8000-000000000001','60000000-0000-4000-8000-000000000001','a0000000-0000-4000-8000-000000000001',(c->>'token')::uuid,true);
  RAISE EXCEPTION 'STALE_PUBLISHED';
 EXCEPTION WHEN serialization_failure THEN NULL; END;
 PERFORM public.balcao_concluir_publicacao('20000000-0000-4000-8000-000000000001','60000000-0000-4000-8000-000000000001','a0000000-0000-4000-8000-000000000001',(c->>'token')::uuid,false);
END $$;
INSERT INTO internal.fixture_claims
 SELECT 'a0000000-0000-4000-8000-000000000002',public.balcao_resolver_academico('20000000-0000-4000-8000-000000000001','60000000-0000-4000-8000-000000000001','preparar_publicacao','{"motivo":"Emissão oficial da pauta da turma","periodo_id":"90000000-0000-4000-8000-000000000001","tipo":"trimestral","reuse_existing":true}','a0000000-0000-4000-8000-000000000002');
RESET ROLE;
INSERT INTO storage.objects SELECT 'pautas_oficiais_fechadas',claim->>'pdf_path','{"size":1200,"mimetype":"application/pdf"}' FROM internal.fixture_claims WHERE key='a0000000-0000-4000-8000-000000000002';
SET ROLE authenticated;
DO $$DECLARE c jsonb; r jsonb; n int; BEGIN
 SELECT claim INTO c FROM internal.fixture_claims WHERE key='a0000000-0000-4000-8000-000000000002';
 r:=public.balcao_concluir_publicacao('20000000-0000-4000-8000-000000000001','60000000-0000-4000-8000-000000000001','a0000000-0000-4000-8000-000000000002',(c->>'token')::uuid,true);
 IF r->>'status'<>'SUCCESS' THEN RAISE EXCEPTION 'SUCCESS_MISSING'; END IF;
 r:=public.balcao_resolver_academico('20000000-0000-4000-8000-000000000001','60000000-0000-4000-8000-000000000001','preparar_publicacao','{"motivo":"Emissão oficial da pauta da turma","periodo_id":"90000000-0000-4000-8000-000000000001","tipo":"trimestral","reuse_existing":true}','a0000000-0000-4000-8000-000000000003');
 IF r->>'status'<>'SUCCESS' OR r->>'pdf_path' IS DISTINCT FROM c->>'pdf_path' THEN RAISE EXCEPTION 'REISSUED_PDF'; END IF;
 UPDATE storage.objects SET metadata='{}' WHERE name=c->>'pdf_path';
 GET DIAGNOSTICS n=ROW_COUNT; IF n<>0 THEN RAISE EXCEPTION 'OFFICIAL_PDF_OVERWRITTEN'; END IF;
 DELETE FROM storage.objects WHERE name=c->>'pdf_path';
 GET DIAGNOSTICS n=ROW_COUNT; IF n<>0 THEN RAISE EXCEPTION 'OFFICIAL_PDF_DELETED'; END IF;
 BEGIN UPDATE public.pautas_oficiais SET status='FAILED'; RAISE EXCEPTION 'DIRECT_WRITER_ALLOWED'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
SELECT set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000002',false);
DO $$BEGIN
 BEGIN PERFORM public.balcao_resolver_academico('20000000-0000-4000-8000-000000000001','60000000-0000-4000-8000-000000000001','preparar_publicacao','{"motivo":"Emissão oficial da pauta da turma","periodo_id":"90000000-0000-4000-8000-000000000001","tipo":"trimestral"}',gen_random_uuid()); RAISE EXCEPTION 'FOREIGN_SCHOOL'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
RESET ROLE;
SELECT 'PAUTA_PUBLICATION_SOURCE_FENCE_FIXTURE_PASSED';
