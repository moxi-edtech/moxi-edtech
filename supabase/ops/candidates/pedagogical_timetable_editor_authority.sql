-- Forward-only editor authority. No new timetable DML implementation:
-- the private context bridges the CAS wrapper to existing ensure/upsert/publish.
BEGIN;
SET LOCAL lock_timeout='5s';
DO $preflight$
BEGIN
 IF (SELECT md5(btrim(prosrc)) FROM pg_proc WHERE oid=to_regprocedure('klasse_private.institutional_membership_authority(uuid)')) IS DISTINCT FROM '75d34b9be164ed8603d99f5f8fd81561'
 OR (SELECT md5(btrim(prosrc)) FROM pg_proc WHERE oid=to_regprocedure('public.ensure_horario_versao(uuid,uuid,uuid,text)')) IS DISTINCT FROM '70d44fe0f91309ae3991d972f56c87d3'
 OR (SELECT md5(btrim(prosrc)) FROM pg_proc WHERE oid=to_regprocedure('public.upsert_quadro_horarios_versao_atomic(uuid,uuid,uuid,jsonb,boolean)')) IS DISTINCT FROM '48e2c1acea5681ac142b82ba1ccb936b'
 OR (SELECT md5(btrim(prosrc)) FROM pg_proc WHERE oid=to_regprocedure('public.publish_horario_versao(uuid,uuid,uuid)')) IS DISTINCT FROM '49ad69212d27ebc77ffb681d8668465b'
 OR (SELECT md5(btrim(prosrc)) FROM pg_proc WHERE oid=to_regprocedure('internal.guard_teacher_timetable_publication()')) IS DISTINCT FROM 'a68327312b7427c9f674a0441b1bf951'
 OR has_function_privilege('authenticated','public.publish_horario_versao(uuid,uuid,uuid)','EXECUTE')
 THEN RAISE EXCEPTION 'PEDAGOGICAL_EDITOR_BASELINE_CHANGED'; END IF;
END $preflight$;
ALTER TABLE klasse_presence_private.institutional_staff_rollout
 ADD COLUMN pedagogical_timetable_editor_enabled boolean NOT NULL DEFAULT false,
 ADD CONSTRAINT pedagogical_editor_requires_sync CHECK (NOT pedagogical_timetable_editor_enabled OR pedagogical_timetable_sync_enabled);
CREATE OR REPLACE FUNCTION klasse_private.institutional_membership_authority(p_school uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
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
 ELSE RETURN NULL;
 END CASE;
 RETURN jsonb_build_object('user_id',v_uid,'school_id',p_school,'membership_role',v_role,
   'portal',v_portal,'capabilities',to_jsonb(v_caps),'approved_route_templates','[]'::jsonb);
END $$;

CREATE TABLE internal.pedagogical_manual_timetable_context (
 transaction_id bigint PRIMARY KEY, actor_id uuid NOT NULL, escola_id uuid NOT NULL,
 turma_id uuid NOT NULL, expected_draft uuid, target_id uuid, publish boolean NOT NULL
);
ALTER TABLE internal.pedagogical_manual_timetable_context ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE internal.pedagogical_manual_timetable_context FROM PUBLIC,anon,authenticated,service_role;
CREATE FUNCTION klasse_private.pedagogical_manual_timetable_context(p_school uuid,p_turma uuid,p_target uuid,p_phase text)
RETURNS boolean LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $context$
DECLARE r record;
BEGIN
 SELECT * INTO r FROM internal.pedagogical_manual_timetable_context WHERE transaction_id=txid_current();
 IF NOT FOUND THEN RETURN false; END IF;
 IF r.actor_id IS DISTINCT FROM auth.uid() OR r.escola_id IS DISTINCT FROM p_school OR r.turma_id IS DISTINCT FROM p_turma
 OR NOT coalesce((public.klasse_institutional_membership_authority(p_school)->'capabilities') ? 'schedules.manage',false)
 THEN RAISE EXCEPTION 'HORARIO_UPSERT_FORBIDDEN' USING ERRCODE='42501'; END IF;
 IF p_phase='ensure' THEN
  IF r.target_id IS NOT NULL OR r.expected_draft IS DISTINCT FROM p_target THEN RAISE EXCEPTION 'HORARIO_STALE' USING ERRCODE='PT409'; END IF;
 ELSIF p_phase='write' THEN
  IF p_target IS NULL OR r.target_id IS DISTINCT FROM p_target THEN RAISE EXCEPTION 'HORARIO_STALE' USING ERRCODE='PT409'; END IF;
 ELSE RAISE EXCEPTION 'HORARIO_STALE' USING ERRCODE='PT409'; END IF;
 RETURN true;
END $context$;
REVOKE ALL ON FUNCTION klasse_private.pedagogical_manual_timetable_context(uuid,uuid,uuid,text) FROM PUBLIC,anon,authenticated,service_role;
CREATE OR REPLACE FUNCTION public.ensure_horario_versao(p_escola_id uuid,p_turma_id uuid,p_versao_id uuid DEFAULT NULL,p_status text DEFAULT 'draft')
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path=''
AS $$
DECLARE v_id uuid; v_sync boolean:=false; v_manual boolean:=false;
BEGIN
  IF current_setting('role',true) IS DISTINCT FROM 'service_role' AND klasse_private.pedagogical_domain_restricted(p_escola_id) THEN
    v_sync:=klasse_private.pedagogical_sync_context(p_escola_id,p_turma_id,p_versao_id,'ensure');
    v_manual:=klasse_private.pedagogical_manual_timetable_context(p_escola_id,p_turma_id,p_versao_id,'ensure');
    IF NOT v_sync AND NOT v_manual THEN PERFORM klasse_private.assert_pedagogical_timetable(p_escola_id,p_turma_id); END IF;
  ELSE
    PERFORM public.horario_assert_writer(p_escola_id);
  END IF;
  PERFORM public.horario_guard_row_lock(p_escola_id);
  IF NOT v_sync AND NOT v_manual AND current_setting('role',true) IS DISTINCT FROM 'service_role' AND klasse_private.pedagogical_domain_restricted(p_escola_id) THEN
    IF p_status IS DISTINCT FROM 'draft' THEN RAISE EXCEPTION 'HORARIO_STALE: crie um rascunho' USING ERRCODE='23514'; END IF;
    IF (SELECT count(*) FROM public.horario_versoes v WHERE v.escola_id=p_escola_id AND v.turma_id=p_turma_id AND v.status='draft')>1
      THEN RAISE EXCEPTION 'HORARIO_STALE: reconcilie os rascunhos' USING ERRCODE='PT409'; END IF;
    SELECT v.id INTO v_id FROM public.horario_versoes v WHERE v.escola_id=p_escola_id AND v.turma_id=p_turma_id AND v.status='draft' FOR UPDATE;
    IF (p_versao_id IS NOT NULL AND p_versao_id IS DISTINCT FROM v_id)
       OR EXISTS(SELECT 1 FROM public.quadro_horarios q WHERE q.escola_id=p_escola_id AND q.turma_id=p_turma_id AND q.versao_id=v_id)
      THEN RAISE EXCEPTION 'HORARIO_STALE: rascunho existente protegido' USING ERRCODE='PT409'; END IF;
    IF v_id IS NOT NULL THEN RETURN v_id; END IF;
  END IF;
  IF p_status IS DISTINCT FROM 'draft' THEN RAISE EXCEPTION 'HORARIO_STALE: crie um rascunho' USING ERRCODE='23514'; END IF;
  IF NOT EXISTS(SELECT 1 FROM public.turmas t WHERE t.id=p_turma_id AND t.escola_id=p_escola_id) THEN RAISE EXCEPTION 'HORARIO_UPSERT_FORBIDDEN' USING ERRCODE='42501'; END IF;
  IF p_versao_id IS NOT NULL THEN
    SELECT id INTO v_id FROM public.horario_versoes WHERE id=p_versao_id AND escola_id=p_escola_id AND turma_id=p_turma_id AND status='draft';
    IF v_id IS NULL THEN RAISE EXCEPTION 'HORARIO_STALE: recarregue o rascunho' USING ERRCODE='23514'; END IF;
    RETURN v_id;
  END IF;
  INSERT INTO public.horario_versoes(escola_id,turma_id,status) VALUES(p_escola_id,p_turma_id,'draft') RETURNING id INTO v_id;
  RETURN v_id;
END;
$$;
CREATE OR REPLACE FUNCTION public.upsert_quadro_horarios_versao_atomic(
  p_escola_id uuid, p_turma_id uuid, p_versao_id uuid, p_items jsonb, p_publish boolean DEFAULT false
)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=''
AS $$
DECLARE v_status text; v_rows int; v_published_id uuid; v_manual boolean:=false;
BEGIN
  IF current_setting('role',true) IS DISTINCT FROM 'service_role' AND klasse_private.pedagogical_domain_restricted(p_escola_id) THEN
    v_manual:=klasse_private.pedagogical_manual_timetable_context(p_escola_id,p_turma_id,p_versao_id,'write');
    IF NOT v_manual AND NOT klasse_private.pedagogical_sync_context(p_escola_id,p_turma_id,p_versao_id,'upsert',p_items)
    THEN PERFORM klasse_private.assert_pedagogical_timetable(p_escola_id,p_turma_id); END IF;
  ELSE
    PERFORM public.horario_assert_writer(p_escola_id);
  END IF;
  IF current_setting('transaction_isolation') <> 'read committed' THEN RAISE EXCEPTION 'HORARIO_RETRY' USING ERRCODE='40001'; END IF;
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('horarios:'||p_escola_id::text,0));
  SELECT hv.status INTO v_status FROM public.horario_versoes hv
    JOIN public.turmas t ON t.id=hv.turma_id AND t.escola_id=hv.escola_id
    JOIN public.anos_letivos a ON a.id=t.ano_letivo_id AND a.escola_id=t.escola_id AND a.ativo
   WHERE hv.id=p_versao_id AND hv.escola_id=p_escola_id AND hv.turma_id=p_turma_id
     AND t.status_validacao='ativo' FOR UPDATE OF hv;
  IF v_status IS DISTINCT FROM 'draft' THEN RAISE EXCEPTION 'HORARIO_STALE: recarregue o rascunho' USING ERRCODE='23514'; END IF;
  IF p_publish IS NULL OR p_items IS NULL OR jsonb_typeof(p_items)<>'array' THEN RAISE EXCEPTION 'HORARIO_INVALID_ITEMS' USING ERRCODE='23514'; END IF;
  IF jsonb_array_length(p_items)>500 OR (p_publish AND jsonb_array_length(p_items)=0)
  THEN RAISE EXCEPTION 'HORARIO_INVALID_ITEMS' USING ERRCODE='23514'; END IF;
  IF current_setting('role',true) IS DISTINCT FROM 'service_role' AND klasse_private.pedagogical_domain_restricted(p_escola_id) THEN
    -- First publication only: no overwrite of a previously edited draft.
    IF NOT v_manual AND (p_publish IS DISTINCT FROM true OR EXISTS(SELECT 1 FROM public.quadro_horarios q WHERE q.escola_id=p_escola_id AND q.turma_id=p_turma_id AND q.versao_id=p_versao_id))
      THEN RAISE EXCEPTION 'HORARIO_STALE: publicação inicial requer rascunho vazio' USING ERRCODE='PT409'; END IF;
    IF p_publish OR jsonb_array_length(p_items)>0 THEN PERFORM klasse_private.assert_pedagogical_timetable_items(p_escola_id,p_turma_id,p_items); END IF;
  END IF;
  DELETE FROM public.quadro_horarios WHERE escola_id=p_escola_id AND turma_id=p_turma_id AND versao_id=p_versao_id;
  INSERT INTO public.quadro_horarios(escola_id,turma_id,disciplina_id,professor_id,sala_id,slot_id,versao_id)
    SELECT p_escola_id,p_turma_id,(item->>'disciplina_id')::uuid,NULLIF(item->>'professor_id','')::uuid,
           NULLIF(item->>'sala_id','')::uuid,(item->>'slot_id')::uuid,p_versao_id FROM jsonb_array_elements(p_items) item;
  GET DIAGNOSTICS v_rows=ROW_COUNT;
  PERFORM public.log_horario_event(p_escola_id,p_turma_id,p_versao_id,'DRAFT_SAVE',
    jsonb_build_object('items',v_rows,'payload_hash',md5(p_items::text),'publish',p_publish));
  IF p_publish THEN v_published_id:=public.publish_horario_versao(p_escola_id,p_turma_id,p_versao_id); END IF;
  RETURN jsonb_build_object('ok',true,'versao_id',p_versao_id,'inserted',v_rows,'published_id',v_published_id);
END;
$$;
CREATE OR REPLACE FUNCTION public.publish_horario_versao(p_escola_id uuid,p_turma_id uuid,p_versao_id uuid)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path=''
AS $$
DECLARE v_rows int;
BEGIN
  IF current_setting('role',true) IS DISTINCT FROM 'service_role' AND klasse_private.pedagogical_domain_restricted(p_escola_id) THEN
    IF NOT klasse_private.pedagogical_manual_timetable_context(p_escola_id,p_turma_id,p_versao_id,'write') AND NOT klasse_private.pedagogical_sync_context(p_escola_id,p_turma_id,p_versao_id,'publish',(SELECT coalesce(jsonb_agg(jsonb_build_object('slot_id',q.slot_id,'disciplina_id',q.disciplina_id,'sala_id',q.sala_id,'professor_id',q.professor_id) ORDER BY q.slot_id),'[]'::jsonb) FROM public.quadro_horarios q WHERE q.escola_id=p_escola_id AND q.turma_id=p_turma_id AND q.versao_id=p_versao_id))
    THEN PERFORM klasse_private.assert_pedagogical_timetable(p_escola_id,p_turma_id); END IF;
  ELSE
    PERFORM public.horario_assert_writer(p_escola_id);
  END IF;
  IF current_setting('transaction_isolation') <> 'read committed' THEN RAISE EXCEPTION 'HORARIO_RETRY' USING ERRCODE='40001'; END IF;
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('horarios:'||p_escola_id::text,0));
  PERFORM public.horario_guard_row_lock(p_escola_id);
  IF NOT EXISTS (SELECT 1 FROM public.horario_versoes WHERE id=p_versao_id AND escola_id=p_escola_id AND turma_id=p_turma_id AND status='draft')
  THEN RAISE EXCEPTION 'HORARIO_STALE: recarregue o rascunho' USING ERRCODE='23514'; END IF;
  IF current_setting('role',true) IS DISTINCT FROM 'service_role' AND klasse_private.pedagogical_domain_restricted(p_escola_id) THEN
    PERFORM klasse_private.assert_pedagogical_timetable_items(p_escola_id,p_turma_id,
      (SELECT coalesce(jsonb_agg(jsonb_build_object('disciplina_id',q.disciplina_id,'professor_id',q.professor_id,'slot_id',q.slot_id,'sala_id',q.sala_id)),'[]'::jsonb)
        FROM public.quadro_horarios q WHERE q.escola_id=p_escola_id AND q.turma_id=p_turma_id AND q.versao_id=p_versao_id));
  END IF;
  SELECT count(*)::int INTO v_rows FROM public.quadro_horarios WHERE escola_id=p_escola_id AND turma_id=p_turma_id AND versao_id=p_versao_id;
  IF v_rows=0 THEN RAISE EXCEPTION 'HORARIO_EMPTY' USING ERRCODE='23514'; END IF;
  UPDATE public.horario_versoes SET status='arquivada',updated_at=now() WHERE escola_id=p_escola_id AND turma_id=p_turma_id AND status='publicada' AND id<>p_versao_id;
  UPDATE public.horario_versoes SET status='publicada',publicado_em=now(),updated_at=now() WHERE id=p_versao_id AND escola_id=p_escola_id AND turma_id=p_turma_id;
  PERFORM public.log_horario_event(p_escola_id,p_turma_id,p_versao_id,'PUBLISH',jsonb_build_object('items',v_rows,'published_at',now()));
  RETURN p_versao_id;
END;
$$;
CREATE OR REPLACE FUNCTION internal.guard_teacher_timetable_publication()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE v_year uuid; v_owner record; v_load record; v_teacher record;
  v_periods integer; v_minutes bigint; v_invalid integer; v_subject uuid;
BEGIN
  IF NEW.status<>'publicada' THEN RETURN NEW; END IF;
  IF TG_OP='UPDATE' AND OLD.status='publicada' THEN RETURN NEW; END IF;
  IF current_setting('role',true) IS DISTINCT FROM 'service_role' AND klasse_private.pedagogical_domain_restricted(NEW.escola_id) THEN
    IF NOT klasse_private.pedagogical_manual_timetable_context(NEW.escola_id,NEW.turma_id,NEW.id,'write') AND NOT klasse_private.pedagogical_sync_context(NEW.escola_id,NEW.turma_id,NEW.id,'trigger',(SELECT coalesce(jsonb_agg(jsonb_build_object('slot_id',q.slot_id,'disciplina_id',q.disciplina_id,'sala_id',q.sala_id,'professor_id',q.professor_id) ORDER BY q.slot_id),'[]'::jsonb) FROM public.quadro_horarios q WHERE q.escola_id=NEW.escola_id AND q.turma_id=NEW.turma_id AND q.versao_id=NEW.id))
    THEN PERFORM klasse_private.assert_pedagogical_timetable(NEW.escola_id,NEW.turma_id); END IF;
  ELSE
    PERFORM public.horario_assert_writer(NEW.escola_id);
  END IF;
  PERFORM public.horario_guard_row_lock(NEW.escola_id);
  IF NOT pg_try_advisory_xact_lock(hashtextextended('klasse:teacher-assign:'||NEW.escola_id::text,0))
  THEN RAISE EXCEPTION 'HORARIO_RETRY: recarregue e tente novamente' USING ERRCODE='40001'; END IF;
  SELECT t.ano_letivo_id INTO v_year FROM public.turmas t JOIN public.anos_letivos y
   ON y.id=t.ano_letivo_id AND y.escola_id=t.escola_id AND y.ativo
   WHERE t.id=NEW.turma_id AND t.escola_id=NEW.escola_id AND t.session_id=y.id AND t.status_validacao='ativo';
  IF NOT FOUND THEN RAISE EXCEPTION 'HORARIO_INVALID_YEAR_OR_SHIFT' USING ERRCODE='23514'; END IF;
  FOR v_subject IN SELECT DISTINCT q.disciplina_id FROM public.quadro_horarios q
    WHERE q.escola_id=NEW.escola_id AND q.turma_id=NEW.turma_id AND q.versao_id=NEW.id ORDER BY q.disciplina_id
  LOOP
    SELECT * INTO v_owner FROM internal.teacher_timetable_owners(NEW.escola_id,NEW.turma_id,v_subject);
    IF v_owner.canonical_count<>1 OR v_owner.legacy_count>1 OR v_owner.canonical_owner IS DISTINCT FROM v_owner.legacy_owner
    THEN RAISE EXCEPTION 'HORARIO_DOCENTE_VINCULO_DIVERGENTE' USING ERRCODE='23514'; END IF;
    IF v_owner.canonical_owner IS NULL THEN CONTINUE; END IF;
    IF EXISTS(SELECT 1 FROM public.quadro_horarios q WHERE q.escola_id=NEW.escola_id AND q.turma_id=NEW.turma_id
      AND q.versao_id=NEW.id AND q.disciplina_id=v_subject AND q.professor_id IS NOT NULL AND q.professor_id<>v_owner.canonical_owner)
    THEN RAISE EXCEPTION 'HORARIO_DOCENTE_DIVERGENTE' USING ERRCODE='23514'; END IF;
    UPDATE public.quadro_horarios q SET professor_id=v_owner.canonical_owner
    WHERE q.escola_id=NEW.escola_id AND q.turma_id=NEW.turma_id AND q.versao_id=NEW.id AND q.disciplina_id=v_subject AND q.professor_id IS NULL;
  END LOOP;
  IF current_setting('role',true) IS DISTINCT FROM 'service_role' AND klasse_private.pedagogical_domain_restricted(NEW.escola_id) THEN
    PERFORM klasse_private.pedagogical_sync_context(NEW.escola_id,NEW.turma_id,NEW.id,'trigger',(SELECT coalesce(jsonb_agg(jsonb_build_object('slot_id',q.slot_id,'disciplina_id',q.disciplina_id,'sala_id',q.sala_id,'professor_id',q.professor_id) ORDER BY q.slot_id),'[]'::jsonb) FROM public.quadro_horarios q WHERE q.escola_id=NEW.escola_id AND q.turma_id=NEW.turma_id AND q.versao_id=NEW.id));
    PERFORM klasse_private.assert_pedagogical_timetable_items(NEW.escola_id,NEW.turma_id,
      (SELECT coalesce(jsonb_agg(jsonb_build_object('disciplina_id',q.disciplina_id,'professor_id',q.professor_id,'slot_id',q.slot_id,'sala_id',q.sala_id)),'[]'::jsonb)
        FROM public.quadro_horarios q WHERE q.escola_id=NEW.escola_id AND q.turma_id=NEW.turma_id AND q.versao_id=NEW.id));
  END IF;
  -- Validate actual scheduled slots, not a contractual workload ceiling.
  FOR v_teacher IN SELECT DISTINCT q.professor_id FROM public.quadro_horarios q
    WHERE q.escola_id=NEW.escola_id AND q.turma_id=NEW.turma_id AND q.versao_id=NEW.id AND q.professor_id IS NOT NULL
    ORDER BY q.professor_id
  LOOP
    SELECT te.carga_horaria_maxima,te.carga_lectiva_limite_minutos INTO v_load
    FROM public.professores p JOIN public.teachers te ON te.escola_id=p.escola_id AND te.profile_id=p.profile_id
    WHERE p.escola_id=NEW.escola_id AND p.id=v_teacher.professor_id;
    IF NOT FOUND THEN RAISE EXCEPTION 'HORARIO_DOCENTE_SEM_CARGA' USING ERRCODE='23514'; END IF;
    SELECT count(*)::integer,ceil(coalesce(sum(extract(epoch FROM (s.fim-s.inicio))/60),0))::bigint,
      count(*) FILTER(WHERE s.id IS NULL OR s.inicio IS NULL OR s.fim IS NULL OR s.inicio>=s.fim OR coalesce(s.is_intervalo,false))::integer
    INTO v_periods,v_minutes,v_invalid
    FROM public.quadro_horarios q JOIN public.horario_versoes hv ON hv.id=q.versao_id AND hv.escola_id=q.escola_id AND hv.turma_id=q.turma_id
    JOIN public.turmas t ON t.id=q.turma_id AND t.escola_id=q.escola_id AND t.ano_letivo_id=v_year AND t.session_id=v_year
    LEFT JOIN public.horario_slots s ON s.id=q.slot_id AND s.escola_id=q.escola_id
    WHERE q.escola_id=NEW.escola_id AND q.professor_id=v_teacher.professor_id
      AND (q.versao_id=NEW.id OR (hv.status='publicada' AND q.turma_id<>NEW.turma_id));
    IF v_invalid<>0 THEN RAISE EXCEPTION 'HORARIO_DOCENTE_CARGA_INDEFINIDA' USING ERRCODE='23514'; END IF;
  END LOOP;
  RETURN NEW;
END $function$;

-- Current official and draft identities plus exact selected row content.
-- The revision is a CAS token, not an authorization credential.
CREATE FUNCTION klasse_private.pedagogical_timetable_snapshot(p_school uuid,p_turma uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path='' AS $snapshot$
DECLARE v_official uuid; v_draft uuid; v_source uuid; v_items jsonb; v_count integer;
BEGIN
 IF (SELECT count(*) FROM public.horario_versoes WHERE escola_id=p_school AND turma_id=p_turma AND status='draft')>1
 OR (SELECT count(*) FROM public.horario_versoes WHERE escola_id=p_school AND turma_id=p_turma AND status='publicada')>1
 THEN RAISE EXCEPTION 'HORARIO_STALE: rascunhos ambíguos' USING ERRCODE='PT409'; END IF;
 SELECT id INTO v_official FROM public.horario_versoes WHERE escola_id=p_school AND turma_id=p_turma AND status='publicada';
 SELECT id INTO v_draft FROM public.horario_versoes WHERE escola_id=p_school AND turma_id=p_turma AND status='draft';
 v_source:=coalesce(v_draft,v_official);
 SELECT count(*),coalesce(jsonb_agg(jsonb_build_object('slot_id',q.slot_id,'disciplina_id',q.disciplina_id,'professor_id',q.professor_id,'sala_id',q.sala_id) ORDER BY q.slot_id),'[]'::jsonb)
 INTO v_count,v_items FROM public.quadro_horarios q WHERE q.escola_id=p_school AND q.turma_id=p_turma AND q.versao_id=v_source;
 IF v_count>500 THEN RAISE EXCEPTION 'HORARIO_INVALID_ITEMS' USING ERRCODE='23514'; END IF;
 RETURN jsonb_build_object('official_id',v_official,'draft_id',v_draft,'items',v_items,
   'revision',md5(jsonb_build_array(v_official,v_draft,v_items)::text));
END $snapshot$;
REVOKE ALL ON FUNCTION klasse_private.pedagogical_timetable_snapshot(uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION public.pedagogical_timetable_editor_v1(p_escola_id uuid,p_turma_id uuid,p_ano_letivo_id uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $editor$
DECLARE v_snapshot jsonb; v_turn text; v_slots jsonb; v_subjects jsonb; v_rooms jsonb;
BEGIN
 IF NOT coalesce(klasse_private.pedagogical_assignment_allowed(p_escola_id,p_turma_id,p_ano_letivo_id),false)
 OR NOT coalesce((public.klasse_institutional_membership_authority(p_escola_id)->'capabilities') ? 'schedules.manage',false)
 THEN RAISE EXCEPTION 'HORARIO_UPSERT_FORBIDDEN' USING ERRCODE='42501'; END IF;
 SELECT CASE upper(turno) WHEN 'M' THEN 'matinal' WHEN 'T' THEN 'tarde' WHEN 'N' THEN 'noite' END INTO v_turn FROM public.turmas WHERE escola_id=p_escola_id AND id=p_turma_id;
 IF v_turn IS NULL THEN RAISE EXCEPTION 'HORARIO_INVALID_YEAR_OR_SHIFT' USING ERRCODE='23514'; END IF;
 v_snapshot:=klasse_private.pedagogical_timetable_snapshot(p_escola_id,p_turma_id);
 SELECT coalesce(jsonb_agg(to_jsonb(s) ORDER BY s.dia_semana,s.inicio,s.id),'[]'::jsonb) INTO v_slots FROM
 (SELECT id,dia_semana,inicio,fim FROM public.horario_slots WHERE escola_id=p_escola_id AND turno_id=v_turn AND NOT coalesce(is_intervalo,false) ORDER BY dia_semana,inicio,id LIMIT 501) s;
 SELECT coalesce(jsonb_agg(to_jsonb(d) ORDER BY d.nome,d.id),'[]'::jsonb) INTO v_subjects FROM (
 SELECT cm.disciplina_id id,dc.nome,td.professor_id,te.nome_completo professor,
 coalesce(td.carga_horaria_semanal,cm.carga_horaria_semanal) carga
 FROM public.turma_disciplinas td JOIN public.turmas t ON t.id=td.turma_id AND t.escola_id=td.escola_id
 JOIN public.curso_matriz cm ON cm.id=td.curso_matriz_id AND cm.escola_id=td.escola_id AND cm.ativo AND cm.curso_id=t.curso_id AND cm.classe_id=t.classe_id
 JOIN public.curso_curriculos cc ON cc.id=cm.curso_curriculo_id AND cc.escola_id=td.escola_id AND cc.ano_letivo_id=p_ano_letivo_id AND cc.status='published'
 JOIN public.disciplinas_catalogo dc ON dc.id=cm.disciplina_id AND dc.escola_id=td.escola_id
 LEFT JOIN public.professores pr ON pr.id=td.professor_id AND pr.escola_id=td.escola_id
 LEFT JOIN public.teachers te ON te.profile_id=pr.profile_id AND te.escola_id=pr.escola_id
 WHERE td.escola_id=p_escola_id AND td.turma_id=p_turma_id AND coalesce(td.entra_no_horario,cm.entra_no_horario,true)
 ORDER BY dc.nome,cm.disciplina_id LIMIT 501) d;
 SELECT coalesce(jsonb_agg(to_jsonb(r) ORDER BY r.nome,r.id),'[]'::jsonb) INTO v_rooms FROM
 (SELECT id,nome FROM public.salas WHERE escola_id=p_escola_id ORDER BY nome,id LIMIT 501) r;
 IF greatest(jsonb_array_length(v_slots),jsonb_array_length(v_subjects),jsonb_array_length(v_rooms))>500
 OR (SELECT count(DISTINCT x->>'id') FROM jsonb_array_elements(v_subjects) x)<>jsonb_array_length(v_subjects)
 THEN RAISE EXCEPTION 'HORARIO_EDITOR_INCOMPLETE' USING ERRCODE='PT409'; END IF;
 RETURN v_snapshot||jsonb_build_object('slots',v_slots,'subjects',v_subjects,'rooms',v_rooms);
END $editor$;
REVOKE ALL ON FUNCTION public.pedagogical_timetable_editor_v1(uuid,uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.pedagogical_timetable_editor_v1(uuid,uuid,uuid) TO authenticated;

-- Explicit CAS entry point. Same canonical writer, no raw table grants.
CREATE FUNCTION public.upsert_quadro_horarios_versao_atomic(p_escola_id uuid,p_turma_id uuid,p_ano_letivo_id uuid,p_expected_revision text,p_items jsonb,p_publish boolean)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $cas$
DECLARE v_snapshot jsonb; v_draft uuid; v_target uuid; v_result jsonb;
BEGIN
 IF NOT coalesce(klasse_private.pedagogical_assignment_allowed(p_escola_id,p_turma_id,p_ano_letivo_id),false)
 OR NOT coalesce((public.klasse_institutional_membership_authority(p_escola_id)->'capabilities') ? 'schedules.manage',false)
 THEN RAISE EXCEPTION 'HORARIO_UPSERT_FORBIDDEN' USING ERRCODE='42501'; END IF;
 IF p_expected_revision IS NULL OR p_expected_revision !~ '^[a-f0-9]{32}$' OR p_publish IS NULL
 OR jsonb_typeof(p_items) IS DISTINCT FROM 'array' OR jsonb_array_length(p_items)>500 OR (p_publish AND jsonb_array_length(p_items)=0)
 THEN RAISE EXCEPTION 'HORARIO_INVALID_ITEMS' USING ERRCODE='23514'; END IF;
 IF NOT pg_try_advisory_xact_lock(hashtextextended('klasse:teacher-assign:'||p_escola_id::text,0))
 THEN RAISE EXCEPTION 'HORARIO_RETRY' USING ERRCODE='PT409'; END IF;
 BEGIN PERFORM public.horario_guard_row_lock(p_escola_id); EXCEPTION WHEN serialization_failure THEN RAISE EXCEPTION 'HORARIO_RETRY' USING ERRCODE='PT409'; END;
 PERFORM 1 FROM public.anos_letivos WHERE escola_id=p_escola_id AND id=p_ano_letivo_id AND ativo AND arquivado_em IS NULL FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'HORARIO_STALE' USING ERRCODE='PT409'; END IF;
 PERFORM 1 FROM public.turmas WHERE escola_id=p_escola_id AND id=p_turma_id AND ano_letivo_id=p_ano_letivo_id AND session_id=p_ano_letivo_id AND status_validacao='ativo' AND status_fecho='ABERTO' FOR UPDATE;
 IF NOT FOUND OR NOT coalesce(klasse_private.pedagogical_assignment_allowed(p_escola_id,p_turma_id,p_ano_letivo_id),false)
 OR NOT coalesce((public.klasse_institutional_membership_authority(p_escola_id)->'capabilities') ? 'schedules.manage',false)
 THEN RAISE EXCEPTION 'HORARIO_STALE' USING ERRCODE='PT409'; END IF;
 v_snapshot:=klasse_private.pedagogical_timetable_snapshot(p_escola_id,p_turma_id);
 IF v_snapshot->>'revision' IS DISTINCT FROM p_expected_revision THEN RAISE EXCEPTION 'HORARIO_STALE: recarregue o quadro' USING ERRCODE='PT409'; END IF;
 v_draft:=(v_snapshot->>'draft_id')::uuid;
 INSERT INTO internal.pedagogical_manual_timetable_context(transaction_id,actor_id,escola_id,turma_id,expected_draft,publish)
 VALUES(txid_current(),auth.uid(),p_escola_id,p_turma_id,v_draft,p_publish);
 v_target:=public.ensure_horario_versao(p_escola_id,p_turma_id,v_draft,'draft');
 UPDATE internal.pedagogical_manual_timetable_context SET target_id=v_target WHERE transaction_id=txid_current();
 v_result:=public.upsert_quadro_horarios_versao_atomic(p_escola_id,p_turma_id,v_target,p_items,p_publish);
 DELETE FROM internal.pedagogical_manual_timetable_context WHERE transaction_id=txid_current();
 RETURN v_result||klasse_private.pedagogical_timetable_snapshot(p_escola_id,p_turma_id);
END $cas$;
REVOKE ALL ON FUNCTION public.upsert_quadro_horarios_versao_atomic(uuid,uuid,uuid,text,jsonb,boolean) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.upsert_quadro_horarios_versao_atomic(uuid,uuid,uuid,text,jsonb,boolean) TO authenticated;
NOTIFY pgrst,'reload schema';
COMMIT;
