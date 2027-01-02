\set ON_ERROR_STOP on
-- Completa a base descartável do início das cobranças com o vencimento, a importação e o papel de serviço.
DO $$ BEGIN IF current_database()<>'assist_domain_fixture' THEN RAISE EXCEPTION 'Só numa base descartável'; END IF; END $$;
CREATE SCHEMA klasse_private;
GRANT USAGE ON SCHEMA klasse_private,auth,internal TO service_role; GRANT USAGE ON SCHEMA klasse_private TO authenticated;
CREATE FUNCTION auth.jwt() RETURNS jsonb LANGUAGE sql STABLE AS $$ SELECT coalesce(nullif(current_setting('request.jwt.claims',true),''),'{}')::jsonb $$;
CREATE FUNCTION internal.onboarding_finalize_actor_active_v1(uuid) RETURNS boolean LANGUAGE sql AS $$ SELECT true $$;
ALTER TABLE public.financeiro_tabelas ADD updated_at timestamptz DEFAULT now();
CREATE TABLE public.configuracoes_financeiro(escola_id uuid PRIMARY KEY,dia_vencimento_padrao integer);
CREATE TABLE klasse_private.school_tuition_due_policy(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),escola_id uuid,ano_letivo integer,session_id uuid,dia integer,UNIQUE(escola_id,ano_letivo));
-- O Director consulta mas não muda o dia.
CREATE FUNCTION klasse_private.tuition_due_authority(p_school uuid,p_write boolean) RETURNS void LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
BEGIN IF NOT coalesce(public.user_has_role_in_school(p_school,ARRAY['admin','admin_escola','staff_admin','admin_financeiro','financeiro']),false) THEN RAISE EXCEPTION 'TUITION_DUE_FORBIDDEN' USING ERRCODE='42501'; END IF; END $$;
-- As funções do vencimento, como estão instaladas.
CREATE OR REPLACE FUNCTION klasse_private.tuition_due_lock(p_school uuid, p_year integer)
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
BEGIN
 IF current_setting('transaction_isolation')<>'read committed' THEN RAISE EXCEPTION 'TUITION_DUE_RETRY' USING ERRCODE='40001'; END IF;
 IF NOT pg_try_advisory_xact_lock(hashtextextended('klasse:tuition-due:'||p_school::text||':'||p_year::text,0))
 THEN RAISE EXCEPTION 'TUITION_DUE_CONCURRENT_CHANGE' USING ERRCODE='40001'; END IF;
END $function$;
CREATE OR REPLACE FUNCTION internal.apply_school_tuition_due_policy_v1(p_school uuid, p_session uuid, p_year integer, p_day integer, p_expected_day integer, p_expected_rules jsonb, p_actor uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE before_day integer; snapshot jsonb; expected jsonb; changed integer;
 is_onboarding boolean := current_setting('role',true)='service_role' AND auth.jwt()->>'role'='service_role';
BEGIN
 IF is_onboarding IS TRUE THEN
  IF p_actor IS NULL OR NOT coalesce(internal.onboarding_finalize_actor_active_v1(p_actor),false)
  OR NOT (EXISTS(SELECT 1 FROM public.profiles p WHERE p.user_id=p_actor AND p.deleted_at IS NULL AND p.role::text IN ('super_admin','global_admin'))
  OR EXISTS(SELECT 1 FROM public.escola_users eu WHERE eu.escola_id=p_school AND eu.user_id=p_actor
     AND eu.papel::text IN ('admin','admin_escola','staff_admin','admin_financeiro','admin_secretaria','admin_secretario'))
  OR EXISTS(SELECT 1 FROM public.escola_administradores a WHERE a.escola_id=p_school AND a.user_id=p_actor))
  THEN RAISE EXCEPTION 'TUITION_DUE_FORBIDDEN' USING ERRCODE='42501'; END IF;
 ELSE
  PERFORM klasse_private.tuition_due_authority(p_school,true);
 END IF;
 IF (p_day IS NOT NULL AND p_day NOT BETWEEN 1 AND 28)
 OR jsonb_typeof(p_expected_rules) IS DISTINCT FROM 'array'
 OR jsonb_array_length(p_expected_rules)>50000
 THEN RAISE EXCEPTION 'TUITION_DUE_INVALID' USING ERRCODE='22023'; END IF;
 PERFORM klasse_private.tuition_due_lock(p_school,p_year);
 IF is_onboarding IS TRUE THEN
  IF p_actor IS NULL OR NOT coalesce(internal.onboarding_finalize_actor_active_v1(p_actor),false)
  OR NOT (EXISTS(SELECT 1 FROM public.profiles p WHERE p.user_id=p_actor AND p.deleted_at IS NULL AND p.role::text IN ('super_admin','global_admin'))
  OR EXISTS(SELECT 1 FROM public.escola_users eu WHERE eu.escola_id=p_school AND eu.user_id=p_actor
     AND eu.papel::text IN ('admin','admin_escola','staff_admin','admin_financeiro','admin_secretaria','admin_secretario'))
  OR EXISTS(SELECT 1 FROM public.escola_administradores a WHERE a.escola_id=p_school AND a.user_id=p_actor))
  THEN RAISE EXCEPTION 'TUITION_DUE_FORBIDDEN' USING ERRCODE='42501'; END IF;
 ELSE
  PERFORM klasse_private.tuition_due_authority(p_school,true);
 END IF;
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
END $function$;
ALTER TABLE public.escolas ADD plano_atual text DEFAULT 'teste',ADD status text,ADD onboarding_finalizado boolean,ADD needs_academic_setup boolean,ADD onboarding_completed_at timestamptz,ADD onboarding_completed_by uuid;
CREATE TABLE public.app_plan_limits(plan text,max_alunos integer); INSERT INTO public.app_plan_limits VALUES('teste',NULL);
CREATE TABLE public.import_migrations(id uuid PRIMARY KEY,escola_id uuid,crm_source_upload_id uuid,status text,processed_at timestamptz,staging_revision uuid,finance_report jsonb,total_rows integer,imported_rows integer,error_rows integer);
CREATE TABLE public.import_financeiro_pendencias(import_id uuid);
CREATE TABLE public.staging_alunos(import_id uuid,escola_id uuid,ano_letivo integer,resolved_aluno_id uuid);
CREATE TABLE public.importados(modo text,inicio date);
CREATE FUNCTION internal.archived_identity_fence(uuid) RETURNS void LANGUAGE sql AS $$ SELECT $$;
CREATE FUNCTION klasse_private.refresh_student_import_finance_report(uuid,uuid,uuid,integer) RETURNS void LANGUAGE sql AS $$ SELECT $$;
CREATE FUNCTION public.importar_alunos_v4(uuid,uuid,text,date) RETURNS TABLE(ok boolean,imported integer,turmas_created integer,matriculas_pendentes integer,errors integer) LANGUAGE sql AS $$ INSERT INTO public.importados VALUES($3,$4); SELECT true,1,0,0,0 $$;
-- O mínimo para o onboarding chegar ao fim.
CREATE TABLE public.profiles(user_id uuid,role text,deleted_at timestamptz); INSERT INTO public.profiles VALUES('10000000-0000-4000-8000-000000000001','super_admin',NULL);
CREATE TABLE public.escola_users(escola_id uuid,user_id uuid,papel text); CREATE TABLE public.escola_administradores(escola_id uuid,user_id uuid);
CREATE TABLE public.idempotency_keys(escola_id uuid,scope text,key text,result jsonb,UNIQUE(escola_id,scope,key));
CREATE TABLE public.configuracoes_escola(escola_id uuid); CREATE TABLE public.configuracoes_pedagogicas(escola_id uuid);
INSERT INTO public.configuracoes_escola SELECT id FROM public.escolas; INSERT INTO public.configuracoes_pedagogicas SELECT id FROM public.escolas;
CREATE TABLE public.periodos_letivos(escola_id uuid,ano_letivo_id uuid,peso numeric,tipo text,offering_id uuid,source_template_id uuid,source_item_id uuid);
INSERT INTO public.periodos_letivos SELECT '20000000-0000-4000-8000-000000000001','30000000-0000-4000-8000-000000000001',p,'TRIMESTRE',NULL,gen_random_uuid(),gen_random_uuid() FROM unnest(ARRAY[30,30,40]) p;
CREATE TABLE public.curso_curriculos(escola_id uuid,ano_letivo_id uuid,curso_id uuid,classe_id uuid,status text);
INSERT INTO public.curso_curriculos VALUES('20000000-0000-4000-8000-000000000001','30000000-0000-4000-8000-000000000001','40000000-0000-4000-8000-000000000001','50000000-0000-4000-8000-000000000001','published');
ALTER TABLE public.turmas ADD ano_letivo_id uuid,ADD turno text DEFAULT 'M',ADD status_validacao text DEFAULT 'ativo',ADD opcoes_curriculares_turma jsonb; UPDATE public.turmas SET ano_letivo_id=session_id;
CREATE TABLE public.turma_disciplinas(escola_id uuid,turma_id uuid,curso_matriz_id uuid); INSERT INTO public.turma_disciplinas SELECT escola_id,id,id FROM public.turmas;
CREATE FUNCTION internal.curricular_cohort_matrix_ids_v1(uuid,uuid,uuid) RETURNS uuid[] LANGUAGE sql AS $$ SELECT ARRAY[$2] $$;
CREATE TABLE public.school_education_offerings(escola_id uuid,course_id uuid,status text,calendar_profile_id uuid); CREATE TABLE public.calendario_templates(id uuid,calendario_canonico_ano integer,estado text);
INSERT INTO public.school_education_offerings VALUES('20000000-0000-4000-8000-000000000001','40000000-0000-4000-8000-000000000001','active','40000000-0000-4000-8000-000000000009'); INSERT INTO public.calendario_templates VALUES('40000000-0000-4000-8000-000000000009',2026,'PUBLICADO');
CREATE FUNCTION public.klasse_onboarding_finance_v1(uuid,integer,text,numeric,numeric,integer,jsonb) RETURNS jsonb LANGUAGE sql AS $$ SELECT '{"ok":true}'::jsonb $$;
GRANT ALL ON ALL TABLES IN SCHEMA public TO service_role; REVOKE ALL ON public.financeiro_inicio_cobranca FROM service_role; GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA internal TO service_role;
