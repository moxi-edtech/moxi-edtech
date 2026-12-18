-- #779: real publication of an anchored shared lesson. Requires the #778 coordinated cutover.
BEGIN;
SET LOCAL lock_timeout='5s';
DO $base$
BEGIN
 IF to_regprocedure('public.horario_slots_save_revision_v1(uuid,jsonb,jsonb,boolean,boolean)') IS NULL
 OR to_regprocedure('public.upsert_quadro_horarios_versao_atomic(uuid,uuid,uuid,text,jsonb,boolean)') IS NULL
 OR to_regprocedure('public.pedagogical_timetable_editor_v1(uuid,uuid,uuid)') IS NULL
 OR NOT EXISTS (SELECT 1 FROM pg_catalog.pg_attribute
   WHERE attrelid='public.quadro_horarios'::regclass AND attname='aula_conjunta_turma_id' AND NOT attisdropped)
 THEN RAISE EXCEPTION 'SHARED_LESSON_PREDECESSOR_MISSING'; END IF;
END $base$;

CREATE TABLE internal.shared_lesson_groups (
 id uuid PRIMARY KEY DEFAULT pg_catalog.gen_random_uuid(),
 school_id uuid NOT NULL, year_id uuid NOT NULL, subject_id uuid NOT NULL,
 primary_turma_id uuid NOT NULL, secondary_turma_id uuid NOT NULL,
 primary_matrix_id uuid NOT NULL, secondary_matrix_id uuid NOT NULL,
 professor_id uuid NOT NULL, room_id uuid NOT NULL,
 valid_from timestamptz NOT NULL, valid_until timestamptz,
 created_by uuid NOT NULL, closed_by uuid,
 original_primary_version_id uuid NOT NULL, original_secondary_version_id uuid NOT NULL,
 separated_secondary_version_id uuid,
 CHECK (primary_turma_id<>secondary_turma_id),
 CHECK (valid_until IS NULL OR valid_until>=valid_from),
 CHECK ((valid_until IS NULL AND closed_by IS NULL AND separated_secondary_version_id IS NULL)
     OR (valid_until IS NOT NULL AND closed_by IS NOT NULL AND separated_secondary_version_id IS NOT NULL))
);
CREATE UNIQUE INDEX ux_shared_lesson_active_pair ON internal.shared_lesson_groups
 (school_id,year_id,subject_id,least(primary_turma_id,secondary_turma_id),greatest(primary_turma_id,secondary_turma_id))
 WHERE valid_until IS NULL;
CREATE INDEX ix_shared_lesson_active_primary ON internal.shared_lesson_groups(school_id,primary_turma_id) WHERE valid_until IS NULL;
CREATE INDEX ix_shared_lesson_active_secondary ON internal.shared_lesson_groups(school_id,secondary_turma_id) WHERE valid_until IS NULL;
CREATE TABLE internal.shared_lesson_group_slots (
 group_id uuid NOT NULL REFERENCES internal.shared_lesson_groups(id) ON DELETE RESTRICT,
 primary_slot_id uuid NOT NULL, secondary_slot_id uuid NOT NULL,
 PRIMARY KEY(group_id,primary_slot_id), UNIQUE(group_id,secondary_slot_id)
);
ALTER TABLE internal.shared_lesson_groups ENABLE ROW LEVEL SECURITY;
ALTER TABLE internal.shared_lesson_group_slots ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON internal.shared_lesson_groups,internal.shared_lesson_group_slots FROM PUBLIC,anon,authenticated,service_role;

-- Existing writes stay canonical. Only a group-aware transaction can detach an
-- active pair; the official versions of all other lessons remain governed by
-- the canonical publication checks, and archived versions are never changed.
CREATE FUNCTION internal.guard_shared_lesson_official_versions()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $fn$
DECLARE v_school uuid; v_turma uuid;
BEGIN
 IF TG_OP='DELETE' THEN
   IF OLD.status<>'publicada' THEN RETURN NULL; END IF;
   v_school:=OLD.escola_id; v_turma:=OLD.turma_id;
 ELSIF TG_OP='INSERT' THEN
   IF NEW.status<>'publicada' THEN RETURN NULL; END IF;
   v_school:=NEW.escola_id; v_turma:=NEW.turma_id;
 ELSE
   IF OLD.status<>'publicada' AND NEW.status<>'publicada' THEN RETURN NULL; END IF;
   v_school:=NEW.escola_id; v_turma:=NEW.turma_id;
 END IF;
 IF EXISTS (
   SELECT 1 FROM internal.shared_lesson_groups g JOIN internal.shared_lesson_group_slots slots ON slots.group_id=g.id
   WHERE g.school_id=v_school AND g.valid_until IS NULL AND v_turma IN(g.primary_turma_id,g.secondary_turma_id)
   AND NOT EXISTS(
     SELECT 1 FROM public.horario_versoes av
     JOIN public.quadro_horarios a ON (a.versao_id,a.escola_id,a.turma_id)=(av.id,av.escola_id,av.turma_id)
     JOIN public.horario_versoes bv ON bv.escola_id=av.escola_id AND bv.turma_id=g.secondary_turma_id AND bv.status='publicada'
     JOIN public.quadro_horarios b ON (b.versao_id,b.escola_id,b.turma_id)=(bv.id,bv.escola_id,bv.turma_id)
     JOIN public.horario_slots ast ON (ast.id,ast.escola_id)=(a.slot_id,a.escola_id)
     JOIN public.horario_slots bst ON (bst.id,bst.escola_id)=(b.slot_id,b.escola_id)
     WHERE av.escola_id=g.school_id AND av.turma_id=g.primary_turma_id AND av.status='publicada'
       AND a.slot_id=slots.primary_slot_id AND b.slot_id=slots.secondary_slot_id
       AND a.disciplina_id=g.subject_id AND b.disciplina_id=g.subject_id
       AND a.professor_id=g.professor_id AND b.professor_id=g.professor_id AND a.sala_id=g.room_id AND b.sala_id=g.room_id
       AND a.aula_conjunta_turma_id IS NULL AND b.aula_conjunta_turma_id=g.primary_turma_id
       AND (ast.dia_semana,ast.inicio,ast.fim)=(bst.dia_semana,bst.inicio,bst.fim)
   )
 ) THEN RAISE EXCEPTION 'SHARED_LESSON_OFFICIAL_DETACHED' USING ERRCODE='PT409'; END IF;
 RETURN NULL;
END $fn$;
REVOKE ALL ON FUNCTION internal.guard_shared_lesson_official_versions() FROM PUBLIC,anon,authenticated,service_role;
CREATE CONSTRAINT TRIGGER trg_guard_shared_lesson_official_versions
 AFTER INSERT OR UPDATE OR DELETE ON public.horario_versoes DEFERRABLE INITIALLY DEFERRED
 FOR EACH ROW EXECUTE FUNCTION internal.guard_shared_lesson_official_versions();

CREATE FUNCTION internal.assert_shared_lesson_scope(p_school uuid,p_year uuid,p_primary_turma uuid,p_secondary_turma uuid)
RETURNS void LANGUAGE plpgsql STABLE SET search_path='' AS $fn$
DECLARE v_authority jsonb;
BEGIN
 v_authority:=public.klasse_institutional_membership_authority(p_school);
 IF klasse_private.pedagogical_domain_restricted(p_school) THEN
   IF NOT coalesce((v_authority->'capabilities') ? 'schedules.manage',false)
   OR NOT coalesce(klasse_private.pedagogical_assignment_allowed(p_school,p_primary_turma,p_year),false)
   OR NOT coalesce(klasse_private.pedagogical_assignment_allowed(p_school,p_secondary_turma,p_year),false)
   THEN RAISE EXCEPTION 'SHARED_LESSON_FORBIDDEN' USING ERRCODE='42501'; END IF;
 ELSE
   IF v_authority->>'user_id' IS DISTINCT FROM auth.uid()::text OR v_authority->>'school_id' IS DISTINCT FROM p_school::text
   OR NOT coalesce(v_authority->>'membership_role' IN ('admin','admin_escola','staff_admin','admin_financeiro','admin_secretaria','diretor'),false)
   THEN RAISE EXCEPTION 'SHARED_LESSON_FORBIDDEN' USING ERRCODE='42501'; END IF;
   PERFORM public.horario_assert_writer(p_school);
 END IF;
END $fn$;
REVOKE ALL ON FUNCTION internal.assert_shared_lesson_scope(uuid,uuid,uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION public.pedagogical_shared_lesson_write_v1(
 p_school uuid,p_year uuid,p_primary_turma uuid,p_secondary_turma uuid,
 p_primary_revision text,p_secondary_revision text,p_subject uuid,p_slots jsonb,p_action text,p_group uuid DEFAULT NULL
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $fn$
DECLARE
 v_primary jsonb; v_secondary jsonb; v_primary_offer jsonb; v_secondary_offer jsonb;
 v_primary_version uuid; v_secondary_version uuid; v_group internal.shared_lesson_groups%ROWTYPE;
 v_primary_item public.quadro_horarios%ROWTYPE; v_secondary_item public.quadro_horarios%ROWTYPE;
 v_primary_slot public.horario_slots%ROWTYPE; v_secondary_slot public.horario_slots%ROWTYPE;
 v_actor uuid:=auth.uid(); v_teacher uuid; v_room uuid; v_source uuid; v_result jsonb;
 item record; v_now timestamptz; v_pairs int; v_locked_turmas int; v_slots_remove uuid[]:='{}'; v_items jsonb:='[]';
BEGIN
 IF current_setting('role',true) IS DISTINCT FROM 'authenticated' OR v_actor IS NULL
 OR NOT coalesce(public.klasse_auth_session_live(),false) OR p_school IS NULL
 OR public.current_tenant_escola_id() IS DISTINCT FROM p_school THEN
   RAISE EXCEPTION 'SHARED_LESSON_FORBIDDEN' USING ERRCODE='42501';
 END IF;
 IF p_year IS NULL OR p_subject IS NULL OR p_primary_turma IS NULL OR p_secondary_turma IS NULL OR p_primary_turma=p_secondary_turma
 OR coalesce(p_primary_revision,'') !~ '^[a-f0-9]{32}$' OR coalesce(p_secondary_revision,'') !~ '^[a-f0-9]{32}$'
 OR p_action IS NULL OR p_action NOT IN ('join','separate') OR (p_action='join') IS DISTINCT FROM (p_group IS NULL)
 OR jsonb_typeof(p_slots) IS DISTINCT FROM 'array' THEN
   RAISE EXCEPTION 'SHARED_LESSON_INVALID' USING ERRCODE='22023';
 END IF;
 -- Empty separation input requests server-selected destinations. Resolve only
 -- after authorization, revision checks and acquisition of both writer locks.
 v_pairs:=jsonb_array_length(p_slots);
 IF (v_pairs NOT BETWEEN 1 AND 30 AND NOT (p_action='separate' AND v_pairs=0)) OR EXISTS(
  SELECT 1 FROM jsonb_to_recordset(p_slots) x(primary_slot_id uuid,secondary_slot_id uuid,secondary_from_slot_id uuid)
  WHERE x.primary_slot_id IS NULL OR x.secondary_slot_id IS NULL OR (p_action='separate' AND x.secondary_from_slot_id IS NOT NULL)
 ) OR (SELECT count(DISTINCT primary_slot_id)=v_pairs AND count(DISTINCT secondary_slot_id)=v_pairs
        AND count(DISTINCT coalesce(secondary_from_slot_id,secondary_slot_id))=v_pairs
       FROM jsonb_to_recordset(p_slots) x(primary_slot_id uuid,secondary_slot_id uuid,secondary_from_slot_id uuid)) IS NOT TRUE
 THEN RAISE EXCEPTION 'SHARED_LESSON_INVALID_SLOTS' USING ERRCODE='22023'; END IF;
 PERFORM internal.assert_shared_lesson_scope(p_school,p_year,p_primary_turma,p_secondary_turma);
 IF current_setting('transaction_isolation')<>'read committed'
 OR NOT pg_try_advisory_xact_lock(hashtextextended('klasse:teacher-assign:'||p_school::text,0))
 THEN RAISE EXCEPTION 'SHARED_LESSON_RETRY' USING ERRCODE='40001'; END IF;
 PERFORM public.horario_guard_row_lock(p_school);
 PERFORM 1 FROM public.anos_letivos WHERE id=p_year AND escola_id=p_school AND ativo AND arquivado_em IS NULL FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'SHARED_LESSON_STALE' USING ERRCODE='40001'; END IF;
 PERFORM 1 FROM public.turmas WHERE escola_id=p_school AND id IN(p_primary_turma,p_secondary_turma)
   AND ano_letivo_id=p_year AND session_id=p_year AND status_validacao='ativo' AND status_fecho='ABERTO' ORDER BY id FOR UPDATE;
 GET DIAGNOSTICS v_locked_turmas = ROW_COUNT;
 IF v_locked_turmas <> 2 THEN RAISE EXCEPTION 'SHARED_LESSON_STALE' USING ERRCODE='40001'; END IF;
 -- Both snapshots re-check session, school and class scope under the same lock.
 v_primary:=public.pedagogical_timetable_editor_v1(p_school,p_primary_turma,p_year);
 v_secondary:=public.pedagogical_timetable_editor_v1(p_school,p_secondary_turma,p_year);
 IF v_primary->>'revision' IS DISTINCT FROM p_primary_revision OR v_secondary->>'revision' IS DISTINCT FROM p_secondary_revision
 THEN RAISE EXCEPTION 'SHARED_LESSON_STALE' USING ERRCODE='40001'; END IF;
 v_primary_version:=(v_primary->>'official_id')::uuid;
 v_secondary_version:=(v_secondary->>'official_id')::uuid;
 IF v_primary_version IS NULL OR v_secondary_version IS NULL OR v_primary->>'draft_id' IS NOT NULL OR v_secondary->>'draft_id' IS NOT NULL
 THEN RAISE EXCEPTION 'SHARED_LESSON_NEEDS_PUBLISHED_BOARDS' USING ERRCODE='PT409'; END IF;
 SELECT e INTO v_primary_offer FROM jsonb_array_elements(v_primary->'subjects') e WHERE e->>'id'=p_subject::text;
 SELECT e INTO v_secondary_offer FROM jsonb_array_elements(v_secondary->'subjects') e WHERE e->>'id'=p_subject::text;
 v_teacher:=(v_primary_offer->>'professor_id')::uuid;
 IF v_primary_offer->>'curso_matriz_id' IS NULL OR v_secondary_offer->>'curso_matriz_id' IS NULL OR v_teacher IS NULL
 OR v_secondary_offer->>'professor_id' IS DISTINCT FROM v_teacher::text THEN
   RAISE EXCEPTION 'SHARED_LESSON_OFFERING_OR_TEACHER_CHANGED' USING ERRCODE='PT409';
 END IF;
 IF p_action='separate' THEN
   SELECT * INTO v_group FROM internal.shared_lesson_groups g
   WHERE g.id=p_group AND g.school_id=p_school AND g.year_id=p_year AND g.subject_id=p_subject
     AND g.primary_turma_id=p_primary_turma AND g.secondary_turma_id=p_secondary_turma
     AND g.valid_until IS NULL FOR UPDATE;
   IF NOT FOUND OR v_group.professor_id<>v_teacher OR v_group.primary_matrix_id<>(v_primary_offer->>'curso_matriz_id')::uuid
      OR v_group.secondary_matrix_id<>(v_secondary_offer->>'curso_matriz_id')::uuid
      OR (v_pairs<>0 AND (SELECT count(*) FROM internal.shared_lesson_group_slots WHERE group_id=p_group)<>v_pairs)
   THEN RAISE EXCEPTION 'SHARED_LESSON_GROUP_STALE' USING ERRCODE='PT409'; END IF;
   v_room:=v_group.room_id;
   IF v_pairs=0 THEN
     -- Deterministic, conservative allocation. Never move unrelated lessons.
     -- Reserve selected destinations by physical overlap, not only slot UUID.
     FOR item IN SELECT gs.primary_slot_id,gs.secondary_slot_id,sl.turno_id,sl.dia_semana,sl.inicio,sl.fim
       FROM internal.shared_lesson_group_slots gs
       JOIN public.horario_slots sl ON sl.id=gs.secondary_slot_id AND sl.escola_id=p_school
       WHERE gs.group_id=p_group ORDER BY sl.dia_semana,sl.inicio,gs.primary_slot_id
     LOOP
       SELECT candidate.* INTO v_secondary_slot
       FROM public.horario_slots candidate
       WHERE candidate.escola_id=p_school AND candidate.retired_at IS NULL
         AND NOT coalesce(candidate.is_intervalo,false)
         AND candidate.turno_id=item.turno_id AND candidate.id<>item.secondary_slot_id
         AND candidate.fim-candidate.inicio=item.fim-item.inicio
         AND NOT EXISTS (
           SELECT 1 FROM public.quadro_horarios q
           JOIN public.horario_versoes v ON (v.id,v.escola_id,v.turma_id)=(q.versao_id,q.escola_id,q.turma_id)
           JOIN public.horario_slots occupied ON (occupied.id,occupied.escola_id)=(q.slot_id,q.escola_id)
           WHERE q.escola_id=p_school AND v.status IN ('publicada','rascunho')
             AND (q.turma_id=p_secondary_turma OR q.professor_id=v_teacher OR q.sala_id=v_room)
             AND occupied.dia_semana=candidate.dia_semana
             AND occupied.inicio<candidate.fim AND candidate.inicio<occupied.fim
         )
         AND NOT EXISTS (
           SELECT 1 FROM jsonb_to_recordset(p_slots) chosen(secondary_slot_id uuid)
           JOIN public.horario_slots occupied ON occupied.id=chosen.secondary_slot_id AND occupied.escola_id=p_school
           WHERE occupied.dia_semana=candidate.dia_semana
             AND occupied.inicio<candidate.fim AND candidate.inicio<occupied.fim
         )
       ORDER BY (candidate.dia_semana<>item.dia_semana),
         abs(candidate.dia_semana-item.dia_semana),
         abs(extract(epoch FROM (candidate.inicio-item.inicio))),candidate.id
       LIMIT 1;
       IF NOT FOUND THEN RAISE EXCEPTION 'SHARED_LESSON_NO_FREE_SLOT' USING ERRCODE='PT409'; END IF;
       p_slots:=p_slots||jsonb_build_array(jsonb_build_object('primary_slot_id',item.primary_slot_id,'secondary_slot_id',v_secondary_slot.id));
     END LOOP;
     v_pairs:=jsonb_array_length(p_slots);
     IF v_pairs NOT BETWEEN 1 AND 30 THEN RAISE EXCEPTION 'SHARED_LESSON_GROUP_STALE' USING ERRCODE='PT409'; END IF;
   END IF;
 ELSE
   IF EXISTS(SELECT 1 FROM internal.shared_lesson_groups g WHERE g.school_id=p_school AND g.year_id=p_year
       AND g.subject_id=p_subject AND g.valid_until IS NULL
       AND (g.primary_turma_id IN(p_primary_turma,p_secondary_turma) OR g.secondary_turma_id IN(p_primary_turma,p_secondary_turma)))
   THEN RAISE EXCEPTION 'SHARED_LESSON_GROUP_EXISTS' USING ERRCODE='PT409'; END IF;
 END IF;
 FOR item IN SELECT * FROM jsonb_to_recordset(p_slots) x(primary_slot_id uuid,secondary_slot_id uuid,secondary_from_slot_id uuid)
      ORDER BY primary_slot_id LOOP
   SELECT * INTO v_primary_item FROM public.quadro_horarios q WHERE q.escola_id=p_school AND q.turma_id=p_primary_turma
      AND q.versao_id=v_primary_version AND q.slot_id=item.primary_slot_id AND q.disciplina_id=p_subject AND q.professor_id=v_teacher;
   IF NOT FOUND OR v_primary_item.aula_conjunta_turma_id IS NOT NULL OR v_primary_item.sala_id IS NULL
      OR (v_room IS NOT NULL AND v_primary_item.sala_id<>v_room)
   THEN RAISE EXCEPTION 'SHARED_LESSON_ANCHOR_CHANGED' USING ERRCODE='PT409'; END IF;
   v_room:=v_primary_item.sala_id;
   SELECT * INTO v_primary_slot FROM public.horario_slots WHERE id=item.primary_slot_id AND escola_id=p_school
       AND retired_at IS NULL AND NOT coalesce(is_intervalo,false);
   SELECT * INTO v_secondary_slot FROM public.horario_slots WHERE id=item.secondary_slot_id AND escola_id=p_school
       AND retired_at IS NULL AND NOT coalesce(is_intervalo,false);
   IF v_primary_slot.id IS NULL OR v_secondary_slot.id IS NULL THEN RAISE EXCEPTION 'SHARED_LESSON_SLOT_STALE' USING ERRCODE='PT409'; END IF;
   IF p_action='join' THEN
     IF (v_primary_slot.dia_semana,v_primary_slot.inicio,v_primary_slot.fim) IS DISTINCT FROM
        (v_secondary_slot.dia_semana,v_secondary_slot.inicio,v_secondary_slot.fim)
     THEN RAISE EXCEPTION 'SHARED_LESSON_TIME_MISMATCH' USING ERRCODE='PT409'; END IF;
     v_source:=coalesce(item.secondary_from_slot_id,item.secondary_slot_id);
     -- Existing explicit peer already used by a third class is not a two-class anchor.
     IF EXISTS(SELECT 1 FROM public.quadro_horarios q JOIN public.horario_versoes v ON(v.id,v.escola_id,v.turma_id)=(q.versao_id,q.escola_id,q.turma_id)
        JOIN public.horario_slots sl ON(sl.id,sl.escola_id)=(q.slot_id,q.escola_id)
        WHERE q.escola_id=p_school AND q.turma_id<>p_secondary_turma AND q.aula_conjunta_turma_id=p_primary_turma
          AND v.status='publicada' AND q.disciplina_id=p_subject AND q.professor_id=v_teacher
          AND (sl.dia_semana,sl.inicio,sl.fim)=(v_primary_slot.dia_semana,v_primary_slot.inicio,v_primary_slot.fim))
     THEN RAISE EXCEPTION 'SHARED_LESSON_ANCHOR_ALREADY_SHARED' USING ERRCODE='PT409'; END IF;
   ELSE
     SELECT secondary_slot_id INTO v_source FROM internal.shared_lesson_group_slots WHERE group_id=p_group AND primary_slot_id=item.primary_slot_id;
     IF NOT FOUND OR v_source=item.secondary_slot_id THEN RAISE EXCEPTION 'SHARED_LESSON_GROUP_STALE' USING ERRCODE='PT409'; END IF;
   END IF;
   SELECT * INTO v_secondary_item FROM public.quadro_horarios q WHERE q.escola_id=p_school AND q.turma_id=p_secondary_turma
     AND q.versao_id=v_secondary_version AND q.slot_id=v_source AND q.disciplina_id=p_subject AND q.professor_id=v_teacher;
   IF NOT FOUND OR NOT (
     (p_action='join' AND (v_secondary_item.aula_conjunta_turma_id IS NULL OR
       (v_source=item.secondary_slot_id AND v_secondary_item.aula_conjunta_turma_id=p_primary_turma))) OR
     (p_action='separate' AND v_secondary_item.aula_conjunta_turma_id IS NOT DISTINCT FROM p_primary_turma AND v_secondary_item.sala_id IS NOT DISTINCT FROM v_room)
   ) THEN RAISE EXCEPTION 'SHARED_LESSON_SECONDARY_CHANGED' USING ERRCODE='PT409'; END IF;
   IF v_source=ANY(v_slots_remove) OR (item.secondary_slot_id<>v_source AND EXISTS(
      SELECT 1 FROM public.quadro_horarios q WHERE q.escola_id=p_school AND q.turma_id=p_secondary_turma
      AND q.versao_id=v_secondary_version AND q.slot_id=item.secondary_slot_id))
   THEN RAISE EXCEPTION 'SHARED_LESSON_DESTINATION_BUSY' USING ERRCODE='PT409'; END IF;
   v_slots_remove:=array_append(v_slots_remove,v_source);
   v_items:=v_items||jsonb_build_array(jsonb_build_object('slot_id',item.secondary_slot_id,'disciplina_id',p_subject,
     'professor_id',v_teacher,'sala_id',v_room,'aula_conjunta_turma_id',CASE WHEN p_action='join' THEN p_primary_turma ELSE NULL END));
 END LOOP;
 v_items:=v_items||coalesce((SELECT jsonb_agg(jsonb_build_object('slot_id',q.slot_id,'disciplina_id',q.disciplina_id,'professor_id',q.professor_id,
   'sala_id',q.sala_id,'aula_conjunta_turma_id',q.aula_conjunta_turma_id) ORDER BY q.slot_id)
  FROM public.quadro_horarios q WHERE q.escola_id=p_school AND q.turma_id=p_secondary_turma
    AND q.versao_id=v_secondary_version AND NOT(q.slot_id=ANY(v_slots_remove))),'[]'::jsonb);
 SET CONSTRAINTS public.trg_guard_shared_lesson_official_versions DEFERRED;
 v_result:=public.upsert_quadro_horarios_versao_atomic(p_school,p_secondary_turma,p_year,p_secondary_revision,v_items,true);
 IF v_result->>'official_id' IS NULL OR v_result->>'official_id'=v_secondary_version::text THEN
   RAISE EXCEPTION 'SHARED_LESSON_UNCONFIRMED_PUBLISH' USING ERRCODE='PT409';
 END IF;
 v_now:=clock_timestamp();
 IF p_action='join' THEN
   INSERT INTO internal.shared_lesson_groups(school_id,year_id,subject_id,primary_turma_id,secondary_turma_id,
    primary_matrix_id,secondary_matrix_id,professor_id,room_id,valid_from,created_by,original_primary_version_id,original_secondary_version_id)
   VALUES(p_school,p_year,p_subject,p_primary_turma,p_secondary_turma,(v_primary_offer->>'curso_matriz_id')::uuid,
     (v_secondary_offer->>'curso_matriz_id')::uuid,v_teacher,v_room,v_now,v_actor,v_primary_version,(v_result->>'official_id')::uuid)
   RETURNING * INTO v_group;
   INSERT INTO internal.shared_lesson_group_slots(group_id,primary_slot_id,secondary_slot_id)
     SELECT v_group.id,primary_slot_id,secondary_slot_id FROM jsonb_to_recordset(p_slots) x(primary_slot_id uuid,secondary_slot_id uuid);
 ELSE
   UPDATE internal.shared_lesson_groups SET valid_until=v_now,closed_by=v_actor,separated_secondary_version_id=(v_result->>'official_id')::uuid
   WHERE id=v_group.id RETURNING * INTO v_group;
 END IF;
 RETURN jsonb_build_object('group_id',v_group.id,'action',p_action,'valid_from',v_group.valid_from,'valid_until',v_group.valid_until,
   'primary_revision',p_primary_revision,'secondary_revision',v_result->>'revision',
   'primary_official_id',v_primary_version,'secondary_official_id',v_result->>'official_id');
END $fn$;

REVOKE ALL ON FUNCTION public.pedagogical_shared_lesson_write_v1(uuid,uuid,uuid,uuid,text,text,uuid,jsonb,text,uuid) FROM PUBLIC,anon,service_role;
GRANT EXECUTE ON FUNCTION public.pedagogical_shared_lesson_write_v1(uuid,uuid,uuid,uuid,text,text,uuid,jsonb,text,uuid) TO authenticated;

-- Re-open the same group in another session without relying on a prior write receipt.
CREATE FUNCTION public.pedagogical_shared_lesson_read_v1(
 p_school uuid,p_year uuid,p_primary_turma uuid,p_secondary_turma uuid,p_subject uuid
) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $fn$
DECLARE g internal.shared_lesson_groups%ROWTYPE; a jsonb; b jsonb;
BEGIN
 IF current_setting('role',true) IS DISTINCT FROM 'authenticated' OR auth.uid() IS NULL
 OR NOT coalesce(public.klasse_auth_session_live(),false) OR p_school IS NULL
 OR public.current_tenant_escola_id() IS DISTINCT FROM p_school THEN
   RAISE EXCEPTION 'SHARED_LESSON_FORBIDDEN' USING ERRCODE='42501';
 END IF;
 IF p_year IS NULL OR p_subject IS NULL OR p_primary_turma IS NULL OR p_secondary_turma IS NULL OR p_primary_turma=p_secondary_turma
 THEN RAISE EXCEPTION 'SHARED_LESSON_INVALID' USING ERRCODE='22023'; END IF;
 PERFORM internal.assert_shared_lesson_scope(p_school,p_year,p_primary_turma,p_secondary_turma);
 -- Revalidate each actor/tenant/year/polo through the same authoritative editor reader.
 a:=public.pedagogical_timetable_editor_v1(p_school,p_primary_turma,p_year);
 b:=public.pedagogical_timetable_editor_v1(p_school,p_secondary_turma,p_year);
 SELECT * INTO g FROM internal.shared_lesson_groups WHERE school_id=p_school AND year_id=p_year AND subject_id=p_subject
  AND valid_until IS NULL AND least(primary_turma_id,secondary_turma_id)=least(p_primary_turma,p_secondary_turma)
  AND greatest(primary_turma_id,secondary_turma_id)=greatest(p_primary_turma,p_secondary_turma);
 IF NOT FOUND THEN RETURN jsonb_build_object('group',NULL); END IF;
 IF g.primary_turma_id<>p_primary_turma THEN
   RETURN jsonb_build_object('group',jsonb_build_object('group_id',g.id,'primary_turma_id',g.primary_turma_id,'secondary_turma_id',g.secondary_turma_id,
     'subject_id',g.subject_id,'professor_id',g.professor_id,'room_id',g.room_id,'valid_from',g.valid_from,'valid_until',g.valid_until,
     'primary_revision',b->>'revision','secondary_revision',a->>'revision','primary_official_id',b->>'official_id','secondary_official_id',a->>'official_id',
     'slots',(SELECT jsonb_agg(jsonb_build_object('primary_slot_id',t.primary_slot_id,'secondary_slot_id',t.secondary_slot_id) ORDER BY t.primary_slot_id)
              FROM internal.shared_lesson_group_slots t WHERE t.group_id=g.id)));
 END IF;
 RETURN jsonb_build_object('group',jsonb_build_object('group_id',g.id,'primary_turma_id',g.primary_turma_id,'secondary_turma_id',g.secondary_turma_id,
     'subject_id',g.subject_id,'professor_id',g.professor_id,'room_id',g.room_id,'valid_from',g.valid_from,'valid_until',g.valid_until,
     'primary_revision',a->>'revision','secondary_revision',b->>'revision','primary_official_id',a->>'official_id','secondary_official_id',b->>'official_id',
     'slots',(SELECT jsonb_agg(jsonb_build_object('primary_slot_id',t.primary_slot_id,'secondary_slot_id',t.secondary_slot_id) ORDER BY t.primary_slot_id)
              FROM internal.shared_lesson_group_slots t WHERE t.group_id=g.id)));
END $fn$;
REVOKE ALL ON FUNCTION public.pedagogical_shared_lesson_read_v1(uuid,uuid,uuid,uuid,uuid) FROM PUBLIC,anon,service_role;
GRANT EXECUTE ON FUNCTION public.pedagogical_shared_lesson_read_v1(uuid,uuid,uuid,uuid,uuid) TO authenticated;
NOTIFY pgrst,'reload schema';
COMMIT;

