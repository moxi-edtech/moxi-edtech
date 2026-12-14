-- Disposable PG17 only. Session and polo doubles are explicit; not GoTrue/JWT proof.
CREATE FUNCTION public.current_tenant_escola_id() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('test.school',true),'')::uuid $$;
CREATE SCHEMA cc_security;
CREATE FUNCTION cc_security.allowed_turma(uuid,uuid,integer) RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT coalesce(current_setting('test.preferences_full_classes',true),'false')='true' OR $2<>'80000000-0000-4000-8000-000000000003'::uuid $$;
GRANT USAGE ON SCHEMA cc_security TO authenticated;
-- School-wide preferences are checked against all active poles, even empty ones.
CREATE FUNCTION cc_security.is_enforced(uuid) RETURNS boolean LANGUAGE sql STABLE AS $preferences_scope$ SELECT coalesce(current_setting('test.preferences_polo_enforced',true),'false')='true' $preferences_scope$;
CREATE TABLE public.escola_polos(id uuid PRIMARY KEY,escola_id uuid NOT NULL,ativo boolean NOT NULL);
CREATE TABLE public.escola_user_polos(escola_id uuid NOT NULL,polo_id uuid NOT NULL,user_id uuid NOT NULL);
ALTER TABLE public.anos_letivos ADD COLUMN ano integer DEFAULT 2026,ADD COLUMN arquivado_em timestamptz;
ALTER TABLE public.turmas ADD COLUMN ano_letivo integer DEFAULT 2026,ADD COLUMN status_validacao text DEFAULT 'ativo',ADD COLUMN status_fecho text DEFAULT 'ABERTO';
ALTER TABLE auth.users ADD COLUMN banned_until timestamptz;
ALTER TABLE auth.sessions ADD COLUMN not_after timestamptz;
CREATE FUNCTION auth.jwt() RETURNS jsonb LANGUAGE sql STABLE AS $$ SELECT jsonb_build_object('session_id',current_setting('test.sid',true)) $$;
CREATE TABLE public.escola_administradores(escola_id uuid,user_id uuid);
CREATE FUNCTION public.raa_has_exact_school_role(uuid,text[]) RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT EXISTS(SELECT 1 FROM public.escola_users WHERE escola_id=$1 AND user_id=auth.uid() AND papel=ANY($2)) $$;
CREATE TABLE public.configuracoes_escola(escola_id uuid PRIMARY KEY,estrutura text,tipo_presenca text,periodo_tipo text,autogerar_periodos boolean,frequencia_modelo text,frequencia_min_percent integer,modelo_avaliacao text,avaliacao_config jsonb,updated_at timestamptz,updated_by uuid);
CREATE TABLE public.configuracoes_pedagogicas(escola_id uuid PRIMARY KEY,permitir_inscricao_condicional boolean,permitir_progressao_com_recurso boolean,updated_at timestamptz,updated_by uuid);
CREATE TABLE public.modelos_avaliacao(id uuid,escola_id uuid,tipo text,curso_id uuid,componentes jsonb,formula jsonb,updated_at timestamptz);
CREATE OR REPLACE FUNCTION public.klasse_save_academic_preferences_v1(p_escola_id uuid, p_frequencia_modelo text, p_frequencia_min_percent integer, p_modelo_avaliacao text, p_avaliacao_config jsonb, p_modelo_id uuid, p_permitir_inscricao_condicional boolean, p_permitir_progressao_com_recurso boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_actor uuid := auth.uid();
  v_status jsonb;
  v_formula jsonb;
  v_config public.configuracoes_escola%ROWTYPE;
  v_policy public.configuracoes_pedagogicas%ROWTYPE;
BEGIN
  IF v_actor IS NULL OR p_escola_id IS NULL
    OR public.current_tenant_escola_id() IS DISTINCT FROM p_escola_id
    OR NOT EXISTS (SELECT 1 FROM public.profiles p WHERE p.user_id=v_actor AND p.deleted_at IS NULL)
    OR NOT EXISTS (SELECT 1 FROM auth.users u WHERE u.id=v_actor AND (u.banned_until IS NULL OR u.banned_until<=now()))
    OR NOT EXISTS (SELECT 1 FROM auth.sessions s WHERE s.user_id=v_actor
       AND s.id::text=auth.jwt()->>'session_id' AND (s.not_after IS NULL OR s.not_after>now()))
    OR NOT (
      coalesce(public.raa_has_exact_school_role(p_escola_id,ARRAY['admin','staff_admin','admin_escola','secretaria','admin_financeiro']::text[]),false)
      OR EXISTS (SELECT 1 FROM public.profiles p WHERE p.user_id=v_actor AND p.deleted_at IS NULL AND p.role::text IN ('super_admin','global_admin'))
      OR EXISTS (SELECT 1 FROM public.escola_administradores a WHERE a.escola_id=p_escola_id AND a.user_id=v_actor)
    )
  THEN RAISE EXCEPTION 'ACADEMIC_PREFERENCES_FORBIDDEN' USING ERRCODE='42501'; END IF;
  v_status := public.klasse_password_rotation_status();
  IF coalesce((v_status->>'required')::boolean,true) OR coalesce((v_status->>'session_stale')::boolean,true)
  THEN RAISE EXCEPTION 'PASSWORD_ROTATION_REQUIRED' USING ERRCODE='42501'; END IF;
  IF p_frequencia_modelo IS NULL OR p_frequencia_modelo NOT IN ('POR_AULA','POR_PERIODO')
    OR p_frequencia_min_percent IS NULL OR p_frequencia_min_percent NOT BETWEEN 0 AND 100
    OR p_modelo_avaliacao IS NULL OR p_modelo_avaliacao NOT IN ('SIMPLIFICADO','ANGOLANO_TRADICIONAL','COMPETENCIAS','DEPOIS')
    OR jsonb_typeof(p_avaliacao_config) IS DISTINCT FROM 'object'
    OR jsonb_typeof(p_avaliacao_config->'componentes') IS DISTINCT FROM 'array'
  THEN RAISE EXCEPTION 'ACADEMIC_PREFERENCES_INVALID' USING ERRCODE='22023'; END IF;
  IF jsonb_array_length(p_avaliacao_config->'componentes')>100 OR EXISTS (
    SELECT 1 FROM jsonb_array_elements(p_avaliacao_config->'componentes') c
    WHERE jsonb_typeof(c) IS DISTINCT FROM 'object'
      OR jsonb_typeof(c->'code') IS DISTINCT FROM 'string' OR length(btrim(c->>'code')) NOT BETWEEN 1 AND 80
      OR jsonb_typeof(c->'peso') IS DISTINCT FROM 'number'
      OR jsonb_typeof(c->'ativo') IS DISTINCT FROM 'boolean'
      OR CASE WHEN jsonb_typeof(c->'peso')='number' THEN
           (c->>'peso')::numeric NOT BETWEEN 0 AND 100 OR trunc((c->>'peso')::numeric)<>(c->>'peso')::numeric
         ELSE true END
  ) OR EXISTS (SELECT 1 FROM jsonb_array_elements(p_avaliacao_config->'componentes') c
    GROUP BY c->>'code' HAVING count(*)>1)
  THEN RAISE EXCEPTION 'ACADEMIC_COMPONENTS_INVALID' USING ERRCODE='22023'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('academic_preferences:'||p_escola_id::text,0));
  IF p_modelo_id IS NOT NULL THEN
    SELECT jsonb_build_object('tipo','ponderada','mt_formula',jsonb_agg(c->>'code' ORDER BY ord),
      'pesos',jsonb_object_agg(c->>'code',(c->>'peso')::integer))
    INTO v_formula FROM jsonb_array_elements(p_avaliacao_config->'componentes') WITH ORDINALITY AS t(c,ord)
    WHERE (c->>'ativo')::boolean;
    IF v_formula->'mt_formula'='null'::jsonb THEN
      RAISE EXCEPTION 'ACADEMIC_COMPONENTS_REQUIRED' USING ERRCODE='22023';
    END IF;
    UPDATE public.modelos_avaliacao SET componentes=p_avaliacao_config,formula=v_formula,updated_at=now()
     WHERE id=p_modelo_id AND escola_id=p_escola_id AND tipo='trimestral' AND curso_id IS NULL;
    IF NOT FOUND THEN RAISE EXCEPTION 'ACADEMIC_MODEL_NOT_FOUND' USING ERRCODE='22023'; END IF;
  END IF;
  INSERT INTO public.configuracoes_escola(escola_id,estrutura,tipo_presenca,periodo_tipo,autogerar_periodos,
    frequencia_modelo,frequencia_min_percent,modelo_avaliacao,avaliacao_config,updated_at,updated_by)
  VALUES(p_escola_id,'classes',CASE WHEN p_frequencia_modelo='POR_AULA' THEN 'secao' ELSE 'curso' END,
    'trimestre',false,p_frequencia_modelo,p_frequencia_min_percent,p_modelo_avaliacao,p_avaliacao_config,now(),v_actor)
  ON CONFLICT(escola_id) DO UPDATE SET
    frequencia_modelo=EXCLUDED.frequencia_modelo,frequencia_min_percent=EXCLUDED.frequencia_min_percent,
    modelo_avaliacao=EXCLUDED.modelo_avaliacao,avaliacao_config=EXCLUDED.avaliacao_config,
    updated_at=EXCLUDED.updated_at,updated_by=EXCLUDED.updated_by RETURNING * INTO v_config;
  INSERT INTO public.configuracoes_pedagogicas(escola_id,permitir_inscricao_condicional,
    permitir_progressao_com_recurso,updated_at,updated_by)
  VALUES(p_escola_id,coalesce(p_permitir_inscricao_condicional,false),coalesce(p_permitir_progressao_com_recurso,true),now(),v_actor)
  ON CONFLICT(escola_id) DO UPDATE SET
    permitir_inscricao_condicional=coalesce(p_permitir_inscricao_condicional,configuracoes_pedagogicas.permitir_inscricao_condicional),
    permitir_progressao_com_recurso=coalesce(p_permitir_progressao_com_recurso,configuracoes_pedagogicas.permitir_progressao_com_recurso),
    updated_at=now(),updated_by=v_actor RETURNING * INTO v_policy;
  RETURN jsonb_build_object('ok',true,'frequencia_modelo',v_config.frequencia_modelo,
    'frequencia_min_percent',v_config.frequencia_min_percent,'modelo_avaliacao',v_config.modelo_avaliacao,
    'avaliacao_config',v_config.avaliacao_config,'has_config',true,'policy_configured',true,
    'permitir_inscricao_condicional',v_policy.permitir_inscricao_condicional,
    'permitir_progressao_com_recurso',v_policy.permitir_progressao_com_recurso);
END;
$function$;

REVOKE ALL ON FUNCTION public.klasse_save_academic_preferences_v1(uuid,text,integer,text,jsonb,uuid,boolean,boolean) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.klasse_save_academic_preferences_v1(uuid,text,integer,text,jsonb,uuid,boolean,boolean) TO authenticated;
ALTER TABLE klasse_presence_private.institutional_staff_rollout ADD COLUMN pedagogical_grades_enabled boolean NOT NULL DEFAULT false;
ALTER TABLE klasse_presence_private.institutional_staff_rollout ADD COLUMN pedagogical_reopening_enabled boolean NOT NULL DEFAULT false;
ALTER TABLE klasse_presence_private.institutional_staff_rollout ADD COLUMN pedagogical_assignments_enabled boolean NOT NULL DEFAULT false;
ALTER TABLE klasse_presence_private.institutional_staff_rollout ADD COLUMN pedagogical_classes_enabled boolean NOT NULL DEFAULT false;
ALTER TABLE klasse_presence_private.institutional_staff_rollout ADD COLUMN pedagogical_assignment_changes_enabled boolean NOT NULL DEFAULT false;
ALTER TABLE klasse_presence_private.institutional_staff_rollout ADD COLUMN pedagogical_timetables_enabled boolean NOT NULL DEFAULT false;
ALTER TABLE klasse_presence_private.institutional_staff_rollout ADD COLUMN pedagogical_timetable_sync_enabled boolean NOT NULL DEFAULT false;
ALTER TABLE klasse_presence_private.institutional_staff_rollout ADD COLUMN pedagogical_timetable_editor_enabled boolean NOT NULL DEFAULT false;
ALTER TABLE klasse_presence_private.institutional_staff_rollout ADD COLUMN pedagogical_students_enabled boolean NOT NULL DEFAULT false;
ALTER TABLE klasse_presence_private.institutional_staff_rollout ADD COLUMN pedagogical_attendance_enabled boolean NOT NULL DEFAULT false;
ALTER TABLE klasse_presence_private.institutional_staff_rollout ADD COLUMN pedagogical_lessons_enabled boolean NOT NULL DEFAULT false;
ALTER TABLE klasse_presence_private.institutional_staff_rollout ADD COLUMN pedagogical_academic_close_enabled boolean NOT NULL DEFAULT false;
ALTER TABLE klasse_presence_private.institutional_staff_rollout ADD COLUMN pedagogical_reports_enabled boolean NOT NULL DEFAULT false;
ALTER TABLE klasse_presence_private.institutional_staff_rollout ADD COLUMN pedagogical_calendar_read_enabled boolean NOT NULL DEFAULT false;
ALTER TABLE klasse_presence_private.institutional_staff_rollout ADD COLUMN pedagogical_calendar_manage_enabled boolean NOT NULL DEFAULT false;
ALTER TABLE klasse_presence_private.institutional_staff_rollout ADD COLUMN pedagogical_preferences_enabled boolean NOT NULL DEFAULT false;
ALTER TABLE klasse_presence_private.institutional_staff_rollout ADD COLUMN pedagogical_teacher_workload_enabled boolean NOT NULL DEFAULT false;
ALTER TABLE klasse_presence_private.institutional_staff_rollout ADD COLUMN pedagogical_teacher_regimes_enabled boolean NOT NULL DEFAULT false;
ALTER TABLE klasse_presence_private.institutional_staff_rollout ADD COLUMN pedagogical_academic_documents_enabled boolean NOT NULL DEFAULT false;
ALTER TABLE klasse_presence_private.institutional_staff_rollout ADD COLUMN pedagogical_exam_authoring_enabled boolean NOT NULL DEFAULT false;
CREATE OR REPLACE FUNCTION klasse_private.institutional_membership_authority(p_school uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
 v_uid uuid := auth.uid();
 v_state jsonb;
 v_role text;
 v_portal text;
 v_caps text[];
BEGIN
 IF v_uid IS NULL OR p_school IS NULL THEN RETURN NULL; END IF;
 -- This includes the live session generation check after hardening. Check
 -- the helper explicitly as defence against deploying an older status RPC.
 IF NOT coalesce(public.klasse_auth_session_live(),false) THEN RETURN NULL; END IF;
 v_state := public.klasse_password_rotation_status();
 IF (v_state->>'required') IS DISTINCT FROM 'false'
    OR (v_state->>'session_stale') IS DISTINCT FROM 'false' THEN RETURN NULL; END IF;
 SELECT eu.papel INTO v_role
 FROM public.escola_users eu JOIN public.escolas e ON e.id=eu.escola_id
 JOIN public.profiles p ON p.user_id=eu.user_id AND p.deleted_at IS NULL
 WHERE eu.user_id=v_uid AND eu.escola_id=p_school AND eu.tenant_type='k12'
   AND e.tenant_type='k12' AND e.status='ativa'
   AND p.role::text <> 'guest'
   AND NOT EXISTS (SELECT 1 FROM klasse_presence_private.school_staff_suspensions x
      WHERE x.school_id=p_school AND x.user_id=v_uid);
 IF NOT FOUND THEN RETURN NULL; END IF;
 -- Conservative bridge for existing staff. These capabilities are the
 -- initial presentation ceiling, NOT approval of a legacy API or route.
 -- Director capabilities are a presentation ceiling. No role assignment or domain grant here.
 CASE v_role
 WHEN 'admin','admin_escola','staff_admin' THEN
   v_portal := 'admin'; v_caps := ARRAY['dashboard.read','academic.summary','finance.summary','staff.summary','operations.summary'];
 WHEN 'admin_financeiro' THEN
   v_portal := 'operacoes'; v_caps := ARRAY['dashboard.read','academic.summary','finance.summary','staff.summary','operations.summary'];
 WHEN 'secretaria','admin_secretaria','admin_secretario' THEN
   v_portal := 'secretaria'; v_caps := ARRAY['dashboard.read','operations.summary'];
 WHEN 'secretaria_financeiro' THEN
   v_portal := 'secretaria'; v_caps := ARRAY['dashboard.read','operations.summary','finance.summary'];
 WHEN 'financeiro' THEN
   v_portal := 'financeiro'; v_caps := ARRAY['dashboard.read','finance.summary'];
 WHEN 'diretor' THEN
   v_portal := 'admin'; v_caps := ARRAY['dashboard.read','academic.summary','curriculum.read','curriculum.manage'];
 WHEN 'diretor_pedagogico' THEN
   IF NOT EXISTS(SELECT 1 FROM klasse_presence_private.institutional_staff_rollout g WHERE g.school_id=p_school AND g.enabled) THEN RETURN NULL; END IF;
   v_portal := 'operacoes'; v_caps := ARRAY['dashboard.read','academic.summary','curriculum.read','curriculum.manage'];
   IF EXISTS(SELECT 1 FROM klasse_presence_private.institutional_staff_rollout g
       WHERE g.school_id=p_school AND g.enabled AND g.pedagogical_exams_enabled) THEN
     v_caps:=v_caps||ARRAY['exams.read','exams.review','exams.approve'];
   END IF;
   IF EXISTS(SELECT 1 FROM klasse_presence_private.institutional_staff_rollout g
       WHERE g.school_id=p_school AND g.enabled AND g.pedagogical_grades_enabled) THEN
     v_caps:=v_caps||ARRAY['grades.read'];
     IF EXISTS(SELECT 1 FROM klasse_presence_private.institutional_staff_rollout g
         WHERE g.school_id=p_school AND g.pedagogical_reopening_enabled) THEN
       v_caps:=v_caps||ARRAY['grades.reopen'];
     END IF;
   END IF;
   IF EXISTS(SELECT 1 FROM klasse_presence_private.institutional_staff_rollout g
       WHERE g.school_id=p_school AND g.enabled AND g.pedagogical_assignments_enabled) THEN
     v_caps:=v_caps||ARRAY['classes.read','teachers.read','teachers.assign'];
   END IF;
   IF EXISTS(SELECT 1 FROM klasse_presence_private.institutional_staff_rollout g
       WHERE g.school_id=p_school AND g.enabled AND g.pedagogical_assignments_enabled AND g.pedagogical_classes_enabled) THEN
     v_caps:=v_caps||ARRAY['classes.create','classes.edit'];
   END IF;
   IF EXISTS(SELECT 1 FROM klasse_presence_private.institutional_staff_rollout g
     WHERE g.school_id=p_school AND g.enabled AND g.pedagogical_assignments_enabled AND g.pedagogical_assignment_changes_enabled) THEN
     v_caps:=v_caps||ARRAY['teachers.replace','teachers.remove'];
   END IF;
   IF EXISTS(SELECT 1 FROM klasse_presence_private.institutional_staff_rollout g
       WHERE g.school_id=p_school AND g.enabled AND g.pedagogical_assignments_enabled AND g.pedagogical_timetables_enabled) THEN
     v_caps:=v_caps||ARRAY['schedules.read','schedules.publish_initial'];
   END IF;
   IF EXISTS(SELECT 1 FROM klasse_presence_private.institutional_staff_rollout g
     WHERE g.school_id=p_school AND g.enabled AND g.pedagogical_assignments_enabled
       AND g.pedagogical_assignment_changes_enabled AND g.pedagogical_timetables_enabled AND g.pedagogical_timetable_sync_enabled) THEN
     v_caps:=v_caps||ARRAY['schedules.sync_assignments'];
     IF EXISTS(SELECT 1 FROM klasse_presence_private.institutional_staff_rollout g WHERE g.school_id=p_school AND g.pedagogical_timetable_editor_enabled) THEN
       v_caps:=v_caps||ARRAY['schedules.manage'];
     END IF;
   END IF;
   IF EXISTS (SELECT 1 FROM klasse_presence_private.institutional_staff_rollout g
       WHERE g.school_id=p_school AND g.enabled AND g.pedagogical_assignments_enabled AND g.pedagogical_students_enabled) THEN
     v_caps:=v_caps||ARRAY['students.read'];
   END IF;
   IF EXISTS (SELECT 1 FROM klasse_presence_private.institutional_staff_rollout g
       WHERE g.school_id=p_school AND g.enabled AND g.pedagogical_assignments_enabled AND g.pedagogical_attendance_enabled) THEN
     v_caps:=v_caps||ARRAY['attendance.read'];
   END IF;
   IF EXISTS (SELECT 1 FROM klasse_presence_private.institutional_staff_rollout g
       WHERE g.school_id=p_school AND g.enabled AND g.pedagogical_assignments_enabled AND g.pedagogical_lessons_enabled) THEN
     v_caps:=v_caps||ARRAY['lessons.review'];
   END IF;
   IF EXISTS (SELECT 1 FROM klasse_presence_private.institutional_staff_rollout g
       WHERE g.school_id=p_school AND g.enabled AND g.pedagogical_assignments_enabled AND g.pedagogical_academic_close_enabled AND g.pedagogical_grades_enabled AND g.pedagogical_attendance_enabled) THEN
     v_caps:=v_caps||ARRAY['academic.close'];
   END IF;
   IF EXISTS (SELECT 1 FROM klasse_presence_private.institutional_staff_rollout g
       WHERE g.school_id=p_school AND g.enabled AND g.pedagogical_assignments_enabled AND g.pedagogical_reports_enabled) THEN
     v_caps:=v_caps||ARRAY['reports.academic'];
   END IF;
   IF EXISTS (SELECT 1 FROM klasse_presence_private.institutional_staff_rollout g
       WHERE g.school_id=p_school AND g.enabled AND g.pedagogical_assignments_enabled AND g.pedagogical_calendar_read_enabled) THEN
     v_caps:=v_caps||ARRAY['calendar.read'];
   END IF;
   IF EXISTS (SELECT 1 FROM klasse_presence_private.institutional_staff_rollout g
       WHERE g.school_id=p_school AND g.enabled AND g.pedagogical_assignments_enabled AND g.pedagogical_calendar_manage_enabled AND g.pedagogical_calendar_read_enabled) THEN
     v_caps:=v_caps||ARRAY['calendar.manage'];
   END IF;
   IF EXISTS (SELECT 1 FROM klasse_presence_private.institutional_staff_rollout g
       WHERE g.school_id=p_school AND g.enabled AND g.pedagogical_assignments_enabled AND g.pedagogical_preferences_enabled) THEN
     v_caps:=v_caps||ARRAY['academic.settings.manage'];
   END IF;
   IF EXISTS (SELECT 1 FROM klasse_presence_private.institutional_staff_rollout g
       WHERE g.school_id=p_school AND g.enabled AND g.pedagogical_assignments_enabled AND g.pedagogical_teacher_workload_enabled) THEN
     v_caps:=v_caps||ARRAY['teachers.workload.manage'];
   END IF;
   IF EXISTS (SELECT 1 FROM klasse_presence_private.institutional_staff_rollout g
       WHERE g.school_id=p_school AND g.enabled AND g.pedagogical_assignments_enabled AND g.pedagogical_teacher_regimes_enabled) THEN
     v_caps:=v_caps||ARRAY['teachers.regime.manage'];
   END IF;
   IF EXISTS (SELECT 1 FROM klasse_presence_private.institutional_staff_rollout g
       WHERE g.school_id=p_school AND g.enabled AND g.pedagogical_assignments_enabled AND g.pedagogical_academic_documents_enabled) THEN
     v_caps:=v_caps||ARRAY['documents.academic.read','documents.academic.issue'];
   END IF;
   IF EXISTS (SELECT 1 FROM klasse_presence_private.institutional_staff_rollout g
       WHERE g.school_id=p_school AND g.enabled AND g.pedagogical_assignments_enabled AND g.pedagogical_exam_authoring_enabled AND g.pedagogical_exams_enabled) THEN
     v_caps:=v_caps||ARRAY['exams.author','exams.distribute','exams.print'];
   END IF;
 ELSE RETURN NULL;
 END CASE;
 RETURN jsonb_build_object('user_id',v_uid,'school_id',p_school,'membership_role',v_role,
   'portal',v_portal,'capabilities',to_jsonb(v_caps),'approved_route_templates','[]'::jsonb);
END $function$;

-- Separate read-boundary fixture; actual seven-policy attestation has its own PG17 suite.
CREATE FUNCTION klasse_private.pedagogical_read_boundary_ready() RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT coalesce(current_setting('test.boundary',true),'true')<>'false' $$;
REVOKE ALL ON FUNCTION klasse_private.pedagogical_read_boundary_ready() FROM PUBLIC,anon,authenticated,service_role;
-- Raw table privacy must remain closed even when distribution can project nominal fields.
GRANT SELECT ON public.escola_users TO authenticated;
ALTER TABLE public.alunos ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.matriculas ENABLE ROW LEVEL SECURITY;
CREATE POLICY fixture_legacy_student ON public.alunos FOR SELECT TO authenticated USING(NOT EXISTS(SELECT 1 FROM public.escola_users e WHERE e.user_id=auth.uid() AND e.papel='diretor_pedagogico'));
CREATE POLICY fixture_legacy_enrollment ON public.matriculas FOR SELECT TO authenticated USING(NOT EXISTS(SELECT 1 FROM public.escola_users e WHERE e.user_id=auth.uid() AND e.papel='diretor_pedagogico'));
CREATE TABLE public.fixture_full_writer_baseline AS SELECT oid,proowner,proacl,prosecdef,pronargdefaults FROM pg_proc WHERE oid IN ('public.provas_destinatarios(uuid,uuid,integer,text,uuid[],uuid,integer,integer)'::regprocedure,'public.klasse_save_academic_preferences_v1(uuid,text,integer,text,jsonb,uuid,boolean,boolean)'::regprocedure,'provas_private.provas_mutar(uuid,uuid,integer,text,jsonb)'::regprocedure);
