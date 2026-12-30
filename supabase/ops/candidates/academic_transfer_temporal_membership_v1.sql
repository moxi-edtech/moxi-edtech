-- Candidate, phase 1: immutable class-affiliation observations and confirmed
-- movements. NOT a relaxation of the academic/financial transfer guards.
-- No backfill, no school activation, no public readers or RLS changes.
BEGIN;
SET LOCAL lock_timeout='3s';
DO $preflight$
DECLARE x record;
BEGIN
 FOR x IN SELECT * FROM (VALUES
 ('public.klasse_class_organization_apply_v1(uuid,uuid,uuid,uuid,uuid,text,text,text,boolean)','5010bd2faeff21b00d339d8124c33ec8'),
 ('klasse_private.class_organization_assert_scope(uuid,uuid,uuid,uuid,uuid)','308d0ab6d46f3cdc46fa11daafb46b7d'),
 ('klasse_private.class_organization_assert_execution(uuid,uuid,uuid,text)','33227d61f2d920f4c5a5aabb916517a7'),
 ('klasse_private.class_organization_allowed(uuid)','fe318af8d99febbb9d9f7d5a2bb8d5fb'),
 ('internal.matricula_curricular_move_guard_v1()','f8472bfd42c38ad9ac6efe9e68154174'),
 ('public.guard_turma_transfer_academic_evidence_v1()','a3a7b2ba4c7919d0bff96a1e8b5b00ab'),
 ('public.guard_turma_transfer_secondary_evidence_v1()','44f331da8f06f7ea5bc744c508c5db56'),
 ('internal.sync_matricula_financeiro_turma_v1()','6506c023c42924f63db441ef2e1de7e0'),
 ('public.klasse_guard_matricula_turma_context_v1()','581623a51dccbe67aca846e9bd966f79')
 ) v(signature,fingerprint) LOOP
   IF md5(pg_get_functiondef(to_regprocedure(x.signature))) IS DISTINCT FROM x.fingerprint
   THEN RAISE EXCEPTION 'TEMPORAL_MEMBERSHIP_BASELINE_CHANGED: %',x.signature; END IF;
 END LOOP;
 IF EXISTS (SELECT 1 FROM unnest(ARRAY['anon','authenticated','service_role']) AS r(role_name)
   WHERE has_table_privilege(r.role_name,'klasse_private.class_organization_nonce_v1','SELECT,INSERT,UPDATE,DELETE,TRUNCATE'))
 THEN RAISE EXCEPTION 'TEMPORAL_MEMBERSHIP_NONCE_EXPOSED'; END IF;
 IF (SELECT proacl::text FROM pg_proc
     WHERE oid='public.klasse_class_organization_apply_v1(uuid,uuid,uuid,uuid,uuid,text,text,text,boolean)'::regprocedure)
     IS DISTINCT FROM '{postgres=X/postgres,authenticated=X/postgres}'
 THEN RAISE EXCEPTION 'TEMPORAL_MEMBERSHIP_WRITER_ACL_CHANGED'; END IF;
 IF EXISTS (SELECT 1 FROM (VALUES
   ('a_01_curricular_move','internal.matricula_curricular_move_guard_v1()','aca1415a3dd5a79b7fccb032b431966a'),
   ('trg_guard_turma_transfer_academic_evidence','public.guard_turma_transfer_academic_evidence_v1()','5a41276a0bd58e587406252a89026106'),
   ('trg_guard_turma_transfer_secondary_evidence','public.guard_turma_transfer_secondary_evidence_v1()','345696889014abf406dd8bff441c8ffb'),
   ('trg_sync_matricula_financeiro_turma_v1','internal.sync_matricula_financeiro_turma_v1()','c95644f87ad307634ac92866c3436d8d'),
   ('trg_klasse_guard_matricula_turma_context','public.klasse_guard_matricula_turma_context_v1()','da4b4b2aea88d8f997230c2d3d2e1afa')
 ) req(name,fn,fingerprint) WHERE NOT EXISTS(SELECT 1 FROM pg_trigger t WHERE t.tgrelid='public.matriculas'::regclass
   AND t.tgname=req.name AND t.tgfoid=to_regprocedure(req.fn) AND md5(pg_get_triggerdef(t.oid))=req.fingerprint AND t.tgenabled='O' AND NOT t.tgisinternal))
 THEN RAISE EXCEPTION 'TEMPORAL_MEMBERSHIP_BASELINE_TRIGGERS_CHANGED'; END IF;
END $preflight$;

-- Begin exact temporal membership core (also exercised on disposable PG17).
ALTER TABLE klasse_presence_private.institutional_staff_rollout
 ADD COLUMN academic_temporal_membership_enabled boolean NOT NULL DEFAULT false;
-- The confirmed revision is carried by the already-private transaction nonce;
-- old callers still use their explicit column list and receive NULL.
ALTER TABLE klasse_private.class_organization_nonce_v1
 ADD COLUMN confirmed_revision text CHECK(confirmed_revision IS NULL OR confirmed_revision ~ '^[0-9a-f]{32}$'),
 ADD COLUMN confirmed_effective_at timestamptz CHECK(confirmed_effective_at IS NULL OR isfinite(confirmed_effective_at)),
 ADD CHECK((confirmed_revision IS NULL)=(confirmed_effective_at IS NULL));

CREATE TABLE internal.academic_class_membership_events_v1 (
 school_id uuid NOT NULL,
 enrollment_id uuid NOT NULL REFERENCES public.matriculas(id) ON DELETE RESTRICT,
 student_id uuid NOT NULL,
 academic_year_id uuid NOT NULL,
 seq bigint NOT NULL CHECK(seq>0),
 source_class_id uuid,
 target_class_id uuid NOT NULL,
 effective_at timestamptz NOT NULL CHECK(isfinite(effective_at)),
 -- The civil date is derived by the writer, never supplied by a browser.
 effective_local_date date NOT NULL,
 event_kind text NOT NULL CHECK(event_kind IN('observed','individual','batch','class')),
 actor_id uuid,
 confirmed_revision text,
 tx bigint NOT NULL,
 PRIMARY KEY(enrollment_id,seq),
 CHECK(effective_local_date=(effective_at AT TIME ZONE 'Africa/Luanda')::date),
 CHECK((event_kind='observed' AND seq=1 AND source_class_id IS NULL AND confirmed_revision IS NULL)
       OR (event_kind<>'observed' AND source_class_id IS NOT NULL AND source_class_id<>target_class_id
         AND actor_id IS NOT NULL AND confirmed_revision IS NOT NULL AND confirmed_revision ~ '^[0-9a-f]{32}$'))
);
ALTER TABLE internal.academic_class_membership_events_v1 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON internal.academic_class_membership_events_v1 FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION internal.academic_class_membership_immutable_v1()
RETURNS trigger LANGUAGE plpgsql SET search_path='' AS $immutable$
BEGIN
 RAISE EXCEPTION 'TEMPORAL_MEMBERSHIP_APPEND_ONLY' USING ERRCODE='23514';
END $immutable$;
REVOKE ALL ON FUNCTION internal.academic_class_membership_immutable_v1() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER academic_class_membership_immutable_rows
 BEFORE UPDATE OR DELETE ON internal.academic_class_membership_events_v1
 FOR EACH ROW EXECUTE FUNCTION internal.academic_class_membership_immutable_v1();
CREATE TRIGGER academic_class_membership_immutable_truncate
 BEFORE TRUNCATE ON internal.academic_class_membership_events_v1
 FOR EACH STATEMENT EXECUTE FUNCTION internal.academic_class_membership_immutable_v1();

-- Fail closed on missing context or a broken chain. The caller already holds
-- the enrollment row lock; only reviewed class moves create a transition.
-- An observed assignment starts at the actual observation instant. Existing
-- enrollments are never backdated to created_at or the school-year start.
CREATE FUNCTION internal.capture_academic_class_membership_v1()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $capture$
DECLARE prev internal.academic_class_membership_events_v1%ROWTYPE;
 requested boolean; moved boolean; v_at timestamptz;
 n klasse_private.class_organization_nonce_v1%ROWTYPE;
BEGIN
 IF TG_OP='UPDATE' AND (NEW.turma_id,NEW.escola_id,NEW.aluno_id,NEW.session_id)
       IS NOT DISTINCT FROM (OLD.turma_id,OLD.escola_id,OLD.aluno_id,OLD.session_id)
 THEN RETURN NEW; END IF;
 SELECT * INTO prev FROM internal.academic_class_membership_events_v1
 WHERE enrollment_id=NEW.id ORDER BY seq DESC LIMIT 1;
 SELECT EXISTS(SELECT 1 FROM klasse_presence_private.institutional_staff_rollout g
  WHERE g.enabled AND g.pedagogical_class_organization_enabled AND g.academic_temporal_membership_enabled
    AND (g.school_id=NEW.escola_id OR (TG_OP='UPDATE' AND g.school_id=OLD.escola_id))) INTO requested;
 IF NOT requested AND prev.seq IS NULL THEN RETURN NEW; END IF;
 -- Once tracked, do not let a feature toggle create an unrecorded gap.
 IF TG_OP='UPDATE' AND (NEW.id,NEW.escola_id,NEW.aluno_id,NEW.session_id)
       IS DISTINCT FROM (OLD.id,OLD.escola_id,OLD.aluno_id,OLD.session_id)
 THEN RAISE EXCEPTION 'TEMPORAL_MEMBERSHIP_IDENTITY_CHANGED' USING ERRCODE='23514'; END IF;
 IF NEW.turma_id IS NULL OR NEW.session_id IS NULL THEN
   IF prev.seq IS NOT NULL OR (TG_OP='UPDATE' AND OLD.turma_id IS NOT NULL)
     THEN RAISE EXCEPTION 'TEMPORAL_MEMBERSHIP_UNREVIEWED_REMOVAL' USING ERRCODE='PT409'; END IF;
   RETURN NEW;
 END IF;
 IF NOT EXISTS(SELECT 1 FROM public.turmas t WHERE t.id=NEW.turma_id AND t.escola_id=NEW.escola_id
      AND t.session_id=NEW.session_id AND t.ano_letivo_id=NEW.session_id)
 THEN RAISE EXCEPTION 'TEMPORAL_MEMBERSHIP_CLASS_SCOPE' USING ERRCODE='23514'; END IF;
 IF prev.seq IS NOT NULL AND (prev.school_id,prev.student_id,prev.academic_year_id,prev.target_class_id)
       IS DISTINCT FROM (OLD.escola_id,OLD.aluno_id,OLD.session_id,OLD.turma_id)
 THEN RAISE EXCEPTION 'TEMPORAL_MEMBERSHIP_CHAIN_CHANGED' USING ERRCODE='PT409'; END IF;
 moved:=TG_OP='UPDATE' AND OLD.turma_id IS NOT NULL;
 IF moved THEN
   IF NOT EXISTS(SELECT 1 FROM public.turmas t WHERE t.id=OLD.turma_id AND t.escola_id=OLD.escola_id
      AND t.session_id=OLD.session_id AND t.ano_letivo_id=OLD.session_id)
   THEN RAISE EXCEPTION 'TEMPORAL_MEMBERSHIP_ORIGIN_SCOPE' USING ERRCODE='23514'; END IF;
   SELECT * INTO n FROM klasse_private.class_organization_nonce_v1
   WHERE tx=txid_current() AND actor=auth.uid() AND school=NEW.escola_id
     AND source=OLD.turma_id AND target=NEW.turma_id AND kind IN('individual','batch','class');
   IF n.confirmed_revision IS NULL OR n.confirmed_effective_at IS NULL
   THEN RAISE EXCEPTION 'TEMPORAL_MEMBERSHIP_REQUIRES_REVIEW' USING ERRCODE='PT409'; END IF;
   -- Every pupil of a reviewed batch shares its effective instant.
   v_at:=n.confirmed_effective_at;
   IF prev.seq IS NOT NULL AND v_at<=prev.effective_at
   THEN RAISE EXCEPTION 'TEMPORAL_MEMBERSHIP_CLOCK_CONFLICT' USING ERRCODE='PT409'; END IF;
   -- Do not re-authorize by the new class alone. Keep exact #948 scope.
   PERFORM klasse_private.class_organization_assert_scope(NEW.escola_id,OLD.turma_id,NEW.turma_id,NEW.session_id,NEW.aluno_id);
   INSERT INTO internal.academic_class_membership_events_v1
    (school_id,enrollment_id,student_id,academic_year_id,seq,source_class_id,target_class_id,effective_at,effective_local_date,event_kind,actor_id,confirmed_revision,tx)
   VALUES(NEW.escola_id,NEW.id,NEW.aluno_id,NEW.session_id,coalesce(prev.seq,0)+1,OLD.turma_id,NEW.turma_id,v_at,
     (v_at AT TIME ZONE 'Africa/Luanda')::date,n.kind,n.actor,n.confirmed_revision,n.tx);
 ELSE
   v_at:=clock_timestamp();
   IF prev.seq IS NOT NULL THEN RAISE EXCEPTION 'TEMPORAL_MEMBERSHIP_CHAIN_CHANGED' USING ERRCODE='PT409'; END IF;
   INSERT INTO internal.academic_class_membership_events_v1
    (school_id,enrollment_id,student_id,academic_year_id,seq,target_class_id,effective_at,effective_local_date,event_kind,actor_id,tx)
   VALUES(NEW.escola_id,NEW.id,NEW.aluno_id,NEW.session_id,1,NEW.turma_id,v_at,
     (v_at AT TIME ZONE 'Africa/Luanda')::date,'observed',auth.uid(),txid_current());
 END IF;
 RETURN NEW;
END $capture$;
REVOKE ALL ON FUNCTION internal.capture_academic_class_membership_v1() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER trg_academic_class_membership_append
 AFTER INSERT OR UPDATE OF turma_id,escola_id,aluno_id,session_id ON public.matriculas
 FOR EACH ROW EXECUTE FUNCTION internal.capture_academic_class_membership_v1();

-- Private class affiliation only, not attendance eligibility or authorization.
-- Exact occurrence start is real time. If it is unavailable, date-only or
-- merely scheduled time cannot decide which side of a same-day move applied.
-- A missing anchor/legacy gap returns unknown rather than the present class.
CREATE FUNCTION internal.academic_class_membership_at_v1(
 p_school uuid,p_enrollment uuid,p_year uuid,p_day date,p_actual_start timestamptz DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $lookup$
DECLARE m public.matriculas%ROWTYPE; latest internal.academic_class_membership_events_v1%ROWTYPE;
 event internal.academic_class_membership_events_v1%ROWTYPE;
BEGIN
 IF p_school IS NULL OR p_enrollment IS NULL OR p_year IS NULL OR p_day IS NULL OR NOT isfinite(p_day)
 OR p_day>(statement_timestamp() AT TIME ZONE 'Africa/Luanda')::date
 OR (p_actual_start IS NOT NULL AND (NOT isfinite(p_actual_start)
   OR (p_actual_start AT TIME ZONE 'Africa/Luanda')::date<>p_day OR p_actual_start>statement_timestamp()))
 THEN RETURN jsonb_build_object('state','unknown','reason','invalid_or_future_occurrence'); END IF;
 SELECT * INTO m FROM public.matriculas WHERE id=p_enrollment AND escola_id=p_school AND session_id=p_year;
 IF NOT FOUND THEN RETURN jsonb_build_object('state','unknown','reason','scope'); END IF;
 SELECT * INTO latest FROM internal.academic_class_membership_events_v1 WHERE enrollment_id=m.id ORDER BY seq DESC LIMIT 1;
 IF NOT FOUND THEN RETURN jsonb_build_object('state','unknown','reason','untracked'); END IF;
 IF (latest.school_id,latest.student_id,latest.academic_year_id,latest.target_class_id)
       IS DISTINCT FROM (m.escola_id,m.aluno_id,m.session_id,m.turma_id)
 OR EXISTS(SELECT 1 FROM (
   SELECT e.*,lag(seq) OVER w prior_seq,lag(target_class_id) OVER w prior_class,
     lag(effective_at) OVER w prior_at FROM internal.academic_class_membership_events_v1 e
   WHERE e.enrollment_id=m.id WINDOW w AS (ORDER BY seq)
 ) h WHERE h.school_id IS DISTINCT FROM m.escola_id OR h.student_id IS DISTINCT FROM m.aluno_id
     OR h.academic_year_id IS DISTINCT FROM m.session_id
     OR (h.prior_seq IS NULL AND h.seq<>1)
     OR (h.prior_seq IS NOT NULL AND (h.seq<>h.prior_seq+1 OR h.source_class_id IS DISTINCT FROM h.prior_class OR h.effective_at<=h.prior_at)))
 THEN RETURN jsonb_build_object('state','unknown','reason','chain_drift'); END IF;
 IF p_actual_start IS NULL AND EXISTS(SELECT 1 FROM internal.academic_class_membership_events_v1 e
       WHERE e.enrollment_id=m.id AND e.effective_local_date=p_day)
 THEN RETURN jsonb_build_object('state','ambiguous','reason','same_day_boundary'); END IF;
 SELECT * INTO event FROM internal.academic_class_membership_events_v1 e
 WHERE e.enrollment_id=m.id AND (CASE WHEN p_actual_start IS NULL THEN e.effective_local_date<p_day ELSE e.effective_at<=p_actual_start END)
 ORDER BY seq DESC LIMIT 1;
 IF NOT FOUND THEN RETURN jsonb_build_object('state','unknown','reason','before_observation'); END IF;
 RETURN jsonb_build_object('state','known_class','turma_id',event.target_class_id,'observed_from',event.effective_at);
END $lookup$;
REVOKE ALL ON FUNCTION internal.academic_class_membership_at_v1(uuid,uuid,uuid,date,timestamptz) FROM PUBLIC,anon,authenticated,service_role;

-- Exact, one-line change to the existing reviewed writer: carry the revision
-- it already checked under locks. Existing role/grade/finance guards unchanged.
DO $writer$
DECLARE v_old text; v_new text;
 old_sql text:='INSERT INTO klasse_private.class_organization_nonce_v1(tx,actor,school,source,target,kind)'||chr(10)||' VALUES(txid_current(),auth.uid(),p_school,p_source,p_target,p_kind);';
 new_sql text:='INSERT INTO klasse_private.class_organization_nonce_v1(tx,actor,school,source,target,kind,confirmed_revision,confirmed_effective_at)'||chr(10)||' VALUES(txid_current(),auth.uid(),p_school,p_source,p_target,p_kind,p_revision,clock_timestamp());';
BEGIN
 v_old:=pg_get_functiondef('public.klasse_class_organization_apply_v1(uuid,uuid,uuid,uuid,uuid,text,text,text,boolean)'::regprocedure);
 IF (length(v_old)-length(replace(v_old,old_sql,'')))<>length(old_sql)
 THEN RAISE EXCEPTION 'TEMPORAL_MEMBERSHIP_WRITER_PATCH_FAILED'; END IF;
 v_new:=replace(v_old,old_sql,new_sql);
 EXECUTE v_new;
 IF replace(pg_get_functiondef('public.klasse_class_organization_apply_v1(uuid,uuid,uuid,uuid,uuid,text,text,text,boolean)'::regprocedure),new_sql,old_sql) IS DISTINCT FROM v_old
 THEN RAISE EXCEPTION 'TEMPORAL_MEMBERSHIP_WRITER_PARITY_FAILED'; END IF;
END $writer$;
-- End exact temporal membership core.
DO $post$
BEGIN
 IF md5(pg_get_functiondef('public.klasse_class_organization_apply_v1(uuid,uuid,uuid,uuid,uuid,text,text,text,boolean)'::regprocedure))
     IS DISTINCT FROM '18e1721f779e6d89c0491e0bfd717bb8'
 OR (SELECT proacl::text FROM pg_proc WHERE oid='public.klasse_class_organization_apply_v1(uuid,uuid,uuid,uuid,uuid,text,text,text,boolean)'::regprocedure)
     IS DISTINCT FROM '{postgres=X/postgres,authenticated=X/postgres}'
 OR NOT (SELECT relrowsecurity FROM pg_class WHERE oid='internal.academic_class_membership_events_v1'::regclass)
 OR EXISTS(SELECT 1 FROM klasse_presence_private.institutional_staff_rollout WHERE academic_temporal_membership_enabled)
 OR EXISTS(SELECT 1 FROM internal.academic_class_membership_events_v1)
 OR EXISTS(SELECT 1 FROM klasse_private.class_organization_nonce_v1 WHERE confirmed_revision IS NOT NULL)
 OR EXISTS(SELECT 1 FROM unnest(ARRAY['anon','authenticated','service_role']) r(role_name)
  WHERE has_table_privilege(r.role_name,'internal.academic_class_membership_events_v1','SELECT,INSERT,UPDATE,DELETE,TRUNCATE')
  OR has_function_privilege(r.role_name,'internal.academic_class_membership_at_v1(uuid,uuid,uuid,date,timestamptz)','EXECUTE')
  OR has_function_privilege(r.role_name,'internal.capture_academic_class_membership_v1()','EXECUTE'))
 THEN RAISE EXCEPTION 'TEMPORAL_MEMBERSHIP_POSTCONDITION'; END IF;
END $post$;
COMMIT;
