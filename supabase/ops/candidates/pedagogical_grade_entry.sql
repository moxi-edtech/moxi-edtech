-- FORWARD ONLY. Gate remains disabled until compatible web deployment and acceptance.
BEGIN;
SET LOCAL lock_timeout='5s';
DO $preflight$ BEGIN
 IF (SELECT md5(btrim(prosrc)) FROM pg_proc WHERE oid=to_regprocedure('public.lancar_notas_batch(uuid,uuid,uuid,uuid,integer,text,jsonb,boolean)')) IS DISTINCT FROM '1959d31fb9fa4bc9c9721e59a90882c4' THEN RAISE EXCEPTION 'PEDAGOGICAL_GRADE_BASELINE_CHANGED: public.lancar_notas_batch(uuid,uuid,uuid,uuid,integer,text,jsonb,boolean)'; END IF;
 IF (SELECT md5(btrim(prosrc)) FROM pg_proc WHERE oid=to_regprocedure('klasse_private.institutional_membership_authority(uuid)')) IS DISTINCT FROM '78afd245f4472f32147d59532f51ee4d' THEN RAISE EXCEPTION 'PEDAGOGICAL_GRADE_BASELINE_CHANGED: klasse_private.institutional_membership_authority(uuid)'; END IF;
 IF (SELECT md5(btrim(prosrc)) FROM pg_proc WHERE oid=to_regprocedure('public.klasse_professor_grade_save_v1(uuid,uuid,uuid,uuid,uuid,integer,text,jsonb,text)')) IS DISTINCT FROM 'c449a8ce8e01c84a4c2fffba6bd63208' THEN RAISE EXCEPTION 'PEDAGOGICAL_GRADE_BASELINE_CHANGED: public.klasse_professor_grade_save_v1(uuid,uuid,uuid,uuid,uuid,integer,text,jsonb,text)'; END IF;
 IF (SELECT md5(btrim(prosrc)) FROM pg_proc WHERE oid=to_regprocedure('public.klasse_pedagogical_grade_read_v1(uuid,text,jsonb)')) IS DISTINCT FROM '98295097c3de08923138b50dbfce6f38' THEN RAISE EXCEPTION 'PEDAGOGICAL_GRADE_BASELINE_CHANGED: public.klasse_pedagogical_grade_read_v1(uuid,text,jsonb)'; END IF;
 IF (SELECT md5(btrim(prosrc)) FROM pg_proc WHERE oid=to_regprocedure('klasse_private.has_academic_capability(uuid,text)')) IS DISTINCT FROM '988d373ea28ca0297e46c228fee83277' THEN RAISE EXCEPTION 'PEDAGOGICAL_GRADE_BASELINE_CHANGED: klasse_private.has_academic_capability(uuid,text)'; END IF;
 IF (SELECT md5(btrim(prosrc)) FROM pg_proc WHERE oid=to_regprocedure('internal.raa_general_period_components_v1(jsonb,integer)')) IS DISTINCT FROM '19d592b6ceb375e9208ee41608189ca8' OR (SELECT md5(btrim(prosrc)) FROM pg_proc WHERE oid=to_regprocedure('public.guard_grade_period_source_and_window()')) IS DISTINCT FROM '422242fb9e0b5f0171f890e9b827613a' THEN RAISE EXCEPTION 'PEDAGOGICAL_RAA_BASELINE_CHANGED'; END IF;
 IF EXISTS(SELECT 1 FROM information_schema.columns WHERE table_schema='klasse_presence_private' AND table_name='institutional_staff_rollout' AND column_name='pedagogical_grade_write_enabled') THEN RAISE EXCEPTION 'PEDAGOGICAL_GRADE_GATE_ALREADY_EXISTS'; END IF;
END $preflight$;
ALTER TABLE klasse_presence_private.institutional_staff_rollout ADD COLUMN pedagogical_grade_write_enabled boolean NOT NULL DEFAULT false;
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
     IF EXISTS(SELECT 1 FROM klasse_presence_private.institutional_staff_rollout g WHERE g.school_id=p_school AND g.enabled AND g.pedagogical_grades_enabled AND g.pedagogical_grade_write_enabled) THEN
       v_caps:=v_caps||ARRAY['grades.write'];
     END IF;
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

CREATE OR REPLACE FUNCTION klasse_private.has_academic_capability(p_school uuid, p_cap text)
 RETURNS boolean
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
 SELECT coalesce(p_school=public.current_tenant_escola_id()
   AND p_cap IN ('dashboard.read','academic.summary','curriculum.read','curriculum.manage','classes.read','classes.create','classes.edit','teachers.read','teachers.assign','teachers.replace','teachers.remove','teachers.workload.manage','teachers.regime.manage','schedules.read','schedules.publish_initial','schedules.sync_assignments','schedules.manage','grades.read','grades.reopen','grades.write','exams.read','exams.review','exams.approve','exams.author','exams.distribute','exams.print','students.read','attendance.read','lessons.review','academic.close','reports.academic','calendar.read','calendar.manage','academic.settings.manage','documents.academic.read','documents.academic.issue')
   AND a->>'user_id'=auth.uid()::text AND a->>'school_id'=p_school::text
   AND a->>'membership_role'='diretor_pedagogico' AND a->'capabilities' ? p_cap,false)
 FROM (SELECT public.klasse_institutional_membership_authority(p_school) a) q
$function$;

-- Private operations run under the existing exact-scope grade reader/writer.
-- They are not a second grade writer and are not executable by client roles.
CREATE FUNCTION klasse_private.pedagogical_grade_entry_context(p_school uuid,p_year uuid,p_turma uuid,p_subject uuid,p_offering uuid,p_term integer,p_write boolean)
RETURNS jsonb LANGUAGE plpgsql SET search_path='' AS $ctx$
DECLARE v record; v_period record; v_components jsonb; v_component jsonb; v_key text; v_code text; v_actual text; v_n integer; v_codes jsonb:='{}'; v_weights jsonb:='{}'; v_scale text; v_max integer; v_readonly boolean; v_model text; v_marked boolean; v_required text[];
BEGIN
 IF NOT coalesce(public.klasse_auth_session_live(),false) OR NOT klasse_private.has_academic_capability(p_school,'grades.write') OR p_year IS NULL OR p_turma IS NULL OR p_subject IS NULL OR p_offering IS NULL OR p_term IS NULL OR p_term NOT BETWEEN 1 AND 3
 THEN RAISE EXCEPTION 'PEDAGOGICAL_GRADE_WRITE_FORBIDDEN' USING ERRCODE='42501'; END IF;
 IF p_write THEN
  PERFORM 1 FROM public.turmas t JOIN public.anos_letivos y ON y.id=t.session_id AND y.escola_id=t.escola_id
   JOIN public.turma_disciplinas td ON td.turma_id=t.id AND td.escola_id=t.escola_id
   JOIN public.curso_matriz cm ON cm.id=td.curso_matriz_id AND cm.escola_id=td.escola_id
   JOIN public.curso_curriculos cc ON cc.id=cm.curso_curriculo_id AND cc.escola_id=cm.escola_id
   WHERE t.escola_id=p_school AND t.id=p_turma AND y.id=p_year AND td.id=p_offering AND cm.disciplina_id=p_subject
   FOR SHARE OF t,y,td,cm,cc NOWAIT;
  IF NOT FOUND THEN RAISE EXCEPTION 'PEDAGOGICAL_GRADE_SCOPE' USING ERRCODE='42501'; END IF;
 END IF;
 SELECT t.status_fecho,t.ano_letivo,td.avaliacao_modelo_snapshot AS snapshot,td.periodos_ativos
 INTO v FROM public.turmas t JOIN public.anos_letivos y ON y.id=t.session_id AND y.escola_id=t.escola_id
  JOIN public.turma_disciplinas td ON td.turma_id=t.id AND td.escola_id=t.escola_id
  JOIN public.curso_matriz cm ON cm.id=td.curso_matriz_id AND cm.escola_id=td.escola_id
   AND cm.curso_id=t.curso_id AND cm.classe_id=t.classe_id AND cm.ativo IS TRUE
  JOIN public.curso_curriculos cc ON cc.id=cm.curso_curriculo_id AND cc.escola_id=cm.escola_id AND cc.ano_letivo_id=y.id AND cc.status='published'
 WHERE t.escola_id=p_school AND t.id=p_turma AND y.id=p_year AND t.ano_letivo_id=y.id AND t.ano_letivo=y.ano
 AND y.ativo IS TRUE AND y.arquivado_em IS NULL AND t.status_validacao='ativo' AND td.id=p_offering AND cm.disciplina_id=p_subject
 AND cc_security.allowed_turma(p_school,t.id,t.ano_letivo)
 AND NOT EXISTS(SELECT 1 FROM public.turma_disciplinas td2 JOIN public.curso_matriz cm2 ON cm2.id=td2.curso_matriz_id AND cm2.escola_id=td2.escola_id AND cm2.ativo IS TRUE AND cm2.curso_id=t.curso_id AND cm2.classe_id=t.classe_id
 JOIN public.curso_curriculos cc2 ON cc2.id=cm2.curso_curriculo_id AND cc2.escola_id=cm2.escola_id AND cc2.status='published' AND cc2.ano_letivo_id=y.id
 WHERE td2.escola_id=p_school AND td2.turma_id=t.id AND td2.id<>td.id AND cm2.disciplina_id=p_subject);
 IF NOT FOUND OR NOT klasse_private.has_academic_capability(p_school,'grades.write') THEN RAISE EXCEPTION 'PEDAGOGICAL_GRADE_SCOPE' USING ERRCODE='42501'; END IF;
 IF cardinality(v.periodos_ativos)>0 AND NOT p_term=ANY(v.periodos_ativos) THEN RAISE EXCEPTION 'GRADE_DISCIPLINE_INACTIVE_TRIMESTER' USING ERRCODE='23514'; END IF;
 IF v.snapshot->>'tipo' IS DISTINCT FROM 'trimestral' OR v.snapshot->>'version' IS DISTINCT FROM '1' OR coalesce(v.snapshot->>'estado','') NOT IN ('resolvido','configuracao_legada')
 THEN RAISE EXCEPTION 'PEDAGOGICAL_GRADE_MODEL_NOT_SUPPORTED' USING ERRCODE='23514'; END IF;
 SELECT p.id,p.data_inicio,p.data_fim,p.trava_notas_em,p.offering_id,p.source_template_id,p.source_item_id
 INTO STRICT v_period FROM public.periodos_letivos p WHERE p.escola_id=p_school AND p.ano_letivo_id=p_year AND p.tipo='TRIMESTRE' AND p.numero=p_term AND p.offering_id IS NULL;
 IF v_period.offering_id IS NOT NULL OR v_period.data_inicio IS NULL OR v_period.data_fim IS NULL OR v_period.data_inicio>v_period.data_fim OR (v.ano_letivo>=2026 AND (v_period.source_template_id IS NULL OR v_period.source_item_id IS NULL OR internal.med_class_profile_id(p_school,p_turma,p_year,v_period.id) IS NULL))
 THEN RAISE EXCEPTION 'OFFICIAL_CALENDAR_NOT_RECONCILED' USING ERRCODE='23514'; END IF;
 v_readonly:=v.status_fecho IS DISTINCT FROM 'ABERTO' OR public.academic_grade_window_state(v_period.data_inicio,v_period.data_fim,v_period.trava_notas_em,now()) IS DISTINCT FROM 'current';
 IF p_write AND v_readonly THEN RAISE EXCEPTION 'ACADEMIC_PERIOD_LOCKED' USING ERRCODE='23514'; END IF;
 -- Frozen period rules are authoritative; never use the term-1 fallback for a marked offer.
 v_marked:=coalesce(v.snapshot->'formula' ? 'raa_106_26_periods',false);
 IF v_marked THEN
  v_required:=internal.raa_general_period_components_v1(v.snapshot,p_term);
  IF coalesce(cardinality(v_required),0)=0 THEN RAISE EXCEPTION 'RAA_PERIOD_CONTRACT_INVALID' USING ERRCODE='23514'; END IF;
  v_components:=v.snapshot->'formula'->'raa_106_26_periods'->p_term::text;
  v_model:=CASE WHEN p_term=3 AND v.snapshot->'regras'->>'raa_profile'='exam_class' THEN 'deferred' ELSE 'period' END;
 ELSE
  v_components:=CASE WHEN jsonb_typeof(v.snapshot->'componentes')='array' THEN v.snapshot->'componentes' ELSE v.snapshot->'componentes'->'componentes' END;
  v_model:='legacy';
 END IF;
 IF jsonb_typeof(v_components) IS DISTINCT FROM 'array' THEN RAISE EXCEPTION 'PEDAGOGICAL_GRADE_MODEL_NOT_SUPPORTED' USING ERRCODE='23514'; END IF;
 FOR v_component IN SELECT value FROM jsonb_array_elements(v_components) WHERE coalesce(value->>'ativo','true')<>'false' LOOP
  v_code:=upper(btrim(v_component->>'code')); v_key:=CASE WHEN v_code='PT' THEN 'NPT' ELSE v_code END;
  IF v_key IS NULL OR v_key NOT IN ('MAC','NPP','NPT') OR v_codes ? v_key OR jsonb_typeof(v_component->'peso') IS DISTINCT FROM 'number' OR (v_component->>'peso')::numeric<=0
  THEN RAISE EXCEPTION 'PEDAGOGICAL_GRADE_MODEL_NOT_SUPPORTED' USING ERRCODE='23514'; END IF;
  IF v_key='NPT' THEN
   SELECT count(*),min(av.tipo) INTO v_n,v_actual FROM public.avaliacoes av WHERE av.escola_id=p_school AND av.turma_disciplina_id=p_offering AND av.ano_letivo=v.ano_letivo AND av.trimestre=p_term AND av.tipo IN ('PT','NPT');
   IF v_n>1 THEN RAISE EXCEPTION 'GRADE_COMPONENT_AMBIGUOUS' USING ERRCODE='23514'; END IF;
   v_code:=coalesce(v_actual,'NPT');
  END IF;
  v_codes:=v_codes||jsonb_build_object(v_key,v_code);v_weights:=v_weights||jsonb_build_object(v_key,(v_component->>'peso')::numeric);
 END LOOP;
 IF v_marked AND (SELECT array_agg(k ORDER BY k) FROM jsonb_object_keys(v_codes) k) IS DISTINCT FROM (SELECT array_agg(c ORDER BY c) FROM unnest(v_required) c) THEN RAISE EXCEPTION 'RAA_PERIOD_CONTRACT_INVALID' USING ERRCODE='23514'; END IF;
 IF v_codes='{}'::jsonb THEN RAISE EXCEPTION 'PEDAGOGICAL_GRADE_MODEL_NOT_SUPPORTED' USING ERRCODE='23514'; END IF;
 v_scale:=public.resolve_regime_academico(p_turma)->>'escala';
 v_max:=CASE v_scale WHEN 'quantitativa_primario' THEN 10 WHEN 'quantitativa_secundario' THEN 20 ELSE NULL END;
 IF v_max IS NULL THEN RAISE EXCEPTION 'PEDAGOGICAL_GRADE_MODEL_NOT_SUPPORTED' USING ERRCODE='23514'; END IF;
 RETURN jsonb_build_object('codes',v_codes,'peso_por_tipo',v_weights,'componentes_ativos',(SELECT jsonb_agg(k ORDER BY k) FROM jsonb_object_keys(v_codes) k),'nota_maxima',v_max,'nota_corte',v_max/2,'escala',v_scale,'media_modo',v_model,'read_only',v_readonly,'ano',v.ano_letivo,'period',v_period.id);
END $ctx$;
REVOKE ALL ON FUNCTION klasse_private.pedagogical_grade_entry_context(uuid,uuid,uuid,uuid,uuid,integer,boolean) FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION klasse_private.pedagogical_grade_entry_read(p_school uuid,p_mode text,p_filters jsonb)
RETURNS jsonb LANGUAGE plpgsql SET search_path='' AS $entry$
DECLARE v_year uuid; v_turma uuid; v_subject uuid; v_offering uuid; v_term integer; v_offset integer; v_ctx jsonb; v_items jsonb; v_periods jsonb; v_more boolean;
BEGIN
 IF NOT klasse_private.has_academic_capability(p_school,'grades.write') THEN RAISE EXCEPTION 'PEDAGOGICAL_GRADE_WRITE_FORBIDDEN' USING ERRCODE='42501'; END IF;
 IF jsonb_typeof(p_filters) IS DISTINCT FROM 'object' OR EXISTS(SELECT 1 FROM jsonb_each(p_filters) f WHERE f.key NOT IN ('year','turma','subject','offering','term','offset') OR CASE WHEN f.key IN ('term','offset') THEN jsonb_typeof(f.value)<>'number' ELSE jsonb_typeof(f.value)<>'string' END)
 THEN RAISE EXCEPTION 'PEDAGOGICAL_GRADE_FILTER_INVALID' USING ERRCODE='22023'; END IF;
 v_year:=(p_filters->>'year')::uuid;v_turma:=(p_filters->>'turma')::uuid;v_subject:=(p_filters->>'subject')::uuid;v_offering:=(p_filters->>'offering')::uuid;
 v_term:=(p_filters->>'term')::integer;v_offset:=coalesce((p_filters->>'offset')::integer,0);
 IF v_offset NOT BETWEEN 0 AND 10000 OR NOT EXISTS(SELECT 1 FROM public.anos_letivos y WHERE y.escola_id=p_school AND y.id=v_year AND y.ativo AND y.arquivado_em IS NULL)
 THEN RAISE EXCEPTION 'PEDAGOGICAL_GRADE_SCOPE' USING ERRCODE='42501'; END IF;
 IF p_mode='entry_classes' THEN
  WITH r AS (SELECT t.id,t.nome,t.turno,row_number() OVER(ORDER BY t.nome,t.id) rn FROM public.turmas t JOIN public.anos_letivos y ON y.id=t.session_id AND y.escola_id=t.escola_id WHERE t.escola_id=p_school AND t.session_id=v_year AND t.ano_letivo_id=y.id AND t.ano_letivo=y.ano AND t.status_validacao='ativo' AND cc_security.allowed_turma(p_school,t.id,t.ano_letivo) ORDER BY t.nome,t.id LIMIT 101 OFFSET v_offset)
  SELECT coalesce(jsonb_agg(to_jsonb(r)-'rn' ORDER BY rn) FILTER(WHERE rn<=v_offset+100),'[]'::jsonb),count(*)>100 INTO v_items,v_more FROM r;
  RETURN jsonb_build_object('items',v_items,'has_more',v_more,'ano_letivo_id',v_year);
 END IF;
 IF NOT EXISTS(SELECT 1 FROM public.turmas t JOIN public.anos_letivos y ON y.id=t.session_id AND y.escola_id=t.escola_id WHERE t.escola_id=p_school AND t.id=v_turma AND t.session_id=v_year AND t.ano_letivo_id=y.id AND t.ano_letivo=y.ano AND t.status_validacao='ativo' AND cc_security.allowed_turma(p_school,t.id,t.ano_letivo))
 THEN RAISE EXCEPTION 'PEDAGOGICAL_GRADE_SCOPE' USING ERRCODE='42501'; END IF;
 IF p_mode='entry_subjects' THEN
  SELECT coalesce(jsonb_agg(jsonb_build_object('id',td.id,'disciplina',jsonb_build_object('id',d.id,'nome',d.nome),'meta',jsonb_build_object('periodos_ativos',td.periodos_ativos)) ORDER BY d.nome,td.id),'[]'::jsonb) INTO v_items
  FROM public.turmas t JOIN public.turma_disciplinas td ON td.turma_id=t.id AND td.escola_id=t.escola_id
   JOIN public.curso_matriz cm ON cm.id=td.curso_matriz_id AND cm.escola_id=td.escola_id AND cm.ativo AND cm.curso_id=t.curso_id AND cm.classe_id=t.classe_id
   JOIN public.curso_curriculos cc ON cc.id=cm.curso_curriculo_id AND cc.escola_id=cm.escola_id AND cc.ano_letivo_id=v_year AND cc.status='published'
   JOIN public.disciplinas_catalogo d ON d.id=cm.disciplina_id AND d.escola_id=cm.escola_id
  WHERE t.id=v_turma AND t.escola_id=p_school AND t.session_id=v_year;
  IF jsonb_array_length(v_items)>200 OR EXISTS(SELECT 1 FROM jsonb_array_elements(v_items) e GROUP BY e->'disciplina'->>'id' HAVING count(*)>1) THEN RAISE EXCEPTION 'GRADE_DISCIPLINE_AMBIGUOUS' USING ERRCODE='23514'; END IF;
  SELECT jsonb_agg(jsonb_build_object('id',p.id,'numero',p.numero) ORDER BY p.numero) INTO v_periods FROM public.periodos_letivos p WHERE p.escola_id=p_school AND p.ano_letivo_id=v_year AND p.tipo='TRIMESTRE' AND p.offering_id IS NULL;
  IF jsonb_array_length(v_periods) IS DISTINCT FROM 3 THEN RAISE EXCEPTION 'GRADE_PERIOD_UNRESOLVED' USING ERRCODE='23514'; END IF;
  RETURN jsonb_build_object('items',v_items,'periodos',v_periods);
 END IF;
 IF p_mode IS DISTINCT FROM 'entry_roster' THEN RAISE EXCEPTION 'PEDAGOGICAL_GRADE_FILTER_INVALID' USING ERRCODE='22023'; END IF;
 v_ctx:=klasse_private.pedagogical_grade_entry_context(p_school,v_year,v_turma,v_subject,v_offering,v_term,false);
 IF EXISTS(SELECT 1 FROM public.matriculas m WHERE m.escola_id=p_school AND m.turma_id=v_turma AND m.session_id=v_year AND m.ativo GROUP BY m.aluno_id HAVING count(*)>1) THEN RAISE EXCEPTION 'GRADE_ENROLLMENT_AMBIGUOUS' USING ERRCODE='23514'; END IF;
 WITH roster AS (
  SELECT m.id,m.aluno_id,al.nome,m.numero_chamada
  FROM public.matriculas m JOIN public.alunos al ON al.id=m.aluno_id AND al.escola_id=m.escola_id
  WHERE m.escola_id=p_school AND m.turma_id=v_turma AND m.session_id=v_year AND m.ativo IS TRUE AND al.deleted_at IS NULL
    AND cc_security.allowed_aluno(p_school,al.id) AND internal.matricula_curricular_eligible_v1(p_school,m.id,v_offering)
  ORDER BY m.numero_chamada NULLS LAST,m.id LIMIT 51 OFFSET v_offset
 ), projected AS (
  SELECT r.*,row_number() OVER(ORDER BY r.numero_chamada NULLS LAST,r.id) rn,
   marks.versions,coalesce(marks.is_isento,false) is_isento
  FROM roster r CROSS JOIN LATERAL (
   SELECT jsonb_object_agg(c.key,CASE WHEN n.id IS NULL THEN 'null'::jsonb ELSE jsonb_build_object('id',n.id,'updated_at',n.updated_at,'valor',n.valor,'is_isento',n.is_isento) END) versions,
    bool_or(n.is_isento) is_isento
   FROM jsonb_each_text(v_ctx->'codes') c
   LEFT JOIN public.avaliacoes av ON av.escola_id=p_school AND av.turma_disciplina_id=v_offering AND av.ano_letivo=(v_ctx->>'ano')::integer AND av.trimestre=v_term AND av.tipo=c.value
   LEFT JOIN public.notas n ON n.escola_id=p_school AND n.matricula_id=r.id AND n.avaliacao_id=av.id
  ) marks
 )
 SELECT coalesce(jsonb_agg(jsonb_build_object('aluno_id',r.aluno_id,'matricula_id',r.id,'nome',r.nome,'numero_chamada',r.numero_chamada,
 'mac',r.versions->'MAC'->'valor','npp',r.versions->'NPP'->'valor','npt',r.versions->'NPT'->'valor','is_isento',r.is_isento,'versions',r.versions) ORDER BY rn) FILTER(WHERE rn<=50),'[]'::jsonb),count(*)>50 INTO v_items,v_more FROM projected r;
 RETURN jsonb_build_object('items',v_items,'has_more',v_more,'meta',v_ctx-ARRAY['ano','period']);
END $entry$;
REVOKE ALL ON FUNCTION klasse_private.pedagogical_grade_entry_read(uuid,text,jsonb) FROM PUBLIC,anon,authenticated,service_role;

CREATE OR REPLACE FUNCTION public.lancar_notas_batch(p_escola_id uuid, p_turma_id uuid, p_disciplina_id uuid, p_turma_disciplina_id uuid, p_trimestre integer, p_tipo_avaliacao text, p_notas jsonb, p_is_isento boolean DEFAULT false)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'auth'
AS $function$
DECLARE
  v_actor_id uuid := public.safe_auth_uid();
  v_claims jsonb := '{}'::jsonb;
  v_is_service_role boolean := false;
  v_is_staff boolean := false;
  v_pedagogical boolean := false;
  v_pedagogical_context jsonb;
  v_can_write_pending boolean := false;
  v_professor_id uuid;
  v_turma record;
  v_turma_disciplina record;
  v_assessment_type text;
  v_stage_snapshot jsonb;
  v_disciplina_matriz_id uuid;
  v_ano_ativo boolean := false;
  v_hist_mat uuid;
  v_periodo_letivo_id uuid;
  v_regime jsonb;
  v_escala text;
  v_nota_max numeric(6,2);
  v_avaliacao_id uuid;
  v_matricula_id uuid;
  v_aluno_id uuid;
  v_valor numeric;
  v_rows_to_upsert jsonb[] := '{}';
  nota_record jsonb;
  v_inserted_count bigint := 0;
  v_updated_count bigint := 0;
  v_portal text := 'professor';
  v_guarded boolean := false;
  v_versions jsonb := '{}'::jsonb;
BEGIN
  BEGIN
    v_claims := COALESCE(NULLIF(current_setting('request.jwt.claims', true), '')::jsonb, '{}'::jsonb);
  EXCEPTION WHEN OTHERS THEN
    v_claims := '{}'::jsonb;
  END;

  v_is_service_role :=
    COALESCE(NULLIF(current_setting('request.jwt.claim.role', true), ''), '') = 'service_role'
    OR COALESCE(v_claims->>'role', '') = 'service_role';

  IF p_notas IS NULL OR jsonb_typeof(p_notas) IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'DATA: O lote de notas deve ser um array.';
  END IF;

  IF jsonb_array_length(p_notas) < 1 OR jsonb_array_length(p_notas) > 50 THEN
    RAISE EXCEPTION 'DATA: O lote de notas deve conter entre 1 e 50 alunos.';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM (
      SELECT item->>'aluno_id' AS aluno_id
      FROM jsonb_array_elements(p_notas) AS item
      GROUP BY item->>'aluno_id'
      HAVING count(*) > 1
    ) duplicated
  ) THEN
    RAISE EXCEPTION 'DATA: O lote contém aluno_id duplicado.';
  END IF;

  SELECT COALESCE(bool_or(value ? 'expected'), false) INTO v_guarded FROM jsonb_array_elements(p_notas);

  IF p_trimestre NOT BETWEEN 1 AND 3 THEN
    RAISE EXCEPTION 'DATA: Trimestre inválido.';
  END IF;

  IF NULLIF(btrim(COALESCE(p_tipo_avaliacao, '')), '') IS NULL
     OR length(btrim(p_tipo_avaliacao)) > 40 THEN
    RAISE EXCEPTION 'DATA: Tipo de avaliação inválido.';
  END IF;

  IF NOT v_is_service_role THEN
    IF v_actor_id IS NULL THEN
      RAISE EXCEPTION 'AUTH: Utilizador não autenticado.';
    END IF;

    IF public.current_tenant_escola_id() IS DISTINCT FROM p_escola_id THEN
      RAISE EXCEPTION 'AUTH: Escola fora do tenant ativo.';
    END IF;

    SELECT EXISTS(SELECT 1 FROM public.escola_users eu WHERE eu.escola_id=p_escola_id AND eu.user_id=v_actor_id AND eu.tenant_type='k12' AND eu.papel='diretor_pedagogico') INTO v_pedagogical;
    IF v_pedagogical THEN
      IF NOT klasse_private.has_academic_capability(p_escola_id,'grades.write') OR p_is_isento IS DISTINCT FROM false OR NOT v_guarded THEN
        RAISE EXCEPTION 'PEDAGOGICAL_GRADE_WRITE_FORBIDDEN' USING ERRCODE='42501'; END IF;
      v_is_staff:=true;
    ELSE
    v_is_staff := public.user_has_role_in_school(
      p_escola_id,
      ARRAY[
        'secretaria',
        'secretaria_financeiro',
        'admin_financeiro',
        'admin_secretaria',
        'admin_secretario',
        'admin',
        'admin_escola',
        'staff_admin',
        'diretor'
      ]
    );

    -- The existing staff set includes financial roles. Those roles must
    -- NOT gain new powers over a pending academic record.
    -- user_has_role_in_school expands 'secretaria' to financial roles.
    -- For an exceptional pending-grade write we intentionally use exact roles.
    v_can_write_pending := EXISTS (
      SELECT 1 FROM public.escola_users eu
      WHERE eu.escola_id = p_escola_id AND eu.user_id = v_actor_id
        AND eu.papel IN ('secretaria','admin_secretaria','admin_secretario','admin_financeiro','admin','admin_escola','staff_admin','diretor')
    );

    END IF;
    IF NOT v_is_staff THEN
      IF NOT public.klasse_identity_legacy_role_allowed(p_escola_id,'teacher') THEN
        RAISE EXCEPTION 'TEACHING_ACCESS_BLOCKED' USING ERRCODE='42501';
      END IF;
      SELECT p.id
      INTO v_professor_id
      FROM public.professores p
      WHERE p.profile_id = v_actor_id
        AND p.escola_id = p_escola_id
      LIMIT 1;

      IF v_professor_id IS NULL THEN
        RAISE EXCEPTION 'AUTH: Professor não encontrado para este utilizador.';
      END IF;
    ELSE
      v_portal := CASE WHEN v_pedagogical THEN 'admin' ELSE 'secretaria' END;
    END IF;
  ELSE
    v_portal := 'service_role';
  END IF;

  SELECT
    t.id,
    t.escola_id,
    t.session_id,
    t.ano_letivo,
    t.status_fecho
  INTO v_turma
  FROM public.turmas t
  WHERE t.id = p_turma_id
    AND t.escola_id = p_escola_id;

  IF v_turma.id IS NULL THEN
    RAISE EXCEPTION 'DATA: Turma não encontrada.';
  END IF;

  IF v_pedagogical THEN
    v_pedagogical_context:=klasse_private.pedagogical_grade_entry_context(p_escola_id,v_turma.session_id,p_turma_id,p_disciplina_id,p_turma_disciplina_id,p_trimestre,true);
    IF NOT EXISTS(SELECT 1 FROM jsonb_each_text(v_pedagogical_context->'codes') c WHERE c.value=p_tipo_avaliacao) THEN
      RAISE EXCEPTION 'PEDAGOGICAL_GRADE_COMPONENT_FORBIDDEN' USING ERRCODE='42501'; END IF;
  END IF;

  IF v_turma.session_id IS NULL THEN
    RAISE EXCEPTION 'DATA: Turma sem vínculo ao ano letivo canónico.';
  END IF;

  SELECT COALESCE(al.ativo, false)
  INTO v_ano_ativo
  FROM public.anos_letivos al
  WHERE al.id = v_turma.session_id
    AND al.escola_id = p_escola_id
    AND al.ano = v_turma.ano_letivo;

  IF NOT COALESCE(v_ano_ativo, false) THEN
    IF jsonb_array_length(p_notas) <> 1 OR v_is_service_role THEN
      RAISE EXCEPTION 'ACADEMIC_YEAR_READ_ONLY: só correção histórica individual autorizada'
        USING ERRCODE='42501';
    END IF;
    SELECT m.id INTO v_hist_mat
    FROM public.matriculas m
    WHERE m.escola_id=p_escola_id AND m.turma_id=p_turma_id
      AND m.session_id=v_turma.session_id
      AND m.aluno_id=(p_notas->0->>'aluno_id')::uuid
      AND public.can_write_historical_grade(p_escola_id,m.id,v_actor_id)
    LIMIT 1;
    IF v_hist_mat IS NULL THEN
      RAISE EXCEPTION 'ACADEMIC_YEAR_READ_ONLY: autorização histórica individual inexistente'
        USING ERRCODE='42501';
    END IF;
  END IF;

  SELECT
    td.id,
    td.professor_id,
    td.curso_matriz_id,
    td.periodos_ativos
  INTO v_turma_disciplina
  FROM public.turma_disciplinas td
  WHERE td.id = p_turma_disciplina_id
    AND td.escola_id = p_escola_id
    AND td.turma_id = p_turma_id;

  IF v_turma_disciplina.id IS NULL THEN
    RAISE EXCEPTION 'DATA: Disciplina não atribuída a esta turma.';
  END IF;
  IF COALESCE(cardinality(v_turma_disciplina.periodos_ativos),0) > 0
     AND NOT p_trimestre = ANY(v_turma_disciplina.periodos_ativos) THEN
    RAISE EXCEPTION 'DATA: Disciplina não lecionada neste trimestre.';
  END IF;

  SELECT cm.disciplina_id
  INTO v_disciplina_matriz_id
  FROM public.curso_matriz cm
  WHERE cm.id = v_turma_disciplina.curso_matriz_id
    AND cm.escola_id = p_escola_id;

  IF v_disciplina_matriz_id IS DISTINCT FROM p_disciplina_id THEN
    RAISE EXCEPTION 'DATA: A disciplina não corresponde à matriz atribuída à turma.';
  END IF;

  IF NOT v_is_service_role AND NOT v_is_staff THEN
    IF v_turma_disciplina.professor_id IS DISTINCT FROM v_professor_id THEN
      IF NOT EXISTS (
        SELECT 1
        FROM public.turma_disciplinas_professores tdp
        WHERE tdp.escola_id = p_escola_id
          AND tdp.turma_id = p_turma_id
          AND tdp.disciplina_id = p_disciplina_id
          AND tdp.professor_id = v_professor_id
      ) THEN
        RAISE EXCEPTION 'AUTH: Professor não atribuído a esta disciplina/turma.';
      END IF;
    END IF;
  END IF;

  IF NOT v_is_service_role AND NOT v_is_staff AND NOT v_guarded THEN
    RAISE EXCEPTION 'GRADE_REVISION_REQUIRED: recarregue a pauta antes de guardar.' USING ERRCODE = '40001';
  END IF;

  -- Stage is a typed curricular offering, never a caller-selected grade type.
  v_assessment_type := internal.raa_offering_assessment_type_v1(p_escola_id,v_turma_disciplina.curso_matriz_id);
  IF v_assessment_type = 'estagio' THEN
    IF EXISTS(SELECT 1 FROM pg_catalog.pg_constraint
      WHERE conrelid='public.modelos_avaliacao'::regclass
        AND conname='raa_typed_model_default_activation_gate_v1') THEN
      RAISE EXCEPTION 'RAA_STAGE_ACTIVATION_PENDING' USING ERRCODE='23514';
    END IF;
    -- Match preparation lock order: turma then offering. Recheck the context
    -- and assignment after waiting; no stale snapshot may authorize a grade.
    PERFORM 1 FROM public.turmas t JOIN public.anos_letivos y
      ON y.id=t.session_id AND y.escola_id=t.escola_id
      WHERE t.id=p_turma_id AND t.escola_id=p_escola_id
        AND t.session_id=v_turma.session_id AND t.ano_letivo=v_turma.ano_letivo
        AND t.status_fecho='ABERTO' AND y.ativo IS TRUE
      FOR SHARE OF t,y;
    IF NOT FOUND THEN RAISE EXCEPTION 'RAA_STAGE_YEAR_LOCKED' USING ERRCODE='23514'; END IF;
    SELECT td.avaliacao_modelo_snapshot INTO v_stage_snapshot
      FROM public.turma_disciplinas td
      WHERE td.id=p_turma_disciplina_id AND td.escola_id=p_escola_id AND td.turma_id=p_turma_id
        AND td.curso_matriz_id=v_turma_disciplina.curso_matriz_id
        AND td.professor_id IS NOT DISTINCT FROM v_turma_disciplina.professor_id
        AND td.periodos_ativos IS NOT DISTINCT FROM v_turma_disciplina.periodos_ativos
      FOR SHARE;
    IF NOT FOUND OR v_stage_snapshot->>'tipo' IS DISTINCT FROM 'estagio'
      OR v_stage_snapshot->>'estado' IS DISTINCT FROM 'resolvido'
      OR internal.raa_offering_assessment_type_v1(p_escola_id,v_turma_disciplina.curso_matriz_id) IS DISTINCT FROM 'estagio'
    THEN RAISE EXCEPTION 'RAA_STAGE_MODEL_REQUIRED' USING ERRCODE='23514'; END IF;
    -- Professional records are not an extension of financial permissions.
    IF v_is_service_role OR (v_is_staff AND NOT EXISTS(
      SELECT 1 FROM public.escola_users eu WHERE eu.escola_id=p_escola_id AND eu.user_id=v_actor_id
      AND eu.papel IN ('secretaria','admin_secretaria','admin_secretario','admin','admin_escola','staff_admin','diretor')
    )) THEN RAISE EXCEPTION 'RAA_STAGE_FORBIDDEN' USING ERRCODE='42501'; END IF;
    -- Stage preparation requires active enrolment; do not inherit the generic
    -- pending/historical staff exception for this new professional path.
    v_can_write_pending := false;
  ELSIF EXISTS(SELECT 1 FROM public.turma_disciplinas td WHERE td.id=p_turma_disciplina_id
    AND td.escola_id=p_escola_id AND td.avaliacao_modelo_snapshot->>'tipo'='estagio') THEN
    RAISE EXCEPTION 'RAA_STAGE_CONTEXT_INVALID' USING ERRCODE='23514';
  END IF;

  SELECT pl.id
  INTO v_periodo_letivo_id
  FROM public.periodos_letivos pl
  WHERE pl.escola_id = p_escola_id
    AND pl.ano_letivo_id = v_turma.session_id
    AND pl.tipo = 'TRIMESTRE'
    AND pl.numero = p_trimestre
    AND pl.offering_id IS NULL
  LIMIT 1;

  IF v_periodo_letivo_id IS NULL THEN
    RAISE EXCEPTION 'DATA: Período letivo não encontrado para o ano selecionado.';
  END IF;

  v_regime := public.resolve_regime_academico(p_turma_id);
  v_escala := COALESCE(v_regime->>'escala', '');

  IF v_escala = 'quantitativa_primario' THEN
    v_nota_max := 10;
  ELSIF v_escala = 'quantitativa_secundario' THEN
    v_nota_max := 20;
  ELSE
    RAISE EXCEPTION 'DATA: A escala académica % não aceita lançamento numérico neste fluxo.', NULLIF(v_escala, '');
  END IF;

  IF v_assessment_type = 'estagio' THEN
    IF v_nota_max IS DISTINCT FROM 20::numeric THEN
      RAISE EXCEPTION 'RAA_STAGE_SCALE_INVALID' USING ERRCODE='23514';
    END IF;
    -- Reject incomplete or mixed instrument sets, not just the requested code.
    IF EXISTS(SELECT 1 FROM public.avaliacoes a
      LEFT JOIN internal.raa_stage_instruments_v1(v_stage_snapshot) k ON k.code=a.tipo
      WHERE a.escola_id=p_escola_id AND a.turma_disciplina_id=p_turma_disciplina_id
        AND a.ano_letivo=v_turma.ano_letivo
        AND (a.periodo_letivo_id IS DISTINCT FROM v_periodo_letivo_id OR a.trimestre IS DISTINCT FROM p_trimestre
          OR k.code IS NULL OR a.peso IS DISTINCT FROM k.peso OR a.nota_max IS DISTINCT FROM 20::numeric))
      OR EXISTS(SELECT 1 FROM internal.raa_stage_instruments_v1(v_stage_snapshot) k
        WHERE NOT EXISTS(SELECT 1 FROM public.avaliacoes a WHERE a.escola_id=p_escola_id
          AND a.turma_disciplina_id=p_turma_disciplina_id AND a.ano_letivo=v_turma.ano_letivo
          AND a.periodo_letivo_id=v_periodo_letivo_id AND a.trimestre=p_trimestre
          AND a.tipo=k.code AND a.peso=k.peso AND a.nota_max=20))
    THEN RAISE EXCEPTION 'RAA_STAGE_INSTRUMENT_CONFLICT' USING ERRCODE='23514'; END IF;
    -- Do not upsert an instrument for a professional offering. Reuse the
    -- prepared row and its frozen weights; a caller cannot create a code.
    SELECT a.id INTO v_avaliacao_id
      FROM public.avaliacoes a
      JOIN internal.raa_stage_instruments_v1(v_stage_snapshot) k ON k.code=a.tipo AND k.peso=a.peso
      WHERE a.escola_id=p_escola_id AND a.turma_disciplina_id=p_turma_disciplina_id
        AND a.ano_letivo=v_turma.ano_letivo AND a.periodo_letivo_id=v_periodo_letivo_id
        AND a.trimestre=p_trimestre AND a.tipo=btrim(p_tipo_avaliacao) AND a.nota_max=20
      FOR SHARE OF a;
    IF NOT FOUND THEN RAISE EXCEPTION 'RAA_STAGE_INSTRUMENT_REQUIRED' USING ERRCODE='23514'; END IF;
  ELSE
  INSERT INTO public.avaliacoes (
    escola_id,
    turma_disciplina_id,
    periodo_letivo_id,
    ano_letivo,
    trimestre,
    nome,
    tipo,
    peso,
    nota_max
  )
  VALUES (
    p_escola_id,
    p_turma_disciplina_id,
    v_periodo_letivo_id,
    v_turma.ano_letivo,
    p_trimestre,
    btrim(p_tipo_avaliacao),
    btrim(p_tipo_avaliacao),
    1,
    v_nota_max
  )
  ON CONFLICT (escola_id, turma_disciplina_id, ano_letivo, trimestre, tipo)
  DO UPDATE SET
    nome = EXCLUDED.nome,
    periodo_letivo_id = EXCLUDED.periodo_letivo_id,
    nota_max = EXCLUDED.nota_max
  RETURNING id INTO v_avaliacao_id;
  END IF;

  FOR nota_record IN SELECT value FROM jsonb_array_elements(p_notas)
  LOOP
    IF jsonb_typeof(nota_record) IS DISTINCT FROM 'object'
       OR NULLIF(nota_record->>'aluno_id', '') IS NULL THEN
      RAISE EXCEPTION 'DATA: aluno_id é obrigatório em todas as notas.';
    END IF;

    BEGIN
      v_aluno_id := (nota_record->>'aluno_id')::uuid;
    EXCEPTION WHEN OTHERS THEN
      RAISE EXCEPTION 'DATA: aluno_id inválido: %.', nota_record->>'aluno_id';
    END;

    IF p_is_isento THEN
      v_valor := NULL;
    ELSIF nota_record->'valor' IS NULL OR jsonb_typeof(nota_record->'valor') = 'null' THEN
      v_valor := NULL;
    ELSE
      BEGIN
        v_valor := (nota_record->>'valor')::numeric;
      EXCEPTION WHEN OTHERS THEN
        RAISE EXCEPTION 'DATA: Nota inválida para o aluno %.', nota_record->>'aluno_id';
      END;

      IF v_valor < 0 OR v_valor > v_nota_max THEN
        RAISE EXCEPTION 'DATA: Nota deve estar entre 0 e % para esta turma.', v_nota_max;
      END IF;
    END IF;

    SELECT m.id
    INTO v_matricula_id
    FROM public.matriculas m
    WHERE m.escola_id = p_escola_id
      AND m.turma_id = p_turma_id
      AND m.aluno_id = v_aluno_id
      AND m.session_id = v_turma.session_id
      AND (
        m.ativo IS TRUE
        OR (
          v_hist_mat=m.id
          AND public.can_write_historical_grade(p_escola_id,m.id,v_actor_id)
        )
        OR (
          v_can_write_pending
          AND m.status = 'pendente'
          AND m.ativo IS FALSE
          AND m.status_fecho_origem IS NULL
          AND NOT EXISTS (
            SELECT 1 FROM public.historico_anos h
            WHERE h.escola_id = m.escola_id AND h.matricula_id = m.id
              AND h.resultado_final IS NOT NULL
          )
        )
      )
    ORDER BY m.ativo DESC, m.created_at DESC
    LIMIT 1;

    IF v_matricula_id IS NULL THEN
      RAISE EXCEPTION 'DATA: Aluno % não possui matrícula ativa nesta turma e ano letivo.', nota_record->>'aluno_id';
    END IF;

    IF v_pedagogical THEN
      IF v_valor IS NULL OR NOT EXISTS(SELECT 1 FROM public.matriculas m JOIN public.alunos al ON al.id=m.aluno_id AND al.escola_id=m.escola_id WHERE m.id=v_matricula_id AND m.escola_id=p_escola_id AND m.turma_id=p_turma_id AND m.session_id=v_turma.session_id AND m.ativo IS TRUE AND al.deleted_at IS NULL AND cc_security.allowed_aluno(p_escola_id,al.id) AND internal.matricula_curricular_eligible_v1(p_escola_id,m.id,p_turma_disciplina_id) FOR SHARE OF m) OR EXISTS(SELECT 1 FROM public.notas n JOIN public.avaliacoes av ON av.id=n.avaliacao_id AND av.escola_id=n.escola_id WHERE n.escola_id=p_escola_id AND n.matricula_id=v_matricula_id AND av.turma_disciplina_id=p_turma_disciplina_id AND av.ano_letivo=v_turma.ano_letivo AND av.trimestre=p_trimestre AND n.is_isento IS TRUE) THEN
        RAISE EXCEPTION 'PEDAGOGICAL_GRADE_ENROLLMENT_FORBIDDEN' USING ERRCODE='42501'; END IF;
    END IF;

    IF v_guarded AND (
      NOT (nota_record ? 'expected') OR
      (nota_record->>'matricula_id') IS DISTINCT FROM v_matricula_id::text OR
      (nota_record->'expected' <> 'null'::jsonb AND (
        jsonb_typeof(nota_record->'expected') IS DISTINCT FROM 'object' OR
        NOT ((nota_record->'expected') ?& ARRAY['id','updated_at','valor','is_isento']) OR
        NULLIF(nota_record->'expected'->>'id','') IS NULL
      ))
    ) THEN
      RAISE EXCEPTION 'GRADE_CONFLICT: a matrícula ou revisão da nota mudou; recarregue a pauta.' USING ERRCODE = '40001';
    END IF;

    v_rows_to_upsert := array_append(
      v_rows_to_upsert,
      jsonb_build_object(
        'escola_id', p_escola_id,
        'avaliacao_id', v_avaliacao_id,
        'matricula_id', v_matricula_id,
        'valor', v_valor,
        'is_isento', COALESCE(p_is_isento, false),
        'expected', nota_record->'expected'
      )
    );
  END LOOP;

  IF v_guarded THEN
    -- UPDATE checks the revision after acquiring the actual row lock. INSERT
    -- accepts only a previously absent row; a concurrent insert is a conflict.
    -- A mismatch rolls back every write in this component batch and its audit.
    WITH incoming AS MATERIALIZED (
      SELECT (value->>'escola_id')::uuid AS escola_id,
             (value->>'avaliacao_id')::uuid AS avaliacao_id,
             (value->>'matricula_id')::uuid AS matricula_id,
             (value->>'valor')::numeric AS valor,
             (value->>'is_isento')::boolean AS is_isento,
             value->'expected' AS expected
      FROM unnest(v_rows_to_upsert) AS value
    ), updated AS (
      UPDATE public.notas n SET valor = i.valor, is_isento = i.is_isento, updated_at = clock_timestamp()
      FROM incoming i
      WHERE i.expected <> 'null'::jsonb
        AND n.escola_id=i.escola_id AND n.avaliacao_id=i.avaliacao_id AND n.matricula_id=i.matricula_id
        AND n.id=(i.expected->>'id')::uuid
        AND n.updated_at IS NOT DISTINCT FROM (i.expected->>'updated_at')::timestamptz
        AND n.valor IS NOT DISTINCT FROM (i.expected->>'valor')::numeric
        AND n.is_isento IS NOT DISTINCT FROM (i.expected->>'is_isento')::boolean
      RETURNING n.id,n.matricula_id,n.valor,n.is_isento,n.updated_at,false AS inserted
    ), inserted AS (
      INSERT INTO public.notas(escola_id,avaliacao_id,matricula_id,valor,is_isento)
      SELECT escola_id,avaliacao_id,matricula_id,valor,is_isento FROM incoming WHERE expected = 'null'::jsonb
      ON CONFLICT (escola_id,matricula_id,avaliacao_id) DO NOTHING
      RETURNING id,matricula_id,valor,is_isento,updated_at,true AS inserted
    ), written AS (
      SELECT * FROM updated UNION ALL SELECT * FROM inserted
    )
    SELECT count(*) FILTER (WHERE inserted), count(*) FILTER (WHERE NOT inserted),
      COALESCE(jsonb_object_agg(matricula_id::text,jsonb_build_object('id',id,'updated_at',updated_at,'valor',valor,'is_isento',is_isento)), '{}'::jsonb)
    INTO v_inserted_count,v_updated_count,v_versions FROM written;
    IF v_inserted_count + v_updated_count <> cardinality(v_rows_to_upsert) THEN
      RAISE EXCEPTION 'GRADE_CONFLICT: outra sessão alterou a pauta; recarregue e reveja a nota.' USING ERRCODE = '40001';
    END IF;
  ELSE
  WITH upserted AS (
    INSERT INTO public.notas (
      escola_id,
      avaliacao_id,
      matricula_id,
      valor,
      is_isento
    )
    SELECT
      (value->>'escola_id')::uuid,
      (value->>'avaliacao_id')::uuid,
      (value->>'matricula_id')::uuid,
      (value->>'valor')::numeric,
      (value->>'is_isento')::boolean
    FROM unnest(v_rows_to_upsert) AS value
    ON CONFLICT (escola_id, matricula_id, avaliacao_id)
    DO UPDATE SET
      valor = EXCLUDED.valor,
      is_isento = EXCLUDED.is_isento,
      updated_at = now()
    RETURNING (xmax = 0) AS inserted
  )
  SELECT
    count(*) FILTER (WHERE inserted),
    count(*) FILTER (WHERE NOT inserted)
  INTO v_inserted_count, v_updated_count
  FROM upserted;
  END IF;

  INSERT INTO public.audit_logs (
    escola_id,
    actor_id,
    action,
    entity,
    entity_id,
    portal,
    details
  )
  VALUES (
    p_escola_id,
    v_actor_id,
    'NOTA_LANCADA_BATCH',
    'notas',
    v_avaliacao_id::text,
    v_portal,
    jsonb_build_object(
      'is_isento', COALESCE(p_is_isento, false),
      'trimestre', p_trimestre,
      'tipo', btrim(p_tipo_avaliacao),
      'turma_id', p_turma_id,
      'disciplina_id', p_disciplina_id,
      'session_id', v_turma.session_id,
      'escala', v_escala,
      'nota_max', v_nota_max,
      'inserted', v_inserted_count,
      'updated', v_updated_count
    ) || CASE WHEN v_pedagogical THEN jsonb_build_object('actor_role','diretor_pedagogico') ELSE '{}'::jsonb END
  );

  RETURN jsonb_build_object(
    'ok', true,
    'inserted', v_inserted_count,
    'updated', v_updated_count,
    'escala', v_escala,
    'nota_max', v_nota_max,
    'versions', v_versions
  );
END;
$function$;

CREATE OR REPLACE FUNCTION public.klasse_professor_grade_save_v1(p_escola_id uuid, p_ano_letivo_id uuid, p_turma_id uuid, p_disciplina_id uuid, p_turma_disciplina_id uuid, p_trimestre integer, p_tipo_avaliacao text, p_notas jsonb, p_request_key text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
 actor uuid := public.safe_auth_uid();
 request_key text;
 request_hash text;
 saved jsonb;
 outcome jsonb;
 v_pedagogical boolean;
 v_pedagogical_context jsonb;
BEGIN
 IF actor IS NULL OR p_escola_id IS NULL OR NOT coalesce(public.klasse_auth_session_live(),false)
    OR public.current_tenant_escola_id() IS DISTINCT FROM p_escola_id THEN
  RAISE EXCEPTION 'AUTH: Sessão ou escola inválida.' USING ERRCODE='42501';
 END IF;
 SELECT EXISTS(SELECT 1 FROM public.escola_users eu WHERE eu.escola_id=p_escola_id AND eu.user_id=actor AND eu.tenant_type='k12' AND eu.papel='diretor_pedagogico') INTO v_pedagogical;
 IF NOT v_pedagogical THEN PERFORM klasse_identity.require_teaching_write(p_escola_id); END IF;
 IF p_request_key IS NULL OR length(p_request_key) NOT BETWEEN 1 AND 256
   OR jsonb_typeof(p_notas) IS DISTINCT FROM 'array'
   OR p_ano_letivo_id IS NULL OR p_turma_id IS NULL OR p_disciplina_id IS NULL OR p_turma_disciplina_id IS NULL
   OR p_tipo_avaliacao IS NULL OR length(btrim(p_tipo_avaliacao)) NOT BETWEEN 2 AND 40 THEN
  RAISE EXCEPTION 'DATA: Pedido inválido.' USING ERRCODE='22023';
 END IF;
 IF octet_length(p_notas::text) > 65536 OR jsonb_array_length(p_notas) NOT BETWEEN 1 AND 50
   OR p_trimestre IS NULL OR p_trimestre NOT BETWEEN 1 AND 3 THEN
  RAISE EXCEPTION 'DATA: Lote inválido.' USING ERRCODE='22023';
 END IF;
 IF EXISTS (SELECT 1 FROM jsonb_array_elements(p_notas) n
   WHERE jsonb_typeof(n) IS DISTINCT FROM 'object'
      OR NOT (n ?& ARRAY['aluno_id','matricula_id','valor','expected'])
      OR nullif(n->>'matricula_id','') IS NULL
      OR nullif(n->>'aluno_id','') IS NULL
      OR jsonb_typeof(n->'valor') NOT IN ('number','null')
      OR jsonb_typeof(n->'expected') NOT IN ('object','null')
      OR (n->'expected' = 'null'::jsonb AND n->'valor' = 'null'::jsonb)) THEN
  RAISE EXCEPTION 'DATA: Revisão obrigatória; não crie uma nota vazia sem registo anterior.' USING ERRCODE='22023';
 END IF;
 request_key := encode(sha256(convert_to(jsonb_build_array(actor,p_request_key)::text,'UTF8')),'hex');
 request_hash := encode(sha256(convert_to(jsonb_build_array(p_escola_id,p_ano_letivo_id,p_turma_id,
   p_disciplina_id,p_turma_disciplina_id,p_trimestre,p_tipo_avaliacao,p_notas)::text,'UTF8')),'hex');
 IF NOT pg_try_advisory_xact_lock(hashtextextended('professor_grade_save_v1:'||p_escola_id::text||':'||request_key,0)) THEN
  RAISE EXCEPTION 'GRADE_REQUEST_IN_PROGRESS: confirme o resultado ao recarregar a pauta.' USING ERRCODE='PT409';
 END IF;
 -- Recheck assignment even when replaying a completed request. Only the
 -- current, direct teacher assignment in the published curriculum is valid.
 SELECT EXISTS(SELECT 1 FROM public.escola_users eu WHERE eu.escola_id=p_escola_id AND eu.user_id=actor AND eu.tenant_type='k12' AND eu.papel='diretor_pedagogico') INTO v_pedagogical;
 IF v_pedagogical THEN
  v_pedagogical_context:=klasse_private.pedagogical_grade_entry_context(p_escola_id,p_ano_letivo_id,p_turma_id,p_disciplina_id,p_turma_disciplina_id,p_trimestre,true);
  IF NOT EXISTS(SELECT 1 FROM jsonb_each_text(v_pedagogical_context->'codes') c WHERE c.value=p_tipo_avaliacao) THEN RAISE EXCEPTION 'PEDAGOGICAL_GRADE_COMPONENT_FORBIDDEN' USING ERRCODE='42501'; END IF;
  -- Revalidate current pupil scope even on an idempotent replay.
  IF EXISTS(SELECT 1 FROM jsonb_array_elements(p_notas) n WHERE jsonb_typeof(n->'valor') IS DISTINCT FROM 'number' OR NOT EXISTS(
    SELECT 1 FROM public.matriculas m JOIN public.alunos al ON al.id=m.aluno_id AND al.escola_id=m.escola_id
    WHERE m.escola_id=p_escola_id AND m.id=(n->>'matricula_id')::uuid AND m.aluno_id=(n->>'aluno_id')::uuid
    AND m.turma_id=p_turma_id AND m.session_id=p_ano_letivo_id AND m.ativo AND al.deleted_at IS NULL
    AND cc_security.allowed_aluno(p_escola_id,al.id) AND internal.matricula_curricular_eligible_v1(p_escola_id,m.id,p_turma_disciplina_id) FOR SHARE OF m,al NOWAIT) OR EXISTS(SELECT 1 FROM public.notas ng JOIN public.avaliacoes av ON av.id=ng.avaliacao_id AND av.escola_id=ng.escola_id WHERE ng.escola_id=p_escola_id AND ng.matricula_id=(n->>'matricula_id')::uuid AND av.turma_disciplina_id=p_turma_disciplina_id AND av.trimestre=p_trimestre AND ng.is_isento IS TRUE))
  THEN RAISE EXCEPTION 'PEDAGOGICAL_GRADE_ENROLLMENT_FORBIDDEN' USING ERRCODE='42501'; END IF;
 ELSE
 PERFORM klasse_identity.require_teaching_write(p_escola_id);
 PERFORM 1 FROM public.turmas t
  JOIN public.anos_letivos y ON y.id=t.session_id AND y.escola_id=t.escola_id AND y.ano=t.ano_letivo AND y.ativo IS TRUE
  JOIN public.turma_disciplinas td ON td.turma_id=t.id AND td.escola_id=t.escola_id
  JOIN public.professores pr ON pr.id=td.professor_id AND pr.escola_id=t.escola_id AND pr.profile_id=actor
  JOIN public.curso_matriz cm ON cm.id=td.curso_matriz_id AND cm.escola_id=t.escola_id
    AND cm.curso_id=t.curso_id AND cm.classe_id=t.classe_id AND cm.ativo IS TRUE
  JOIN public.curso_curriculos cc ON cc.id=cm.curso_curriculo_id AND cc.escola_id=t.escola_id
    AND cc.ano_letivo_id=y.id AND cc.status='published'
  WHERE t.escola_id=p_escola_id AND t.id=p_turma_id AND t.session_id=p_ano_letivo_id
    AND t.ano_letivo_id=p_ano_letivo_id AND td.id=p_turma_disciplina_id AND cm.disciplina_id=p_disciplina_id
    AND NOT EXISTS (
      SELECT 1 FROM public.turma_disciplinas other
      JOIN public.curso_matriz om ON om.id=other.curso_matriz_id AND om.escola_id=t.escola_id
        AND om.curso_id=t.curso_id AND om.classe_id=t.classe_id AND om.ativo IS TRUE
      JOIN public.curso_curriculos oc ON oc.id=om.curso_curriculo_id AND oc.escola_id=t.escola_id
        AND oc.ano_letivo_id=y.id AND oc.status='published'
      WHERE other.escola_id=t.escola_id AND other.turma_id=t.id AND other.id<>td.id AND om.disciplina_id=p_disciplina_id
    )
 FOR SHARE OF t,y,td,pr,cm,cc NOWAIT;
 IF NOT FOUND OR NOT coalesce(public.klasse_auth_session_live(),false) THEN
  RAISE EXCEPTION 'AUTH: Atribuição docente indisponível.' USING ERRCODE='42501'; END IF;
 END IF;
 SELECT k.result INTO saved FROM public.idempotency_keys k
 WHERE k.escola_id=p_escola_id AND k.scope='professor_grade_save_v1' AND k.key=request_key;
 IF FOUND THEN
  IF saved->>'hash' IS DISTINCT FROM request_hash OR saved->'result' IS NULL THEN
   RAISE EXCEPTION 'GRADE_REQUEST_CONFLICT: pedido já utilizado com outros dados.' USING ERRCODE='PT409';
  END IF;
  RETURN saved->'result';
 END IF;
 -- All grade validation, revision CAS, period/window guards, audit and writes
 -- remain in the existing RPC. No new grade writer and no service-role client.
 outcome := public.lancar_notas_batch(p_escola_id,p_turma_id,p_disciplina_id,p_turma_disciplina_id,
    p_trimestre,p_tipo_avaliacao,p_notas,false);
 IF outcome->>'ok' IS DISTINCT FROM 'true' THEN
  RAISE EXCEPTION 'GRADE_SAVE_NOT_CONFIRMED' USING ERRCODE='P0001';
 END IF;
 INSERT INTO public.idempotency_keys(escola_id,scope,key,result)
 VALUES(p_escola_id,'professor_grade_save_v1',request_key,jsonb_build_object('hash',request_hash,'result',outcome));
 RETURN outcome;
EXCEPTION WHEN lock_not_available THEN
 RAISE EXCEPTION 'GRADE_REQUEST_IN_PROGRESS: a atribuição ou nota está a ser alterada.' USING ERRCODE='PT409';
 WHEN serialization_failure THEN
  -- Translate only deterministic revision conflicts from the canonical writer.
  -- Genuine database serialization failures retain their original SQLSTATE.
  IF SQLERRM LIKE 'GRADE_CONFLICT:%' OR SQLERRM LIKE 'GRADE_REVISION_REQUIRED:%' THEN
   RAISE EXCEPTION USING ERRCODE='PT409', MESSAGE=SQLERRM;
  END IF;
  RAISE;
END $function$;

CREATE OR REPLACE FUNCTION public.klasse_pedagogical_grade_read_v1(p_school uuid, p_mode text, p_filters jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
 a jsonb; v_turma uuid; v_subject uuid; v_assessment uuid; v_term integer;
 v_offset integer; v_limit integer; v_q text; v_order text; v_dir text;
 v_items jsonb; v_more boolean; v_year uuid; v_ano integer; v_active boolean;
 v_result jsonb; v_matricula uuid;
BEGIN
 IF p_school IS NULL OR auth.uid() IS NULL OR p_school IS DISTINCT FROM public.current_tenant_escola_id() THEN
   RAISE EXCEPTION 'PEDAGOGICAL_GRADE_READ_FORBIDDEN' USING ERRCODE='42501'; END IF;
 a:=klasse_private.institutional_membership_authority(p_school);
 IF a->>'user_id' IS DISTINCT FROM auth.uid()::text OR a->>'school_id' IS DISTINCT FROM p_school::text
 OR a->>'membership_role' IS DISTINCT FROM 'diretor_pedagogico'
 OR NOT coalesce(a->'capabilities' ? 'grades.read',false) THEN
   RAISE EXCEPTION 'PEDAGOGICAL_GRADE_READ_FORBIDDEN' USING ERRCODE='42501'; END IF;
 IF p_mode IN ('entry_classes','entry_subjects','entry_roster') THEN
   RETURN klasse_private.pedagogical_grade_entry_read(p_school,p_mode,p_filters);
 END IF;
 IF p_mode IS NULL OR p_mode NOT IN ('overview','activity','progress','student')
 OR jsonb_typeof(p_filters) IS DISTINCT FROM 'object'
 OR EXISTS(SELECT 1 FROM jsonb_each(p_filters) f
   WHERE f.key NOT IN ('turma','subject','assessment','term','offset','limit','q','order','dir','matricula')
   OR CASE WHEN f.key IN ('term','offset','limit') THEN jsonb_typeof(f.value)<>'number'
       ELSE jsonb_typeof(f.value)<>'string' END)
 THEN RAISE EXCEPTION 'PEDAGOGICAL_GRADE_FILTER_INVALID' USING ERRCODE='22023'; END IF;
 v_matricula:=(p_filters->>'matricula')::uuid;
 v_turma:=(p_filters->>'turma')::uuid; v_subject:=(p_filters->>'subject')::uuid;
 v_assessment:=(p_filters->>'assessment')::uuid; v_term:=(p_filters->>'term')::integer;
 v_offset:=coalesce((p_filters->>'offset')::integer,0);v_limit:=coalesce((p_filters->>'limit')::integer,50);
 v_q:=coalesce(p_filters->>'q','');v_order:=coalesce(p_filters->>'order','recentes');v_dir:=coalesce(p_filters->>'dir','desc');
 IF v_offset NOT BETWEEN 0 AND 10000000 OR v_limit NOT BETWEEN 1 AND 100
 OR v_term IS NOT NULL AND v_term NOT BETWEEN 1 AND 3 OR length(v_q)>100
 OR v_order NOT IN ('recentes','nota') OR v_dir NOT IN ('asc','desc')
 OR (p_mode IN ('activity','progress') AND (v_turma IS NULL OR v_subject IS NOT NULL OR v_q<>'' OR v_order<>'recentes' OR v_dir<>'desc'))
 OR (p_mode='progress' AND (v_assessment IS NULL OR v_offset<>0))
 THEN RAISE EXCEPTION 'PEDAGOGICAL_GRADE_FILTER_INVALID' USING ERRCODE='22023'; END IF;
 IF p_mode='student' AND NOT coalesce(a->'capabilities' ? 'students.read',false) THEN
   RAISE EXCEPTION 'PEDAGOGICAL_GRADE_READ_FORBIDDEN' USING ERRCODE='42501'; END IF;
 IF (p_mode='student' AND (v_turma IS NULL OR v_matricula IS NULL OR v_q<>'' OR v_assessment IS NOT NULL OR v_subject IS NOT NULL))
 OR (p_mode<>'student' AND p_filters ? 'matricula')
 THEN RAISE EXCEPTION 'PEDAGOGICAL_GRADE_FILTER_INVALID' USING ERRCODE='22023'; END IF;
 IF v_turma IS NOT NULL THEN
   SELECT y.id,y.ano,y.ativo INTO v_year,v_ano,v_active
   FROM public.turmas t JOIN public.anos_letivos y ON y.id=t.session_id AND y.escola_id=t.escola_id
   WHERE t.id=v_turma AND t.escola_id=p_school AND t.ano_letivo_id=y.id AND t.ano_letivo=y.ano
   AND cc_security.allowed_turma(p_school,t.id,y.ano);
   IF NOT FOUND THEN RAISE EXCEPTION 'PEDAGOGICAL_GRADE_SCOPE' USING ERRCODE='42501'; END IF;
 END IF;
 IF p_mode='student' AND NOT EXISTS(
   SELECT 1 FROM public.matriculas m JOIN public.alunos al ON al.id=m.aluno_id AND al.escola_id=m.escola_id
   WHERE m.id=v_matricula AND m.escola_id=p_school AND m.turma_id=v_turma
   AND m.session_id=v_year AND m.ano_letivo=v_ano AND al.deleted_at IS NULL
   AND cc_security.allowed_aluno(p_school,m.aluno_id))
 THEN RAISE EXCEPTION 'PEDAGOGICAL_GRADE_SCOPE' USING ERRCODE='42501'; END IF;
 IF v_assessment IS NOT NULL AND (v_turma IS NULL OR NOT EXISTS(
   SELECT 1 FROM public.avaliacoes av JOIN public.turma_disciplinas td ON td.id=av.turma_disciplina_id AND td.escola_id=av.escola_id
   JOIN public.curso_matriz cm ON cm.id=td.curso_matriz_id AND cm.escola_id=td.escola_id
   WHERE av.id=v_assessment AND av.escola_id=p_school AND td.turma_id=v_turma AND av.ano_letivo=v_ano
   AND (v_subject IS NULL OR cm.disciplina_id=v_subject) AND (v_term IS NULL OR av.trimestre=v_term)))
 THEN RAISE EXCEPTION 'PEDAGOGICAL_GRADE_SCOPE' USING ERRCODE='42501'; END IF;
 -- Progress and selected activity use the same roster semantics as the
 -- existing screens, including zero, exemption and historical statuses.
 IF p_mode='progress' OR (p_mode='activity' AND v_assessment IS NOT NULL) THEN
   IF p_mode='progress' THEN
     SELECT jsonb_build_object('recorded',count(*) FILTER(WHERE n.valor IS NOT NULL AND NOT coalesce(n.is_isento,false)),
       'exempt',count(*) FILTER(WHERE n.is_isento IS TRUE),
       'pending',count(*) FILTER(WHERE n.id IS NULL))
     INTO v_result
     FROM public.matriculas m JOIN public.alunos al ON al.id=m.aluno_id AND al.escola_id=m.escola_id
     LEFT JOIN public.notas n ON n.matricula_id=m.id AND n.escola_id=m.escola_id AND n.avaliacao_id=v_assessment
     WHERE m.escola_id=p_school AND m.turma_id=v_turma AND m.session_id=v_year AND m.ano_letivo=v_ano
       AND al.deleted_at IS NULL AND cc_security.allowed_aluno(p_school,al.id)
       AND CASE WHEN v_active THEN m.ativo IS TRUE ELSE m.status IN ('ativo','ativa','active','concluido','reprovado','encerrada','transferido') END;
     RETURN v_result;
   END IF;
   WITH page_rows AS (
     SELECT m.id AS key,m.id AS matricula_id,al.nome AS aluno,v_assessment AS avaliacao_id,n.valor,n.is_isento,m.numero_chamada
     FROM public.matriculas m JOIN public.alunos al ON al.id=m.aluno_id AND al.escola_id=m.escola_id
     LEFT JOIN public.notas n ON n.matricula_id=m.id AND n.escola_id=m.escola_id AND n.avaliacao_id=v_assessment
     WHERE m.escola_id=p_school AND m.turma_id=v_turma AND m.session_id=v_year AND m.ano_letivo=v_ano
       AND al.deleted_at IS NULL AND cc_security.allowed_aluno(p_school,al.id)
       AND m.status IN ('ativo','ativa','active','concluido','reprovado','encerrada','transferido')
     ORDER BY m.numero_chamada ASC NULLS LAST,m.id LIMIT v_limit+1 OFFSET v_offset
   ), numbered AS (SELECT *,row_number() OVER(ORDER BY numero_chamada ASC NULLS LAST,key) rn FROM page_rows)
   SELECT coalesce(jsonb_agg(to_jsonb(r)-ARRAY['rn','numero_chamada'] ORDER BY rn) FILTER(WHERE rn<=v_limit),'[]'::jsonb),count(*)>v_limit
   INTO v_items,v_more FROM numbered r;
 ELSE
   -- General grade list and older activities. Every join matches the same
   -- tenant, class and year; no mixed-school identifiers or stale scope.
   WITH rows AS (
     SELECT n.id AS key,n.matricula_id,n.avaliacao_id,n.valor,n.is_isento,n.created_at,al.nome AS aluno,
       t.id AS turma_id,t.nome AS turma_nome,t.turno,
       av.nome AS avaliacao_nome,av.tipo AS avaliacao_tipo,av.nota_max,av.trimestre,
       dc.nome AS disciplina,cm.disciplina_id
     FROM public.notas n JOIN public.matriculas m ON m.id=n.matricula_id AND m.escola_id=n.escola_id
     JOIN public.alunos al ON al.id=m.aluno_id AND al.escola_id=m.escola_id
     JOIN public.turmas t ON t.id=m.turma_id AND t.escola_id=m.escola_id
     JOIN public.anos_letivos y ON y.id=m.session_id AND y.escola_id=m.escola_id
     JOIN public.avaliacoes av ON av.id=n.avaliacao_id AND av.escola_id=n.escola_id
     JOIN public.turma_disciplinas td ON td.id=av.turma_disciplina_id AND td.escola_id=av.escola_id AND td.turma_id=t.id
     JOIN public.curso_matriz cm ON cm.id=td.curso_matriz_id AND cm.escola_id=td.escola_id
     LEFT JOIN public.disciplinas_catalogo dc ON dc.id=cm.disciplina_id AND dc.escola_id=cm.escola_id
     WHERE n.escola_id=p_school AND al.deleted_at IS NULL AND av.ano_letivo=y.ano AND m.ano_letivo=y.ano
       AND t.ano_letivo=y.ano AND t.session_id=y.id AND t.ano_letivo_id=y.id
       AND (v_matricula IS NULL OR m.id=v_matricula)
       AND (v_turma IS NULL OR t.id=v_turma) AND (v_assessment IS NULL OR av.id=v_assessment)
       AND (v_subject IS NULL OR cm.disciplina_id=v_subject) AND (v_term IS NULL OR av.trimestre=v_term)
       AND (v_q='' OR strpos(lower(al.nome),lower(v_q))>0)
       AND cc_security.allowed_turma(p_school,t.id,y.ano) AND cc_security.allowed_aluno(p_school,al.id)
   ), page_rows AS (
     SELECT * FROM rows ORDER BY
       CASE WHEN v_order='nota' AND v_dir='asc' THEN valor END ASC NULLS LAST,
       CASE WHEN v_order='nota' AND v_dir='desc' THEN valor END DESC NULLS LAST,
       CASE WHEN v_order='recentes' THEN created_at END DESC NULLS LAST,key
     LIMIT v_limit+1 OFFSET v_offset
   ), numbered AS (
     SELECT *,row_number() OVER(ORDER BY
       CASE WHEN v_order='nota' AND v_dir='asc' THEN valor END ASC NULLS LAST,
       CASE WHEN v_order='nota' AND v_dir='desc' THEN valor END DESC NULLS LAST,
       CASE WHEN v_order='recentes' THEN created_at END DESC NULLS LAST,key) rn FROM page_rows
   )
   SELECT coalesce(jsonb_agg(to_jsonb(r)-(CASE WHEN p_mode='student' THEN ARRAY['rn','created_at'] ELSE ARRAY['rn','created_at','disciplina_id'] END) ORDER BY rn) FILTER(WHERE rn<=v_limit),'[]'::jsonb),count(*)>v_limit
   INTO v_items,v_more FROM numbered r;
 END IF;
 RETURN jsonb_build_object('items',v_items,'hasMore',v_more);
END $function$;

NOTIFY pgrst,'reload schema';
COMMIT;
