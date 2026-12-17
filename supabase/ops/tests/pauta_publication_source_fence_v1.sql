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
CREATE TABLE internal.boletim_refresh_state(singleton boolean PRIMARY KEY,dirty_version bigint,refreshed_version bigint);
INSERT INTO internal.boletim_refresh_state VALUES(true,1,1);
-- Real curricular offer projection and eligibility on reduced academic data.
ALTER TABLE public.curso_matriz ADD COLUMN disciplina_id uuid, ADD COLUMN obrigatoria boolean;
ALTER TABLE public.turmas ADD COLUMN session_id uuid;
ALTER TABLE public.profiles ADD COLUMN user_id uuid, ADD COLUMN deleted_at timestamptz;
ALTER TABLE auth.users ADD COLUMN banned_until timestamptz;
CREATE SCHEMA klasse_private;
GRANT USAGE ON SCHEMA klasse_private TO authenticated;
CREATE FUNCTION internal.mark_boletim_dirty() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$ BEGIN UPDATE internal.boletim_refresh_state SET dirty_version=dirty_version+1 WHERE singleton; RETURN NULL; END $$;
CREATE FUNCTION internal.klasse_grade_portal_owner(uuid,uuid) RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT false $$;
CREATE FUNCTION internal.klasse_grade_teacher(uuid,uuid) RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT false $$;
\ir ../../migration_candidates/matricula_curricular_selection_v1.sql
CREATE OR REPLACE FUNCTION internal.matricula_curricular_enabled_v1() RETURNS boolean LANGUAGE sql IMMUTABLE SET search_path='' AS $$ SELECT false $$;
-- Simulated authenticated identity; actual live-auth helper tested separately.
CREATE FUNCTION internal.student_private_access_v1(p_school uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$ SELECT EXISTS(SELECT 1 FROM public.escola_users eu WHERE eu.escola_id=p_school AND eu.user_id=auth.uid() AND eu.papel IN('admin','admin_escola','diretor','secretaria')) $$;
ALTER TABLE storage.objects ENABLE ROW LEVEL SECURITY;
GRANT USAGE ON SCHEMA storage TO authenticated;
GRANT ALL ON storage.objects TO authenticated;
CREATE POLICY fixture_storage_all ON storage.objects FOR ALL TO authenticated USING(true) WITH CHECK(true);
GRANT ALL ON public.pautas_oficiais TO authenticated,service_role;
\ir ../../migration_candidates/pauta_publication_source_fence_v1.sql
CREATE TABLE public.pautas_lote_jobs(id uuid PRIMARY KEY,escola_id uuid,tipo text,periodo_letivo_id uuid,status text,cancel_requested_at timestamptz);
CREATE TABLE public.pautas_lote_itens(id uuid PRIMARY KEY,job_id uuid,turma_id uuid,status text,UNIQUE(job_id,turma_id));
\ir ../../migration_candidates/pauta_lote_job_authority_v1.sql
DO $compat$
BEGIN
 IF NOT has_table_privilege('authenticated','public.pautas_oficiais','INSERT') OR NOT has_table_privilege('service_role','public.pautas_oficiais','INSERT') THEN RAISE EXCEPTION 'LEGACY_WRITER_BLOCKED'; END IF;
 IF NOT internal.pauta_artifact_mutable_v1('legacy/path.pdf') THEN RAISE EXCEPTION 'LEGACY_STORAGE_BLOCKED'; END IF;
 BEGIN PERFORM public.pauta_lote_publicacao_v1(NULL,NULL,NULL,NULL,'anual',NULL,'reserve');
 RAISE EXCEPTION 'GATE_BYPASS'; EXCEPTION WHEN object_not_in_prerequisite_state THEN IF SQLERRM<>'DOCUMENT_BATCH_CUTOVER_REQUIRED' THEN RAISE; END IF; END;
END $compat$;
\ir ../../migration_candidates/pauta_publication_cutover_v1.sql
CREATE OR REPLACE FUNCTION internal.matricula_curricular_enabled_v1() RETURNS boolean LANGUAGE sql IMMUTABLE SET search_path='' AS $$ SELECT true $$;
SELECT 'PAUTA_GATE_OFF_COMPATIBILITY_PASSED';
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

-- Job-native path: real candidate and canonical eligibility, synthetic rows.
-- Storage object INSERT represents metadata only, not a Storage HTTP request.
-- Job tables and authority were installed with the gate closed above.
UPDATE public.turmas SET session_id='30000000-0000-4000-8000-000000000001' WHERE id='40000000-0000-4000-8000-000000000001';
INSERT INTO public.profiles(id,user_id) VALUES(gen_random_uuid(),'10000000-0000-4000-8000-000000000001');
INSERT INTO public.periodos_letivos VALUES('90000000-0000-4000-8000-000000000003','20000000-0000-4000-8000-000000000001','30000000-0000-4000-8000-000000000001','TRIMESTRE',3,'2026-09-01','2026-12-01');
INSERT INTO public.disciplinas_catalogo(id,nome,escola_id) VALUES
 ('71000000-0000-4000-8000-000000000001','Matemática','20000000-0000-4000-8000-000000000001'),
 ('71000000-0000-4000-8000-000000000002','Francês','20000000-0000-4000-8000-000000000001');
INSERT INTO public.curso_matriz(id,escola_id,disciplina_id,obrigatoria) VALUES
 ('72000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000001','71000000-0000-4000-8000-000000000001',true),
 ('72000000-0000-4000-8000-000000000002','20000000-0000-4000-8000-000000000001','71000000-0000-4000-8000-000000000002',false);
INSERT INTO public.turma_disciplinas(id,escola_id,turma_id,curso_matriz_id,avaliacao_disciplina_id) VALUES
 ('73000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000001','40000000-0000-4000-8000-000000000001','72000000-0000-4000-8000-000000000001','71000000-0000-4000-8000-000000000001'),
 ('73000000-0000-4000-8000-000000000002','20000000-0000-4000-8000-000000000001','40000000-0000-4000-8000-000000000001','72000000-0000-4000-8000-000000000002','71000000-0000-4000-8000-000000000002');
INSERT INTO internal.matricula_curricular_opcoes(matricula_id,turma_disciplina_id,escola_id,turma_id,session_id,curso_matriz_id,revision,selected) VALUES
 ('60000000-0000-4000-8000-000000000001','73000000-0000-4000-8000-000000000002','20000000-0000-4000-8000-000000000001','40000000-0000-4000-8000-000000000001','30000000-0000-4000-8000-000000000001','72000000-0000-4000-8000-000000000002',gen_random_uuid(),false);
UPDATE internal.boletim_refresh_state SET refreshed_version=dirty_version WHERE singleton;
INSERT INTO public.pautas_lote_jobs VALUES('b0000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000001','anual','90000000-0000-4000-8000-000000000003','PROCESSING',NULL);
INSERT INTO public.pautas_lote_itens VALUES('b1000000-0000-4000-8000-000000000001','b0000000-0000-4000-8000-000000000001','40000000-0000-4000-8000-000000000001','PROCESSING');
CREATE TABLE internal.fixture_batch_claims(seq int PRIMARY KEY,claim jsonb);
GRANT USAGE ON SCHEMA internal TO service_role;
GRANT SELECT,INSERT ON internal.fixture_batch_claims TO service_role;
-- No simulated operator claims for the job.
SELECT set_config('request.jwt.claim.sub','',false);
DO $$ BEGIN
 IF has_function_privilege('authenticated','public.pauta_lote_publicacao_v1(uuid,uuid,uuid,uuid,text,uuid,text,uuid)','EXECUTE') OR has_function_privilege('anon','public.pauta_lote_curricular_v1(uuid,uuid,uuid,uuid,text,uuid,uuid[])','EXECUTE') THEN RAISE EXCEPTION 'JOB_AUTHORITY_LEAK'; END IF;
END $$;
SET ROLE service_role;
DO $job_scope$
DECLARE s jsonb; student uuid:='60000000-0000-4000-8000-000000000001';
BEGIN
 IF auth.uid() IS NOT NULL THEN RAISE EXCEPTION 'IMPERSONATION'; END IF;
 s:=public.pauta_lote_curricular_v1('b0000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000001','40000000-0000-4000-8000-000000000001','90000000-0000-4000-8000-000000000003','anual','10000000-0000-4000-8000-000000000001',ARRAY[student]);
 IF (SELECT count(*) FROM jsonb_array_elements(s->student::text->'items') x WHERE (x->>'selected')::boolean)<>1 OR NOT EXISTS(SELECT 1 FROM jsonb_array_elements(s->student::text->'items') x WHERE x->>'nome'='Francês' AND NOT (x->>'selected')::boolean) THEN RAISE EXCEPTION 'JOB_CURRICULAR_PARITY'; END IF;
 BEGIN PERFORM public.pauta_lote_curricular_v1('b0000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000001','40000000-0000-4000-8000-000000000001','90000000-0000-4000-8000-000000000003','anual','10000000-0000-4000-8000-000000000001',ARRAY[gen_random_uuid()]); RAISE EXCEPTION 'FOREIGN_ROSTER'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN PERFORM public.pauta_lote_publicacao_v1('b0000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000001','40000000-0000-4000-8000-000000000001','90000000-0000-4000-8000-000000000003','anual','10000000-0000-4000-8000-000000000002','reserve'); RAISE EXCEPTION 'FOREIGN_ACTOR'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN PERFORM public.pauta_lote_publicacao_v1('b0000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000002','40000000-0000-4000-8000-000000000001','90000000-0000-4000-8000-000000000003','anual','10000000-0000-4000-8000-000000000001','reserve'); RAISE EXCEPTION 'FOREIGN_TENANT'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $job_scope$;
INSERT INTO internal.fixture_batch_claims VALUES(1,public.pauta_lote_publicacao_v1('b0000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000001','40000000-0000-4000-8000-000000000001','90000000-0000-4000-8000-000000000003','anual','10000000-0000-4000-8000-000000000001','reserve'));
DO $duplicate_job$ BEGIN
 BEGIN PERFORM public.pauta_lote_publicacao_v1('b0000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000001','40000000-0000-4000-8000-000000000001','90000000-0000-4000-8000-000000000003','anual','10000000-0000-4000-8000-000000000001','reserve'); RAISE EXCEPTION 'DUPLICATE_JOB_RESERVATION';
 EXCEPTION WHEN lock_not_available THEN IF SQLERRM<>'DOCUMENT_BATCH_ITEM_IN_PROGRESS' THEN RAISE; END IF; END;
END $duplicate_job$;
RESET ROLE;
INSERT INTO storage.objects SELECT 'pautas_oficiais_fechadas',claim->>'pdf_path','{"size":1200,"mimetype":"application/pdf"}' FROM internal.fixture_batch_claims WHERE seq=1;
INSERT INTO public.notas VALUES(gen_random_uuid(),12);
SET ROLE service_role;
DO $job_stale$ DECLARE c jsonb; BEGIN
 SELECT claim INTO c FROM internal.fixture_batch_claims WHERE seq=1;
 BEGIN PERFORM public.pauta_lote_publicacao_v1('b0000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000001','40000000-0000-4000-8000-000000000001','90000000-0000-4000-8000-000000000003','anual','10000000-0000-4000-8000-000000000001','confirm',(c->>'token')::uuid); RAISE EXCEPTION 'STALE_JOB_CONFIRMED'; EXCEPTION WHEN serialization_failure THEN NULL; END;
 PERFORM public.pauta_lote_publicacao_v1('b0000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000001','40000000-0000-4000-8000-000000000001','90000000-0000-4000-8000-000000000003','anual','10000000-0000-4000-8000-000000000001','fail',(c->>'token')::uuid);
END $job_stale$;
INSERT INTO internal.fixture_batch_claims VALUES(2,public.pauta_lote_publicacao_v1('b0000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000001','40000000-0000-4000-8000-000000000001','90000000-0000-4000-8000-000000000003','anual','10000000-0000-4000-8000-000000000001','reserve'));
RESET ROLE;
INSERT INTO storage.objects SELECT 'pautas_oficiais_fechadas',claim->>'pdf_path','{"size":1200,"mimetype":"application/pdf"}' FROM internal.fixture_batch_claims WHERE seq=2;
SET ROLE service_role;
DO $job_complete$ DECLARE c jsonb; old jsonb; r jsonb; BEGIN
 SELECT claim INTO old FROM internal.fixture_batch_claims WHERE seq=1;
 SELECT claim INTO c FROM internal.fixture_batch_claims WHERE seq=2;
 IF c->>'token'=old->>'token' THEN RAISE EXCEPTION 'JOB_REUSED_TOKEN'; END IF;
 BEGIN PERFORM public.pauta_lote_publicacao_v1('b0000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000001','40000000-0000-4000-8000-000000000001','90000000-0000-4000-8000-000000000003','anual','10000000-0000-4000-8000-000000000001','confirm',(old->>'token')::uuid); RAISE EXCEPTION 'OLD_JOB_TOKEN'; EXCEPTION WHEN check_violation THEN NULL; END;
 r:=public.pauta_lote_publicacao_v1('b0000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000001','40000000-0000-4000-8000-000000000001','90000000-0000-4000-8000-000000000003','anual','10000000-0000-4000-8000-000000000001','confirm',(c->>'token')::uuid);
 IF r->>'status'<>'SUCCESS' THEN RAISE EXCEPTION 'JOB_CONFIRMATION'; END IF;
 r:=public.pauta_lote_publicacao_v1('b0000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000001','40000000-0000-4000-8000-000000000001','90000000-0000-4000-8000-000000000003','anual','10000000-0000-4000-8000-000000000001','reserve');
 IF r->>'status'<>'SUCCESS' OR r->>'pdf_path' IS DISTINCT FROM c->>'pdf_path' THEN RAISE EXCEPTION 'JOB_RETRY_REISSUED'; END IF;
END $job_complete$;
RESET ROLE;
SELECT 'PAUTA_JOB_AUTHORITY_FIXTURE_PASSED';
