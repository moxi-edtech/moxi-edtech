\set ON_ERROR_STOP on
-- Disposable fixture. No Storage API or file bytes are simulated as verified.
CREATE SCHEMA auth;
CREATE SCHEMA storage;
CREATE SCHEMA internal;
CREATE ROLE anon NOLOGIN;
CREATE ROLE authenticated NOLOGIN;
CREATE ROLE service_role NOLOGIN BYPASSRLS;
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('fixture.actor',true),'')::uuid $$;
CREATE FUNCTION public.current_tenant_escola_id() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('fixture.school',true),'')::uuid $$;
CREATE TABLE public.escola_users(escola_id uuid,user_id uuid,papel text);
CREATE FUNCTION public.raa_has_exact_school_role(p_escola_id uuid,p_roles text[]) RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT EXISTS(SELECT 1 FROM public.escola_users eu WHERE eu.escola_id=p_escola_id AND eu.user_id=auth.uid() AND eu.papel=ANY(p_roles)) $$;
CREATE TABLE public.alunos(id uuid PRIMARY KEY,escola_id uuid);
CREATE TABLE public.anos_letivos(id uuid PRIMARY KEY,escola_id uuid,ano integer,ativo boolean);
CREATE TABLE public.classes(id uuid PRIMARY KEY,escola_id uuid,curso_id uuid);
CREATE TABLE public.disciplinas_catalogo(id uuid PRIMARY KEY,escola_id uuid);
CREATE TABLE public.historico_transitado_anos(id uuid PRIMARY KEY,escola_id uuid,aluno_id uuid,classe_id uuid,curso_id uuid,ano_letivo_id uuid,ano_letivo integer);
CREATE TABLE storage.buckets(id text PRIMARY KEY, allowed_mime_types text[]);
INSERT INTO storage.buckets VALUES ('archive-retention',ARRAY['application/pdf','application/zip','image/png','image/jpeg']);
CREATE TABLE storage.objects(id uuid PRIMARY KEY,bucket_id text,name text,version text,metadata jsonb,is_delete_marker boolean DEFAULT false);
ALTER TABLE storage.objects ENABLE ROW LEVEL SECURITY;
GRANT USAGE ON SCHEMA storage TO anon,authenticated,service_role;
GRANT SELECT,INSERT,UPDATE,DELETE ON storage.objects TO anon,authenticated,service_role;
CREATE POLICY deliberately_broad ON storage.objects FOR ALL TO anon,authenticated USING(true) WITH CHECK(true);
\ir ../../migration_candidates/raa_documentary_evidence_boundary_v1.sql
INSERT INTO public.escola_users VALUES ('00000000-0000-4000-8000-000000000010','00000000-0000-4000-8000-000000000011','diretor'),('00000000-0000-4000-8000-000000000010','00000000-0000-4000-8000-000000000012','admin_financeiro');
INSERT INTO public.alunos VALUES ('00000000-0000-4000-8000-000000000020','00000000-0000-4000-8000-000000000010');
INSERT INTO public.anos_letivos VALUES ('00000000-0000-4000-8000-000000000030','00000000-0000-4000-8000-000000000010',2025,false),('00000000-0000-4000-8000-000000000031','00000000-0000-4000-8000-000000000010',2026,true);
INSERT INTO public.classes VALUES ('00000000-0000-4000-8000-000000000040','00000000-0000-4000-8000-000000000010',NULL);
INSERT INTO public.disciplinas_catalogo VALUES ('00000000-0000-4000-8000-000000000050','00000000-0000-4000-8000-000000000010'),('00000000-0000-4000-8000-000000000051','00000000-0000-4000-8000-000000000099');
INSERT INTO public.historico_transitado_anos VALUES ('00000000-0000-4000-8000-000000000060','00000000-0000-4000-8000-000000000010','00000000-0000-4000-8000-000000000020','00000000-0000-4000-8000-000000000040',NULL,'00000000-0000-4000-8000-000000000030',2025);
INSERT INTO storage.objects VALUES ('00000000-0000-4000-8000-000000000070','archive-retention','00000000-0000-4000-8000-000000000010/raa-evidence/v1/00000000-0000-4000-8000-000000000020/00000000-0000-4000-8000-000000000060/00000000-0000-4000-8000-000000000050/'||repeat('a',64),'v1','{"mimetype":"application/pdf"}',false),('00000000-0000-4000-8000-000000000071','archive-retention','00000000-0000-4000-8000-000000000010/legacy/document.pdf','v1','{"mimetype":"application/pdf"}',false);
SELECT set_config('fixture.actor','00000000-0000-4000-8000-000000000011',false),set_config('fixture.school','00000000-0000-4000-8000-000000000010',false);
DO $$ DECLARE x jsonb; e uuid:='00000000-0000-4000-8000-000000000010'; a uuid:='00000000-0000-4000-8000-000000000020'; h uuid:='00000000-0000-4000-8000-000000000060'; d uuid:='00000000-0000-4000-8000-000000000050'; o uuid:='00000000-0000-4000-8000-000000000070';
BEGIN
 x:=internal.raa_documentary_evidence_snapshot_v1(e,a,h,d,o,'v1',repeat('a',64));
 IF x->>'ano_letivo'<>'2025' OR x->>'archive_object_id'<>o::text OR x ? 'nota' THEN RAISE EXCEPTION 'invalid canonical snapshot %',x; END IF;
 BEGIN PERFORM internal.raa_documentary_evidence_snapshot_v1(e,a,h,d,o,'v2',repeat('a',64)); RAISE EXCEPTION 'stale object version accepted'; EXCEPTION WHEN check_violation THEN NULL; END;
 BEGIN PERFORM internal.raa_documentary_evidence_snapshot_v1(e,a,h,d,o,'v1',repeat('b',64)); RAISE EXCEPTION 'wrong hash label accepted'; EXCEPTION WHEN check_violation THEN NULL; END;
 BEGIN PERFORM internal.raa_documentary_evidence_snapshot_v1(e,a,h,'00000000-0000-4000-8000-000000000051',o,'v1',repeat('a',64)); RAISE EXCEPTION 'foreign discipline accepted'; EXCEPTION WHEN check_violation THEN NULL; END;
 BEGIN PERFORM internal.raa_documentary_evidence_snapshot_v1(e,'00000000-0000-4000-8000-000000000021',h,d,o,'v1',repeat('a',64)); RAISE EXCEPTION 'foreign student accepted'; EXCEPTION WHEN check_violation THEN NULL; END;
 PERFORM set_config('fixture.actor','00000000-0000-4000-8000-000000000012',false);
 BEGIN PERFORM internal.raa_documentary_evidence_snapshot_v1(e,a,h,d,o,'v1',repeat('a',64)); RAISE EXCEPTION 'finance role accepted'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 PERFORM set_config('fixture.actor','00000000-0000-4000-8000-000000000011',false);
 PERFORM set_config('fixture.school','00000000-0000-4000-8000-000000000099',false);
 BEGIN PERFORM internal.raa_documentary_evidence_snapshot_v1(e,a,h,d,o,'v1',repeat('a',64)); RAISE EXCEPTION 'foreign tenant accepted'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
SET ROLE authenticated;
DO $$ BEGIN
 IF (SELECT count(*) FROM storage.objects)<>1 THEN RAISE EXCEPTION 'archive read boundary failed'; END IF;
 DELETE FROM storage.objects WHERE id='00000000-0000-4000-8000-000000000070';
 IF FOUND THEN RAISE EXCEPTION 'protected object deleted'; END IF;
 UPDATE storage.objects SET name='legacy/escaped' WHERE id='00000000-0000-4000-8000-000000000070';
 IF FOUND THEN RAISE EXCEPTION 'protected object changed'; END IF;
 BEGIN
 INSERT INTO storage.objects VALUES ('00000000-0000-4000-8000-000000000072','archive-retention','school/raa-evidence/v1/forged','v1','{}',false);
 RAISE EXCEPTION 'protected object created'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
RESET ROLE;
SET ROLE anon;
DO $$ BEGIN IF (SELECT count(*) FROM storage.objects)<>1 THEN RAISE EXCEPTION 'anon archive read boundary failed'; END IF; END $$;
RESET ROLE;
DO $$ BEGIN
 IF has_function_privilege('authenticated','internal.raa_documentary_evidence_snapshot_v1(uuid,uuid,uuid,uuid,uuid,text,text)','EXECUTE') OR has_function_privilege('service_role','internal.raa_documentary_evidence_snapshot_v1(uuid,uuid,uuid,uuid,uuid,text,text)','EXECUTE') THEN RAISE EXCEPTION 'private precondition exposed'; END IF;
END $$;
SELECT 'RAA_DOCUMENTARY_EVIDENCE_BOUNDARY_FIXTURE_PASSED' AS marker;
