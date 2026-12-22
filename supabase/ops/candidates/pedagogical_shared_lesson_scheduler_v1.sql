-- Candidate foundation: durable authorization for one already-approved
-- future separation. No public RPC, JWT, or worker-supplied tenant.
BEGIN;
SET LOCAL lock_timeout='5s';
CREATE TABLE internal.shared_lesson_separation_approval (
 group_id uuid NOT NULL,
 turma_id uuid NOT NULL,
 effective_at timestamptz NOT NULL,
 approved_by uuid NOT NULL,
 approved_role text NOT NULL,
 attempts int NOT NULL DEFAULT 0 CHECK (attempts BETWEEN 0 AND 6),
 attempted_at timestamptz,
 expected_revisions jsonb NOT NULL CHECK (jsonb_typeof(expected_revisions)='object'),
 PRIMARY KEY(group_id,turma_id),
 FOREIGN KEY(group_id,turma_id) REFERENCES internal.shared_lesson_members(group_id,turma_id) ON DELETE CASCADE
);
CREATE TABLE internal.shared_lesson_separation_context (
 xid bigint PRIMARY KEY,
 group_id uuid NOT NULL,
 leaving_turma uuid NOT NULL,
 target_turma uuid,
 target_version uuid,
 target_old_version uuid,
 FOREIGN KEY(group_id,leaving_turma) REFERENCES internal.shared_lesson_separation_approval(group_id,turma_id)
);
ALTER TABLE internal.shared_lesson_separation_approval ENABLE ROW LEVEL SECURITY;
ALTER TABLE internal.shared_lesson_separation_context ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON internal.shared_lesson_separation_approval,internal.shared_lesson_separation_context
 FROM PUBLIC,anon,authenticated,service_role;

-- An authenticated request must not create a promise the runtime cannot
-- honor. Registration is kept in #779; this verifies its exact live contract.
CREATE FUNCTION internal.shared_lesson_scheduler_ready()
 RETURNS boolean LANGUAGE plpgsql STABLE SET search_path='' AS $fn$
BEGIN
 IF NOT EXISTS(SELECT 1 FROM pg_extension WHERE extname='pg_cron')
 OR to_regclass('cron.job') IS NULL THEN RETURN false; END IF;
 RETURN EXISTS(SELECT 1 FROM cron.job
 WHERE jobname='klasse-shared-lesson-separations' AND active
   AND database=current_database() AND schedule='* * * * *'
   AND command='SELECT internal.apply_due_shared_lesson_separations()'
   AND username=(SELECT pg_get_userbyid(proowner) FROM pg_proc
      WHERE oid='internal.apply_due_shared_lesson_separations(uuid,uuid,uuid,boolean)'::regprocedure));
END $fn$;
REVOKE ALL ON FUNCTION internal.shared_lesson_scheduler_ready() FROM PUBLIC,anon,authenticated,service_role;

-- School-clock half-open intervals. Test the most recent start at or
-- before p_through; any earlier occurrence ends before that one.
CREATE FUNCTION internal.shared_lesson_slot_hits_cutover(
 p_day integer,p_start time,p_end time,p_cutover timestamptz,p_through timestamptz
) RETURNS boolean LANGUAGE sql STABLE STRICT SET search_path='' AS $fn$
 WITH wall AS (
   SELECT p_through AT TIME ZONE 'Africa/Luanda' AS last_wall
 ), candidate AS (
   SELECT (date_trunc('week',last_wall)::date+(p_day-1)+p_start) AS same_week,
          last_wall FROM wall
 ), occurrence AS (
   SELECT CASE WHEN same_week>last_wall THEN same_week-interval '7 days' ELSE same_week END AS starts
   FROM candidate
 )
 SELECT CASE WHEN p_day NOT BETWEEN 1 AND 7 OR p_start>=p_end THEN true
 ELSE ((starts+(p_end-p_start)) AT TIME ZONE 'Africa/Luanda')>p_cutover END
 FROM occurrence
$fn$;
REVOKE ALL ON FUNCTION internal.shared_lesson_slot_hits_cutover(integer,time,time,timestamptz,timestamptz) FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION internal.assert_shared_lesson_cutover_window(
 p_school uuid,p_group uuid,p_turma uuid,p_destinations jsonb,p_cutover timestamptz,p_through timestamptz
) RETURNS void LANGUAGE plpgsql STABLE SET search_path='' AS $fn$
BEGIN
 IF EXISTS (
   WITH affected AS (
     SELECT slot_id FROM internal.shared_lesson_group_slots
     WHERE group_id=p_group AND turma_id=p_turma
     UNION
     SELECT secondary_slot_id FROM jsonb_to_recordset(p_destinations) AS d(secondary_slot_id uuid)
   )
   SELECT 1 FROM affected a LEFT JOIN public.horario_slots h
     ON h.id=a.slot_id AND h.escola_id=p_school
   WHERE coalesce(internal.shared_lesson_slot_hits_cutover(h.dia_semana::int,h.inicio,h.fim,p_cutover,p_through),true)
 ) THEN
   RAISE EXCEPTION 'SHARED_LESSON_CUTOVER_TOO_CLOSE' USING ERRCODE='PT409';
 END IF;
END $fn$;
REVOKE ALL ON FUNCTION internal.assert_shared_lesson_cutover_window(uuid,uuid,uuid,jsonb,timestamptz,timestamptz) FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION internal.capture_shared_lesson_separation_approval()
 RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $fn$
DECLARE v_revisions jsonb; v_role text;
BEGIN
 IF NEW.left_at IS NULL OR NEW.left_applied_at IS NOT NULL THEN
   DELETE FROM internal.shared_lesson_separation_approval a
   WHERE (a.group_id,a.turma_id)=(NEW.group_id,NEW.turma_id);
   RETURN NEW;
 END IF;
 -- Immediate execution still uses the authenticated publisher. The
 -- new queue grant is only for a future action, never old legacy rows.
 IF NEW.left_at<=clock_timestamp() THEN RETURN NEW; END IF;
 PERFORM internal.assert_shared_lesson_actor(NEW.school_id);
 IF NEW.left_by IS DISTINCT FROM auth.uid() THEN
   RAISE EXCEPTION 'SHARED_LESSON_FORBIDDEN' USING ERRCODE='42501';
 END IF;
 PERFORM internal.assert_shared_lesson_school_scope(NEW.school_id);
 IF NOT internal.shared_lesson_scheduler_ready() THEN
   RAISE EXCEPTION 'SHARED_LESSON_SCHEDULER_UNAVAILABLE' USING ERRCODE='PT409';
 END IF;
 -- Leave enough time for the minute tick plus a small commit margin.
 PERFORM internal.assert_shared_lesson_cutover_window(NEW.school_id,NEW.group_id,NEW.turma_id,
   NEW.separation_destinations,NEW.left_at,NEW.left_at+interval '70 seconds');
 v_role:=public.klasse_institutional_membership_authority(NEW.school_id)->>'membership_role';
 IF v_role IS NULL THEN RAISE EXCEPTION 'SHARED_LESSON_FORBIDDEN' USING ERRCODE='42501'; END IF;
 SELECT jsonb_object_agg(m.turma_id::text,
    klasse_private.pedagogical_timetable_snapshot(m.school_id,m.turma_id)->>'revision')
 INTO v_revisions FROM internal.shared_lesson_members m
 WHERE m.group_id=NEW.group_id AND m.school_id=NEW.school_id AND m.year_id=NEW.year_id
   AND m.left_applied_at IS NULL;
 IF v_revisions IS NULL OR NOT v_revisions ? NEW.turma_id::text THEN
   RAISE EXCEPTION 'SHARED_LESSON_GROUP_STALE' USING ERRCODE='PT409';
 END IF;
 INSERT INTO internal.shared_lesson_separation_approval(group_id,turma_id,effective_at,approved_by,approved_role,expected_revisions)
 VALUES(NEW.group_id,NEW.turma_id,NEW.left_at,NEW.left_by,v_role,v_revisions)
 ON CONFLICT(group_id,turma_id) DO UPDATE
 SET effective_at=excluded.effective_at,approved_by=excluded.approved_by,
   approved_role=excluded.approved_role,expected_revisions=excluded.expected_revisions,attempts=0,attempted_at=NULL;
 RETURN NEW;
END $fn$;
REVOKE ALL ON FUNCTION internal.capture_shared_lesson_separation_approval() FROM PUBLIC,anon,authenticated,service_role;
-- The writer already proves all members' actor scope and holds the school lock.
CREATE TRIGGER trg_capture_shared_lesson_separation_approval
 AFTER UPDATE OF left_at,left_by ON internal.shared_lesson_members
 FOR EACH ROW WHEN (OLD.left_at IS DISTINCT FROM NEW.left_at OR OLD.left_by IS DISTINCT FROM NEW.left_by)
 EXECUTE FUNCTION internal.capture_shared_lesson_separation_approval();

-- Resolve a recorded approval's current actor and polo scope without
-- pretending to be that actor. This helper is not available to web roles.
CREATE FUNCTION internal.shared_lesson_scheduled_turma_allowed(
 p_school uuid,p_year uuid,p_turma uuid,p_actor uuid,p_approved_role text
) RETURNS boolean LANGUAGE plpgsql STABLE SET search_path='' AS $fn$
DECLARE v_year int;
BEGIN
 SELECT y.ano INTO v_year
 FROM public.turmas t JOIN public.anos_letivos y
   ON y.id=t.ano_letivo_id AND y.id=t.session_id AND y.escola_id=t.escola_id AND y.ano=t.ano_letivo
 WHERE t.id=p_turma AND t.escola_id=p_school AND y.id=p_year
   AND y.ativo AND y.arquivado_em IS NULL AND t.status_validacao='ativo' AND t.status_fecho='ABERTO';
 IF NOT FOUND OR NOT EXISTS (
  SELECT 1 FROM public.escola_users eu
  JOIN public.escolas e ON e.id=eu.escola_id AND e.status='ativa' AND e.tenant_type='k12'
  JOIN public.profiles p ON p.user_id=eu.user_id AND p.deleted_at IS NULL AND p.role::text<>'guest'
  WHERE eu.escola_id=p_school AND eu.user_id=p_actor AND eu.tenant_type='k12' AND eu.papel=p_approved_role
    AND NOT EXISTS(SELECT 1 FROM klasse_presence_private.school_staff_suspensions s
                   WHERE s.school_id=p_school AND s.user_id=p_actor)
 ) THEN RETURN false; END IF;
 -- A scheduled approval cannot upgrade its original role. Current rollout
 -- direction permissions still have to permit the scheduled operation.
 IF p_approved_role='diretor_pedagogico' THEN
  IF NOT EXISTS(
   SELECT 1 FROM klasse_presence_private.institutional_staff_rollout r
   WHERE r.school_id=p_school AND r.enabled AND r.pedagogical_assignments_enabled
     AND r.pedagogical_assignment_changes_enabled AND r.pedagogical_timetables_enabled
     AND r.pedagogical_timetable_sync_enabled AND r.pedagogical_timetable_editor_enabled
  ) THEN RETURN false; END IF;
 ELSIF p_approved_role NOT IN ('admin','admin_escola','staff_admin','admin_financeiro','admin_secretaria','diretor') THEN
  RETURN false;
 END IF;
 IF NOT cc_security.is_enforced(p_school) OR p_approved_role IN ('admin','admin_escola','staff_admin','diretor')
 THEN RETURN true; END IF;
 RETURN EXISTS (
   SELECT 1 FROM public.escola_turma_polos tp
   JOIN public.escola_user_polos up ON up.escola_id=tp.escola_id AND up.polo_id=tp.polo_id
   JOIN public.escola_polos p ON p.escola_id=tp.escola_id AND p.id=tp.polo_id
   WHERE tp.escola_id=p_school AND tp.turma_id=p_turma AND tp.ano_letivo=v_year
     AND up.user_id=p_actor AND p.ativo IS TRUE
 );
END $fn$;
REVOKE ALL ON FUNCTION internal.shared_lesson_scheduled_turma_allowed(uuid,uuid,uuid,uuid,text)
 FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION internal.is_shared_lesson_scheduler_login()
 RETURNS boolean LANGUAGE sql STABLE SET search_path='' AS $fn$
 SELECT auth.uid() IS NULL
   AND current_setting('role',true)='none'
   AND session_user=(SELECT pg_get_userbyid(proowner) FROM pg_proc
        WHERE oid='internal.apply_due_shared_lesson_separations(uuid,uuid,uuid,boolean)'::regprocedure)
$fn$;
REVOKE ALL ON FUNCTION internal.is_shared_lesson_scheduler_login() FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION internal.start_shared_lesson_separation_context(p_group uuid,p_turma uuid)
 RETURNS void LANGUAGE plpgsql SET search_path='' AS $fn$
DECLARE a internal.shared_lesson_separation_approval%ROWTYPE;
 m record; v_count int:=0; v_snapshot jsonb; v_school uuid;
BEGIN
 IF NOT internal.is_shared_lesson_scheduler_login() THEN RAISE EXCEPTION 'SHARED_LESSON_FORBIDDEN' USING ERRCODE='42501'; END IF;
 SELECT ap.* INTO a
 FROM internal.shared_lesson_separation_approval ap
 JOIN internal.shared_lesson_members member USING(group_id,turma_id)
 WHERE (ap.group_id,ap.turma_id)=(p_group,p_turma)
 AND ap.effective_at=member.left_at AND ap.approved_by=member.left_by
 AND member.left_at<=clock_timestamp() AND member.left_applied_at IS NULL
 FOR UPDATE OF ap;
 IF NOT FOUND THEN RAISE EXCEPTION 'SHARED_LESSON_SCHEDULE_RECONFIRM' USING ERRCODE='PT409'; END IF;
 SELECT school_id INTO STRICT v_school FROM internal.shared_lesson_groups WHERE id=p_group;
 -- Canonical identity writers share identity:school. Existing scope rows
 -- also stay stable against direct membership/rollout/profile changes.
 PERFORM 1 FROM public.escola_users eu
 JOIN public.profiles p ON p.user_id=eu.user_id
 JOIN public.escolas e ON e.id=eu.escola_id
 WHERE eu.escola_id=v_school AND eu.user_id=a.approved_by
 FOR SHARE OF eu,p,e NOWAIT;
 IF NOT FOUND THEN RAISE EXCEPTION 'SHARED_LESSON_SCHEDULE_AUTHORITY_CHANGED' USING ERRCODE='42501'; END IF;
 PERFORM 1 FROM klasse_presence_private.institutional_staff_rollout r WHERE r.school_id=v_school FOR SHARE NOWAIT;
 PERFORM 1 FROM cc_security.enforced_schools r WHERE r.escola_id=v_school FOR SHARE NOWAIT;
 PERFORM 1 FROM public.escola_user_polos up
 JOIN public.escola_polos p ON p.escola_id=up.escola_id AND p.id=up.polo_id
 WHERE up.escola_id=v_school AND up.user_id=a.approved_by FOR SHARE OF up,p NOWAIT;
 PERFORM 1 FROM public.escola_turma_polos tp JOIN internal.shared_lesson_members scope_member ON (scope_member.school_id,scope_member.turma_id)=(tp.escola_id,tp.turma_id)
 WHERE tp.escola_id=v_school AND scope_member.group_id=p_group AND scope_member.left_applied_at IS NULL FOR SHARE OF tp NOWAIT;
 -- The enclosing apply-due has already locked this exact group and school.
 FOR m IN SELECT mem.* FROM internal.shared_lesson_members mem
   JOIN internal.shared_lesson_groups g ON g.id=mem.group_id
   WHERE mem.group_id=p_group AND mem.left_applied_at IS NULL AND g.valid_until IS NULL
   AND (mem.school_id,mem.year_id,mem.subject_id)=(g.school_id,g.year_id,g.subject_id)
 LOOP
   IF NOT internal.shared_lesson_scheduled_turma_allowed(m.school_id,m.year_id,m.turma_id,a.approved_by,a.approved_role)
   THEN RAISE EXCEPTION 'SHARED_LESSON_SCHEDULE_AUTHORITY_CHANGED' USING ERRCODE='42501'; END IF;
   v_snapshot:=klasse_private.pedagogical_timetable_snapshot(m.school_id,m.turma_id);
   IF v_snapshot->>'official_id' IS NULL OR v_snapshot->>'draft_id' IS NOT NULL
     OR v_snapshot->>'revision' IS DISTINCT FROM a.expected_revisions->>m.turma_id::text
   THEN RAISE EXCEPTION 'SHARED_LESSON_SCHEDULE_RECONFIRM' USING ERRCODE='PT409'; END IF;
   v_count:=v_count+1;
 END LOOP;
 IF v_count<2 OR v_count<>(SELECT count(*) FROM jsonb_object_keys(a.expected_revisions)) THEN
  RAISE EXCEPTION 'SHARED_LESSON_SCHEDULE_RECONFIRM' USING ERRCODE='PT409';
 END IF;
 PERFORM internal.assert_shared_lesson_cutover_window(v_school,p_group,p_turma,
   (SELECT separation_destinations FROM internal.shared_lesson_members WHERE (group_id,turma_id)=(p_group,p_turma)),
   a.effective_at,clock_timestamp()+interval '10 seconds');
 INSERT INTO internal.shared_lesson_separation_context(xid,group_id,leaving_turma) VALUES(txid_current(),p_group,p_turma);
END $fn$;
REVOKE ALL ON FUNCTION internal.start_shared_lesson_separation_context(uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION internal.shared_lesson_scheduled_member_scope(p_school uuid,p_year uuid,p_turma uuid)
 RETURNS boolean LANGUAGE sql SET search_path='' AS $fn$
 SELECT internal.is_shared_lesson_scheduler_login() AND EXISTS (
  SELECT 1 FROM internal.shared_lesson_separation_context c
  JOIN internal.shared_lesson_separation_approval a ON (a.group_id,a.turma_id)=(c.group_id,c.leaving_turma)
  JOIN internal.shared_lesson_members m ON m.group_id=c.group_id
  WHERE c.xid=txid_current() AND (m.school_id,m.year_id,m.turma_id)=(p_school,p_year,p_turma)
    AND m.left_applied_at IS NULL AND a.expected_revisions ? p_turma::text
    AND internal.shared_lesson_scheduled_turma_allowed(p_school,p_year,p_turma,a.approved_by,a.approved_role)
 )
$fn$;
REVOKE ALL ON FUNCTION internal.shared_lesson_scheduled_member_scope(uuid,uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION internal.shared_lesson_scheduled_publication_target(p_school uuid,p_turma uuid,p_target uuid)
 RETURNS boolean LANGUAGE sql SET search_path='' AS $fn$
 SELECT internal.is_shared_lesson_scheduler_login() AND EXISTS (
  SELECT 1 FROM internal.shared_lesson_separation_context c
  JOIN internal.shared_lesson_groups g ON g.id=c.group_id AND g.valid_until IS NULL
  WHERE c.xid=txid_current() AND (g.school_id,c.target_turma,c.target_version)=(p_school,p_turma,p_target)
    AND internal.shared_lesson_scheduled_member_scope(p_school,g.year_id,p_turma)
 )
$fn$;
REVOKE ALL ON FUNCTION internal.shared_lesson_scheduled_publication_target(uuid,uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;

-- A persisted peer outside this group may only be carried over untouched
-- from the exact authorized outgoing version. It cannot be written by the job.
CREATE FUNCTION internal.shared_lesson_scheduled_publication_peer(
 p_school uuid,p_turma uuid,p_target uuid,p_peer uuid,p_slot uuid,p_subject uuid,p_teacher uuid,p_room uuid
) RETURNS boolean LANGUAGE sql SET search_path='' AS $fn$
 SELECT internal.shared_lesson_scheduled_publication_target(p_school,p_turma,p_target)
 AND EXISTS (
  SELECT 1 FROM internal.shared_lesson_separation_context c
  JOIN internal.shared_lesson_groups g ON g.id=c.group_id AND g.school_id=p_school
  JOIN internal.shared_lesson_separation_approval a ON (a.group_id,a.turma_id)=(c.group_id,c.leaving_turma)
  WHERE c.xid=txid_current()
   AND internal.shared_lesson_scheduled_turma_allowed(p_school,g.year_id,p_peer,a.approved_by,a.approved_role)
   AND (
    (g.subject_id=p_subject AND g.professor_id=p_teacher AND g.room_id IS NOT DISTINCT FROM p_room
      AND internal.shared_lesson_scheduled_member_scope(p_school,g.year_id,p_peer)
      AND EXISTS(SELECT 1 FROM internal.shared_lesson_group_slots s
                 WHERE (s.group_id,s.turma_id,s.slot_id)=(g.id,p_turma,p_slot)))
    OR EXISTS (
      SELECT 1 FROM public.quadro_horarios h
      WHERE (h.escola_id,h.turma_id,h.versao_id,h.slot_id,h.disciplina_id,h.aula_conjunta_turma_id)
        =(p_school,p_turma,c.target_old_version,p_slot,p_subject,p_peer)
      AND h.professor_id IS NOT DISTINCT FROM p_teacher AND h.sala_id IS NOT DISTINCT FROM p_room
    )
   )
 )
$fn$;
REVOKE ALL ON FUNCTION internal.shared_lesson_scheduled_publication_peer(uuid,uuid,uuid,uuid,uuid,uuid,uuid,uuid)
 FROM PUBLIC,anon,authenticated,service_role;
CREATE FUNCTION internal.has_shared_lesson_separation_context()
 RETURNS boolean LANGUAGE sql SET search_path='' AS $fn$
 SELECT CASE WHEN internal.is_shared_lesson_scheduler_login() THEN EXISTS(
   SELECT 1 FROM internal.shared_lesson_separation_context WHERE xid=txid_current()
 ) ELSE false END
$fn$;
REVOKE ALL ON FUNCTION internal.has_shared_lesson_separation_context() FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION internal.note_shared_lesson_scheduled_attempt(p_group uuid,p_turma uuid)
 RETURNS integer LANGUAGE sql SET search_path='' AS $fn$
 WITH picked AS (
  SELECT group_id,turma_id FROM internal.shared_lesson_separation_approval
  WHERE (group_id,turma_id)=(p_group,p_turma) AND attempts<6 FOR UPDATE SKIP LOCKED
 )
 UPDATE internal.shared_lesson_separation_approval ap
 SET attempts=ap.attempts+1,attempted_at=clock_timestamp() FROM picked p
 WHERE (ap.group_id,ap.turma_id)=(p.group_id,p.turma_id)
 RETURNING ap.attempts
$fn$;
REVOKE ALL ON FUNCTION internal.note_shared_lesson_scheduled_attempt(uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION internal.shared_lesson_scheduled_snapshot(p_school uuid,p_year uuid,p_turma uuid,p_subject uuid,p_require_published boolean)
 RETURNS jsonb LANGUAGE plpgsql SET search_path='' AS $fn$
DECLARE v_board jsonb; v_matrix uuid; v_teacher uuid; v_count int;
BEGIN
 IF NOT internal.shared_lesson_scheduled_member_scope(p_school,p_year,p_turma) THEN
   RAISE EXCEPTION 'SHARED_LESSON_FORBIDDEN' USING ERRCODE='42501';
 END IF;
 v_board:=klasse_private.pedagogical_timetable_snapshot(p_school,p_turma);
 IF p_require_published AND (v_board->>'official_id' IS NULL OR v_board->>'draft_id' IS NOT NULL)
 THEN RAISE EXCEPTION 'SHARED_LESSON_NEEDS_PUBLISHED_BOARDS' USING ERRCODE='PT409'; END IF;
 SELECT count(*) INTO v_count
 FROM internal.shared_lesson_separation_context ctx
 JOIN internal.shared_lesson_groups g ON g.id=ctx.group_id AND g.school_id=p_school AND g.year_id=p_year AND g.subject_id=p_subject
 JOIN public.turmas t ON t.id=p_turma AND t.escola_id=g.school_id AND t.session_id=g.year_id AND t.ano_letivo_id=g.year_id
 JOIN public.turma_disciplinas td ON td.escola_id=t.escola_id AND td.turma_id=t.id
 JOIN public.curso_matriz cm ON cm.id=td.curso_matriz_id AND cm.escola_id=t.escola_id
    AND cm.ativo AND cm.curso_id=t.curso_id AND cm.classe_id=t.classe_id AND cm.disciplina_id=g.subject_id
 JOIN public.curso_curriculos cc ON cc.id=cm.curso_curriculo_id AND cc.escola_id=td.escola_id
    AND cc.ano_letivo_id=g.year_id AND cc.status='published'
 WHERE ctx.xid=txid_current() AND coalesce(td.entra_no_horario,cm.entra_no_horario,true);
 IF v_count<>1 THEN RAISE EXCEPTION 'SHARED_LESSON_OFFERING_OR_TEACHER_CHANGED' USING ERRCODE='PT409'; END IF;
 SELECT td.curso_matriz_id,td.professor_id INTO STRICT v_matrix,v_teacher
 FROM public.turmas t
 JOIN public.turma_disciplinas td ON td.escola_id=t.escola_id AND td.turma_id=t.id
 JOIN public.curso_matriz cm ON cm.id=td.curso_matriz_id AND cm.escola_id=t.escola_id
    AND cm.ativo AND cm.curso_id=t.curso_id AND cm.classe_id=t.classe_id AND cm.disciplina_id=p_subject
 JOIN public.curso_curriculos cc ON cc.id=cm.curso_curriculo_id AND cc.escola_id=td.escola_id
    AND cc.ano_letivo_id=p_year AND cc.status='published'
 WHERE t.id=p_turma AND t.escola_id=p_school AND coalesce(td.entra_no_horario,cm.entra_no_horario,true);
 RETURN jsonb_build_object('revision',v_board->>'revision','official_id',v_board->>'official_id',
   'draft_id',v_board->>'draft_id','matrix_id',v_matrix,'professor_id',v_teacher);
END $fn$;
REVOKE ALL ON FUNCTION internal.shared_lesson_scheduled_snapshot(uuid,uuid,uuid,uuid,boolean)
 FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION internal.shared_lesson_scheduled_publish(
 p_school uuid,p_turma uuid,p_year uuid,p_revision text,p_items jsonb,p_old_official uuid
) RETURNS jsonb LANGUAGE plpgsql SET search_path='' AS $fn$
DECLARE c record; v_board jsonb; v_outgoing text; v_target uuid; v_result jsonb;
BEGIN
 SELECT ctx.*, a.approved_by, a.effective_at INTO STRICT c
 FROM internal.shared_lesson_separation_context ctx
 JOIN internal.shared_lesson_separation_approval a ON (a.group_id,a.turma_id)=(ctx.group_id,ctx.leaving_turma)
 WHERE ctx.xid=txid_current();
 IF c.target_version IS NOT NULL OR NOT internal.shared_lesson_scheduled_member_scope(p_school,p_year,p_turma)
 THEN RAISE EXCEPTION 'SHARED_LESSON_FORBIDDEN' USING ERRCODE='42501'; END IF;
 v_board:=klasse_private.pedagogical_timetable_snapshot(p_school,p_turma);
 IF v_board->>'draft_id' IS NOT NULL OR v_board->>'revision' IS DISTINCT FROM p_revision
 OR (v_board->>'official_id' IS NOT NULL AND (v_board->>'official_id')::uuid IS DISTINCT FROM p_old_official)
 THEN RAISE EXCEPTION 'SHARED_LESSON_GROUP_STALE' USING ERRCODE='PT409'; END IF;
 SELECT h.status INTO v_outgoing FROM public.horario_versoes h
 WHERE (h.escola_id,h.turma_id,h.id)=(p_school,p_turma,p_old_official) FOR UPDATE;
 IF v_outgoing IS NULL OR v_outgoing NOT IN ('publicada','arquivada')
 THEN RAISE EXCEPTION 'SHARED_LESSON_GROUP_STALE' USING ERRCODE='PT409'; END IF;
 -- Same validator used by the authenticated CAS path. The #779 apply-due
 -- planner is the only producer; it supplies the complete board from exact
 -- outgoing rows plus the previously approved separation itinerary.
 PERFORM klasse_private.assert_pedagogical_timetable_items(p_school,p_turma,p_items);
 INSERT INTO public.horario_versoes(escola_id,turma_id,status) VALUES(p_school,p_turma,'draft')
 RETURNING id INTO v_target;
 UPDATE internal.shared_lesson_separation_context
 SET target_turma=p_turma,target_version=v_target,target_old_version=p_old_official WHERE xid=txid_current();
 v_result:=public.upsert_quadro_horarios_versao_atomic(p_school,p_turma,v_target,p_items,true);
 v_board:=klasse_private.pedagogical_timetable_snapshot(p_school,p_turma);
 IF (v_result->>'published_id')::uuid IS DISTINCT FROM v_target
 OR (v_board->>'official_id')::uuid IS DISTINCT FROM v_target
 OR (v_result->>'inserted')::integer IS DISTINCT FROM jsonb_array_length(p_items)
 THEN RAISE EXCEPTION 'SHARED_LESSON_UNCONFIRMED_PUBLISH' USING ERRCODE='PT409'; END IF;
 UPDATE public.horario_eventos SET payload=coalesce(payload,'{}'::jsonb)||jsonb_build_object(
   'executor','shared_lesson_scheduler','authorized_by',c.approved_by,'group_id',c.group_id,
   'effective_from',c.effective_at)
 WHERE (escola_id,turma_id,versao_id)=(p_school,p_turma,v_target) AND tipo IN ('DRAFT_SAVE','PUBLISH');
 UPDATE internal.shared_lesson_separation_context
 SET target_turma=NULL,target_version=NULL,target_old_version=NULL WHERE xid=txid_current();
 RETURN v_result||v_board;
END $fn$;
REVOKE ALL ON FUNCTION internal.shared_lesson_scheduled_publish(uuid,uuid,uuid,text,jsonb,uuid)
 FROM PUBLIC,anon,authenticated,service_role;

-- The request may be explicitly cancelled by a current authorised operator.
-- Cancellation and apply-due serialize on the same school/member locks.
CREATE FUNCTION public.pedagogical_shared_lesson_cancel_separation_v1(
 p_school uuid,p_year uuid,p_group uuid,p_turma uuid
) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $fn$
DECLARE v_member uuid;
BEGIN
 PERFORM internal.assert_shared_lesson_actor(p_school);
 PERFORM internal.assert_shared_lesson_school_scope(p_school);
 IF NOT pg_try_advisory_xact_lock(hashtextextended('klasse:teacher-assign:'||p_school::text,0))
 THEN RAISE EXCEPTION 'SHARED_LESSON_RETRY' USING ERRCODE='40001'; END IF;
 PERFORM public.horario_guard_row_lock(p_school);
 PERFORM 1 FROM internal.shared_lesson_groups WHERE (id,school_id,year_id)=(p_group,p_school,p_year)
   AND valid_until IS NULL FOR UPDATE;
 IF NOT FOUND THEN RETURN false; END IF;
 FOR v_member IN SELECT turma_id FROM internal.shared_lesson_members
   WHERE group_id=p_group AND left_applied_at IS NULL ORDER BY turma_id FOR UPDATE
 LOOP
   PERFORM internal.assert_shared_lesson_turma_scope(p_school,p_year,v_member);
   IF NOT EXISTS (SELECT 1 FROM public.turmas t WHERE t.escola_id=p_school AND t.id=v_member
                  AND t.ano_letivo_id=p_year AND cc_security.allowed_turma(t.escola_id,t.id,t.ano_letivo))
   THEN RAISE EXCEPTION 'SHARED_LESSON_FORBIDDEN' USING ERRCODE='42501'; END IF;
 END LOOP;
 UPDATE internal.shared_lesson_members SET left_at=NULL,left_by=NULL,separation_destinations=NULL,
   separation_error=NULL,separation_attempted_at=NULL,separation_new_anchor_turma_id=NULL
 WHERE (group_id,turma_id,school_id,year_id)=(p_group,p_turma,p_school,p_year)
   AND left_at IS NOT NULL AND left_applied_at IS NULL;
 RETURN FOUND;
END $fn$;
REVOKE ALL ON FUNCTION public.pedagogical_shared_lesson_cancel_separation_v1(uuid,uuid,uuid,uuid)
 FROM PUBLIC,anon,service_role;
GRANT EXECUTE ON FUNCTION public.pedagogical_shared_lesson_cancel_separation_v1(uuid,uuid,uuid,uuid) TO authenticated;
DO $patch$
DECLARE f regprocedure; def text; acl aclitem[]; old text;
BEGIN
  f := 'public.upsert_quadro_horarios_versao_atomic(uuid,uuid,uuid,jsonb,boolean)'::regprocedure;
  IF (SELECT md5(prosrc) FROM pg_proc WHERE oid=f) IS DISTINCT FROM '84248326f9e105d25d0f17cb0f960c57'
  THEN RAISE EXCEPTION 'SHARED_LESSON_SCHEDULER_PREDECESSOR_DRIFT: %',f; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_proc p WHERE p.oid=f
     AND pg_get_userbyid(p.proowner)=current_user AND p.prosecdef=true
     AND cardinality(p.proconfig)=1
     AND EXISTS(SELECT 1 FROM unnest(p.proconfig) setting WHERE setting IN ('search_path=""','search_path=')))
  THEN RAISE EXCEPTION 'SHARED_LESSON_SCHEDULER_OWNER_OR_CONFIG_DRIFT: %',f; END IF;
  SELECT pg_get_functiondef(oid), proacl INTO def, acl FROM pg_proc WHERE oid=f;
  old := $old$  IF current_setting('role',true) IS DISTINCT FROM 'service_role' AND klasse_private.pedagogical_domain_restricted(p_escola_id) THEN
    v_manual:=klasse_private.pedagogical_manual_timetable_context$old$;
  IF length(def)-length(replace(def,old,''))<>length(old)*1
  THEN RAISE EXCEPTION 'SHARED_LESSON_SCHEDULER_ANCHOR_DRIFT: %',f; END IF;
  def := replace(def,old,$new$  IF internal.shared_lesson_scheduled_publication_target(p_escola_id,p_turma_id,p_versao_id) THEN
    v_manual:=true;
  ELSIF current_setting('role',true) IS DISTINCT FROM 'service_role' AND klasse_private.pedagogical_domain_restricted(p_escola_id) THEN
    v_manual:=klasse_private.pedagogical_manual_timetable_context$new$);
  old := $old$        AND cc_security.allowed_turma(ot.escola_id,ot.id,ot.ano_letivo)
        AND (NOT klasse_private.pedagogical_domain_restricted(p_escola_id) OR klasse_private.pedagogical_assignment_allowed(p_escola_id,ot.id,ot.ano_letivo_id))$old$;
  IF length(def)-length(replace(def,old,''))<>length(old)*1
  THEN RAISE EXCEPTION 'SHARED_LESSON_SCHEDULER_ANCHOR_DRIFT: %',f; END IF;
  def := replace(def,old,$new$        AND ((cc_security.allowed_turma(ot.escola_id,ot.id,ot.ano_letivo)
          AND (NOT klasse_private.pedagogical_domain_restricted(p_escola_id) OR klasse_private.pedagogical_assignment_allowed(p_escola_id,ot.id,ot.ano_letivo_id)))
         OR internal.shared_lesson_scheduled_publication_peer(p_escola_id,p_turma_id,p_versao_id,ot.id,
              (i->>'slot_id')::uuid,(i->>'disciplina_id')::uuid,(i->>'professor_id')::uuid,nullif(i->>'sala_id','')::uuid))$new$);
  EXECUTE def;
  IF (SELECT proacl FROM pg_proc WHERE oid=f) IS DISTINCT FROM acl
  THEN RAISE EXCEPTION 'SHARED_LESSON_SCHEDULER_ACL_DRIFT: %',f; END IF;
  f := 'public.publish_horario_versao(uuid,uuid,uuid)'::regprocedure;
  IF (SELECT md5(prosrc) FROM pg_proc WHERE oid=f) IS DISTINCT FROM '4b281fb5cb0c662d64af1081df831ede'
  THEN RAISE EXCEPTION 'SHARED_LESSON_SCHEDULER_PREDECESSOR_DRIFT: %',f; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_proc p WHERE p.oid=f
     AND pg_get_userbyid(p.proowner)=current_user AND p.prosecdef=true
     AND cardinality(p.proconfig)=1
     AND EXISTS(SELECT 1 FROM unnest(p.proconfig) setting WHERE setting IN ('search_path=""','search_path=')))
  THEN RAISE EXCEPTION 'SHARED_LESSON_SCHEDULER_OWNER_OR_CONFIG_DRIFT: %',f; END IF;
  SELECT pg_get_functiondef(oid), proacl INTO def, acl FROM pg_proc WHERE oid=f;
  old := $old$  IF current_setting('role',true) IS DISTINCT FROM 'service_role' AND klasse_private.pedagogical_domain_restricted(p_escola_id) THEN
    IF NOT klasse_private.pedagogical_manual_timetable_context$old$;
  IF length(def)-length(replace(def,old,''))<>length(old)*1
  THEN RAISE EXCEPTION 'SHARED_LESSON_SCHEDULER_ANCHOR_DRIFT: %',f; END IF;
  def := replace(def,old,$new$  IF internal.shared_lesson_scheduled_publication_target(p_escola_id,p_turma_id,p_versao_id) THEN
    NULL;
  ELSIF current_setting('role',true) IS DISTINCT FROM 'service_role' AND klasse_private.pedagogical_domain_restricted(p_escola_id) THEN
    IF NOT klasse_private.pedagogical_manual_timetable_context$new$);
  EXECUTE def;
  IF (SELECT proacl FROM pg_proc WHERE oid=f) IS DISTINCT FROM acl
  THEN RAISE EXCEPTION 'SHARED_LESSON_SCHEDULER_ACL_DRIFT: %',f; END IF;
  f := 'internal.guard_teacher_timetable_publication()'::regprocedure;
  IF (SELECT md5(prosrc) FROM pg_proc WHERE oid=f) IS DISTINCT FROM '12bfc20dee4688c91668e44b6836ada3'
  THEN RAISE EXCEPTION 'SHARED_LESSON_SCHEDULER_PREDECESSOR_DRIFT: %',f; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_proc p WHERE p.oid=f
     AND pg_get_userbyid(p.proowner)=current_user AND p.prosecdef=true
     AND cardinality(p.proconfig)=1
     AND EXISTS(SELECT 1 FROM unnest(p.proconfig) setting WHERE setting IN ('search_path=""','search_path=')))
  THEN RAISE EXCEPTION 'SHARED_LESSON_SCHEDULER_OWNER_OR_CONFIG_DRIFT: %',f; END IF;
  SELECT pg_get_functiondef(oid), proacl INTO def, acl FROM pg_proc WHERE oid=f;
  old := $old$  IF current_setting('role',true) IS DISTINCT FROM 'service_role' AND klasse_private.pedagogical_domain_restricted(NEW.escola_id) THEN
    IF NOT klasse_private.pedagogical_manual_timetable_context$old$;
  IF length(def)-length(replace(def,old,''))<>length(old)*1
  THEN RAISE EXCEPTION 'SHARED_LESSON_SCHEDULER_ANCHOR_DRIFT: %',f; END IF;
  def := replace(def,old,$new$  IF internal.shared_lesson_scheduled_publication_target(NEW.escola_id,NEW.turma_id,NEW.id) THEN
    NULL;
  ELSIF current_setting('role',true) IS DISTINCT FROM 'service_role' AND klasse_private.pedagogical_domain_restricted(NEW.escola_id) THEN
    IF NOT klasse_private.pedagogical_manual_timetable_context$new$);
  EXECUTE def;
  IF (SELECT proacl FROM pg_proc WHERE oid=f) IS DISTINCT FROM acl
  THEN RAISE EXCEPTION 'SHARED_LESSON_SCHEDULER_ACL_DRIFT: %',f; END IF;
  f := 'public.trg_horario_publication_guard()'::regprocedure;
  IF (SELECT md5(prosrc) FROM pg_proc WHERE oid=f) IS DISTINCT FROM '4dc00fa5c1945b85b73288f0bed53ff7'
  THEN RAISE EXCEPTION 'SHARED_LESSON_SCHEDULER_PREDECESSOR_DRIFT: %',f; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_proc p WHERE p.oid=f
     AND pg_get_userbyid(p.proowner)=current_user AND p.prosecdef=true
     AND cardinality(p.proconfig)=1
     AND EXISTS(SELECT 1 FROM unnest(p.proconfig) setting WHERE setting IN ('search_path=""','search_path=')))
  THEN RAISE EXCEPTION 'SHARED_LESSON_SCHEDULER_OWNER_OR_CONFIG_DRIFT: %',f; END IF;
  SELECT pg_get_functiondef(oid), proacl INTO def, acl FROM pg_proc WHERE oid=f;
  old := $old$        AND cc_security.allowed_turma(ot.escola_id,ot.id,ot.ano_letivo)$old$;
  IF length(def)-length(replace(def,old,''))<>length(old)*1
  THEN RAISE EXCEPTION 'SHARED_LESSON_SCHEDULER_ANCHOR_DRIFT: %',f; END IF;
  def := replace(def,old,$new$        AND (cc_security.allowed_turma(ot.escola_id,ot.id,ot.ano_letivo)
          OR internal.shared_lesson_scheduled_publication_peer(NEW.escola_id,NEW.turma_id,NEW.id,ot.id,
              q.slot_id,q.disciplina_id,q.professor_id,q.sala_id))$new$);
  EXECUTE def;
  IF (SELECT proacl FROM pg_proc WHERE oid=f) IS DISTINCT FROM acl
  THEN RAISE EXCEPTION 'SHARED_LESSON_SCHEDULER_ACL_DRIFT: %',f; END IF;
  f := 'internal.apply_due_shared_lesson_separations(uuid,uuid,uuid,boolean)'::regprocedure;
  IF (SELECT md5(prosrc) FROM pg_proc WHERE oid=f) IS DISTINCT FROM '603a3a992c0397f7be7c10a78dc2cb62'
  THEN RAISE EXCEPTION 'SHARED_LESSON_SCHEDULER_PREDECESSOR_DRIFT: %',f; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_proc p WHERE p.oid=f
     AND pg_get_userbyid(p.proowner)=current_user AND p.prosecdef=true
     AND cardinality(p.proconfig)=1
     AND EXISTS(SELECT 1 FROM unnest(p.proconfig) setting WHERE setting IN ('search_path=""','search_path=')))
  THEN RAISE EXCEPTION 'SHARED_LESSON_SCHEDULER_OWNER_OR_CONFIG_DRIFT: %',f; END IF;
  SELECT pg_get_functiondef(oid), proacl INTO def, acl FROM pg_proc WHERE oid=f;
  old := $old$ v_results jsonb:='{}'::jsonb$old$;
  IF length(def)-length(replace(def,old,''))<>length(old)*1
  THEN RAISE EXCEPTION 'SHARED_LESSON_SCHEDULER_ANCHOR_DRIFT: %',f; END IF;
  def := replace(def,old,$new$ v_system boolean:=internal.is_shared_lesson_scheduler_login(); v_attempts int;
 v_results jsonb:='{}'::jsonb$new$);
  old := $old$   SELECT mem.group_id,mem.turma_id,grp.school_id$old$;
  IF length(def)-length(replace(def,old,''))<>length(old)*1
  THEN RAISE EXCEPTION 'SHARED_LESSON_SCHEDULER_ANCHOR_DRIFT: %',f; END IF;
  def := replace(def,old,$new$   SELECT q.group_id,q.turma_id,q.school_id FROM (
   SELECT mem.group_id,mem.turma_id,grp.school_id,mem.left_at,ap.attempted_at,
     row_number() OVER (PARTITION BY grp.school_id ORDER BY ap.attempted_at NULLS FIRST,mem.left_at,mem.group_id,mem.turma_id) AS priority$new$);
  old := $old$   JOIN internal.shared_lesson_groups grp ON grp.id=mem.group_id$old$;
  IF length(def)-length(replace(def,old,''))<>length(old)*1
  THEN RAISE EXCEPTION 'SHARED_LESSON_SCHEDULER_ANCHOR_DRIFT: %',f; END IF;
  def := replace(def,old,$new$   JOIN internal.shared_lesson_groups grp ON grp.id=mem.group_id
   LEFT JOIN internal.shared_lesson_separation_approval ap USING(group_id,turma_id)$new$);
  old := $old$   ORDER BY mem.left_at,mem.group_id,mem.turma_id$old$;
  IF length(def)-length(replace(def,old,''))<>length(old)*1
  THEN RAISE EXCEPTION 'SHARED_LESSON_SCHEDULER_ANCHOR_DRIFT: %',f; END IF;
  def := replace(def,old,$new$     AND v_system=(ap.group_id IS NOT NULL)
     AND (NOT v_system OR (
       ap.attempts<6 AND coalesce(ap.attempted_at,'-infinity'::timestamptz)<=clock_timestamp()-interval '5 minutes'
       AND coalesce(mem.separation_error,'') NOT IN ('SHARED_LESSON_SCHEDULE_AUTHORITY_CHANGED','SHARED_LESSON_SCHEDULE_RECONFIRM','SHARED_LESSON_CUTOVER_TOO_CLOSE')))
   ) q
   ORDER BY (CASE WHEN v_system THEN q.priority ELSE 0 END),
     q.attempted_at NULLS FIRST,q.left_at,q.group_id,q.turma_id
   LIMIT (CASE WHEN v_system THEN 4 ELSE NULL END)$new$);
  old := $old$   IF NOT pg_try_advisory_xact_lock(hashtextextended('klasse:teacher-assign:'||due.school_id::text,0))$old$;
  IF length(def)-length(replace(def,old,''))<>length(old)*1
  THEN RAISE EXCEPTION 'SHARED_LESSON_SCHEDULER_ANCHOR_DRIFT: %',f; END IF;
  def := replace(def,old,$new$   -- Match the canonical staff-lifecycle lock, but never wait for identity
   -- or schedule contention under this global worker's transaction.
   IF (v_system AND NOT pg_try_advisory_xact_lock(hashtextextended('identity:'||due.school_id::text,0)))
      OR NOT pg_try_advisory_xact_lock(hashtextextended('klasse:teacher-assign:'||due.school_id::text,0))$new$);
  old := $old$     IF p_raise THEN RAISE EXCEPTION 'SHARED_LESSON_RETRY' USING ERRCODE='40001'; END IF;
     CONTINUE;$old$;
  IF length(def)-length(replace(def,old,''))<>length(old)*1
  THEN RAISE EXCEPTION 'SHARED_LESSON_SCHEDULER_ANCHOR_DRIFT: %',f; END IF;
  def := replace(def,old,$new$     IF p_raise THEN RAISE EXCEPTION 'SHARED_LESSON_RETRY' USING ERRCODE='40001'; END IF;
     IF v_system THEN PERFORM internal.note_shared_lesson_scheduled_attempt(due.group_id,due.turma_id); END IF;
     CONTINUE;$new$);
  old := $old$   SELECT count(*) INTO v_remaining$old$;
  IF length(def)-length(replace(def,old,''))<>length(old)*1
  THEN RAISE EXCEPTION 'SHARED_LESSON_SCHEDULER_ANCHOR_DRIFT: %',f; END IF;
  def := replace(def,old,$new$   IF v_system THEN PERFORM internal.start_shared_lesson_separation_context(g.id,due.turma_id); END IF;
   SELECT count(*) INTO v_remaining$new$);
  old := $old$   UPDATE internal.shared_lesson_members
      SET separation_error=SQLERRM$old$;
  IF length(def)-length(replace(def,old,''))<>length(old)*1
  THEN RAISE EXCEPTION 'SHARED_LESSON_SCHEDULER_ANCHOR_DRIFT: %',f; END IF;
  def := replace(def,old,$new$   IF v_system THEN v_attempts:=internal.note_shared_lesson_scheduled_attempt(due.group_id,due.turma_id); END IF;
   UPDATE internal.shared_lesson_members
      SET separation_error=CASE
            WHEN NOT v_system THEN SQLERRM
            WHEN SQLERRM='SHARED_LESSON_CUTOVER_TOO_CLOSE' THEN SQLERRM
            WHEN SQLSTATE='42501' THEN 'SHARED_LESSON_SCHEDULE_AUTHORITY_CHANGED'
            WHEN coalesce(v_attempts,6)<6 AND (SQLSTATE IN ('40001','55P03') OR SQLERRM IN ('HORARIO_RETRY','SHARED_LESSON_RETRY'))
              THEN 'SHARED_LESSON_SCHEDULE_RETRY'
            ELSE 'SHARED_LESSON_SCHEDULE_RECONFIRM' END$new$);
  old := $old$   UPDATE internal.shared_lesson_members
      SET left_applied_at=clock_timestamp(),separated_version_id=$old$;
  IF length(def)-length(replace(def,old,''))<>length(old)*1
  THEN RAISE EXCEPTION 'SHARED_LESSON_SCHEDULER_ANCHOR_DRIFT: %',f; END IF;
  def := replace(def,old,$new$   -- A slow publish can also cross the boundary. Recheck within the
   -- publish subtransaction, before marking applied; a refusal rolls back
   -- all board/anchor writes, not just the membership readback.
   IF v_system THEN
     PERFORM internal.assert_shared_lesson_cutover_window(g.school_id,g.id,due.turma_id,
       (SELECT separation_destinations FROM internal.shared_lesson_members
        WHERE (group_id,turma_id)=(g.id,due.turma_id)),
       (SELECT left_at FROM internal.shared_lesson_members
        WHERE (group_id,turma_id)=(g.id,due.turma_id)),
       clock_timestamp()+interval '10 seconds');
   END IF;
   UPDATE internal.shared_lesson_members
      SET left_applied_at=clock_timestamp(),separated_version_id=$new$);
  old := $old$      WHERE id=g.id RETURNING * INTO g;$old$;
  IF length(def)-length(replace(def,old,''))<>length(old)*1
  THEN RAISE EXCEPTION 'SHARED_LESSON_SCHEDULER_ANCHOR_DRIFT: %',f; END IF;
  def := replace(def,old,$new$      WHERE id=g.id RETURNING * INTO g;
     UPDATE internal.shared_lesson_members SET left_at=g.valid_until,
         left_applied_at=clock_timestamp(),left_by=g.closed_by,separation_destinations='[]'::jsonb
      WHERE group_id=g.id AND left_applied_at IS NULL;$new$);
  old := $old$   v_applied:=v_applied+1;$old$;
  IF length(def)-length(replace(def,old,''))<>length(old)*1
  THEN RAISE EXCEPTION 'SHARED_LESSON_SCHEDULER_ANCHOR_DRIFT: %',f; END IF;
  def := replace(def,old,$new$   IF v_system THEN
     DELETE FROM internal.shared_lesson_separation_context WHERE xid=txid_current();
     DELETE FROM internal.shared_lesson_separation_approval WHERE (group_id,turma_id)=(g.id,due.turma_id);
   END IF;
   v_applied:=v_applied+1;$new$);
  EXECUTE def;
  IF (SELECT proacl FROM pg_proc WHERE oid=f) IS DISTINCT FROM acl
  THEN RAISE EXCEPTION 'SHARED_LESSON_SCHEDULER_ACL_DRIFT: %',f; END IF;
  f := 'internal.shared_lesson_publish(uuid,uuid,uuid,text,jsonb,uuid)'::regprocedure;
  IF (SELECT md5(prosrc) FROM pg_proc WHERE oid=f) IS DISTINCT FROM '3ae79d47dea6b252f2c436f097f08708'
  THEN RAISE EXCEPTION 'SHARED_LESSON_SCHEDULER_PREDECESSOR_DRIFT: %',f; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_proc p WHERE p.oid=f
     AND pg_get_userbyid(p.proowner)=current_user AND p.prosecdef=false
     AND cardinality(p.proconfig)=1
     AND EXISTS(SELECT 1 FROM unnest(p.proconfig) setting WHERE setting IN ('search_path=""','search_path=')))
  THEN RAISE EXCEPTION 'SHARED_LESSON_SCHEDULER_OWNER_OR_CONFIG_DRIFT: %',f; END IF;
  SELECT pg_get_functiondef(oid), proacl INTO def, acl FROM pg_proc WHERE oid=f;
  old := $old$ v_result:=public.upsert_quadro_horarios_versao_atomic$old$;
  IF length(def)-length(replace(def,old,''))<>length(old)*1
  THEN RAISE EXCEPTION 'SHARED_LESSON_SCHEDULER_ANCHOR_DRIFT: %',f; END IF;
  def := replace(def,old,$new$ IF internal.has_shared_lesson_separation_context() THEN
   RETURN internal.shared_lesson_scheduled_publish(p_school,p_turma,p_year,p_revision,p_items,p_old_official);
 END IF;
 v_result:=public.upsert_quadro_horarios_versao_atomic$new$);
  EXECUTE def;
  IF (SELECT proacl FROM pg_proc WHERE oid=f) IS DISTINCT FROM acl
  THEN RAISE EXCEPTION 'SHARED_LESSON_SCHEDULER_ACL_DRIFT: %',f; END IF;
  f := 'internal.shared_lesson_snapshot(uuid,uuid,uuid,uuid,boolean)'::regprocedure;
  IF (SELECT md5(prosrc) FROM pg_proc WHERE oid=f) IS DISTINCT FROM 'c8775b4ba18a6bf9fd67a6ef4f3a338c'
  THEN RAISE EXCEPTION 'SHARED_LESSON_SCHEDULER_PREDECESSOR_DRIFT: %',f; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_proc p WHERE p.oid=f
     AND pg_get_userbyid(p.proowner)=current_user AND p.prosecdef=false
     AND cardinality(p.proconfig)=1
     AND EXISTS(SELECT 1 FROM unnest(p.proconfig) setting WHERE setting IN ('search_path=""','search_path=')))
  THEN RAISE EXCEPTION 'SHARED_LESSON_SCHEDULER_OWNER_OR_CONFIG_DRIFT: %',f; END IF;
  SELECT pg_get_functiondef(oid), proacl INTO def, acl FROM pg_proc WHERE oid=f;
  old := $old$ v_board:=public.pedagogical_timetable_editor_v1$old$;
  IF length(def)-length(replace(def,old,''))<>length(old)*1
  THEN RAISE EXCEPTION 'SHARED_LESSON_SCHEDULER_ANCHOR_DRIFT: %',f; END IF;
  def := replace(def,old,$new$ IF internal.has_shared_lesson_separation_context() THEN
   RETURN internal.shared_lesson_scheduled_snapshot(p_school,p_year,p_turma,p_subject,p_require_published);
 END IF;
 v_board:=public.pedagogical_timetable_editor_v1$new$);
  EXECUTE def;
  IF (SELECT proacl FROM pg_proc WHERE oid=f) IS DISTINCT FROM acl
  THEN RAISE EXCEPTION 'SHARED_LESSON_SCHEDULER_ACL_DRIFT: %',f; END IF;
  f := 'internal.shared_lesson_members_json(uuid,uuid[],jsonb)'::regprocedure;
  IF (SELECT md5(prosrc) FROM pg_proc WHERE oid=f) IS DISTINCT FROM 'd4c9d14bb603f6087d341cb866a6875e'
  THEN RAISE EXCEPTION 'SHARED_LESSON_SCHEDULER_PREDECESSOR_DRIFT: %',f; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_proc p WHERE p.oid=f
     AND pg_get_userbyid(p.proowner)=current_user AND p.prosecdef=false
     AND cardinality(p.proconfig)=1
     AND EXISTS(SELECT 1 FROM unnest(p.proconfig) setting WHERE setting IN ('search_path=""','search_path=')))
  THEN RAISE EXCEPTION 'SHARED_LESSON_SCHEDULER_OWNER_OR_CONFIG_DRIFT: %',f; END IF;
  SELECT pg_get_functiondef(oid), proacl INTO def, acl FROM pg_proc WHERE oid=f;
  old := $old$'separation_error',m.separation_error,$old$;
  IF length(def)-length(replace(def,old,''))<>length(old)*1
  THEN RAISE EXCEPTION 'SHARED_LESSON_SCHEDULER_ANCHOR_DRIFT: %',f; END IF;
  def := replace(def,old,$new$'separation_error',CASE
     WHEN m.left_at IS NOT NULL AND m.left_applied_at IS NULL
      AND EXISTS(SELECT 1 FROM internal.shared_lesson_separation_approval a
        WHERE (a.group_id,a.turma_id)=(m.group_id,m.turma_id))
      AND NOT internal.shared_lesson_scheduler_ready()
      THEN coalesce(m.separation_error,'SHARED_LESSON_SCHEDULER_UNAVAILABLE')
      WHEN m.left_at IS NOT NULL AND m.left_applied_at IS NULL
      AND EXISTS(SELECT 1 FROM internal.shared_lesson_separation_approval a
        WHERE (a.group_id,a.turma_id)=(m.group_id,m.turma_id) AND attempts>=6)
      THEN coalesce(NULLIF(m.separation_error,'SHARED_LESSON_SCHEDULE_RETRY'),'SHARED_LESSON_SCHEDULE_RECONFIRM')
      ELSE m.separation_error END,$new$);
  EXECUTE def;
  IF (SELECT proacl FROM pg_proc WHERE oid=f) IS DISTINCT FROM acl
  THEN RAISE EXCEPTION 'SHARED_LESSON_SCHEDULER_ACL_DRIFT: %',f; END IF;
END $patch$;
NOTIFY pgrst,'reload schema';
COMMIT;
