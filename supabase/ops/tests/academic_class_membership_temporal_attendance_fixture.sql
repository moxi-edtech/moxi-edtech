-- Isolated PG17: exact phase-1 ledger/lookup and actual production functions,
-- policies/triggers installed separately. Auth, polo and curricular flag
-- reduced doubles; no hosted data or privileged bypass in actor assertions.
DO $roles$ BEGIN
 IF NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname='anon') THEN CREATE ROLE anon; END IF;
 IF NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname='authenticated') THEN CREATE ROLE authenticated; END IF;
 IF NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname='service_role') THEN CREATE ROLE service_role; END IF;
END $roles$;
CREATE SCHEMA auth; CREATE SCHEMA internal; CREATE SCHEMA klasse_private; CREATE SCHEMA klasse_presence_private; CREATE SCHEMA cc_security;
CREATE TABLE public.anos_letivos(id uuid PRIMARY KEY,escola_id uuid,ano integer,ativo boolean,arquivado_em timestamptz);
CREATE TABLE public.turmas(id uuid PRIMARY KEY,escola_id uuid,session_id uuid,ano_letivo_id uuid,ano_letivo integer,status_validacao text,status_fecho text);
CREATE TABLE public.matriculas(id uuid PRIMARY KEY,escola_id uuid,aluno_id uuid,turma_id uuid,session_id uuid,ano_letivo integer);
CREATE TABLE public.turma_disciplinas(id uuid PRIMARY KEY,escola_id uuid,turma_id uuid);
CREATE TABLE public.periodos_letivos(id uuid PRIMARY KEY,escola_id uuid,ano_letivo_id uuid,tipo text,offering_id uuid,data_inicio date,data_fim date);
CREATE TABLE public.aulas(id uuid PRIMARY KEY,escola_id uuid,turma_disciplina_id uuid,data date,inicio_real timestamptz,inicio_previsto time,shared_attendance_occurrence_id uuid,slot_id uuid,professor_id uuid);
CREATE TABLE internal.shared_attendance_occurrences(id uuid PRIMARY KEY,school_id uuid,year_id uuid,attendance_day date,professor_id uuid);
CREATE TABLE internal.shared_attendance_occurrence_members(occurrence_id uuid,school_id uuid,attendance_day date,turma_id uuid,turma_disciplina_id uuid,slot_id uuid);
CREATE TABLE public.frequencias(id uuid PRIMARY KEY,escola_id uuid,matricula_id uuid,aula_id uuid,data date,periodo_letivo_id uuid,status text);
CREATE TABLE public.frequencia_status_periodo(id uuid PRIMARY KEY,escola_id uuid,matricula_id uuid,aluno_id uuid,turma_id uuid,periodo_letivo_id uuid);
CREATE TABLE internal.matricula_curricular_opcoes(matricula_id uuid);
CREATE TABLE klasse_presence_private.institutional_staff_rollout(school_id uuid PRIMARY KEY,academic_temporal_membership_enabled boolean NOT NULL DEFAULT false);
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('qa.actor',true),'')::uuid $$;
CREATE FUNCTION public.current_tenant_escola_id() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('qa.school',true),'')::uuid $$;
CREATE FUNCTION public.klasse_auth_session_live() RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT coalesce(current_setting('qa.live',true)='true',false) $$;
CREATE FUNCTION public.klasse_institutional_membership_authority(s uuid) RETURNS jsonb LANGUAGE sql STABLE AS $$
 SELECT jsonb_build_object('user_id',auth.uid(),'school_id',s,'membership_role',current_setting('qa.role',true),'capabilities',CASE WHEN current_setting('qa.cap',true)='true' THEN '["attendance.read"]'::jsonb ELSE '[]'::jsonb END) $$;
CREATE FUNCTION cc_security.allowed_turma(s uuid,t uuid,y int) RETURNS boolean LANGUAGE sql STABLE AS $$
 SELECT s=public.current_tenant_escola_id() AND t::text=current_setting('qa.class',true) $$;
CREATE FUNCTION klasse_private.is_pedagogical_principal() RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT current_setting('qa.role',true)='diretor_pedagogico' $$;
CREATE FUNCTION klasse_private.pedagogical_domain_restricted(s uuid) RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT true $$;
CREATE FUNCTION internal.matricula_curricular_enabled_v1() RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT false $$;
CREATE FUNCTION internal.matricula_curricular_eligible_v1(s uuid,m uuid,t uuid) RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT true $$;
ALTER TABLE public.frequencias ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.frequencia_status_periodo ENABLE ROW LEVEL SECURITY;
-- Mirrors tenant-select plus live restrictive policy; writes are synthetic
-- administrative actors only in assertions; no tests simulate a DP write.
CREATE POLICY qa_tenant_read ON public.frequencias FOR SELECT TO authenticated USING(escola_id=public.current_tenant_escola_id());
CREATE POLICY qa_tenant_summary_read ON public.frequencia_status_periodo FOR SELECT TO authenticated USING(escola_id=public.current_tenant_escola_id());
CREATE POLICY qa_admin_insert ON public.frequencias FOR INSERT TO authenticated WITH CHECK(escola_id=public.current_tenant_escola_id() AND current_setting('qa.role',true)='admin_escola');
CREATE POLICY qa_admin_update ON public.frequencias FOR UPDATE TO authenticated USING(escola_id=public.current_tenant_escola_id() AND current_setting('qa.role',true)='admin_escola') WITH CHECK(escola_id=public.current_tenant_escola_id() AND current_setting('qa.role',true)='admin_escola');
CREATE POLICY qa_admin_delete ON public.frequencias FOR DELETE TO authenticated USING(escola_id=public.current_tenant_escola_id() AND current_setting('qa.role',true)='admin_escola');
GRANT USAGE ON SCHEMA auth,klasse_private,cc_security TO authenticated;
GRANT SELECT,INSERT,UPDATE,DELETE ON public.frequencias TO authenticated;
GRANT SELECT ON public.frequencia_status_periodo TO authenticated;
