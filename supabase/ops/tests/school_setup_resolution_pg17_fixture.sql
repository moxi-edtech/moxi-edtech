-- Minimal, disposable PG17 schema for the incremental migration. Auth predicates
-- are controlled fixture functions, not a substitute for production RLS tests.
CREATE ROLE anon;
CREATE ROLE authenticated;
CREATE ROLE service_role;
CREATE SCHEMA auth;
CREATE SCHEMA klasse_private;
CREATE TABLE public.escolas(id uuid PRIMARY KEY,status text,onboarding_finalizado bool,needs_academic_setup bool,aluno_portal_enabled bool,dados_pagamento jsonb);
CREATE TABLE public.anos_letivos(id uuid PRIMARY KEY,escola_id uuid,ano int,ativo bool,data_inicio date,data_fim date,arquivado_em timestamptz,created_at timestamptz DEFAULT now());
CREATE TABLE public.periodos_letivos(id uuid PRIMARY KEY,escola_id uuid,ano_letivo_id uuid,data_inicio date,data_fim date,peso int,trava_notas_em timestamptz,offering_id uuid,tipo text,numero int,updated_at timestamptz,source_template_id uuid,source_item_id uuid,source_version text,UNIQUE(escola_id,ano_letivo_id,tipo,numero));
CREATE TABLE public.configuracoes_escola(escola_id uuid,modelo_avaliacao jsonb);
CREATE TABLE public.cursos(id uuid PRIMARY KEY,escola_id uuid,nome text,curriculum_key text,is_custom bool);
CREATE TABLE public.classes(id uuid PRIMARY KEY,escola_id uuid,curso_id uuid,nome text,ano_letivo_id uuid);
CREATE TABLE public.curso_curriculos(escola_id uuid,ano_letivo_id uuid,curso_id uuid,classe_id uuid,status text,version int);
CREATE TABLE public.turmas(id uuid PRIMARY KEY,escola_id uuid,ano_letivo int,session_id uuid,curso_id uuid,classe_id uuid,sala text);
CREATE TABLE public.turma_disciplinas(escola_id uuid,turma_id uuid,curso_matriz_id uuid,entra_no_horario bool,carga_horaria_semanal int);
CREATE TABLE public.curso_matriz(id uuid PRIMARY KEY,entra_no_horario bool,carga_horaria_semanal int);
CREATE TABLE public.financeiro_tabelas(id uuid PRIMARY KEY,escola_id uuid,ano_letivo int,session_id uuid,curso_id uuid,classe_id uuid,valor_mensalidade numeric,valor_matricula numeric,valor_confirmacao numeric,dia_vencimento int,multa_atraso_percentual numeric,propina_zero_confirmada bool DEFAULT false,updated_at timestamptz DEFAULT now());
CREATE TABLE public.configuracoes_financeiro(escola_id uuid,dia_vencimento_padrao int);
CREATE TABLE public.escola_users(escola_id uuid,papel text,role text);
CREATE TABLE public.professores(escola_id uuid);
CREATE TABLE public.matriculas(escola_id uuid,ano_letivo int,ativo bool,import_id uuid,data_inicio_financeiro date);
CREATE TABLE public.horario_slots(escola_id uuid);
CREATE TABLE public.horario_versoes(id uuid,escola_id uuid,turma_id uuid,status text);
CREATE TABLE public.quadro_horarios(escola_id uuid,versao_id uuid);
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql AS $$ SELECT nullif(current_setting('fixture.actor',true),'')::uuid $$;
CREATE FUNCTION public.current_tenant_escola_id() RETURNS uuid LANGUAGE sql AS $$ SELECT nullif(current_setting('fixture.tenant',true),'')::uuid $$;
CREATE FUNCTION public.klasse_auth_session_live() RETURNS bool LANGUAGE sql AS $$ SELECT coalesce(current_setting('fixture.live',true)='true',false) $$;
CREATE FUNCTION public.check_super_admin_role() RETURNS bool LANGUAGE sql AS $$ SELECT false $$;
CREATE FUNCTION public.user_has_role_in_school(p_escola uuid,p_roles text[]) RETURNS bool LANGUAGE sql AS $$ SELECT p_escola=public.current_tenant_escola_id() AND current_setting('fixture.role',true)=ANY(p_roles) $$;
CREATE FUNCTION public.check_professor_operational_consistency(uuid,int) RETURNS TABLE(total int,severity text) LANGUAGE sql AS $$ SELECT 0,'low'::text $$;

CREATE TABLE public.school_education_offerings(id uuid PRIMARY KEY,escola_id uuid,course_id uuid,education_level text,status text,education_subsystem text,calendar_profile_id uuid);
CREATE TABLE public.school_offering_med_year_profiles(escola_id uuid,offering_id uuid,ano_letivo_id uuid,calendar_profile_id uuid,PRIMARY KEY(offering_id,ano_letivo_id));
CREATE TABLE public.calendarios_oficiais_anos(ano_base int PRIMARY KEY,estado text,versao_documento text,data_inicio date,data_fim date);
CREATE TABLE public.calendario_templates(id uuid PRIMARY KEY,ano_base int,calendario_canonico_ano int,estado text,is_oficial bool,versao_documento text,data_inicio date,data_fim date,subsistema text,nome text,fonte_referencia text,fonte_documento_url text);
CREATE TABLE public.calendario_template_items(id uuid PRIMARY KEY,template_id uuid,tipo text,numero int,data_inicio date,data_fim date,peso int,nome text,grade_codes text[],education_subsystems text[],education_levels text[],cycles text[],course_types text[],applies_to_all_offerings bool);
CREATE TABLE public.audit_logs(escola_id uuid,actor_id uuid,action text,entity text,entity_id text,before jsonb,after jsonb,portal text,details jsonb);
