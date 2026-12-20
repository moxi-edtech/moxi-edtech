-- Local disposable PostgreSQL only. Synthetic auth/table shapes; actual
-- authority, calendar bootstrap/readiness and cutover functions loaded separately.
CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
CREATE SCHEMA auth; CREATE SCHEMA internal;
CREATE FUNCTION public.aid(integer) RETURNS uuid LANGUAGE sql IMMUTABLE AS $$ SELECT ('00000000-0000-4000-8000-'||lpad($1::text,12,'0'))::uuid $$;
CREATE FUNCTION auth.jwt() RETURNS jsonb LANGUAGE sql STABLE AS $$ SELECT coalesce(nullif(current_setting('request.jwt.claims',true),''),'{}')::jsonb $$;
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(auth.jwt()->>'sub','')::uuid $$;
CREATE TABLE auth.users(id uuid PRIMARY KEY,deleted_at timestamptz,banned_until timestamptz);
CREATE TABLE auth.sessions(id uuid PRIMARY KEY,user_id uuid REFERENCES auth.users,not_after timestamptz);
CREATE TABLE public.profiles(user_id uuid PRIMARY KEY,role text,deleted_at timestamptz);
CREATE TABLE public.escolas(id uuid PRIMARY KEY,nome text,tenant_type text DEFAULT 'k12',status text DEFAULT 'ativa',onboarding_finalizado boolean DEFAULT false);
CREATE TABLE public.escola_users(escola_id uuid,user_id uuid,papel text,PRIMARY KEY(escola_id,user_id));
CREATE FUNCTION public.current_tenant_escola_id() RETURNS uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$ SELECT nullif(auth.jwt()->'app_metadata'->>'escola_id','')::uuid $$;
CREATE FUNCTION public.user_has_role_in_school(p_escola_id uuid,p_roles text[]) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$ SELECT EXISTS(SELECT 1 FROM public.escola_users e WHERE e.escola_id=p_escola_id AND e.user_id=auth.uid() AND e.papel=ANY(p_roles)) $$;
CREATE TABLE public.anos_letivos(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),escola_id uuid NOT NULL REFERENCES public.escolas,ano integer NOT NULL,data_inicio date NOT NULL,data_fim date NOT NULL,ativo boolean NOT NULL DEFAULT false,arquivado_em timestamptz,arquivado_com_pendencias boolean,arquivado_por uuid,updated_at timestamptz DEFAULT now(),UNIQUE(escola_id,ano));
CREATE UNIQUE INDEX one_active_year ON public.anos_letivos(escola_id) WHERE ativo;
CREATE TABLE public.calendarios_oficiais_anos(ano_base integer PRIMARY KEY,data_inicio date NOT NULL,data_fim date NOT NULL,versao_documento text NOT NULL,estado text NOT NULL);
CREATE TABLE public.calendario_templates(id uuid PRIMARY KEY,ano_base integer,calendario_canonico_ano integer,data_inicio date,data_fim date,versao_documento text,estado text,is_oficial boolean,subsistema text);
CREATE TABLE public.calendario_template_items(id uuid PRIMARY KEY,template_id uuid,tipo text,numero smallint,nome text,data_inicio date,data_fim date,peso smallint,applies_to_all_offerings boolean,education_subsystems text[],education_levels text[],cycles text[],grade_codes text[],course_types text[]);
CREATE TABLE public.periodos_letivos(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),escola_id uuid,ano_letivo_id uuid,tipo text,numero smallint,data_inicio date,data_fim date,peso smallint,offering_id uuid,trava_notas_em timestamptz,source_template_id uuid,source_item_id uuid,source_version text,applied_at timestamptz,applied_by uuid,updated_at timestamptz DEFAULT now(),UNIQUE(escola_id,ano_letivo_id,tipo,numero));
CREATE TYPE public.tipo_evento_calendario AS ENUM ('EXAME_NACIONAL','FERIADO');
CREATE TABLE public.calendario_eventos(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),escola_id uuid,ano_letivo_id uuid,offering_id uuid,tipo public.tipo_evento_calendario,nome text,data_inicio date,data_fim date,source_template_id uuid,source_item_id uuid,source_version text,applied_at timestamptz,applied_by uuid,UNIQUE NULLS NOT DISTINCT(escola_id,ano_letivo_id,offering_id,nome,data_inicio));
CREATE TABLE public.cursos(id uuid PRIMARY KEY,escola_id uuid,tipo text);
CREATE TABLE public.school_education_offerings(id uuid PRIMARY KEY,escola_id uuid,course_id uuid,status text,education_subsystem text,education_level text,cycle text,grades text[],calendar_profile_id uuid,updated_at timestamptz);
CREATE TABLE public.school_offering_med_year_profiles(escola_id uuid,offering_id uuid,ano_letivo_id uuid,calendar_profile_id uuid);
CREATE TABLE public.audit_logs(id bigint GENERATED ALWAYS AS IDENTITY,escola_id uuid,actor_id uuid,action text,entity text,entity_id text,portal text,details jsonb,before jsonb,after jsonb);
CREATE TABLE public.classes(id uuid PRIMARY KEY,escola_id uuid,curso_id uuid,numero integer);
CREATE TABLE public.turmas(id uuid PRIMARY KEY,escola_id uuid,session_id uuid,curso_id uuid,classe_id uuid,classe_num integer,nome text,turno text,letra text);
CREATE TABLE public.matriculas(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),escola_id uuid,aluno_id uuid,turma_id uuid,session_id uuid,ano_letivo int,status text,ativo boolean,numero_matricula text,data_matricula date,created_at timestamptz,updated_at timestamptz,UNIQUE(escola_id,aluno_id,session_id));
CREATE TABLE public.financeiro_ledger(escola_id uuid,aluno_id uuid,tipo text,valor numeric);
CREATE TABLE public.pautas_oficiais(escola_id uuid,turma_id uuid,tipo text,status text,periodo_letivo_id uuid);
CREATE TABLE public.historico_snapshot_locks(escola_id uuid,ano_letivo_id uuid,matricula_id uuid,status text);
CREATE TABLE public.curso_curriculos(escola_id uuid,ano_letivo_id uuid,curso_id uuid,classe_id uuid,status text);
CREATE SEQUENCE public.fixture_matricula_number;
CREATE FUNCTION public.next_matricula_number(uuid) RETURNS bigint LANGUAGE sql AS $$ SELECT nextval('public.fixture_matricula_number') $$;
-- V3 empty-cohort regression must never call the separate RAA/rematricula
-- engine. Fail loudly rather than simulating successful financial behavior.
CREATE FUNCTION public.rematricula_em_massa(uuid,uuid,uuid) RETURNS TABLE(inserted jsonb,skipped jsonb,errors jsonb) LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'UNMODELLED_REENROLLMENT_DEPENDENCY'; END $$;
CREATE FUNCTION public.cutover_ano_letivo_v1(uuid,uuid,uuid) RETURNS void LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'LEGACY'; END $$;
CREATE FUNCTION public.cutover_ano_letivo_v2(uuid,uuid,uuid,text) RETURNS void LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'LEGACY'; END $$;
GRANT USAGE ON SCHEMA auth,public TO authenticated,anon;
GRANT SELECT ON public.anos_letivos,public.periodos_letivos,public.calendario_templates,public.calendario_template_items TO authenticated;
ALTER TABLE public.anos_letivos ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.periodos_letivos ENABLE ROW LEVEL SECURITY;
CREATE POLICY year_read ON public.anos_letivos FOR SELECT TO authenticated USING(escola_id=public.current_tenant_escola_id());
CREATE POLICY term_read ON public.periodos_letivos FOR SELECT TO authenticated USING(escola_id=public.current_tenant_escola_id());
