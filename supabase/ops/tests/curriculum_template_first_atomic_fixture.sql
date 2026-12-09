\set ON_ERROR_STOP on
-- Disposable PostgreSQL only. Fixture models the effective schema; the
-- internal single-class publisher and downstream synchronization are test doubles.
\if :{?reuse_roles}
\else
CREATE ROLE authenticated NOLOGIN;
CREATE ROLE anon NOLOGIN;
\endif
\if :{?real_auth}
\else
CREATE SCHEMA auth;
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$
 SELECT (nullif(current_setting('request.jwt.claims',true),'')::jsonb->>'sub')::uuid
$$;
\endif
CREATE SCHEMA IF NOT EXISTS internal;
CREATE SCHEMA IF NOT EXISTS extensions;
CREATE FUNCTION public.safe_auth_uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT auth.uid() $$;
CREATE FUNCTION public.current_tenant_escola_id() RETURNS uuid LANGUAGE sql STABLE AS $$
 SELECT coalesce(nullif(current_setting('request.jwt.claims',true),'')::jsonb->>'escola_id',nullif(current_setting('request.jwt.claims',true),'')::jsonb#>>'{app_metadata,escola_id}')::uuid
$$;
CREATE TABLE public.escola_users(escola_id uuid,user_id uuid,papel text);
CREATE TABLE public.fixture_global_admin(user_id uuid);
CREATE FUNCTION public.check_super_admin_role() RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER AS $$
 SELECT EXISTS(SELECT 1 FROM public.fixture_global_admin WHERE user_id=auth.uid())
$$;
CREATE TABLE public.anos_letivos(id uuid PRIMARY KEY,escola_id uuid,ano integer,ativo boolean,created_at timestamptz DEFAULT now());
CREATE TABLE public.cursos(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),escola_id uuid,nome text,tipo text,codigo text,course_code text,curriculum_key text,status_aprovacao text,is_custom boolean,created_at timestamptz DEFAULT now(),updated_at timestamptz DEFAULT now(),UNIQUE(escola_id,codigo));
CREATE TABLE public.classes(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),escola_id uuid,curso_id uuid,nome text,ano_letivo_id uuid,numero integer,ordem integer,UNIQUE(escola_id,curso_id,nome));
CREATE TABLE public.curso_curriculos(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),escola_id uuid,curso_id uuid,classe_id uuid,ano_letivo_id uuid,version integer,status text,created_by uuid, UNIQUE(escola_id,curso_id,classe_id,ano_letivo_id,version));
CREATE UNIQUE INDEX one_published ON public.curso_curriculos(escola_id,curso_id,classe_id,ano_letivo_id) WHERE status='published';
CREATE TABLE public.curso_matriz(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),escola_id uuid,curso_id uuid,classe_id uuid,disciplina_id uuid,curso_curriculo_id uuid,preset_subject_id uuid,carga_horaria integer,carga_horaria_semanal integer,obrigatoria boolean,ordem integer,ativo boolean,classificacao text,periodos_ativos integer[],entra_no_horario boolean,avaliacao_mode text,avaliacao_modelo_id uuid,avaliacao_disciplina_id uuid,status_completude text,status_horario text,status_avaliacao text,conta_para_media_med boolean,modelo_excecao_id uuid, grupo_opcao_turma text, UNIQUE(escola_id,curso_id,classe_id,disciplina_id,curso_curriculo_id));
CREATE TABLE public.curriculum_presets(id text PRIMARY KEY,course_code text,name text,category text);
CREATE TABLE public.curriculum_preset_subjects(id uuid PRIMARY KEY,preset_id text,grade_level text,name text,weekly_hours numeric,conta_para_media_med boolean,is_active boolean);
CREATE TABLE public.school_subjects(escola_id uuid,preset_subject_id uuid,custom_name text,custom_weekly_hours numeric,conta_para_media_med boolean,is_active boolean);
CREATE TABLE public.disciplinas_catalogo(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),escola_id uuid,nome text);
CREATE TABLE public.turmas(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),escola_id uuid,curso_id uuid,classe_id uuid,ano_letivo_id uuid,ano_letivo integer);
CREATE TABLE public.turma_disciplinas(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),escola_id uuid,turma_id uuid);
CREATE TABLE public.onboarding_requests(id uuid PRIMARY KEY,escola_id uuid,status text,ano_letivo text,curriculum_preset text,financeiro jsonb);
CREATE FUNCTION public.lock_curriculo_install(p_escola_id uuid,p_preset_key text,p_ano_letivo_id uuid) RETURNS void LANGUAGE sql AS $$
 SELECT pg_advisory_xact_lock(hashtextextended(p_escola_id::text||':'||p_preset_key||':'||p_ano_letivo_id::text,0))
$$;
CREATE FUNCTION public.klasse_class_number_from_name_v1(p_nome text) RETURNS integer LANGUAGE sql IMMUTABLE AS $$ SELECT substring(p_nome from '^[0-9]+')::integer $$;
CREATE FUNCTION public.curriculo_backfill_matriz_from_preset(uuid,uuid) RETURNS integer LANGUAGE sql AS $$ SELECT 0 $$;
CREATE FUNCTION public.gerar_turmas_from_curriculo(uuid,uuid,integer,jsonb,text) RETURNS jsonb LANGUAGE sql AS $$ SELECT '{"ok":true}'::jsonb $$;
CREATE FUNCTION public.curriculo_sync_published_offerings(uuid,uuid,uuid,uuid) RETURNS jsonb LANGUAGE sql AS $$ SELECT '{"updated":0,"inserted":0,"archived_retained":0}'::jsonb $$;
CREATE FUNCTION public.curriculo_create_avaliacoes_for_turmas(uuid,uuid,uuid,uuid) RETURNS integer LANGUAGE sql AS $$ SELECT 0 $$;
CREATE FUNCTION internal.curriculo_publish_single(p_school uuid,p_course uuid,p_year uuid,p_version integer,p_rebuild boolean,p_class uuid)
RETURNS TABLE(ok boolean,message text,published_curriculo_id uuid,previous_published_curriculo_id uuid,pendencias jsonb,pendencias_count integer)
LANGUAGE plpgsql AS $$
DECLARE v_id uuid;
BEGIN
 IF current_setting('fixture.fail_class',true)=p_class::text THEN
  RETURN QUERY SELECT false,'fixture validation failure',NULL::uuid,NULL::uuid,'[]'::jsonb,1; RETURN;
 END IF;
 UPDATE public.curso_curriculos SET status='published' WHERE escola_id=p_school AND curso_id=p_course AND ano_letivo_id=p_year AND version=p_version AND classe_id=p_class AND status='draft' RETURNING id INTO v_id;
 IF v_id IS NULL THEN RETURN QUERY SELECT false,'draft missing',NULL::uuid,NULL::uuid,'[]'::jsonb,1; RETURN; END IF;
 RETURN QUERY SELECT true,'published',v_id,NULL::uuid,'[]'::jsonb,0;
END $$;
CREATE FUNCTION internal.curriculo_publish_legacy(uuid,uuid,uuid,integer,boolean)
RETURNS TABLE(ok boolean,message text,published_curriculo_id uuid,previous_published_curriculo_id uuid,pendencias jsonb,pendencias_count integer)
LANGUAGE sql AS $$ SELECT false,'legacy not supported in fixture',NULL::uuid,NULL::uuid,'[]'::jsonb,1 $$;

CREATE OR REPLACE FUNCTION public.user_has_role_in_school(p_escola_id uuid, p_roles text[])
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_uid uuid := public.safe_auth_uid();
BEGIN
  IF public.check_super_admin_role() THEN
    RETURN true;
  END IF;

  IF v_uid IS NULL THEN
    RETURN false;
  END IF;

  RETURN EXISTS (
    SELECT 1
    FROM public.escola_users eu
    WHERE eu.escola_id = p_escola_id
      AND eu.user_id = v_uid
      AND eu.papel = ANY (
        ARRAY(
          SELECT DISTINCT expanded.role_name
          FROM unnest(coalesce(p_roles, ARRAY[]::text[])) AS requested(role_name)
          CROSS JOIN LATERAL (
            VALUES
              (lower(trim(requested.role_name))),
              (CASE WHEN lower(trim(requested.role_name)) IN ('admin', 'staff_admin', 'admin_escola') THEN 'admin' END),
              (CASE WHEN lower(trim(requested.role_name)) IN ('admin', 'staff_admin', 'admin_escola') THEN 'staff_admin' END),
              (CASE WHEN lower(trim(requested.role_name)) IN ('admin', 'staff_admin', 'admin_escola') THEN 'admin_escola' END),
              (CASE WHEN lower(trim(requested.role_name)) IN ('admin', 'staff_admin', 'admin_escola') THEN 'admin_financeiro' END),
              (CASE WHEN lower(trim(requested.role_name)) = 'financeiro' THEN 'secretaria_financeiro' END),
              (CASE WHEN lower(trim(requested.role_name)) = 'financeiro' THEN 'admin_financeiro' END),
              (CASE WHEN lower(trim(requested.role_name)) = 'secretaria' THEN 'secretaria_financeiro' END),
              (CASE WHEN lower(trim(requested.role_name)) = 'secretaria' THEN 'admin_financeiro' END),
              (CASE WHEN lower(trim(requested.role_name)) = 'secretaria' THEN 'admin_secretaria' END),
              (CASE WHEN lower(trim(requested.role_name)) = 'secretaria' THEN 'admin_secretario' END)
          ) AS expanded(role_name)
          WHERE expanded.role_name IS NOT NULL
        )
      )
  );
END;
$function$;

CREATE OR REPLACE FUNCTION public.curriculo_publish_atomic_v2(p_escola_id uuid, p_curso_id uuid, p_ano_letivo_id uuid, p_version integer, p_rebuild_turmas boolean, p_classe_id uuid)
 RETURNS TABLE(ok boolean, message text, published_curriculo_id uuid, previous_published_curriculo_id uuid, pendencias jsonb, pendencias_count integer, sync_summary jsonb)
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'public', 'extensions'
AS $function$
DECLARE v_result record; v_class record; v_last uuid; v_failure record; v_count integer;
  v_school uuid:=public.current_tenant_escola_id();
  v_sync jsonb; v_updated integer:=0; v_inserted integer:=0; v_archived integer:=0; v_generated integer:=0;
BEGIN
  IF v_school IS NULL OR p_escola_id IS DISTINCT FROM v_school OR NOT coalesce(
    public.user_has_role_in_school(v_school,ARRAY['admin_escola','admin','admin_financeiro','admin_secretaria','diretor','super_admin','global_admin']),false)
  THEN RAISE EXCEPTION 'ACADEMIC_CONTEXT_FORBIDDEN' USING ERRCODE='42501'; END IF;
  IF NOT EXISTS(SELECT 1 FROM public.anos_letivos y WHERE y.id=p_ano_letivo_id AND y.escola_id=v_school AND y.ativo)
  THEN RAISE EXCEPTION 'CURRICULUM_YEAR_NOT_ACTIVE' USING ERRCODE='23514'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(v_school::text||':'||p_curso_id::text||':'||p_ano_letivo_id::text,0));
  -- Acquire the shared teacher lock before the validator can change status.
  -- Try-lock avoids waiting while holding the curriculum lock.
  IF NOT pg_try_advisory_xact_lock(hashtextextended('klasse:teacher-assign:'||v_school::text,0))
  THEN RAISE EXCEPTION 'ACADEMIC_CONTEXT_RETRY' USING ERRCODE='40001'; END IF;
  IF p_rebuild_turmas AND EXISTS(SELECT 1 FROM public.turmas t JOIN public.turma_disciplinas td ON td.turma_id=t.id AND td.escola_id=t.escola_id
    WHERE t.escola_id=v_school AND t.curso_id=p_curso_id AND t.ano_letivo_id=p_ano_letivo_id AND (p_classe_id IS NULL OR t.classe_id=p_classe_id))
  THEN RETURN QUERY SELECT false,'CURRICULUM_DESTRUCTIVE_REBUILD_FORBIDDEN',NULL::uuid,NULL::uuid,'[]'::jsonb,0,NULL::jsonb; RETURN; END IF;
  BEGIN
    IF p_classe_id IS NOT NULL THEN
      SELECT * INTO STRICT v_result FROM internal.curriculo_publish_single(v_school,p_curso_id,p_ano_letivo_id,p_version,false,p_classe_id);
      IF NOT coalesce(v_result.ok,false) THEN v_failure:=v_result; RAISE EXCEPTION USING ERRCODE='P0C01',MESSAGE='CURRICULUM_PUBLISH_REJECTED'; END IF;
      v_sync:=public.curriculo_sync_published_offerings(v_school,p_curso_id,p_ano_letivo_id,p_classe_id);
      v_updated:=v_updated+(v_sync->>'updated')::integer;
      v_inserted:=v_inserted+(v_sync->>'inserted')::integer;
      v_archived:=v_archived+(v_sync->>'archived_retained')::integer;
      v_generated:=v_generated+public.curriculo_create_avaliacoes_for_turmas(v_school,p_curso_id,p_ano_letivo_id,p_classe_id);
      RETURN QUERY SELECT v_result.ok,v_result.message,v_result.published_curriculo_id,v_result.previous_published_curriculo_id,v_result.pendencias,v_result.pendencias_count,jsonb_build_object('updated',v_updated,'inserted',v_inserted,'archived_retained',v_archived,'assessments_created',v_generated);
      RETURN;
    END IF;
    SELECT count(*)::integer INTO v_count FROM public.curso_curriculos cc WHERE cc.escola_id=v_school
      AND cc.curso_id=p_curso_id AND cc.ano_letivo_id=p_ano_letivo_id AND cc.version=p_version AND cc.classe_id IS NOT NULL;
    IF v_count=0 THEN
      SELECT * INTO STRICT v_result FROM internal.curriculo_publish_legacy(v_school,p_curso_id,p_ano_letivo_id,p_version,false);
      IF NOT coalesce(v_result.ok,false) THEN v_failure:=v_result; RAISE EXCEPTION USING ERRCODE='P0C01',MESSAGE='CURRICULUM_PUBLISH_REJECTED'; END IF;
      v_sync:=public.curriculo_sync_published_offerings(v_school,p_curso_id,p_ano_letivo_id,NULL);
      v_updated:=v_updated+(v_sync->>'updated')::integer;
      v_inserted:=v_inserted+(v_sync->>'inserted')::integer;
      v_archived:=v_archived+(v_sync->>'archived_retained')::integer;
      v_generated:=v_generated+public.curriculo_create_avaliacoes_for_turmas(v_school,p_curso_id,p_ano_letivo_id,NULL);
      RETURN QUERY SELECT v_result.ok,v_result.message,v_result.published_curriculo_id,v_result.previous_published_curriculo_id,v_result.pendencias,v_result.pendencias_count,jsonb_build_object('updated',v_updated,'inserted',v_inserted,'archived_retained',v_archived,'assessments_created',v_generated);
      RETURN;
    END IF;
    FOR v_class IN SELECT DISTINCT cc.classe_id FROM public.curso_curriculos cc WHERE cc.escola_id=v_school
      AND cc.curso_id=p_curso_id AND cc.ano_letivo_id=p_ano_letivo_id AND cc.version=p_version AND cc.classe_id IS NOT NULL ORDER BY cc.classe_id
    LOOP
      SELECT * INTO STRICT v_result FROM internal.curriculo_publish_single(v_school,p_curso_id,p_ano_letivo_id,p_version,false,v_class.classe_id);
      IF NOT coalesce(v_result.ok,false) THEN v_failure:=v_result; RAISE EXCEPTION USING ERRCODE='P0C01',MESSAGE='CURRICULUM_PUBLISH_REJECTED'; END IF;
      v_sync:=public.curriculo_sync_published_offerings(v_school,p_curso_id,p_ano_letivo_id,v_class.classe_id);
      v_updated:=v_updated+(v_sync->>'updated')::integer;
      v_inserted:=v_inserted+(v_sync->>'inserted')::integer;
      v_archived:=v_archived+(v_sync->>'archived_retained')::integer;
      v_generated:=v_generated+public.curriculo_create_avaliacoes_for_turmas(v_school,p_curso_id,p_ano_letivo_id,v_class.classe_id);
      v_last:=v_result.published_curriculo_id;
    END LOOP;
    RETURN QUERY SELECT true,'published successfully',v_last,NULL::uuid,'[]'::jsonb,0,jsonb_build_object('updated',v_updated,'inserted',v_inserted,'archived_retained',v_archived,'assessments_created',v_generated);
  EXCEPTION WHEN SQLSTATE 'P0C01' THEN
    -- Subtransaction rolls back all earlier class publications/materializations.
    RETURN QUERY SELECT false,v_failure.message,NULL::uuid,NULL::uuid,v_failure.pendencias,v_failure.pendencias_count,NULL::jsonb;
  END;
END $function$;

CREATE OR REPLACE FUNCTION public.curriculo_publish(p_escola_id uuid, p_curso_id uuid, p_ano_letivo_id uuid, p_version integer, p_rebuild_turmas boolean, p_classe_id uuid)
 RETURNS TABLE(ok boolean, message text, published_curriculo_id uuid, previous_published_curriculo_id uuid, pendencias jsonb, pendencias_count integer)
 LANGUAGE sql
 SET search_path TO ''
AS $function$
 SELECT r.ok,r.message,r.published_curriculo_id,r.previous_published_curriculo_id,r.pendencias,r.pendencias_count
 FROM public.curriculo_publish_atomic_v2(p_escola_id,p_curso_id,p_ano_letivo_id,p_version,p_rebuild_turmas,p_classe_id) r
$function$;

\if :{?real_auth}
GRANT USAGE ON SCHEMA internal,public TO authenticated;
\else
GRANT USAGE ON SCHEMA auth,internal,public TO authenticated;
\endif
GRANT SELECT ON public.anos_letivos,public.classes,public.cursos,public.curso_curriculos,public.curso_matriz,public.onboarding_requests TO authenticated;
GRANT UPDATE ON public.cursos,public.curso_curriculos,public.onboarding_requests TO authenticated;
GRANT INSERT ON public.curso_curriculos,public.curso_matriz TO authenticated;
ALTER TABLE public.curso_curriculos ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.curso_matriz ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_curriculo ON public.curso_curriculos TO authenticated USING(escola_id=public.current_tenant_escola_id()) WITH CHECK(escola_id=public.current_tenant_escola_id() AND public.user_has_role_in_school(escola_id,ARRAY['admin_escola','admin','admin_financeiro','admin_secretaria','diretor','super_admin','global_admin']));
CREATE POLICY tenant_matriz ON public.curso_matriz TO authenticated USING(escola_id=public.current_tenant_escola_id()) WITH CHECK(escola_id=public.current_tenant_escola_id() AND public.user_has_role_in_school(escola_id,ARRAY['admin_escola','admin','admin_financeiro','admin_secretaria','diretor','super_admin','global_admin']));
\ir ../../migration_candidates/curriculum_template_first_atomic.sql
-- Stable fixture UUIDs: school 1, foreign school 2; course 11; classes 21 and 22.
INSERT INTO public.anos_letivos(id,escola_id,ano,ativo) VALUES
('00000000-0000-4000-8000-000000000031','00000000-0000-4000-8000-000000000001',2026,true),
('00000000-0000-4000-8000-000000000032','00000000-0000-4000-8000-000000000002',2026,true);
INSERT INTO public.curriculum_presets VALUES('esg_puniv_cej','CEJ','Global CEJ','ESG_PUNIV');
INSERT INTO public.cursos(id,escola_id,nome,tipo,codigo,course_code,curriculum_key) VALUES('00000000-0000-4000-8000-000000000011','00000000-0000-4000-8000-000000000001','CEJ escolar','puniv','CEJ','CEJ','esg_puniv_cej');
INSERT INTO public.classes(id,escola_id,curso_id,nome) VALUES
('00000000-0000-4000-8000-000000000021','00000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000011','10ª Classe'),
('00000000-0000-4000-8000-000000000022','00000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000011','11ª Classe');
INSERT INTO public.curso_curriculos(id,escola_id,curso_id,classe_id,ano_letivo_id,version,status)
SELECT ('00000000-0000-4000-8000-0000000000'||case when nome='10ª Classe' then '41' else '42' end)::uuid,escola_id,curso_id,id,'00000000-0000-4000-8000-000000000031',1,'draft' FROM public.classes;
INSERT INTO public.curso_matriz(escola_id,curso_id,classe_id,disciplina_id,curso_curriculo_id,preset_subject_id,carga_horaria_semanal,obrigatoria,ativo,classificacao,conta_para_media_med)
SELECT escola_id,curso_id,classe_id,gen_random_uuid(),id,gen_random_uuid(),5,false,true,'optativa',false FROM public.curso_curriculos;
INSERT INTO public.curso_matriz(escola_id,curso_id,classe_id,disciplina_id,curso_curriculo_id,carga_horaria_semanal,obrigatoria,ativo,classificacao)
SELECT escola_id,curso_id,classe_id,gen_random_uuid(),id,3,false,false,'optativa' FROM public.curso_curriculos;
INSERT INTO public.escola_users VALUES
('00000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000051','admin_escola'),
('00000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000052','professor'),
('00000000-0000-4000-8000-000000000002','00000000-0000-4000-8000-000000000053','admin_escola');
UPDATE public.curso_matriz SET grupo_opcao_turma='lingua_estrangeira' WHERE ativo;
CREATE TABLE public.fixture_original AS SELECT * FROM public.curso_matriz;
