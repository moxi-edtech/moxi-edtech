-- Forward-only candidate; follows pedagogical_assignment_authority.
-- First publication, not a second timetable writer or generic setup grant.
BEGIN;
SET LOCAL lock_timeout='5s';
DO $preflight$
BEGIN
 IF (SELECT md5(btrim(prosrc)) FROM pg_proc WHERE oid=to_regprocedure('klasse_private.institutional_membership_authority(uuid)')) IS DISTINCT FROM '5c8851bc647b8b3b1b2954be63b98f35'
 OR (SELECT md5(btrim(prosrc)) FROM pg_proc WHERE oid=to_regprocedure('public.ensure_horario_versao(uuid,uuid,uuid,text)')) IS DISTINCT FROM '3c99fc63d2d06384098280eb82ab2407'
 OR (SELECT md5(btrim(prosrc)) FROM pg_proc WHERE oid=to_regprocedure('public.upsert_quadro_horarios_versao_atomic(uuid,uuid,uuid,jsonb,boolean)')) IS DISTINCT FROM 'd301b15f293f9e45e9a1ffbd4a82d5d1'
 OR (SELECT md5(btrim(prosrc)) FROM pg_proc WHERE oid=to_regprocedure('public.publish_horario_versao(uuid,uuid,uuid)')) IS DISTINCT FROM '31e388f4641384f1a0c61a83417a1bca'
 OR (SELECT md5(btrim(prosrc)) FROM pg_proc WHERE oid=to_regprocedure('public.upsert_quadro_horarios_versao_atomic(uuid,uuid,uuid,jsonb,boolean,boolean)')) IS DISTINCT FROM '46834a5ea3b93fea9c02fe40f899d666'
 OR (SELECT md5(btrim(prosrc)) FROM pg_proc WHERE oid=to_regprocedure('public.trg_horario_publication_guard()')) IS DISTINCT FROM '3733807964e49dd845aec0c80c92ef36'
 OR NOT EXISTS(SELECT 1 FROM pg_trigger WHERE tgrelid='public.horario_versoes'::regclass AND tgname='trg_horario_publication_guard' AND tgenabled IN ('O','A'))
 OR has_function_privilege('authenticated','public.publish_horario_versao(uuid,uuid,uuid)','EXECUTE')
 THEN RAISE EXCEPTION 'PEDAGOGICAL_TIMETABLE_BASELINE_CHANGED'; END IF;
END $preflight$;
ALTER TABLE klasse_presence_private.institutional_staff_rollout
 ADD COLUMN pedagogical_timetables_enabled boolean NOT NULL DEFAULT false,
 ADD CONSTRAINT pedagogical_timetables_require_assignments CHECK (NOT pedagogical_timetables_enabled OR pedagogical_assignments_enabled);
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
       WHERE g.school_id=p_school AND g.enabled AND g.pedagogical_assignments_enabled AND g.pedagogical_timetables_enabled) THEN
     v_caps:=v_caps||ARRAY['schedules.read','schedules.publish_initial'];
   END IF;
 ELSE RETURN NULL;
 END CASE;
 RETURN jsonb_build_object('user_id',v_uid,'school_id',p_school,'membership_role',v_role,
   'portal',v_portal,'capabilities',to_jsonb(v_caps),'approved_route_templates','[]'::jsonb);
END $$;

-- Scope of read: same active year, tenant and polo as the assignment contract.
CREATE FUNCTION klasse_private.pedagogical_timetable_read_allowed(p_school uuid,p_turma uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $read$
 SELECT coalesce(p_school=public.current_tenant_escola_id()
  AND a->>'membership_role'='diretor_pedagogico' AND (a->'capabilities' ? 'schedules.read')
  AND EXISTS(SELECT 1 FROM public.turmas t JOIN public.anos_letivos y ON y.id=t.session_id AND y.id=t.ano_letivo_id AND y.escola_id=t.escola_id AND y.ano=t.ano_letivo
    WHERE t.escola_id=p_school AND t.id=p_turma AND y.ativo AND y.arquivado_em IS NULL AND t.status_validacao='ativo'
      AND cc_security.allowed_turma(t.escola_id,t.id,t.ano_letivo)),false)
 FROM (SELECT public.klasse_institutional_membership_authority(p_school) a) q
$read$;
REVOKE ALL ON FUNCTION klasse_private.pedagogical_timetable_read_allowed(uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION klasse_private.pedagogical_timetable_read_allowed(uuid,uuid) TO authenticated;

CREATE FUNCTION klasse_private.assert_pedagogical_timetable(p_school uuid,p_turma uuid)
RETURNS void LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $guard$
DECLARE y uuid;
BEGIN
 SELECT t.ano_letivo_id INTO y FROM public.turmas t WHERE t.escola_id=p_school AND t.id=p_turma;
 IF NOT coalesce(klasse_private.pedagogical_assignment_allowed(p_school,p_turma,y),false)
 OR NOT coalesce((public.klasse_institutional_membership_authority(p_school)->'capabilities') ? 'schedules.publish_initial',false)
 THEN RAISE EXCEPTION 'HORARIO_UPSERT_FORBIDDEN' USING ERRCODE='42501'; END IF;
 -- Same lock order as assignment; fail immediately on competing writers.
 IF NOT pg_try_advisory_xact_lock(hashtextextended('klasse:teacher-assign:'||p_school::text,0))
 THEN RAISE EXCEPTION 'HORARIO_RETRY' USING ERRCODE='PT409'; END IF;
 BEGIN PERFORM public.horario_guard_row_lock(p_school);
 EXCEPTION WHEN serialization_failure THEN RAISE EXCEPTION 'HORARIO_RETRY' USING ERRCODE='PT409'; END;
 PERFORM 1 FROM public.anos_letivos WHERE id=y AND escola_id=p_school AND ativo AND arquivado_em IS NULL FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'HORARIO_STALE' USING ERRCODE='PT409'; END IF;
 PERFORM 1 FROM public.turmas WHERE id=p_turma AND escola_id=p_school AND session_id=y AND ano_letivo_id=y AND status_validacao='ativo' AND status_fecho='ABERTO' FOR UPDATE;
 IF NOT FOUND OR EXISTS(SELECT 1 FROM public.horario_versoes WHERE escola_id=p_school AND turma_id=p_turma AND status='publicada')
 THEN RAISE EXCEPTION 'HORARIO_STALE: primeira publicação apenas' USING ERRCODE='PT409'; END IF;
 IF NOT coalesce(klasse_private.pedagogical_assignment_allowed(p_school,p_turma,y),false) THEN RAISE EXCEPTION 'HORARIO_UPSERT_FORBIDDEN' USING ERRCODE='42501'; END IF;
END $guard$;
REVOKE ALL ON FUNCTION klasse_private.assert_pedagogical_timetable(uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION klasse_private.assert_pedagogical_timetable_items(p_school uuid,p_turma uuid,p_items jsonb)
RETURNS void LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $items$
BEGIN
 IF p_items IS NULL OR jsonb_typeof(p_items)<>'array' OR jsonb_array_length(p_items) NOT BETWEEN 1 AND 500
 THEN RAISE EXCEPTION 'HORARIO_INVALID_ITEMS' USING ERRCODE='23514'; END IF;
 -- The canonical schedule allows an unassigned lesson and an unset room.
 -- Preserve that contract, but validate every explicit teacher and room.
 IF EXISTS(SELECT 1 FROM jsonb_array_elements(p_items) i WHERE NOT EXISTS(
   SELECT 1 FROM public.turmas t
   JOIN public.turma_disciplinas td ON td.escola_id=t.escola_id AND td.turma_id=t.id
   JOIN public.curso_matriz cm ON cm.id=td.curso_matriz_id AND cm.escola_id=t.escola_id AND cm.ativo AND cm.curso_id=t.curso_id AND cm.classe_id=t.classe_id
   JOIN public.curso_curriculos cc ON cc.id=cm.curso_curriculo_id AND cc.escola_id=t.escola_id AND cc.ano_letivo_id=t.ano_letivo_id AND cc.status='published'
   JOIN public.horario_slots h ON h.escola_id=t.escola_id AND h.id=(i->>'slot_id')::uuid AND NOT coalesce(h.is_intervalo,false) AND h.turno_id=CASE upper(t.turno) WHEN 'M' THEN 'matinal' WHEN 'T' THEN 'tarde' WHEN 'N' THEN 'noite' END
   WHERE t.id=p_turma AND t.escola_id=p_school AND cm.disciplina_id=(i->>'disciplina_id')::uuid
   AND coalesce(td.entra_no_horario,cm.entra_no_horario,true)
   AND (nullif(i->>'sala_id','') IS NULL OR EXISTS(SELECT 1 FROM public.salas s WHERE s.escola_id=p_school AND s.id=(i->>'sala_id')::uuid))
   AND (nullif(i->>'professor_id','') IS NULL OR EXISTS(
     SELECT 1 FROM public.turma_disciplinas_professores x
     JOIN public.professores p ON p.escola_id=t.escola_id AND p.id=x.professor_id
     JOIN public.teachers te ON te.escola_id=t.escola_id AND te.profile_id=p.profile_id
     JOIN public.profiles pf ON pf.user_id=p.profile_id AND pf.deleted_at IS NULL
     JOIN public.escola_users eu ON eu.escola_id=t.escola_id AND eu.user_id=p.profile_id AND eu.papel='professor' AND eu.tenant_type='k12'
     WHERE x.escola_id=t.escola_id AND x.turma_id=t.id AND x.disciplina_id=cm.disciplina_id AND x.professor_id=td.professor_id
       AND x.professor_id=(i->>'professor_id')::uuid
       AND NOT EXISTS(SELECT 1 FROM public.professor_disponibilidade av WHERE av.escola_id=p_school AND av.professor_id=p.id AND av.dia_semana=h.dia_semana
         AND av.tipo='indisponivel' AND av.periodo_inicio<h.fim AND av.periodo_fim>h.inicio)
       AND NOT EXISTS(SELECT 1 FROM klasse_presence_private.school_staff_suspensions z WHERE z.school_id=p_school AND z.user_id=p.profile_id)
   ))
 )) THEN RAISE EXCEPTION 'HORARIO_INVALID_CURRICULUM_OR_ASSIGNMENT' USING ERRCODE='23514'; END IF;
END $items$;
REVOKE ALL ON FUNCTION klasse_private.assert_pedagogical_timetable_items(uuid,uuid,jsonb) FROM PUBLIC,anon,authenticated,service_role;

CREATE OR REPLACE FUNCTION public.ensure_horario_versao(p_escola_id uuid,p_turma_id uuid,p_versao_id uuid DEFAULT NULL,p_status text DEFAULT 'draft')
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path=''
AS $$
DECLARE v_id uuid;
BEGIN
  IF current_setting('role',true) IS DISTINCT FROM 'service_role' AND klasse_private.pedagogical_domain_restricted(p_escola_id) THEN
    PERFORM klasse_private.assert_pedagogical_timetable(p_escola_id,p_turma_id);
  ELSE
    PERFORM public.horario_assert_writer(p_escola_id);
  END IF;
  PERFORM public.horario_guard_row_lock(p_escola_id);
  IF current_setting('role',true) IS DISTINCT FROM 'service_role' AND klasse_private.pedagogical_domain_restricted(p_escola_id) THEN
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
CREATE OR REPLACE FUNCTION public.publish_horario_versao(p_escola_id uuid,p_turma_id uuid,p_versao_id uuid)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path=''
AS $$
DECLARE v_rows int;
BEGIN
  IF current_setting('role',true) IS DISTINCT FROM 'service_role' AND klasse_private.pedagogical_domain_restricted(p_escola_id) THEN
    PERFORM klasse_private.assert_pedagogical_timetable(p_escola_id,p_turma_id);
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
CREATE OR REPLACE FUNCTION public.upsert_quadro_horarios_versao_atomic(
  p_escola_id uuid, p_turma_id uuid, p_versao_id uuid, p_items jsonb, p_publish boolean DEFAULT false
)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=''
AS $$
DECLARE v_status text; v_rows int; v_published_id uuid;
BEGIN
  IF current_setting('role',true) IS DISTINCT FROM 'service_role' AND klasse_private.pedagogical_domain_restricted(p_escola_id) THEN
    PERFORM klasse_private.assert_pedagogical_timetable(p_escola_id,p_turma_id);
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
    IF p_publish IS DISTINCT FROM true OR EXISTS(SELECT 1 FROM public.quadro_horarios q WHERE q.escola_id=p_escola_id AND q.turma_id=p_turma_id AND q.versao_id=p_versao_id)
      THEN RAISE EXCEPTION 'HORARIO_STALE: publicação inicial requer rascunho vazio' USING ERRCODE='PT409'; END IF;
    PERFORM klasse_private.assert_pedagogical_timetable_items(p_escola_id,p_turma_id,p_items);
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
CREATE OR REPLACE FUNCTION public.upsert_quadro_horarios_versao_atomic(
 p_escola_id uuid,p_turma_id uuid,p_versao_id uuid,p_items jsonb,p_publish boolean,p_only_unpublished boolean
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $first_publication$
BEGIN
 IF p_only_unpublished IS DISTINCT FROM true THEN RAISE EXCEPTION 'HORARIO_INVALID_CONTEXT' USING ERRCODE='22023'; END IF;
 IF auth.uid() IS NULL OR NOT coalesce(public.klasse_auth_session_live(),false)
 OR p_escola_id IS DISTINCT FROM public.current_tenant_escola_id()
 THEN RAISE EXCEPTION 'HORARIO_UPSERT_FORBIDDEN' USING ERRCODE='42501'; END IF;
 IF current_setting('role',true) IS DISTINCT FROM 'service_role' AND klasse_private.pedagogical_domain_restricted(p_escola_id) THEN
    PERFORM klasse_private.assert_pedagogical_timetable(p_escola_id,p_turma_id);
  ELSE
    PERFORM public.horario_assert_writer(p_escola_id);
  END IF;
 PERFORM public.horario_guard_row_lock(p_escola_id);
 IF NOT EXISTS(SELECT 1 FROM public.turmas t JOIN public.anos_letivos a
   ON a.id=t.session_id AND a.escola_id=t.escola_id AND a.id=t.ano_letivo_id AND a.ano=t.ano_letivo
   WHERE t.id=p_turma_id AND t.escola_id=p_escola_id AND a.ativo AND a.arquivado_em IS NULL
   AND t.status_validacao='ativo' AND t.status_fecho='ABERTO')
 THEN RAISE EXCEPTION 'HORARIO_STALE: turma indisponivel' USING ERRCODE='40001'; END IF;
 IF EXISTS(SELECT 1 FROM public.horario_versoes hv WHERE hv.escola_id=p_escola_id
   AND hv.turma_id=p_turma_id AND hv.status='publicada')
 THEN RAISE EXCEPTION 'HORARIO_STALE: horario ja publicado' USING ERRCODE='40001'; END IF;
 RETURN public.upsert_quadro_horarios_versao_atomic(p_escola_id,p_turma_id,p_versao_id,p_items,p_publish);
END $first_publication$;

-- Keep public read paths scoped even where legacy SELECT was tenant-wide.
DO $fence$
DECLARE rel text; target regclass;
BEGIN
 FOREACH rel IN ARRAY ARRAY['horario_versoes','quadro_horarios','horario_slots','salas','horario_eventos'] LOOP
  target:=to_regclass('public.'||rel);
  IF target IS NULL OR NOT EXISTS(SELECT 1 FROM pg_class WHERE oid=target AND relrowsecurity) THEN RAISE EXCEPTION 'PEDAGOGICAL_TIMETABLE_REQUIRES_RLS: %',rel; END IF;
  EXECUTE format('CREATE POLICY pedagogical_timetable_insert_fence ON %s AS RESTRICTIVE FOR INSERT TO authenticated WITH CHECK (NOT ((SELECT klasse_private.is_pedagogical_principal()) AND klasse_private.pedagogical_domain_restricted(escola_id)))',target);
  EXECUTE format('CREATE POLICY pedagogical_timetable_update_fence ON %s AS RESTRICTIVE FOR UPDATE TO authenticated USING (NOT ((SELECT klasse_private.is_pedagogical_principal()) AND klasse_private.pedagogical_domain_restricted(escola_id))) WITH CHECK (NOT ((SELECT klasse_private.is_pedagogical_principal()) AND klasse_private.pedagogical_domain_restricted(escola_id)))',target);
  EXECUTE format('CREATE POLICY pedagogical_timetable_delete_fence ON %s AS RESTRICTIVE FOR DELETE TO authenticated USING (NOT ((SELECT klasse_private.is_pedagogical_principal()) AND klasse_private.pedagogical_domain_restricted(escola_id)))',target);
  IF rel IN ('horario_versoes','quadro_horarios','horario_eventos') THEN
   EXECUTE format('CREATE POLICY pedagogical_timetable_read_fence ON %s AS RESTRICTIVE FOR SELECT TO authenticated USING (CASE WHEN (SELECT klasse_private.is_pedagogical_principal()) AND klasse_private.pedagogical_domain_restricted(escola_id) THEN klasse_private.pedagogical_timetable_read_allowed(escola_id,turma_id) ELSE true END)',target);
  END IF;
 END LOOP;
END $fence$;
NOTIFY pgrst,'reload schema';
COMMIT;
