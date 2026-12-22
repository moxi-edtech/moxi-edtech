-- #779: shared lessons with N member turmas, in-place edit and scheduled
-- separation of one member. Requires the #778 coordinated cutover.
-- Candidate only: not applied anywhere by this file's presence in the repo.
--
-- Model: a group (one subject, one teacher, one room, one anchor turma) has
-- N members and recurring occurrences. Each occurrence has one slot row per
-- member turma. The anchor member's published items keep
-- quadro_horarios.aula_conjunta_turma_id NULL; every other member points to
-- the anchor turma, which is what the teacher agenda reads. A deferred guard
-- reconciles the internal group against the published boards at commit, so
-- only a group-aware transaction (this writer / apply-due, publishing every
-- affected board in the same transaction) can change a grouped lesson.
-- Archived versions are never rewritten: every change publishes a new
-- version through the canonical upsert_quadro_horarios_versao_atomic.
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
 anchor_turma_id uuid NOT NULL,
 professor_id uuid NOT NULL, room_id uuid,
 valid_from timestamptz NOT NULL, valid_until timestamptz,
 created_by uuid NOT NULL, closed_by uuid,
 CHECK (valid_until IS NULL OR valid_until>=valid_from),
 CHECK ((valid_until IS NULL AND closed_by IS NULL)
     OR (valid_until IS NOT NULL AND closed_by IS NOT NULL))
);
CREATE INDEX ix_shared_lesson_active_group ON internal.shared_lesson_groups(school_id,year_id,subject_id)
 WHERE valid_until IS NULL;

-- One row per turma that ever belonged to the group. A member whose
-- separation is scheduled for the future has left_at set (the effective
-- instant) and left_applied_at NULL: it is still a full member, boards
-- unchanged, until apply-due publishes the separation at/after left_at.
CREATE TABLE internal.shared_lesson_members (
 group_id uuid NOT NULL REFERENCES internal.shared_lesson_groups(id) ON DELETE RESTRICT,
 turma_id uuid NOT NULL,
 -- Denormalised from the group so active membership can be unique per
 -- school/year/subject/turma across all groups.
 school_id uuid NOT NULL, year_id uuid NOT NULL, subject_id uuid NOT NULL,
 matrix_id uuid NOT NULL,
 is_anchor boolean NOT NULL DEFAULT false,
 joined_at timestamptz NOT NULL, joined_version_id uuid,
 left_at timestamptz, left_applied_at timestamptz, left_by uuid,
 separation_new_anchor_turma_id uuid,
 separation_destinations jsonb,
 separation_error text, separation_attempted_at timestamptz,
 separated_version_id uuid,
 PRIMARY KEY (group_id,turma_id),
 CHECK (separation_new_anchor_turma_id IS NULL OR separation_new_anchor_turma_id<>turma_id),
 CHECK (separation_destinations IS NULL OR jsonb_typeof(separation_destinations)='array'),
 CHECK (left_applied_at IS NULL OR left_at IS NOT NULL),
 CHECK ((left_at IS NULL AND left_by IS NULL AND separation_destinations IS NULL
         AND separation_new_anchor_turma_id IS NULL AND separated_version_id IS NULL)
     OR (left_at IS NOT NULL AND left_by IS NOT NULL AND separation_destinations IS NOT NULL))
);
-- Unique active (including separation-pending) membership.
CREATE UNIQUE INDEX ux_shared_lesson_active_member ON internal.shared_lesson_members
 (school_id,year_id,subject_id,turma_id) WHERE left_applied_at IS NULL;
CREATE UNIQUE INDEX ux_shared_lesson_one_anchor ON internal.shared_lesson_members(group_id)
 WHERE is_anchor AND left_applied_at IS NULL;
CREATE INDEX ix_shared_lesson_due_separations ON internal.shared_lesson_members(left_at)
 WHERE left_at IS NOT NULL AND left_applied_at IS NULL;

-- Recurring occurrences: occurrence_no identifies the same weekly lesson in
-- every member turma; slot_id is that turma's slot template for it (members
-- in different shifts may hold different slot rows at the same clock time).
CREATE TABLE internal.shared_lesson_group_slots (
 group_id uuid NOT NULL, occurrence_no integer NOT NULL CHECK (occurrence_no>0),
 turma_id uuid NOT NULL, slot_id uuid NOT NULL,
 PRIMARY KEY (group_id,occurrence_no,turma_id),
 UNIQUE (group_id,turma_id,slot_id),
 FOREIGN KEY (group_id,turma_id) REFERENCES internal.shared_lesson_members(group_id,turma_id) ON DELETE RESTRICT
);
ALTER TABLE internal.shared_lesson_groups ENABLE ROW LEVEL SECURITY;
ALTER TABLE internal.shared_lesson_members ENABLE ROW LEVEL SECURITY;
ALTER TABLE internal.shared_lesson_group_slots ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON internal.shared_lesson_groups,internal.shared_lesson_members,internal.shared_lesson_group_slots
 FROM PUBLIC,anon,authenticated,service_role;

-- Production already verifies every sibling against the exact unflagged
-- official anchor, including nullable room and active 45-minute slot identity.
-- Preserve that publisher unchanged and fail closed on predecessor drift.
DO $publisher$
BEGIN
 IF md5(pg_get_functiondef('public.trg_horario_publication_guard()'::regprocedure)) IS DISTINCT FROM 'd79ac0cd835e43f04b81de2735a245f4'
 OR (SELECT md5(prosrc) FROM pg_proc WHERE oid=to_regprocedure('internal.same_published_joint_anchor_v1(uuid,uuid,uuid,uuid,uuid,uuid,uuid)')) IS DISTINCT FROM 'd3077f0bb4288ff01d598e6c85dc9ad5'
 THEN RAISE EXCEPTION 'SHARED_LESSON_PUBLICATION_PREDECESSOR_DRIFT'; END IF;
END $publisher$;

-- Guard: at commit, every active group touching the changed turma must
-- reconcile exactly with the published boards -- each occurrence present in
-- each member board with the group subject/teacher/room, anchor link NULL,
-- other members pointing at the anchor, equal clock times, and no extra
-- joint claim (member or outsider) for the subject. Deferred, so a
-- group-aware transaction may publish boards one by one and only the final
-- state is judged; any other published change detaching a grouped lesson
-- fails the whole transaction with PT409.
CREATE FUNCTION internal.guard_shared_lesson_official_versions()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $fn$
DECLARE v_school uuid; v_turma uuid; v_status text;
BEGIN
 IF TG_TABLE_NAME='quadro_horarios' THEN
   IF TG_OP='DELETE' THEN v_school:=OLD.escola_id; v_turma:=OLD.turma_id;
   ELSE v_school:=NEW.escola_id; v_turma:=NEW.turma_id; END IF;
   SELECT v.status INTO v_status FROM public.horario_versoes v
    WHERE v.escola_id=v_school AND v.turma_id=v_turma
      AND v.id=(CASE WHEN TG_OP='DELETE' THEN OLD.versao_id ELSE NEW.versao_id END);
   -- A vanished version is judged by the horario_versoes trigger instead.
   IF v_status IS DISTINCT FROM 'publicada' THEN RETURN NULL; END IF;
 ELSE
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
 END IF;
 IF EXISTS (
   SELECT 1
   FROM internal.shared_lesson_groups g
   WHERE g.school_id=v_school AND g.valid_until IS NULL
   AND (EXISTS (SELECT 1 FROM internal.shared_lesson_members changed
      WHERE changed.group_id=g.id AND changed.turma_id=v_turma AND changed.left_applied_at IS NULL)
     OR EXISTS (SELECT 1 FROM public.horario_versoes v
       JOIN public.quadro_horarios q ON (q.versao_id,q.escola_id,q.turma_id)=(v.id,v.escola_id,v.turma_id)
       JOIN public.horario_slots qsl ON (qsl.id,qsl.escola_id)=(q.slot_id,q.escola_id)
       JOIN internal.shared_lesson_group_slots asl ON asl.group_id=g.id AND asl.turma_id=g.anchor_turma_id
       JOIN public.horario_slots asl_t ON (asl_t.id,asl_t.escola_id)=(asl.slot_id,g.school_id)
       WHERE v.escola_id=v_school AND v.turma_id=v_turma AND v.status='publicada'
        AND q.disciplina_id=g.subject_id AND q.aula_conjunta_turma_id=g.anchor_turma_id
        AND q.professor_id=g.professor_id AND (qsl.dia_semana,qsl.inicio,qsl.fim)=(asl_t.dia_semana,asl_t.inicio,asl_t.fim)))
   AND (
     -- A member occurrence missing or altered on the published board.
     EXISTS (
       SELECT 1 FROM internal.shared_lesson_members m
       JOIN internal.shared_lesson_group_slots s ON s.group_id=g.id AND s.turma_id=m.turma_id
       JOIN public.horario_slots msl ON msl.id=s.slot_id AND msl.escola_id=g.school_id
       JOIN internal.shared_lesson_group_slots asl
         ON asl.group_id=g.id AND asl.occurrence_no=s.occurrence_no AND asl.turma_id=g.anchor_turma_id
       JOIN public.horario_slots asl_t ON asl_t.id=asl.slot_id AND asl_t.escola_id=g.school_id
       WHERE m.group_id=g.id AND m.left_applied_at IS NULL
       AND ((msl.dia_semana,msl.inicio,msl.fim) IS DISTINCT FROM (asl_t.dia_semana,asl_t.inicio,asl_t.fim)
         OR NOT EXISTS (
           SELECT 1 FROM public.horario_versoes v
           JOIN public.quadro_horarios q ON (q.versao_id,q.escola_id,q.turma_id)=(v.id,v.escola_id,v.turma_id)
           WHERE v.escola_id=g.school_id AND v.turma_id=m.turma_id AND v.status='publicada'
             AND q.slot_id=s.slot_id AND q.disciplina_id=g.subject_id
             AND q.professor_id=g.professor_id AND q.sala_id IS NOT DISTINCT FROM g.room_id
             AND q.aula_conjunta_turma_id IS NOT DISTINCT FROM
                 (CASE WHEN m.is_anchor THEN NULL ELSE g.anchor_turma_id END)))
     )
     -- An extra joint claim by a member for this subject.
     OR EXISTS (
       SELECT 1 FROM internal.shared_lesson_members m
       JOIN public.horario_versoes v ON v.escola_id=g.school_id AND v.turma_id=m.turma_id AND v.status='publicada'
       JOIN public.quadro_horarios q ON (q.versao_id,q.escola_id,q.turma_id)=(v.id,v.escola_id,v.turma_id)
       WHERE m.group_id=g.id AND m.left_applied_at IS NULL
         AND q.disciplina_id=g.subject_id AND q.aula_conjunta_turma_id IS NOT NULL
         AND NOT (NOT m.is_anchor AND q.aula_conjunta_turma_id=g.anchor_turma_id
              AND q.professor_id=g.professor_id AND q.sala_id IS NOT DISTINCT FROM g.room_id
              AND EXISTS (SELECT 1 FROM internal.shared_lesson_group_slots s
                          WHERE s.group_id=g.id AND s.turma_id=m.turma_id AND s.slot_id=q.slot_id))
     )
     -- A legacy outsider claim on the anchor at an occurrence time.
     OR EXISTS (
       SELECT 1 FROM public.horario_versoes v
       JOIN public.quadro_horarios q ON (q.versao_id,q.escola_id,q.turma_id)=(v.id,v.escola_id,v.turma_id)
       JOIN public.horario_slots qsl ON qsl.id=q.slot_id AND qsl.escola_id=g.school_id
       JOIN internal.shared_lesson_group_slots asl
         ON asl.group_id=g.id AND asl.turma_id=g.anchor_turma_id
       JOIN public.horario_slots asl_t ON asl_t.id=asl.slot_id AND asl_t.escola_id=g.school_id
       WHERE v.escola_id=g.school_id AND v.status='publicada'
         AND q.disciplina_id=g.subject_id AND q.professor_id=g.professor_id
         AND q.aula_conjunta_turma_id=g.anchor_turma_id
         AND (qsl.dia_semana,qsl.inicio,qsl.fim)=(asl_t.dia_semana,asl_t.inicio,asl_t.fim)
         AND NOT EXISTS (SELECT 1 FROM internal.shared_lesson_members m
                         WHERE m.group_id=g.id AND m.turma_id=q.turma_id AND m.left_applied_at IS NULL)
     )
   )
 ) THEN RAISE EXCEPTION 'SHARED_LESSON_OFFICIAL_DETACHED' USING ERRCODE='PT409'; END IF;
 RETURN NULL;
END $fn$;
REVOKE ALL ON FUNCTION internal.guard_shared_lesson_official_versions() FROM PUBLIC,anon,authenticated,service_role;
CREATE CONSTRAINT TRIGGER trg_guard_shared_lesson_official_versions
 AFTER INSERT OR UPDATE OR DELETE ON public.horario_versoes DEFERRABLE INITIALLY DEFERRED
 FOR EACH ROW EXECUTE FUNCTION internal.guard_shared_lesson_official_versions();
CREATE CONSTRAINT TRIGGER trg_guard_shared_lesson_official_items
 AFTER INSERT OR UPDATE OR DELETE ON public.quadro_horarios DEFERRABLE INITIALLY DEFERRED
 FOR EACH ROW EXECUTE FUNCTION internal.guard_shared_lesson_official_versions();

CREATE FUNCTION internal.assert_shared_lesson_actor(p_school uuid)
RETURNS void LANGUAGE plpgsql STABLE SET search_path='' AS $fn$
BEGIN
 IF current_setting('role',true) IS DISTINCT FROM 'authenticated' OR auth.uid() IS NULL
 OR NOT coalesce(public.klasse_auth_session_live(),false) OR p_school IS NULL
 OR public.current_tenant_escola_id() IS DISTINCT FROM p_school THEN
   RAISE EXCEPTION 'SHARED_LESSON_FORBIDDEN' USING ERRCODE='42501';
 END IF;
END $fn$;
REVOKE ALL ON FUNCTION internal.assert_shared_lesson_actor(uuid) FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION internal.assert_shared_lesson_school_scope(p_school uuid)
RETURNS void LANGUAGE plpgsql STABLE SET search_path='' AS $fn$
DECLARE v_authority jsonb;
BEGIN
 v_authority:=public.klasse_institutional_membership_authority(p_school);
 IF klasse_private.pedagogical_domain_restricted(p_school) THEN
   IF NOT (coalesce((v_authority->'capabilities') ? 'schedules.manage',false) OR coalesce(internal.joint_assignment_capabilities_v1(p_school) ? 'schedules.manage',false))
   THEN RAISE EXCEPTION 'SHARED_LESSON_FORBIDDEN' USING ERRCODE='42501'; END IF;
 ELSE
   IF v_authority->>'user_id' IS DISTINCT FROM auth.uid()::text OR v_authority->>'school_id' IS DISTINCT FROM p_school::text
   OR NOT coalesce(v_authority->>'membership_role' IN ('admin','admin_escola','staff_admin','admin_financeiro','admin_secretaria','diretor'),false)
   THEN RAISE EXCEPTION 'SHARED_LESSON_FORBIDDEN' USING ERRCODE='42501'; END IF;
   PERFORM public.horario_assert_writer(p_school);
 END IF;
END $fn$;
REVOKE ALL ON FUNCTION internal.assert_shared_lesson_school_scope(uuid) FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION internal.assert_shared_lesson_turma_scope(p_school uuid,p_year uuid,p_turma uuid)
RETURNS void LANGUAGE plpgsql STABLE SET search_path='' AS $fn$
BEGIN
 IF klasse_private.pedagogical_domain_restricted(p_school)
 AND NOT (coalesce(klasse_private.pedagogical_assignment_allowed(p_school,p_turma,p_year),false) OR coalesce(internal.joint_assignment_class_allowed_v1(p_school,p_turma,p_year),false))
 THEN RAISE EXCEPTION 'SHARED_LESSON_FORBIDDEN' USING ERRCODE='42501'; END IF;
END $fn$;
REVOKE ALL ON FUNCTION internal.assert_shared_lesson_turma_scope(uuid,uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION internal.assert_shared_lesson_scope(p_school uuid,p_year uuid,p_primary_turma uuid,p_secondary_turma uuid)
RETURNS void LANGUAGE plpgsql STABLE SET search_path='' AS $fn$
BEGIN
 PERFORM internal.assert_shared_lesson_school_scope(p_school);
 PERFORM internal.assert_shared_lesson_turma_scope(p_school,p_year,p_primary_turma);
 PERFORM internal.assert_shared_lesson_turma_scope(p_school,p_year,p_secondary_turma);
END $fn$;
REVOKE ALL ON FUNCTION internal.assert_shared_lesson_scope(uuid,uuid,uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;

-- Classes are course-specific catalogue records: equal UUID is not equal
-- grade level. Use the school's canonical numeric class and current year.
CREATE FUNCTION internal.shared_lesson_grade_number_v1(p_school uuid,p_year uuid,p_turma uuid)
RETURNS integer LANGUAGE sql STABLE SET search_path='' AS $grade$
 SELECT cl.numero::integer FROM public.turmas t JOIN public.classes cl
 ON (cl.id,cl.escola_id,cl.curso_id)=(t.classe_id,t.escola_id,t.curso_id)
 WHERE t.escola_id=p_school AND t.id=p_turma AND t.ano_letivo_id=p_year AND t.session_id=p_year
 AND (cl.ano_letivo_id IS NULL OR cl.ano_letivo_id=p_year) AND cl.numero BETWEEN 1 AND 13
 AND (to_jsonb(t)->>'classe_num' IS NULL OR to_jsonb(t)->>'classe_num'=cl.numero::text)
$grade$;
REVOKE ALL ON FUNCTION internal.shared_lesson_grade_number_v1(uuid,uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;

-- Authoritative per-turma snapshot through the canonical editor reader.
CREATE FUNCTION internal.shared_lesson_snapshot(p_school uuid,p_year uuid,p_turma uuid,p_subject uuid,p_require_published boolean)
RETURNS jsonb LANGUAGE plpgsql SET search_path='' AS $fn$
DECLARE v_board jsonb; v_offer jsonb;
BEGIN
 v_board:=public.pedagogical_timetable_editor_v1(p_school,p_turma,p_year);
 SELECT e INTO v_offer FROM jsonb_array_elements(coalesce(v_board->'subjects','[]'::jsonb)) e
  WHERE e->>'id'=p_subject::text;
 IF p_require_published AND ((v_board->>'official_id') IS NULL OR (v_board->>'draft_id') IS NOT NULL)
 THEN RAISE EXCEPTION 'SHARED_LESSON_NEEDS_PUBLISHED_BOARDS' USING ERRCODE='PT409'; END IF;
 RETURN jsonb_build_object('revision',v_board->>'revision','official_id',v_board->>'official_id',
   'draft_id',v_board->>'draft_id','matrix_id',v_offer->>'curso_matriz_id',
   'professor_id',v_offer->>'professor_id');
END $fn$;
REVOKE ALL ON FUNCTION internal.shared_lesson_snapshot(uuid,uuid,uuid,uuid,boolean) FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION internal.shared_lesson_publish(p_school uuid,p_turma uuid,p_year uuid,p_revision text,p_items jsonb,p_old_official uuid)
RETURNS jsonb LANGUAGE plpgsql SET search_path='' AS $fn$
DECLARE v_result jsonb;
BEGIN
 SET CONSTRAINTS public.trg_guard_shared_lesson_official_versions,
                 public.trg_guard_shared_lesson_official_items DEFERRED;
 v_result:=public.upsert_quadro_horarios_versao_atomic(p_school,p_turma,p_year,p_revision,p_items,true);
 IF v_result->>'official_id' IS NULL OR v_result->>'official_id'=p_old_official::text
 THEN RAISE EXCEPTION 'SHARED_LESSON_UNCONFIRMED_PUBLISH' USING ERRCODE='PT409'; END IF;
 RETURN v_result;
END $fn$;
REVOKE ALL ON FUNCTION internal.shared_lesson_publish(uuid,uuid,uuid,text,jsonb,uuid) FROM PUBLIC,anon,authenticated,service_role;

-- The group writer already held the school's serialization lock, checked
-- every caller revision and locked the authorized member turmas. Archive only
-- those exact outgoing versions in the transaction, before republishing any.
-- Other sessions can never see a partial group. All replacement boards still
-- pass the canonical publication guard, including overlaps with outsider boards.
CREATE FUNCTION internal.stage_shared_lesson_republication(
 p_group uuid,p_school uuid,p_state jsonb
) RETURNS void LANGUAGE plpgsql SET search_path='' AS $fn$
DECLARE v_count integer; v_expected integer;
BEGIN
  SET CONSTRAINTS public.trg_guard_shared_lesson_official_versions,
                  public.trg_guard_shared_lesson_official_items DEFERRED;
  SELECT count(*) INTO v_expected
    FROM internal.shared_lesson_members m WHERE m.group_id=p_group AND m.school_id=p_school AND m.left_applied_at IS NULL;
  IF v_expected < 2 THEN RAISE EXCEPTION 'SHARED_LESSON_GROUP_STALE' USING ERRCODE='PT409'; END IF;
  UPDATE public.horario_versoes hv SET status='arquivada',updated_at=clock_timestamp()
  FROM internal.shared_lesson_members m
  WHERE m.group_id=p_group AND m.school_id=p_school AND m.left_applied_at IS NULL
    AND (hv.escola_id,hv.turma_id,hv.id)=(m.school_id,m.turma_id,(p_state->m.turma_id::text->>'official_id')::uuid)
    AND hv.status='publicada';
  GET DIAGNOSTICS v_count=ROW_COUNT;
  IF v_count<>v_expected THEN RAISE EXCEPTION 'SHARED_LESSON_GROUP_STALE' USING ERRCODE='PT409'; END IF;
END $fn$;
REVOKE ALL ON FUNCTION internal.stage_shared_lesson_republication(uuid,uuid,jsonb)
 FROM PUBLIC,anon,authenticated,service_role;

-- The member's published board must still show exactly the grouped lesson.
CREATE FUNCTION internal.assert_shared_lesson_member_board(
 p_group uuid,p_school uuid,p_subject uuid,p_professor uuid,p_room uuid,p_anchor uuid,
 p_turma uuid,p_is_anchor boolean,p_version uuid)
RETURNS void LANGUAGE plpgsql STABLE SET search_path='' AS $fn$
BEGIN
 IF EXISTS (
   SELECT 1 FROM internal.shared_lesson_group_slots s
   WHERE s.group_id=p_group AND s.turma_id=p_turma
   AND NOT EXISTS (SELECT 1 FROM public.quadro_horarios q
     WHERE q.escola_id=p_school AND q.turma_id=p_turma AND q.versao_id=p_version
       AND q.slot_id=s.slot_id AND q.disciplina_id=p_subject
       AND q.professor_id=p_professor AND q.sala_id IS NOT DISTINCT FROM p_room
       AND q.aula_conjunta_turma_id IS NOT DISTINCT FROM (CASE WHEN p_is_anchor THEN NULL ELSE p_anchor END))
 ) OR (SELECT count(*) FROM internal.shared_lesson_group_slots WHERE group_id=p_group AND turma_id=p_turma)=0
 THEN RAISE EXCEPTION 'SHARED_LESSON_GROUP_STALE' USING ERRCODE='PT409'; END IF;
END $fn$;
REVOKE ALL ON FUNCTION internal.assert_shared_lesson_member_board(uuid,uuid,uuid,uuid,uuid,uuid,uuid,boolean,uuid)
 FROM PUBLIC,anon,authenticated,service_role;

-- Teacher/room must be free at the destination clock time in every other
-- published or draft board. The group's own grouped items are excluded:
-- they are the same physical lesson being moved or left behind.
-- p_exclude_turma NULL excludes every member's grouped items (edit: the
-- whole group moves together); a turma excludes only its own grouped items
-- (separation: the remaining members keep teacher/room at the old time, so
-- the destination must not overlap them).
CREATE FUNCTION internal.assert_shared_lesson_destination_free(
 p_school uuid,p_group uuid,p_subject uuid,p_teacher uuid,p_room uuid,p_destination_slot uuid,
 p_exclude_turma uuid DEFAULT NULL)
RETURNS void LANGUAGE plpgsql STABLE SET search_path='' AS $fn$
DECLARE v_dest public.horario_slots%ROWTYPE;
BEGIN
 SELECT * INTO v_dest FROM public.horario_slots
  WHERE id=p_destination_slot AND escola_id=p_school AND retired_at IS NULL AND NOT coalesce(is_intervalo,false);
 IF NOT FOUND THEN RAISE EXCEPTION 'SHARED_LESSON_SLOT_STALE' USING ERRCODE='PT409'; END IF;
 IF EXISTS (
   SELECT 1 FROM public.quadro_horarios q
   JOIN public.horario_versoes v ON (v.id,v.escola_id,v.turma_id)=(q.versao_id,q.escola_id,q.turma_id)
   JOIN public.horario_slots occupied ON (occupied.id,occupied.escola_id)=(q.slot_id,q.escola_id)
   WHERE q.escola_id=p_school AND v.status IN ('publicada','draft')
     AND (q.professor_id=p_teacher OR q.sala_id=p_room)
     AND occupied.dia_semana=v_dest.dia_semana
     AND occupied.inicio<v_dest.fim AND v_dest.inicio<occupied.fim
     AND NOT (p_group IS NOT NULL AND q.disciplina_id=p_subject AND EXISTS (
       SELECT 1 FROM internal.shared_lesson_members m
       JOIN internal.shared_lesson_group_slots s ON s.group_id=m.group_id AND s.turma_id=m.turma_id
       WHERE m.group_id=p_group AND m.left_applied_at IS NULL
         AND (p_exclude_turma IS NULL OR m.turma_id=p_exclude_turma)
         AND m.turma_id=q.turma_id AND s.slot_id=q.slot_id))
 ) THEN RAISE EXCEPTION 'SHARED_LESSON_DESTINATION_BUSY' USING ERRCODE='PT409'; END IF;
END $fn$;
REVOKE ALL ON FUNCTION internal.assert_shared_lesson_destination_free(uuid,uuid,uuid,uuid,uuid,uuid,uuid)
 FROM PUBLIC,anon,authenticated,service_role;

-- School-year end when the predecessor schema exposes it; NULL when not
-- knowable, in which case the writer caps effective dates at now()+1 year.
CREATE FUNCTION internal.shared_lesson_year_end(p_school uuid,p_year uuid)
RETURNS timestamptz LANGUAGE plpgsql STABLE SET search_path='' AS $fn$
DECLARE v_column text; v_type text; v_end timestamptz;
BEGIN
 SELECT attname,atttypid::pg_catalog.regtype::text INTO v_column,v_type FROM pg_catalog.pg_attribute
  WHERE attrelid='public.anos_letivos'::regclass AND NOT attisdropped
    AND attname IN ('data_fim','fim_ano_letivo','data_termino','termino','end_date')
  ORDER BY CASE attname WHEN 'data_fim' THEN 0 WHEN 'fim_ano_letivo' THEN 1
                        WHEN 'data_termino' THEN 2 WHEN 'termino' THEN 3 ELSE 4 END
  LIMIT 1;
 IF v_column IS NULL THEN RETURN NULL; END IF;
 EXECUTE pg_catalog.format(
   'SELECT (%I)::timestamptz FROM public.anos_letivos WHERE id=$1 AND escola_id=$2',v_column)
  INTO v_end USING p_year,p_school;
 -- A date column names the last day of the year, inclusive.
 IF v_type='date' AND v_end IS NOT NULL THEN v_end:=v_end+interval '1 day'; END IF;
 RETURN v_end;
EXCEPTION WHEN OTHERS THEN RETURN NULL;
END $fn$;
REVOKE ALL ON FUNCTION internal.shared_lesson_year_end(uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;

-- Deterministic, conservative destination allocation for a leaving member:
-- same shift and duration as its current slot, nearest day/time first, free
-- for the turma, the teacher and the room across published and draft
-- boards. Unrelated lessons are never moved.
CREATE FUNCTION internal.allocate_shared_lesson_destinations(
 p_school uuid,p_group uuid,p_subject uuid,p_primary_turma uuid,p_leaving_turma uuid,
 p_teacher uuid,p_room uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SET search_path='' AS $fn$
DECLARE item record; v_candidate public.horario_slots%ROWTYPE; v_destinations jsonb:='[]'::jsonb;
BEGIN
 FOR item IN
   SELECT s.occurrence_no,s.slot_id AS leaving_slot_id,ps.slot_id AS primary_slot_id,
          sl.turno_id,sl.dia_semana,sl.inicio,sl.fim
   FROM internal.shared_lesson_group_slots s
   JOIN internal.shared_lesson_group_slots ps
     ON ps.group_id=s.group_id AND ps.occurrence_no=s.occurrence_no AND ps.turma_id=p_primary_turma
   JOIN public.horario_slots sl ON sl.id=s.slot_id AND sl.escola_id=p_school
   WHERE s.group_id=p_group AND s.turma_id=p_leaving_turma
   ORDER BY sl.dia_semana,sl.inicio,s.occurrence_no
 LOOP
   SELECT candidate.* INTO v_candidate
   FROM public.horario_slots candidate
   WHERE candidate.escola_id=p_school AND candidate.retired_at IS NULL
     AND NOT coalesce(candidate.is_intervalo,false)
     AND candidate.turno_id=item.turno_id AND candidate.id<>item.leaving_slot_id
     AND candidate.fim-candidate.inicio=item.fim-item.inicio
     AND NOT EXISTS (
       SELECT 1 FROM public.quadro_horarios q
       JOIN public.horario_versoes v ON (v.id,v.escola_id,v.turma_id)=(q.versao_id,q.escola_id,q.turma_id)
       JOIN public.horario_slots occupied ON (occupied.id,occupied.escola_id)=(q.slot_id,q.escola_id)
       WHERE q.escola_id=p_school AND v.status IN ('publicada','draft')
         AND (q.turma_id=p_leaving_turma OR q.professor_id=p_teacher OR q.sala_id=p_room)
         AND occupied.dia_semana=candidate.dia_semana
         AND occupied.inicio<candidate.fim AND candidate.inicio<occupied.fim
         -- The leaving member's own grouped items are being vacated, but
         -- the remaining members keep the teacher/room at the old time,
         -- so only the leaving turma's grouped items are excluded.
         AND NOT (q.turma_id=p_leaving_turma AND q.disciplina_id=p_subject AND EXISTS (
           SELECT 1 FROM internal.shared_lesson_group_slots gs
           WHERE gs.group_id=p_group AND gs.turma_id=q.turma_id AND gs.slot_id=q.slot_id))
     )
     AND NOT EXISTS (
       SELECT 1 FROM jsonb_to_recordset(v_destinations) chosen(secondary_slot_id uuid)
       JOIN public.horario_slots occupied ON occupied.id=chosen.secondary_slot_id AND occupied.escola_id=p_school
       WHERE occupied.dia_semana=candidate.dia_semana
         AND occupied.inicio<candidate.fim AND candidate.inicio<occupied.fim
     )
   ORDER BY (candidate.dia_semana<>item.dia_semana),
     abs(candidate.dia_semana-item.dia_semana),
     abs(extract(epoch FROM (candidate.inicio-item.inicio))),candidate.id
   LIMIT 1;
   IF NOT FOUND THEN RAISE EXCEPTION 'SHARED_LESSON_NO_FREE_SLOT' USING ERRCODE='PT409'; END IF;
   v_destinations:=v_destinations||jsonb_build_array(jsonb_build_object(
     'occurrence_no',item.occurrence_no,'primary_slot_id',item.primary_slot_id,
     'secondary_slot_id',v_candidate.id));
 END LOOP;
 IF jsonb_array_length(v_destinations)=0
 THEN RAISE EXCEPTION 'SHARED_LESSON_GROUP_STALE' USING ERRCODE='PT409'; END IF;
 RETURN v_destinations;
END $fn$;
REVOKE ALL ON FUNCTION internal.allocate_shared_lesson_destinations(uuid,uuid,uuid,uuid,uuid,uuid,uuid)
 FROM PUBLIC,anon,authenticated,service_role;

-- Members array shared by receipts and the read RPC. p_state maps
-- turma_id -> {revision,official_id} for boards the caller already read or
-- published; members absent from it report NULL revision/official.
CREATE FUNCTION internal.shared_lesson_members_json(p_group uuid,p_turmas uuid[],p_state jsonb)
RETURNS jsonb LANGUAGE sql STABLE SET search_path='' AS $fn$
 SELECT coalesce(jsonb_agg(jsonb_build_object(
   'turma_id',m.turma_id,'matrix_id',m.matrix_id,'anchor',m.is_anchor,
   'joined_at',m.joined_at,'left_at',m.left_at,'left_applied_at',m.left_applied_at,
   'separation_pending',m.left_at IS NOT NULL AND m.left_applied_at IS NULL,
   'effective_from',CASE WHEN m.left_at IS NOT NULL AND m.left_applied_at IS NULL THEN m.left_at END,
   'separation_destinations',m.separation_destinations,
   'separation_error',m.separation_error,
   'revision',p_state->m.turma_id::text->>'revision',
   'official_id',p_state->m.turma_id::text->>'official_id')
   ORDER BY m.is_anchor DESC,m.joined_at,m.turma_id),'[]'::jsonb)
 FROM internal.shared_lesson_members m
 WHERE m.group_id=p_group AND m.turma_id=ANY(p_turmas);
$fn$;
REVOKE ALL ON FUNCTION internal.shared_lesson_members_json(uuid,uuid[],jsonb)
 FROM PUBLIC,anon,authenticated,service_role;

-- Apply every due separation (left_at <= now), optionally scoped to one
-- school and/or one member. Each separation is its own subtransaction: a
-- failure (draft board, destination taken since scheduling, publisher
-- refusing the cron context, ...) leaves that member pending with
-- separation_error recorded and never blocks the others or the caller,
-- unless p_raise asks for the error (immediate separation inside the
-- writer, where the whole action must roll back).
--
-- Publishing goes through the canonical editor reader + publisher, which
-- expect an authenticated actor. The lazy path (read/write RPCs) therefore
-- always works; the pg_cron path is best-effort and only publishes if the
-- predecessor contracts accept the cron context -- homologation must verify
-- which of the two actually fires. Either way boards only change at/after
-- the effective instant and archived versions are untouched.
CREATE FUNCTION internal.apply_due_shared_lesson_separations(
 p_school uuid DEFAULT NULL,p_group uuid DEFAULT NULL,p_turma uuid DEFAULT NULL,
 p_raise boolean DEFAULT false)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $fn$
DECLARE
 due record; g internal.shared_lesson_groups%ROWTYPE;
 m record; v_snapshot jsonb; v_state jsonb; v_items jsonb; v_result jsonb;
 v_remaining int; v_new_anchor uuid; v_applied int:=0;
 v_results jsonb:='{}'::jsonb; v_groups jsonb:='[]'::jsonb;
BEGIN
 FOR due IN
   SELECT mem.group_id,mem.turma_id,grp.school_id
   FROM internal.shared_lesson_members mem
   JOIN internal.shared_lesson_groups grp ON grp.id=mem.group_id
   WHERE mem.left_at IS NOT NULL AND mem.left_at<=clock_timestamp()
     AND mem.left_applied_at IS NULL AND grp.valid_until IS NULL
     AND (p_school IS NULL OR grp.school_id=p_school)
     AND (p_group IS NULL OR mem.group_id=p_group)
     AND (p_turma IS NULL OR mem.turma_id=p_turma)
   ORDER BY mem.left_at,mem.group_id,mem.turma_id
 LOOP
  BEGIN
   IF NOT pg_try_advisory_xact_lock(hashtextextended('klasse:teacher-assign:'||due.school_id::text,0))
   THEN
     IF p_raise THEN RAISE EXCEPTION 'SHARED_LESSON_RETRY' USING ERRCODE='40001'; END IF;
     CONTINUE;
   END IF;
   PERFORM public.horario_guard_row_lock(due.school_id);
   SELECT * INTO g FROM internal.shared_lesson_groups WHERE id=due.group_id FOR UPDATE;
   IF NOT FOUND OR g.valid_until IS NOT NULL THEN CONTINUE; END IF;
   PERFORM 1 FROM internal.shared_lesson_members
    WHERE group_id=g.id AND left_applied_at IS NULL ORDER BY turma_id FOR UPDATE;
   PERFORM 1 FROM public.turmas WHERE escola_id=g.school_id
     AND id IN (SELECT turma_id FROM internal.shared_lesson_members
                WHERE group_id=g.id AND left_applied_at IS NULL)
     ORDER BY id FOR UPDATE;
   IF NOT EXISTS (SELECT 1 FROM internal.shared_lesson_members
     WHERE group_id=g.id AND turma_id=due.turma_id AND left_at IS NOT NULL
       AND left_at<=clock_timestamp() AND left_applied_at IS NULL)
   THEN CONTINUE; END IF;
   SELECT count(*) INTO v_remaining FROM internal.shared_lesson_members
    WHERE group_id=g.id AND left_applied_at IS NULL AND turma_id<>due.turma_id;
   IF v_remaining<1 THEN RAISE EXCEPTION 'SHARED_LESSON_GROUP_STALE' USING ERRCODE='PT409'; END IF;
   SELECT separation_new_anchor_turma_id INTO v_new_anchor FROM internal.shared_lesson_members
    WHERE group_id=g.id AND turma_id=due.turma_id;
   IF g.anchor_turma_id=due.turma_id AND v_remaining>=2
      AND NOT EXISTS (SELECT 1 FROM internal.shared_lesson_members
        WHERE group_id=g.id AND turma_id=v_new_anchor AND left_applied_at IS NULL)
   THEN RAISE EXCEPTION 'SHARED_LESSON_GROUP_STALE' USING ERRCODE='PT409'; END IF;
   -- Fresh snapshots for every member board; all must be published with
   -- no pending draft, still offering the subject with the group teacher.
   v_state:='{}'::jsonb;
   FOR m IN SELECT * FROM internal.shared_lesson_members
     WHERE group_id=g.id AND left_applied_at IS NULL ORDER BY turma_id
   LOOP
     v_snapshot:=internal.shared_lesson_snapshot(g.school_id,g.year_id,m.turma_id,g.subject_id,true);
     IF v_snapshot->>'matrix_id' IS DISTINCT FROM m.matrix_id::text
        OR v_snapshot->>'professor_id' IS DISTINCT FROM g.professor_id::text
     THEN RAISE EXCEPTION 'SHARED_LESSON_OFFERING_OR_TEACHER_CHANGED' USING ERRCODE='PT409'; END IF;
     PERFORM internal.assert_shared_lesson_member_board(g.id,g.school_id,g.subject_id,
       g.professor_id,g.room_id,g.anchor_turma_id,m.turma_id,m.is_anchor,
       (v_snapshot->>'official_id')::uuid);
     v_state:=v_state||jsonb_build_object(m.turma_id::text,v_snapshot);
   END LOOP;
   -- Destinations were reserved at scheduling time; revalidate them now.
   IF (SELECT jsonb_array_length(separation_destinations) FROM internal.shared_lesson_members
        WHERE group_id=g.id AND turma_id=due.turma_id)
      <>(SELECT count(DISTINCT occurrence_no) FROM internal.shared_lesson_group_slots WHERE group_id=g.id)
   THEN RAISE EXCEPTION 'SHARED_LESSON_GROUP_STALE' USING ERRCODE='PT409'; END IF;
   FOR m IN SELECT * FROM jsonb_to_recordset(
       (SELECT separation_destinations FROM internal.shared_lesson_members
         WHERE group_id=g.id AND turma_id=due.turma_id))
       x(occurrence_no integer,primary_slot_id uuid,secondary_slot_id uuid)
   LOOP
     IF NOT EXISTS (SELECT 1 FROM internal.shared_lesson_group_slots s
       WHERE s.group_id=g.id AND s.turma_id=due.turma_id AND s.occurrence_no=m.occurrence_no
         AND s.slot_id<>m.secondary_slot_id)
     THEN RAISE EXCEPTION 'SHARED_LESSON_GROUP_STALE' USING ERRCODE='PT409'; END IF;
     IF EXISTS (SELECT 1 FROM public.quadro_horarios q
       WHERE q.escola_id=g.school_id AND q.turma_id=due.turma_id
         AND q.versao_id=(v_state->due.turma_id::text->>'official_id')::uuid
         AND q.slot_id=m.secondary_slot_id)
     THEN RAISE EXCEPTION 'SHARED_LESSON_DESTINATION_BUSY' USING ERRCODE='PT409'; END IF;
     PERFORM internal.assert_shared_lesson_destination_free(
       g.school_id,g.id,g.subject_id,g.professor_id,g.room_id,m.secondary_slot_id,due.turma_id);
   END LOOP;
   -- Remaining boards first when the anchor leaves (promote the designated
   -- member, or clear the link of a sole survivor), then the leaving board.
   IF g.anchor_turma_id=due.turma_id THEN
     PERFORM internal.stage_shared_lesson_republication(g.id,g.school_id,v_state);
     IF v_remaining>1 THEN
       UPDATE internal.shared_lesson_members SET is_anchor=false WHERE group_id=g.id AND is_anchor AND left_applied_at IS NULL;
       UPDATE internal.shared_lesson_members SET is_anchor=true WHERE group_id=g.id AND turma_id=v_new_anchor AND left_applied_at IS NULL;
       UPDATE internal.shared_lesson_groups SET anchor_turma_id=v_new_anchor WHERE id=g.id;
     END IF;
     FOR m IN SELECT * FROM internal.shared_lesson_members
       WHERE group_id=g.id AND left_applied_at IS NULL AND turma_id<>due.turma_id
       ORDER BY (turma_id=v_new_anchor) DESC,turma_id
     LOOP
       SELECT coalesce(jsonb_agg(
         CASE WHEN q.slot_id IN (SELECT slot_id FROM internal.shared_lesson_group_slots
                                  WHERE group_id=g.id AND turma_id=m.turma_id)
              THEN jsonb_build_object('slot_id',q.slot_id,'disciplina_id',q.disciplina_id,
                     'professor_id',q.professor_id,'sala_id',q.sala_id,
                     'aula_conjunta_turma_id',
                     CASE WHEN v_remaining=1 OR m.turma_id=v_new_anchor THEN NULL ELSE v_new_anchor END)
              ELSE jsonb_build_object('slot_id',q.slot_id,'disciplina_id',q.disciplina_id,
                     'professor_id',q.professor_id,'sala_id',q.sala_id,
                     'aula_conjunta_turma_id',q.aula_conjunta_turma_id) END
         ORDER BY q.slot_id),'[]'::jsonb)
       INTO v_items
       FROM public.quadro_horarios q
       WHERE q.escola_id=g.school_id AND q.turma_id=m.turma_id
         AND q.versao_id=(v_state->m.turma_id::text->>'official_id')::uuid;
       v_snapshot:=internal.shared_lesson_snapshot(g.school_id,g.year_id,m.turma_id,g.subject_id,false);
       IF v_snapshot->>'official_id' IS NOT NULL OR v_snapshot->>'draft_id' IS NOT NULL
       THEN RAISE EXCEPTION 'SHARED_LESSON_GROUP_STALE' USING ERRCODE='PT409'; END IF;
       v_result:=internal.shared_lesson_publish(g.school_id,m.turma_id,g.year_id,
         v_snapshot->>'revision',v_items,
         (v_state->m.turma_id::text->>'official_id')::uuid);
       v_results:=v_results||jsonb_build_object(m.turma_id::text,
         jsonb_build_object('revision',v_result->>'revision','official_id',v_result->>'official_id'));
     END LOOP;
   END IF;
   SELECT coalesce(jsonb_agg(entry ORDER BY entry->>'slot_id'),'[]'::jsonb) INTO v_items FROM (
     SELECT jsonb_build_object('slot_id',q.slot_id,'disciplina_id',q.disciplina_id,
              'professor_id',q.professor_id,'sala_id',q.sala_id,
              'aula_conjunta_turma_id',q.aula_conjunta_turma_id) AS entry
     FROM public.quadro_horarios q
     WHERE q.escola_id=g.school_id AND q.turma_id=due.turma_id
       AND q.versao_id=(v_state->due.turma_id::text->>'official_id')::uuid
       AND q.slot_id NOT IN (SELECT slot_id FROM internal.shared_lesson_group_slots
                              WHERE group_id=g.id AND turma_id=due.turma_id)
     UNION ALL
     SELECT jsonb_build_object('slot_id',x.secondary_slot_id,'disciplina_id',g.subject_id,
              'professor_id',g.professor_id,'sala_id',g.room_id,'aula_conjunta_turma_id',NULL) AS entry
     FROM jsonb_to_recordset((SELECT separation_destinations FROM internal.shared_lesson_members
                               WHERE group_id=g.id AND turma_id=due.turma_id))
          x(occurrence_no integer,primary_slot_id uuid,secondary_slot_id uuid)
   ) entries;
   v_snapshot:=internal.shared_lesson_snapshot(g.school_id,g.year_id,due.turma_id,g.subject_id,false);
   v_result:=internal.shared_lesson_publish(g.school_id,due.turma_id,g.year_id,
     v_snapshot->>'revision',v_items,
     (v_state->due.turma_id::text->>'official_id')::uuid);
   v_results:=v_results||jsonb_build_object(due.turma_id::text,
     jsonb_build_object('revision',v_result->>'revision','official_id',v_result->>'official_id'));
   UPDATE internal.shared_lesson_members
      SET left_applied_at=clock_timestamp(),separated_version_id=(v_result->>'official_id')::uuid,
          is_anchor=false,separation_error=NULL,separation_attempted_at=clock_timestamp()
    WHERE group_id=g.id AND turma_id=due.turma_id;
   IF v_remaining=1 THEN
     UPDATE internal.shared_lesson_members SET is_anchor=true
      WHERE group_id=g.id AND left_applied_at IS NULL;
     UPDATE internal.shared_lesson_groups
        SET anchor_turma_id=(SELECT turma_id FROM internal.shared_lesson_members
                              WHERE group_id=g.id AND left_applied_at IS NULL),
            valid_until=(SELECT left_at FROM internal.shared_lesson_members
                          WHERE group_id=g.id AND turma_id=due.turma_id),
            closed_by=(SELECT left_by FROM internal.shared_lesson_members
                        WHERE group_id=g.id AND turma_id=due.turma_id)
      WHERE id=g.id RETURNING * INTO g;
   ELSIF g.anchor_turma_id=due.turma_id THEN
     SELECT * INTO g FROM internal.shared_lesson_groups WHERE id=due.group_id;
   END IF;
   v_applied:=v_applied+1;
   v_groups:=v_groups||jsonb_build_array(jsonb_build_object('group_id',g.id,
     'anchor_turma_id',g.anchor_turma_id,'valid_until',g.valid_until,'left_turma_id',due.turma_id));
  EXCEPTION WHEN OTHERS THEN
   IF p_raise THEN RAISE; END IF;
   UPDATE internal.shared_lesson_members
      SET separation_error=SQLERRM,separation_attempted_at=clock_timestamp()
    WHERE group_id=due.group_id AND turma_id=due.turma_id AND left_applied_at IS NULL;
  END;
 END LOOP;
 RETURN jsonb_build_object('applied',v_applied,'results',v_results,'groups',v_groups);
END $fn$;
REVOKE ALL ON FUNCTION internal.apply_due_shared_lesson_separations(uuid,uuid,uuid,boolean)
 FROM PUBLIC,anon,authenticated,service_role;

-- Authenticated manual/lazy trigger, scoped to the caller's school. The
-- separations themselves were authorised when scheduled; applying a due
-- one is mechanical, so school scope is enough here.
CREATE FUNCTION public.pedagogical_shared_lesson_apply_due_v1(p_school uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $fn$
BEGIN
 PERFORM internal.assert_shared_lesson_actor(p_school);
 PERFORM internal.assert_shared_lesson_school_scope(p_school);
 RETURN internal.apply_due_shared_lesson_separations(p_school,NULL,NULL,false);
END $fn$;
REVOKE ALL ON FUNCTION public.pedagogical_shared_lesson_apply_due_v1(uuid) FROM PUBLIC,anon,service_role;
GRANT EXECUTE ON FUNCTION public.pedagogical_shared_lesson_apply_due_v1(uuid) TO authenticated;

-- Single writer for join / separate / edit.
--   join:     p_primary is the anchor of a new group, or an existing member
--             of the group p_secondary joins (p_group may name that group;
--             omitted, it is inferred from p_primary's membership).
--             p_slots pairs the primary member's slot with the joining
--             turma's slot per occurrence; secondary_from_slot_id is where
--             the joining lesson currently sits when it must move.
--   separate: p_secondary leaves the group p_group; p_primary is a member
--             that stays and becomes anchor if the anchor leaves. Empty
--             p_slots auto-allocates destinations; otherwise pairs map the
--             primary member's slot to the leaving turma's destination.
--             p_effective_from NULL means now; a future instant only
--             schedules the separation (boards unchanged, pending receipt).
--   edit:     p_primary is the anchor, p_secondary any other member.
--             p_teacher/p_room NULL keep the current values; p_slots pairs
--             the current anchor slot with the new anchor slot for each
--             occurrence that moves (empty = no time move). p_revisions
--             {turma_id: revision} CAS-guards every member board.
-- Concurrency: one advisory lock per school serialises shared-lesson and
-- teacher-assignment writes (try-lock: SHARED_LESSON_RETRY/40001, retry
-- with fresh revisions), then turma row locks, then revision CAS per board.
CREATE FUNCTION public.pedagogical_shared_lesson_write_v1(
 p_school uuid,p_year uuid,p_primary_turma uuid,p_secondary_turma uuid,
 p_primary_revision text,p_secondary_revision text,p_subject uuid,p_slots jsonb,p_action text,
 p_group uuid DEFAULT NULL,p_effective_from timestamptz DEFAULT NULL,
 p_teacher uuid DEFAULT NULL,p_room uuid DEFAULT NULL,p_revisions jsonb DEFAULT NULL
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $fn$
DECLARE
 v_actor uuid:=auth.uid(); g internal.shared_lesson_groups%ROWTYPE;
 v_group_id uuid; v_anchor uuid; v_teacher uuid; v_room uuid;
 v_new_teacher uuid; v_new_room uuid; v_effective timestamptz; v_pending boolean:=false;
 v_state jsonb:='{}'::jsonb; v_results jsonb:='{}'::jsonb; v_snapshot jsonb; v_result jsonb;
 v_member_turmas uuid[]; v_receipt_turmas uuid[]; v_items jsonb; v_destinations jsonb; v_payloads jsonb:='{}';
 v_pairs int; v_occurrences int; v_locked int; item record; m record;
 v_primary_item public.quadro_horarios%ROWTYPE; v_secondary_item public.quadro_horarios%ROWTYPE;
 v_primary_slot public.horario_slots%ROWTYPE; v_secondary_slot public.horario_slots%ROWTYPE;
 v_source uuid; v_slots_remove uuid[]:='{}'; v_expected text;
BEGIN
 PERFORM internal.assert_shared_lesson_actor(p_school);
 IF p_year IS NULL OR p_subject IS NULL OR p_primary_turma IS NULL OR p_secondary_turma IS NULL
 OR p_primary_turma=p_secondary_turma
 OR coalesce(p_primary_revision,'') !~ '^[a-f0-9]{32}$'
 OR coalesce(p_secondary_revision,'') !~ '^[a-f0-9]{32}$'
 OR p_action IS NULL OR p_action NOT IN ('join','separate','edit')
 OR (p_action IN ('separate','edit') AND p_group IS NULL)
 OR (p_action<>'separate' AND p_effective_from IS NOT NULL)
 OR (p_action<>'edit' AND (p_teacher IS NOT NULL OR p_room IS NOT NULL))
 OR (p_action='join' AND p_revisions IS NOT NULL)
 OR jsonb_typeof(p_slots) IS DISTINCT FROM 'array'
 OR (p_revisions IS NOT NULL AND jsonb_typeof(p_revisions) IS DISTINCT FROM 'object')
 THEN RAISE EXCEPTION 'SHARED_LESSON_INVALID' USING ERRCODE='22023'; END IF;
 v_pairs:=jsonb_array_length(p_slots);
 IF (p_action='join' AND v_pairs NOT BETWEEN 1 AND 30)
 OR (p_action IN ('separate','edit') AND v_pairs>30)
 OR EXISTS (SELECT 1 FROM jsonb_to_recordset(p_slots)
     x(primary_slot_id uuid,secondary_slot_id uuid,secondary_from_slot_id uuid)
   WHERE x.primary_slot_id IS NULL OR x.secondary_slot_id IS NULL
      OR (p_action<>'join' AND x.secondary_from_slot_id IS NOT NULL))
 OR (SELECT count(DISTINCT primary_slot_id)=v_pairs AND count(DISTINCT secondary_slot_id)=v_pairs
       AND count(DISTINCT coalesce(secondary_from_slot_id,secondary_slot_id))=v_pairs
     FROM jsonb_to_recordset(p_slots)
       x(primary_slot_id uuid,secondary_slot_id uuid,secondary_from_slot_id uuid)) IS NOT TRUE
 OR EXISTS (SELECT 1 FROM jsonb_each_text(coalesce(p_revisions,'{}'::jsonb)) r
            WHERE r.value !~ '^[a-f0-9]{32}$')
 THEN RAISE EXCEPTION 'SHARED_LESSON_INVALID_SLOTS' USING ERRCODE='22023'; END IF;
 PERFORM internal.assert_shared_lesson_scope(p_school,p_year,p_primary_turma,p_secondary_turma);
 -- Lazy apply of due separations in this school before judging revisions:
 -- if one touches these turmas the caller's revisions are honestly stale.
 PERFORM internal.apply_due_shared_lesson_separations(p_school,NULL,NULL,false);
 IF current_setting('transaction_isolation')<>'read committed'
 OR NOT pg_try_advisory_xact_lock(hashtextextended('klasse:teacher-assign:'||p_school::text,0))
 THEN RAISE EXCEPTION 'SHARED_LESSON_RETRY' USING ERRCODE='40001'; END IF;
 PERFORM public.horario_guard_row_lock(p_school);
 PERFORM 1 FROM public.anos_letivos WHERE id=p_year AND escola_id=p_school AND ativo AND arquivado_em IS NULL FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'SHARED_LESSON_STALE' USING ERRCODE='40001'; END IF;
 PERFORM 1 FROM public.turmas WHERE escola_id=p_school AND id IN(p_primary_turma,p_secondary_turma)
   AND ano_letivo_id=p_year AND session_id=p_year AND status_validacao='ativo' AND status_fecho='ABERTO'
   ORDER BY id FOR UPDATE;
 GET DIAGNOSTICS v_locked = ROW_COUNT;
 IF v_locked<>2 THEN RAISE EXCEPTION 'SHARED_LESSON_STALE' USING ERRCODE='40001'; END IF;
 IF internal.shared_lesson_grade_number_v1(p_school,p_year,p_primary_turma) IS NULL
 OR internal.shared_lesson_grade_number_v1(p_school,p_year,p_primary_turma)
    IS DISTINCT FROM internal.shared_lesson_grade_number_v1(p_school,p_year,p_secondary_turma)
 THEN RAISE EXCEPTION 'SHARED_LESSON_CLASS_MISMATCH' USING ERRCODE='PT409'; END IF;
 -- Resolve the group: explicit, inferred from the primary member, or new.
 IF p_action='join' AND p_group IS NULL THEN
   SELECT mem.group_id INTO v_group_id FROM internal.shared_lesson_members mem
   JOIN internal.shared_lesson_groups grp ON grp.id=mem.group_id
   WHERE mem.school_id=p_school AND mem.year_id=p_year AND mem.subject_id=p_subject
     AND mem.turma_id=p_primary_turma AND mem.left_applied_at IS NULL AND grp.valid_until IS NULL;
 ELSE
   v_group_id:=p_group;
 END IF;
 IF v_group_id IS NOT NULL THEN
   SELECT * INTO g FROM internal.shared_lesson_groups
    WHERE id=v_group_id AND school_id=p_school AND year_id=p_year AND subject_id=p_subject
      AND valid_until IS NULL FOR UPDATE;
   IF NOT FOUND THEN RAISE EXCEPTION 'SHARED_LESSON_GROUP_STALE' USING ERRCODE='PT409'; END IF;
   PERFORM 1 FROM internal.shared_lesson_members
    WHERE group_id=g.id AND left_applied_at IS NULL ORDER BY turma_id FOR UPDATE;
   SELECT array_agg(turma_id ORDER BY turma_id) INTO v_member_turmas
     FROM internal.shared_lesson_members WHERE group_id=g.id AND left_applied_at IS NULL;
   PERFORM 1 FROM public.turmas WHERE escola_id=p_school AND id=ANY(v_member_turmas)
     AND ano_letivo_id=p_year AND session_id=p_year AND status_validacao='ativo' AND status_fecho='ABERTO'
     ORDER BY id FOR UPDATE;
   GET DIAGNOSTICS v_locked = ROW_COUNT;
   IF v_locked<>coalesce(array_length(v_member_turmas,1),0)
   THEN RAISE EXCEPTION 'SHARED_LESSON_STALE' USING ERRCODE='40001'; END IF;
   IF p_action='join' AND cardinality(v_member_turmas)>=40 THEN
     RAISE EXCEPTION 'SHARED_LESSON_MEMBER_LIMIT' USING ERRCODE='PT409';
   END IF;
   FOR m IN SELECT turma_id FROM internal.shared_lesson_members
     WHERE group_id=g.id AND left_applied_at IS NULL
   LOOP
     PERFORM internal.assert_shared_lesson_turma_scope(p_school,p_year,m.turma_id);
     IF internal.shared_lesson_grade_number_v1(p_school,p_year,m.turma_id)
        IS DISTINCT FROM internal.shared_lesson_grade_number_v1(p_school,p_year,p_primary_turma)
     THEN RAISE EXCEPTION 'SHARED_LESSON_CLASS_MISMATCH' USING ERRCODE='PT409'; END IF;
   END LOOP;
   IF NOT (p_primary_turma=ANY(v_member_turmas))
      OR (p_action IN ('separate','edit') AND NOT (p_secondary_turma=ANY(v_member_turmas)))
   THEN RAISE EXCEPTION 'SHARED_LESSON_GROUP_STALE' USING ERRCODE='PT409'; END IF;
   -- One pending separation at a time; join/edit wait for it to apply so
   -- destinations and anchor promotion stay unambiguous.
   IF EXISTS (SELECT 1 FROM internal.shared_lesson_members
     WHERE group_id=g.id AND left_at IS NOT NULL AND left_applied_at IS NULL)
   THEN RAISE EXCEPTION 'SHARED_LESSON_SEPARATION_PENDING' USING ERRCODE='PT409'; END IF;
   v_anchor:=g.anchor_turma_id; v_teacher:=g.professor_id; v_room:=g.room_id;
   SELECT count(DISTINCT occurrence_no) INTO v_occurrences
     FROM internal.shared_lesson_group_slots WHERE group_id=g.id;
 ELSE
   v_member_turmas:=ARRAY[p_primary_turma,p_secondary_turma];
   v_anchor:=p_primary_turma;
 END IF;
 -- Snapshots + CAS for every board this action depends on.
 FOR m IN SELECT DISTINCT turma_id FROM unnest(
     CASE WHEN p_action='join' THEN v_member_turmas||p_secondary_turma ELSE v_member_turmas END
   ) AS t(turma_id) ORDER BY turma_id
 LOOP
   v_snapshot:=internal.shared_lesson_snapshot(p_school,p_year,m.turma_id,p_subject,false);
   v_expected:=CASE WHEN m.turma_id=p_primary_turma THEN p_primary_revision
                    WHEN m.turma_id=p_secondary_turma THEN p_secondary_revision END;
   IF p_action='edit' THEN
     IF p_revisions IS NULL AND coalesce(array_length(v_member_turmas,1),0)>2
     THEN RAISE EXCEPTION 'SHARED_LESSON_INVALID' USING ERRCODE='22023'; END IF;
     v_expected:=coalesce(p_revisions->>m.turma_id::text,v_expected);
     IF v_expected IS NULL THEN RAISE EXCEPTION 'SHARED_LESSON_STALE' USING ERRCODE='40001'; END IF;
   END IF;
   IF p_action='separate' AND p_revisions IS NOT NULL THEN
     -- A reviewed separation must use every snapshot returned by the
     -- preview. Unreviewed legacy callers can still send just two.
     IF p_revisions->>m.turma_id::text IS NULL
        OR (v_expected IS NOT NULL AND p_revisions->>m.turma_id::text IS DISTINCT FROM v_expected)
     THEN RAISE EXCEPTION 'SHARED_LESSON_STALE' USING ERRCODE='40001'; END IF;
     v_expected:=p_revisions->>m.turma_id::text;
   END IF;
   IF v_expected IS NOT NULL AND v_snapshot->>'revision' IS DISTINCT FROM v_expected
   THEN RAISE EXCEPTION 'SHARED_LESSON_STALE' USING ERRCODE='40001'; END IF;
   IF v_snapshot->>'official_id' IS NULL OR v_snapshot->>'draft_id' IS NOT NULL
   THEN RAISE EXCEPTION 'SHARED_LESSON_NEEDS_PUBLISHED_BOARDS' USING ERRCODE='PT409'; END IF;
   IF v_group_id IS NOT NULL AND m.turma_id=ANY(v_member_turmas) THEN
     IF v_snapshot->>'professor_id' IS DISTINCT FROM g.professor_id::text
        OR v_snapshot->>'matrix_id' IS DISTINCT FROM
           (SELECT matrix_id::text FROM internal.shared_lesson_members
             WHERE group_id=g.id AND turma_id=m.turma_id)
     THEN RAISE EXCEPTION 'SHARED_LESSON_OFFERING_OR_TEACHER_CHANGED' USING ERRCODE='PT409'; END IF;
     PERFORM internal.assert_shared_lesson_member_board(g.id,p_school,p_subject,g.professor_id,
       g.room_id,g.anchor_turma_id,m.turma_id,m.turma_id=g.anchor_turma_id,
       (v_snapshot->>'official_id')::uuid);
   END IF;
   v_state:=v_state||jsonb_build_object(m.turma_id::text,v_snapshot);
 END LOOP;

 IF p_action='join' THEN
   IF EXISTS (SELECT 1 FROM internal.shared_lesson_members mem
     JOIN internal.shared_lesson_groups grp ON grp.id=mem.group_id
     WHERE mem.school_id=p_school AND mem.year_id=p_year AND mem.subject_id=p_subject
       AND mem.turma_id=p_secondary_turma AND mem.left_applied_at IS NULL AND grp.valid_until IS NULL)
   THEN RAISE EXCEPTION 'SHARED_LESSON_GROUP_EXISTS' USING ERRCODE='PT409'; END IF;
   IF v_group_id IS NULL THEN
     v_teacher:=(v_state->p_primary_turma::text->>'professor_id')::uuid;
     IF v_state->p_primary_turma::text->>'matrix_id' IS NULL
        OR v_state->p_secondary_turma::text->>'matrix_id' IS NULL OR v_teacher IS NULL
        OR v_state->p_secondary_turma::text->>'professor_id' IS DISTINCT FROM v_teacher::text
     THEN RAISE EXCEPTION 'SHARED_LESSON_OFFERING_OR_TEACHER_CHANGED' USING ERRCODE='PT409'; END IF;
   ELSE
     IF v_state->p_secondary_turma::text->>'matrix_id' IS NULL
        OR v_state->p_secondary_turma::text->>'professor_id' IS DISTINCT FROM v_teacher::text
     THEN RAISE EXCEPTION 'SHARED_LESSON_OFFERING_OR_TEACHER_CHANGED' USING ERRCODE='PT409'; END IF;
     IF v_pairs<>v_occurrences OR EXISTS (
       SELECT 1 FROM jsonb_to_recordset(p_slots) x(primary_slot_id uuid)
       WHERE NOT EXISTS (SELECT 1 FROM internal.shared_lesson_group_slots s
         WHERE s.group_id=g.id AND s.turma_id=p_primary_turma AND s.slot_id=x.primary_slot_id))
     THEN RAISE EXCEPTION 'SHARED_LESSON_GROUP_STALE' USING ERRCODE='PT409'; END IF;
   END IF;
   FOR item IN SELECT * FROM jsonb_to_recordset(p_slots)
       x(primary_slot_id uuid,secondary_slot_id uuid,secondary_from_slot_id uuid)
       ORDER BY primary_slot_id
   LOOP
     SELECT * INTO v_primary_slot FROM public.horario_slots WHERE id=item.primary_slot_id
       AND escola_id=p_school AND retired_at IS NULL AND NOT coalesce(is_intervalo,false);
     SELECT * INTO v_secondary_slot FROM public.horario_slots WHERE id=item.secondary_slot_id
       AND escola_id=p_school AND retired_at IS NULL AND NOT coalesce(is_intervalo,false);
     IF v_primary_slot.id IS NULL OR v_secondary_slot.id IS NULL
     THEN RAISE EXCEPTION 'SHARED_LESSON_SLOT_STALE' USING ERRCODE='PT409'; END IF;
     IF (v_primary_slot.dia_semana,v_primary_slot.inicio,v_primary_slot.fim) IS DISTINCT FROM
        (v_secondary_slot.dia_semana,v_secondary_slot.inicio,v_secondary_slot.fim)
     THEN RAISE EXCEPTION 'SHARED_LESSON_TIME_MISMATCH' USING ERRCODE='PT409'; END IF;
     IF v_group_id IS NULL THEN
       SELECT * INTO v_primary_item FROM public.quadro_horarios q
        WHERE q.escola_id=p_school AND q.turma_id=p_primary_turma
          AND q.versao_id=(v_state->p_primary_turma::text->>'official_id')::uuid
          AND q.slot_id=item.primary_slot_id AND q.disciplina_id=p_subject AND q.professor_id=v_teacher;
       IF NOT FOUND OR (cardinality(v_slots_remove)>0 AND v_primary_item.sala_id IS DISTINCT FROM v_room)
       THEN RAISE EXCEPTION 'SHARED_LESSON_ANCHOR_CHANGED' USING ERRCODE='PT409'; END IF;
       IF v_primary_item.aula_conjunta_turma_id IS NOT NULL
       THEN RAISE EXCEPTION 'SHARED_LESSON_ANCHOR_ALREADY_SHARED' USING ERRCODE='PT409'; END IF;
       v_room:=v_primary_item.sala_id;
     END IF;
     -- A legacy column link from a turma outside the group is not ours to
     -- absorb silently; it must be resolved on that board first.
     IF EXISTS (SELECT 1 FROM public.quadro_horarios q
       JOIN public.horario_versoes v ON (v.id,v.escola_id,v.turma_id)=(q.versao_id,q.escola_id,q.turma_id)
       JOIN public.horario_slots sl ON (sl.id,sl.escola_id)=(q.slot_id,q.escola_id)
       WHERE q.escola_id=p_school AND q.aula_conjunta_turma_id=v_anchor
         AND v.status='publicada' AND q.disciplina_id=p_subject AND q.professor_id=v_teacher
         AND (sl.dia_semana,sl.inicio,sl.fim)=(v_primary_slot.dia_semana,v_primary_slot.inicio,v_primary_slot.fim)
         AND q.turma_id<>p_secondary_turma
         AND NOT (v_group_id IS NOT NULL AND q.turma_id=ANY(v_member_turmas)))
     THEN RAISE EXCEPTION 'SHARED_LESSON_ANCHOR_ALREADY_SHARED' USING ERRCODE='PT409'; END IF;
     v_source:=coalesce(item.secondary_from_slot_id,item.secondary_slot_id);
     SELECT * INTO v_secondary_item FROM public.quadro_horarios q
      WHERE q.escola_id=p_school AND q.turma_id=p_secondary_turma
        AND q.versao_id=(v_state->p_secondary_turma::text->>'official_id')::uuid
        AND q.slot_id=v_source AND q.disciplina_id=p_subject AND q.professor_id=v_teacher;
     IF NOT FOUND OR NOT (v_secondary_item.aula_conjunta_turma_id IS NULL OR
        (v_source=item.secondary_slot_id AND v_secondary_item.aula_conjunta_turma_id=v_anchor))
     THEN RAISE EXCEPTION 'SHARED_LESSON_SECONDARY_CHANGED' USING ERRCODE='PT409'; END IF;
     IF v_source=ANY(v_slots_remove) OR (item.secondary_slot_id<>v_source AND EXISTS (
       SELECT 1 FROM public.quadro_horarios q WHERE q.escola_id=p_school
         AND q.turma_id=p_secondary_turma
         AND q.versao_id=(v_state->p_secondary_turma::text->>'official_id')::uuid
         AND q.slot_id=item.secondary_slot_id))
     THEN RAISE EXCEPTION 'SHARED_LESSON_DESTINATION_BUSY' USING ERRCODE='PT409'; END IF;
     v_slots_remove:=array_append(v_slots_remove,v_source);
   END LOOP;
   SELECT coalesce(jsonb_agg(entry ORDER BY entry->>'slot_id'),'[]'::jsonb) INTO v_items FROM (
     SELECT jsonb_build_object('slot_id',q.slot_id,'disciplina_id',q.disciplina_id,
              'professor_id',q.professor_id,'sala_id',q.sala_id,
              'aula_conjunta_turma_id',q.aula_conjunta_turma_id) AS entry
     FROM public.quadro_horarios q
     WHERE q.escola_id=p_school AND q.turma_id=p_secondary_turma
       AND q.versao_id=(v_state->p_secondary_turma::text->>'official_id')::uuid
       AND NOT (q.slot_id=ANY(v_slots_remove))
     UNION ALL
     SELECT jsonb_build_object('slot_id',x.secondary_slot_id,'disciplina_id',p_subject,
              'professor_id',v_teacher,'sala_id',v_room,'aula_conjunta_turma_id',v_anchor) AS entry
     FROM jsonb_to_recordset(p_slots) x(primary_slot_id uuid,secondary_slot_id uuid)
   ) entries;
   IF v_group_id IS NULL THEN
     INSERT INTO internal.shared_lesson_groups(school_id,year_id,subject_id,anchor_turma_id,
       professor_id,room_id,valid_from,created_by)
     VALUES(p_school,p_year,p_subject,p_primary_turma,v_teacher,v_room,clock_timestamp(),v_actor)
     RETURNING * INTO g;
     INSERT INTO internal.shared_lesson_members(group_id,turma_id,school_id,year_id,subject_id,
       matrix_id,is_anchor,joined_at,joined_version_id) VALUES
       (g.id,p_primary_turma,p_school,p_year,p_subject,
        (v_state->p_primary_turma::text->>'matrix_id')::uuid,true,clock_timestamp(),
        (v_state->p_primary_turma::text->>'official_id')::uuid),
       (g.id,p_secondary_turma,p_school,p_year,p_subject,
        (v_state->p_secondary_turma::text->>'matrix_id')::uuid,false,clock_timestamp(),
        NULL);
     WITH pairs AS (
       SELECT x.primary_slot_id,x.secondary_slot_id,
              row_number() OVER (ORDER BY sl.dia_semana,sl.inicio,x.primary_slot_id) AS occurrence_no
       FROM jsonb_to_recordset(p_slots) x(primary_slot_id uuid,secondary_slot_id uuid)
       JOIN public.horario_slots sl ON sl.id=x.primary_slot_id AND sl.escola_id=p_school)
     INSERT INTO internal.shared_lesson_group_slots(group_id,occurrence_no,turma_id,slot_id)
       SELECT g.id,occurrence_no,p_primary_turma,primary_slot_id FROM pairs
       UNION ALL
       SELECT g.id,occurrence_no,p_secondary_turma,secondary_slot_id FROM pairs;
     v_receipt_turmas:=ARRAY[p_primary_turma,p_secondary_turma];
   ELSE
     -- Rejoining a group the turma previously left reactivates its member
     -- row; the separation episode remains visible in archived board
     -- versions, not in a second membership row.
     INSERT INTO internal.shared_lesson_members(group_id,turma_id,school_id,year_id,subject_id,
       matrix_id,is_anchor,joined_at,joined_version_id) VALUES
       (g.id,p_secondary_turma,p_school,p_year,p_subject,
        (v_state->p_secondary_turma::text->>'matrix_id')::uuid,false,clock_timestamp(),
        NULL)
     ON CONFLICT (group_id,turma_id) DO UPDATE SET
       matrix_id=EXCLUDED.matrix_id,is_anchor=false,joined_at=EXCLUDED.joined_at,
       joined_version_id=EXCLUDED.joined_version_id,left_at=NULL,left_applied_at=NULL,
       left_by=NULL,separation_new_anchor_turma_id=NULL,separation_destinations=NULL,
       separation_error=NULL,separation_attempted_at=NULL,separated_version_id=NULL;
     DELETE FROM internal.shared_lesson_group_slots
      WHERE group_id=g.id AND turma_id=p_secondary_turma;
     INSERT INTO internal.shared_lesson_group_slots(group_id,occurrence_no,turma_id,slot_id)
       SELECT g.id,s.occurrence_no,p_secondary_turma,x.secondary_slot_id
       FROM jsonb_to_recordset(p_slots) x(primary_slot_id uuid,secondary_slot_id uuid)
       JOIN internal.shared_lesson_group_slots s
         ON s.group_id=g.id AND s.turma_id=p_primary_turma AND s.slot_id=x.primary_slot_id;
     v_receipt_turmas:=v_member_turmas||p_secondary_turma;
   END IF;
   -- The group and slot membership are visible only within this transaction until publish succeeds.
   v_result:=internal.shared_lesson_publish(p_school,p_secondary_turma,p_year,p_secondary_revision,
     v_items,(v_state->p_secondary_turma::text->>'official_id')::uuid);
   v_results:=v_results||jsonb_build_object(p_secondary_turma::text,
     jsonb_build_object('revision',v_result->>'revision','official_id',v_result->>'official_id'));
   UPDATE internal.shared_lesson_members SET joined_version_id=(v_result->>'official_id')::uuid
    WHERE group_id=g.id AND turma_id=p_secondary_turma;


 ELSIF p_action='separate' THEN
   v_effective:=coalesce(p_effective_from,clock_timestamp());
   IF v_effective<clock_timestamp()-interval '1 minute'
   THEN RAISE EXCEPTION 'SHARED_LESSON_EFFECTIVE_IN_PAST' USING ERRCODE='PT409'; END IF;
   IF v_effective>coalesce(internal.shared_lesson_year_end(p_school,p_year),
                           clock_timestamp()+interval '1 year')
   THEN RAISE EXCEPTION 'SHARED_LESSON_EFFECTIVE_TOO_FAR' USING ERRCODE='PT409'; END IF;
   IF v_pairs=0 THEN
     v_destinations:=internal.allocate_shared_lesson_destinations(
       p_school,g.id,p_subject,p_primary_turma,p_secondary_turma,v_teacher,v_room);
   ELSE
     IF v_pairs<>v_occurrences OR EXISTS (
       SELECT 1 FROM jsonb_to_recordset(p_slots) x(primary_slot_id uuid)
       WHERE NOT EXISTS (SELECT 1 FROM internal.shared_lesson_group_slots s
         WHERE s.group_id=g.id AND s.turma_id=p_primary_turma AND s.slot_id=x.primary_slot_id))
     THEN RAISE EXCEPTION 'SHARED_LESSON_GROUP_STALE' USING ERRCODE='PT409'; END IF;
     SELECT jsonb_agg(jsonb_build_object('occurrence_no',s.occurrence_no,
              'primary_slot_id',x.primary_slot_id,'secondary_slot_id',x.secondary_slot_id)
              ORDER BY s.occurrence_no)
       INTO v_destinations
       FROM jsonb_to_recordset(p_slots) x(primary_slot_id uuid,secondary_slot_id uuid)
       JOIN internal.shared_lesson_group_slots s
         ON s.group_id=g.id AND s.turma_id=p_primary_turma AND s.slot_id=x.primary_slot_id;
     FOR item IN SELECT * FROM jsonb_to_recordset(v_destinations)
         x(occurrence_no integer,primary_slot_id uuid,secondary_slot_id uuid)
     LOOP
       SELECT ls.slot_id INTO v_source FROM internal.shared_lesson_group_slots ls
        WHERE ls.group_id=g.id AND ls.turma_id=p_secondary_turma
          AND ls.occurrence_no=item.occurrence_no;
       SELECT * INTO v_primary_slot FROM public.horario_slots
        WHERE id=v_source AND escola_id=p_school;
       SELECT * INTO v_secondary_slot FROM public.horario_slots
        WHERE id=item.secondary_slot_id AND escola_id=p_school
          AND retired_at IS NULL AND NOT coalesce(is_intervalo,false);
       IF v_secondary_slot.id IS NULL
       THEN RAISE EXCEPTION 'SHARED_LESSON_SLOT_STALE' USING ERRCODE='PT409'; END IF;
       IF item.secondary_slot_id=v_source
          OR v_secondary_slot.fim-v_secondary_slot.inicio<>v_primary_slot.fim-v_primary_slot.inicio
       THEN RAISE EXCEPTION 'SHARED_LESSON_TIME_MISMATCH' USING ERRCODE='PT409'; END IF;
       IF EXISTS (SELECT 1 FROM public.quadro_horarios q
         WHERE q.escola_id=p_school AND q.turma_id=p_secondary_turma
           AND q.versao_id=(v_state->p_secondary_turma::text->>'official_id')::uuid
           AND q.slot_id=item.secondary_slot_id)
       THEN RAISE EXCEPTION 'SHARED_LESSON_DESTINATION_BUSY' USING ERRCODE='PT409'; END IF;
       PERFORM internal.assert_shared_lesson_destination_free(
         p_school,g.id,p_subject,v_teacher,v_room,item.secondary_slot_id,p_secondary_turma);
     END LOOP;
     IF EXISTS (SELECT 1 FROM jsonb_to_recordset(v_destinations) a(secondary_slot_id uuid)
       JOIN public.horario_slots asl ON asl.id=a.secondary_slot_id AND asl.escola_id=p_school
       JOIN jsonb_to_recordset(v_destinations) b(secondary_slot_id uuid)
         ON b.secondary_slot_id>a.secondary_slot_id
       JOIN public.horario_slots bsl ON bsl.id=b.secondary_slot_id AND bsl.escola_id=p_school
       WHERE asl.dia_semana=bsl.dia_semana AND asl.inicio<bsl.fim AND bsl.inicio<asl.fim)
     THEN RAISE EXCEPTION 'SHARED_LESSON_DESTINATION_BUSY' USING ERRCODE='PT409'; END IF;
   END IF;
   UPDATE internal.shared_lesson_members
      SET left_at=v_effective,left_by=v_actor,separation_destinations=v_destinations,
          separation_new_anchor_turma_id=CASE
            WHEN g.anchor_turma_id=p_secondary_turma
             AND coalesce(array_length(v_member_turmas,1),0)>2 THEN p_primary_turma END,
          separation_error=NULL,separation_attempted_at=NULL
    WHERE group_id=g.id AND turma_id=p_secondary_turma;
   v_receipt_turmas:=v_member_turmas;
   IF v_effective<=clock_timestamp() THEN
     -- Immediate separation applies through the same path as a due one;
     -- any failure rolls the whole action back.
     v_result:=internal.apply_due_shared_lesson_separations(p_school,g.id,p_secondary_turma,true);
     v_results:=v_results||coalesce(v_result->'results','{}'::jsonb);
     SELECT * INTO g FROM internal.shared_lesson_groups WHERE id=g.id;
   ELSE
     v_pending:=true;
   END IF;

 ELSE -- edit
   IF p_primary_turma<>g.anchor_turma_id
   THEN RAISE EXCEPTION 'SHARED_LESSON_GROUP_STALE' USING ERRCODE='PT409'; END IF;
   v_new_teacher:=coalesce(p_teacher,g.professor_id);
   v_new_room:=coalesce(p_room,g.room_id);
   IF p_teacher IS NOT NULL AND NOT EXISTS (
     SELECT 1 FROM public.professores WHERE id=p_teacher AND escola_id=p_school)
   THEN RAISE EXCEPTION 'SHARED_LESSON_INVALID' USING ERRCODE='22023'; END IF;
   IF p_room IS NOT NULL AND NOT EXISTS (
     SELECT 1 FROM public.salas WHERE id=p_room AND escola_id=p_school)
   THEN RAISE EXCEPTION 'SHARED_LESSON_INVALID' USING ERRCODE='22023'; END IF;
   IF v_pairs>0 AND EXISTS (
     SELECT 1 FROM jsonb_to_recordset(p_slots) x(primary_slot_id uuid)
     WHERE NOT EXISTS (SELECT 1 FROM internal.shared_lesson_group_slots s
       WHERE s.group_id=g.id AND s.turma_id=g.anchor_turma_id AND s.slot_id=x.primary_slot_id))
   THEN RAISE EXCEPTION 'SHARED_LESSON_GROUP_STALE' USING ERRCODE='PT409'; END IF;
   FOR item IN SELECT * FROM jsonb_to_recordset(p_slots)
       x(primary_slot_id uuid,secondary_slot_id uuid) ORDER BY primary_slot_id
   LOOP
     SELECT * INTO v_primary_slot FROM public.horario_slots
      WHERE id=item.primary_slot_id AND escola_id=p_school;
     SELECT * INTO v_secondary_slot FROM public.horario_slots
      WHERE id=item.secondary_slot_id AND escola_id=p_school
        AND retired_at IS NULL AND NOT coalesce(is_intervalo,false);
     IF v_secondary_slot.id IS NULL
     THEN RAISE EXCEPTION 'SHARED_LESSON_SLOT_STALE' USING ERRCODE='PT409'; END IF;
     IF v_secondary_slot.fim-v_secondary_slot.inicio<>v_primary_slot.fim-v_primary_slot.inicio
     THEN RAISE EXCEPTION 'SHARED_LESSON_TIME_MISMATCH' USING ERRCODE='PT409'; END IF;
     -- Every member needs a slot at the new clock time in its own shift,
     -- free on its own board apart from the grouped items being moved.
     FOR m IN SELECT mem.turma_id,s.slot_id AS current_slot_id,s.occurrence_no
       FROM internal.shared_lesson_members mem
       JOIN internal.shared_lesson_group_slots s
         ON s.group_id=g.id AND s.turma_id=mem.turma_id
         AND s.occurrence_no=(SELECT occurrence_no FROM internal.shared_lesson_group_slots
           WHERE group_id=g.id AND turma_id=g.anchor_turma_id AND slot_id=item.primary_slot_id)
       WHERE mem.group_id=g.id AND mem.left_applied_at IS NULL
     LOOP
       SELECT candidate.id INTO v_source FROM public.horario_slots candidate
       JOIN public.horario_slots current_slot
         ON current_slot.id=m.current_slot_id AND current_slot.escola_id=p_school
       WHERE candidate.escola_id=p_school AND candidate.retired_at IS NULL
         AND NOT coalesce(candidate.is_intervalo,false)
         AND (candidate.id=item.secondary_slot_id
              OR (candidate.turno_id=current_slot.turno_id
                  AND candidate.dia_semana=v_secondary_slot.dia_semana
                  AND candidate.inicio=v_secondary_slot.inicio
                  AND candidate.fim=v_secondary_slot.fim))
       ORDER BY (candidate.id=item.secondary_slot_id) DESC,candidate.id LIMIT 1;
       IF v_source IS NULL
       THEN RAISE EXCEPTION 'SHARED_LESSON_SLOT_STALE' USING ERRCODE='PT409'; END IF;
       IF EXISTS (SELECT 1 FROM public.quadro_horarios q
         WHERE q.escola_id=p_school AND q.turma_id=m.turma_id
           AND q.versao_id=(v_state->m.turma_id::text->>'official_id')::uuid
           AND q.slot_id=v_source
           AND NOT EXISTS (SELECT 1 FROM internal.shared_lesson_group_slots gs
             JOIN jsonb_to_recordset(p_slots) mv(primary_slot_id uuid)
               ON mv.primary_slot_id=(SELECT slot_id FROM internal.shared_lesson_group_slots
                 WHERE group_id=g.id AND turma_id=g.anchor_turma_id
                   AND occurrence_no=gs.occurrence_no)
             WHERE gs.group_id=g.id AND gs.turma_id=m.turma_id AND gs.slot_id=q.slot_id))
       THEN RAISE EXCEPTION 'SHARED_LESSON_DESTINATION_BUSY' USING ERRCODE='PT409'; END IF;
     END LOOP;
   END LOOP;
   -- Final occurrence times must not overlap each other.
   IF EXISTS (
     WITH final AS (
       SELECT s.occurrence_no,coalesce(ns.dia_semana,os.dia_semana) AS dia_semana,
              coalesce(ns.inicio,os.inicio) AS inicio,coalesce(ns.fim,os.fim) AS fim
       FROM internal.shared_lesson_group_slots s
       JOIN public.horario_slots os ON os.id=s.slot_id AND os.escola_id=p_school
       LEFT JOIN jsonb_to_recordset(p_slots) mv(primary_slot_id uuid,secondary_slot_id uuid)
         ON mv.primary_slot_id=s.slot_id
       LEFT JOIN public.horario_slots ns ON ns.id=mv.secondary_slot_id AND ns.escola_id=p_school
       WHERE s.group_id=g.id AND s.turma_id=g.anchor_turma_id)
     SELECT 1 FROM final a JOIN final b ON b.occurrence_no>a.occurrence_no
      WHERE a.dia_semana=b.dia_semana AND a.inicio<b.fim AND b.inicio<a.fim)
   THEN RAISE EXCEPTION 'SHARED_LESSON_DESTINATION_BUSY' USING ERRCODE='PT409'; END IF;
   -- Teacher/room free at every final time that changes (all of them when
   -- teacher or room changes, only the moved ones otherwise).
   FOR item IN
     SELECT s.occurrence_no,coalesce(mv.secondary_slot_id,s.slot_id) AS final_slot_id,
            mv.secondary_slot_id IS NOT NULL AS moved
     FROM internal.shared_lesson_group_slots s
     LEFT JOIN jsonb_to_recordset(p_slots) mv(primary_slot_id uuid,secondary_slot_id uuid)
       ON mv.primary_slot_id=s.slot_id
     WHERE s.group_id=g.id AND s.turma_id=g.anchor_turma_id
   LOOP
     IF item.moved OR v_new_teacher<>g.professor_id OR v_new_room IS DISTINCT FROM g.room_id THEN
       PERFORM internal.assert_shared_lesson_destination_free(
         p_school,g.id,p_subject,v_new_teacher,v_new_room,item.final_slot_id,NULL);
     END IF;
   END LOOP;
   v_receipt_turmas:=v_member_turmas;
   IF v_new_teacher<>g.professor_id OR v_new_room IS DISTINCT FROM g.room_id OR v_pairs>0 THEN
     PERFORM internal.stage_shared_lesson_republication(g.id,p_school,v_state);
     IF v_new_teacher<>g.professor_id THEN
       -- Canonical assignment sees no transient, superseded official board.
       -- Flush just the assignment queue before republishing replacements.
       SET CONSTRAINTS internal.trg_teacher_timetable_sync_flush DEFERRED;
       FOR m IN SELECT * FROM internal.shared_lesson_members
         WHERE group_id=g.id AND left_applied_at IS NULL ORDER BY turma_id
       LOOP
         PERFORM public.trocar_professor_turma_disciplina_atomic(
           p_school,m.turma_id,m.matrix_id,g.professor_id,v_new_teacher);
       END LOOP;
       SET CONSTRAINTS internal.trg_teacher_timetable_sync_flush IMMEDIATE;
       SET CONSTRAINTS internal.trg_teacher_timetable_sync_flush DEFERRED;
     END IF;
     FOR m IN SELECT * FROM internal.shared_lesson_members
       WHERE group_id=g.id AND left_applied_at IS NULL ORDER BY turma_id
     LOOP
       SELECT coalesce(jsonb_agg(
         CASE WHEN gs.occurrence_no IS NOT NULL THEN jsonb_build_object(
                'slot_id',coalesce(mv.new_slot_id,q.slot_id),'disciplina_id',p_subject,
                'professor_id',v_new_teacher,'sala_id',v_new_room,
                'aula_conjunta_turma_id',CASE WHEN m.is_anchor THEN NULL ELSE g.anchor_turma_id END)
              ELSE jsonb_build_object('slot_id',q.slot_id,'disciplina_id',q.disciplina_id,
                'professor_id',CASE WHEN q.disciplina_id=p_subject AND q.professor_id=g.professor_id
                                   THEN v_new_teacher ELSE q.professor_id END,'sala_id',q.sala_id,
                'aula_conjunta_turma_id',q.aula_conjunta_turma_id) END
         ORDER BY coalesce(mv.new_slot_id,q.slot_id)),'[]'::jsonb)
       INTO v_items
       FROM public.quadro_horarios q
       LEFT JOIN internal.shared_lesson_group_slots gs
         ON gs.group_id=g.id AND gs.turma_id=m.turma_id AND gs.slot_id=q.slot_id
       LEFT JOIN LATERAL (
         SELECT candidate.id AS new_slot_id
         FROM jsonb_to_recordset(p_slots) mv0(primary_slot_id uuid,secondary_slot_id uuid)
         JOIN internal.shared_lesson_group_slots anchor_slot
           ON anchor_slot.group_id=g.id AND anchor_slot.turma_id=g.anchor_turma_id
          AND anchor_slot.slot_id=mv0.primary_slot_id
          AND anchor_slot.occurrence_no=gs.occurrence_no
         JOIN public.horario_slots new_anchor
           ON new_anchor.id=mv0.secondary_slot_id AND new_anchor.escola_id=p_school
         JOIN public.horario_slots current_slot
           ON current_slot.id=q.slot_id AND current_slot.escola_id=p_school
         JOIN public.horario_slots candidate
           ON candidate.escola_id=p_school AND candidate.retired_at IS NULL
          AND NOT coalesce(candidate.is_intervalo,false)
          AND (candidate.id=mv0.secondary_slot_id
               OR (candidate.turno_id=current_slot.turno_id
                   AND candidate.dia_semana=new_anchor.dia_semana
                   AND candidate.inicio=new_anchor.inicio
                   AND candidate.fim=new_anchor.fim))
         ORDER BY (candidate.id=mv0.secondary_slot_id) DESC,candidate.id LIMIT 1
       ) mv ON gs.occurrence_no IS NOT NULL
       WHERE q.escola_id=p_school AND q.turma_id=m.turma_id
         AND q.versao_id=(v_state->m.turma_id::text->>'official_id')::uuid;
       v_payloads:=v_payloads||jsonb_build_object(m.turma_id::text,v_items);
     END LOOP;
     -- Persist moved occurrence slots per member (same mapping as above).
     UPDATE internal.shared_lesson_group_slots s SET slot_id=mapped.new_slot_id
     FROM (
       SELECT gs.turma_id,gs.occurrence_no,candidate.id AS new_slot_id
       FROM internal.shared_lesson_group_slots gs
       JOIN internal.shared_lesson_group_slots anchor_slot
         ON anchor_slot.group_id=g.id AND anchor_slot.turma_id=g.anchor_turma_id
        AND anchor_slot.occurrence_no=gs.occurrence_no
       JOIN jsonb_to_recordset(p_slots) mv(primary_slot_id uuid,secondary_slot_id uuid)
         ON mv.primary_slot_id=anchor_slot.slot_id
       JOIN public.horario_slots new_anchor
         ON new_anchor.id=mv.secondary_slot_id AND new_anchor.escola_id=p_school
       JOIN public.horario_slots current_slot
         ON current_slot.id=gs.slot_id AND current_slot.escola_id=p_school
       JOIN LATERAL (
         SELECT c.id FROM public.horario_slots c
         WHERE c.escola_id=p_school AND c.retired_at IS NULL
           AND NOT coalesce(c.is_intervalo,false)
           AND (c.id=mv.secondary_slot_id
                OR (c.turno_id=current_slot.turno_id
                    AND c.dia_semana=new_anchor.dia_semana
                    AND c.inicio=new_anchor.inicio AND c.fim=new_anchor.fim))
         ORDER BY (c.id=mv.secondary_slot_id) DESC,c.id LIMIT 1
       ) candidate ON true
       WHERE gs.group_id=g.id
         AND gs.turma_id IN (SELECT turma_id FROM internal.shared_lesson_members
                              WHERE group_id=g.id AND left_applied_at IS NULL)
     ) mapped
     WHERE s.group_id=g.id AND s.turma_id=mapped.turma_id
       AND s.occurrence_no=mapped.occurrence_no;
     UPDATE internal.shared_lesson_groups
        SET professor_id=v_new_teacher,room_id=v_new_room
      WHERE id=g.id RETURNING * INTO g;
     -- Publish the anchor first. Siblings validate the exact new group
     -- occurrences. Every final replacement is checked against those already
     -- published and unrelated boards. Any exception rolls all changes back.
     FOR m IN SELECT * FROM internal.shared_lesson_members
       WHERE group_id=g.id AND left_applied_at IS NULL ORDER BY is_anchor DESC,turma_id
     LOOP
       v_snapshot:=internal.shared_lesson_snapshot(p_school,p_year,m.turma_id,p_subject,false);
       IF v_snapshot->>'official_id' IS NOT NULL OR v_snapshot->>'draft_id' IS NOT NULL
         OR v_snapshot->>'professor_id' IS DISTINCT FROM v_new_teacher::text
         OR v_snapshot->>'matrix_id' IS DISTINCT FROM m.matrix_id::text
       THEN RAISE EXCEPTION 'SHARED_LESSON_GROUP_STALE' USING ERRCODE='PT409'; END IF;
       v_result:=internal.shared_lesson_publish(p_school,m.turma_id,p_year,
          v_snapshot->>'revision',v_payloads->m.turma_id::text,(v_state->m.turma_id::text->>'official_id')::uuid);
       v_results:=v_results||jsonb_build_object(m.turma_id::text,
         jsonb_build_object('revision',v_result->>'revision','official_id',v_result->>'official_id'));
     END LOOP;

   END IF;
 END IF;

 SELECT * INTO g FROM internal.shared_lesson_groups WHERE id=g.id;
 v_state:=v_state||v_results;
 RETURN jsonb_build_object(
   'group_id',g.id,'action',p_action,'valid_from',g.valid_from,'valid_until',g.valid_until,
   'anchor_turma_id',g.anchor_turma_id,'professor_id',g.professor_id,'room_id',g.room_id,
   'members',internal.shared_lesson_members_json(g.id,v_receipt_turmas,v_state),
   'primary_revision',v_state->p_primary_turma::text->>'revision',
   'secondary_revision',v_state->p_secondary_turma::text->>'revision',
   'primary_official_id',v_state->p_primary_turma::text->>'official_id',
   'secondary_official_id',v_state->p_secondary_turma::text->>'official_id',
   'effective_from',CASE WHEN p_action='separate' THEN v_effective END,
   'separation_pending',v_pending);
END $fn$;
REVOKE ALL ON FUNCTION public.pedagogical_shared_lesson_write_v1(
  uuid,uuid,uuid,uuid,text,text,uuid,jsonb,text,uuid,timestamptz,uuid,uuid,jsonb)
 FROM PUBLIC,anon,service_role;
GRANT EXECUTE ON FUNCTION public.pedagogical_shared_lesson_write_v1(
  uuid,uuid,uuid,uuid,text,text,uuid,jsonb,text,uuid,timestamptz,uuid,uuid,jsonb) TO authenticated;

-- Re-open the group in another session without a prior write receipt.
-- Returns the active group containing p_primary_turma (else the one
-- containing p_secondary_turma) for the subject, with every member and
-- occurrence slot, plus legacy primary(=anchor)/secondary fields. Read-only:
-- never apply a pending separation on GET. The executor or explicit apply
-- action owns publication; pending/error remain visible here.
CREATE FUNCTION public.pedagogical_shared_lesson_read_v1(
 p_school uuid,p_year uuid,p_primary_turma uuid,p_secondary_turma uuid,p_subject uuid
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $fn$
DECLARE
 g internal.shared_lesson_groups%ROWTYPE; m record;
 v_member_turmas uuid[]; v_state jsonb:='{}'::jsonb; v_secondary uuid;
BEGIN
 PERFORM internal.assert_shared_lesson_actor(p_school);
 IF p_year IS NULL OR p_subject IS NULL OR p_primary_turma IS NULL OR p_secondary_turma IS NULL
 OR p_primary_turma=p_secondary_turma
 THEN RAISE EXCEPTION 'SHARED_LESSON_INVALID' USING ERRCODE='22023'; END IF;
 PERFORM internal.assert_shared_lesson_scope(p_school,p_year,p_primary_turma,p_secondary_turma);
 SELECT grp.* INTO g FROM internal.shared_lesson_groups grp
 JOIN internal.shared_lesson_members mem ON mem.group_id=grp.id
 WHERE grp.school_id=p_school AND grp.year_id=p_year AND grp.subject_id=p_subject
   AND grp.valid_until IS NULL AND mem.left_applied_at IS NULL
   AND mem.turma_id IN (p_primary_turma,p_secondary_turma)
 ORDER BY (mem.turma_id=p_primary_turma) DESC
 LIMIT 1;
 IF NOT FOUND THEN RETURN jsonb_build_object('group',NULL); END IF;
 SELECT array_agg(turma_id ORDER BY turma_id) INTO v_member_turmas
   FROM internal.shared_lesson_members WHERE group_id=g.id AND left_applied_at IS NULL;
 FOR m IN SELECT turma_id FROM internal.shared_lesson_members
   WHERE group_id=g.id AND left_applied_at IS NULL ORDER BY turma_id
 LOOP
   PERFORM internal.assert_shared_lesson_turma_scope(p_school,p_year,m.turma_id);
   v_state:=v_state||jsonb_build_object(m.turma_id::text,
     internal.shared_lesson_snapshot(p_school,p_year,m.turma_id,p_subject,false));
 END LOOP;
 SELECT turma_id INTO v_secondary FROM internal.shared_lesson_members
  WHERE group_id=g.id AND left_applied_at IS NULL AND NOT is_anchor
  ORDER BY (turma_id=p_secondary_turma) DESC,joined_at,turma_id LIMIT 1;
 RETURN jsonb_build_object('group',jsonb_build_object(
   'group_id',g.id,'anchor_turma_id',g.anchor_turma_id,
   'primary_turma_id',g.anchor_turma_id,'secondary_turma_id',v_secondary,
   'subject_id',g.subject_id,'professor_id',g.professor_id,'room_id',g.room_id,
   'valid_from',g.valid_from,'valid_until',g.valid_until,
   'members',internal.shared_lesson_members_json(g.id,v_member_turmas,v_state),
   'slots',(SELECT coalesce(jsonb_agg(jsonb_build_object(
              'occurrence_no',s.occurrence_no,'turma_id',s.turma_id,'slot_id',s.slot_id)
              ORDER BY s.occurrence_no,s.turma_id),'[]'::jsonb)
            FROM internal.shared_lesson_group_slots s
            JOIN internal.shared_lesson_members mem
              ON mem.group_id=s.group_id AND mem.turma_id=s.turma_id AND mem.left_applied_at IS NULL
            WHERE s.group_id=g.id),
   'legacy_slots',(SELECT coalesce(jsonb_agg(jsonb_build_object(
              'primary_slot_id',a.slot_id,'secondary_slot_id',b.slot_id)
              ORDER BY a.occurrence_no),'[]'::jsonb)
            FROM internal.shared_lesson_group_slots a
            JOIN internal.shared_lesson_group_slots b
              ON b.group_id=a.group_id AND b.occurrence_no=a.occurrence_no AND b.turma_id=v_secondary
            WHERE a.group_id=g.id AND a.turma_id=g.anchor_turma_id),
   'primary_revision',v_state->g.anchor_turma_id::text->>'revision',
   'secondary_revision',v_state->v_secondary::text->>'revision',
   'primary_official_id',v_state->g.anchor_turma_id::text->>'official_id',
   'secondary_official_id',v_state->v_secondary::text->>'official_id'));
END $fn$;
REVOKE ALL ON FUNCTION public.pedagogical_shared_lesson_read_v1(uuid,uuid,uuid,uuid,uuid)
 FROM PUBLIC,anon,service_role;
GRANT EXECUTE ON FUNCTION public.pedagogical_shared_lesson_read_v1(uuid,uuid,uuid,uuid,uuid) TO authenticated;

-- Scheduled apply-due when pg_cron is installed. Absence is not fatal:
-- lazy apply in the read/write RPCs still applies due separations, just
-- later. Homologation must verify the job actually exists and fires
-- (SELECT jobname,schedule,active FROM cron.job
--   WHERE jobname='klasse-shared-lesson-separations')
-- and whether the canonical publisher accepts the cron context; if it
-- does not, separations apply on the next authenticated read/write and
-- separation_error records the cron attempt.
DO $cron$
BEGIN
 IF EXISTS (SELECT 1 FROM pg_catalog.pg_namespace WHERE nspname='cron')
 AND to_regprocedure('cron.schedule(text,text,text)') IS NOT NULL THEN
   BEGIN
     PERFORM cron.schedule('klasse-shared-lesson-separations','* * * * *',
       'SELECT internal.apply_due_shared_lesson_separations()');
   EXCEPTION WHEN OTHERS THEN
     RAISE WARNING 'SHARED_LESSON_CRON_SCHEDULE_FAILED: %',SQLERRM;
   END;
 ELSE
   RAISE WARNING 'SHARED_LESSON_CRON_ABSENT: due separations apply lazily on read/write';
 END IF;
END $cron$;
NOTIFY pgrst,'reload schema';
COMMIT;
