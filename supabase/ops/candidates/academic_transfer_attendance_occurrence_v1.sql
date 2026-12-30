-- Phase 2a: event identity/DP read scope and closure safety for tracked
-- enrolments. No flag activation, no history replay, no transfer guard
-- removal, no change to current curricular eligibility or roster writers.
BEGIN;
SET LOCAL lock_timeout='3s';
DO $preflight$
DECLARE x record;
BEGIN
 IF to_regclass('internal.academic_class_membership_events_v1') IS NULL
 OR NOT EXISTS(SELECT 1 FROM pg_proc p WHERE p.oid=to_regprocedure('internal.academic_class_membership_at_v1(uuid,uuid,uuid,date,timestamptz)')
   AND md5(pg_get_functiondef(p.oid))='bc70e893361b3ae8a92f48bb50eb196c' AND p.proacl::text='{postgres=X/postgres}' AND p.proowner='postgres'::regrole)
 OR EXISTS(SELECT 1 FROM klasse_presence_private.institutional_staff_rollout WHERE academic_temporal_membership_enabled)
 THEN RAISE EXCEPTION 'TEMPORAL_ATTENDANCE_PHASE1_REQUIRED_INACTIVE'; END IF;
 FOR x IN SELECT * FROM (VALUES
 ('klasse_private.pedagogical_attendance_scope(uuid,uuid,uuid,uuid)','7df157ac50c2fe019c52e35bd4343df2','{postgres=X/postgres,authenticated=X/postgres}'),
 ('klasse_private.pedagogical_operation_capability(uuid,text)','45d627b43162ab11bd4a465f1862cf91','{postgres=X/postgres,authenticated=X/postgres}'),
 ('klasse_private.pedagogical_operation_turma_scope(uuid,text,uuid,uuid)','7d90c0dc8a171e5c4871511674296ae2','{postgres=X/postgres,authenticated=X/postgres}'),
 ('public.block_frequencias_after_close()','090da0a5f71a02d7048b507e1a75aacb','{postgres=X/postgres,service_role=X/postgres}'),
 ('public.lock_matricula_for_academic_evidence_v1()','ae87f4c16e09d4aa2418441d4f5ad1e8','{postgres=X/postgres,service_role=X/postgres}'),
 ('internal.matricula_curricular_evidence_guard_v1()','966f727bfeccd90bfe9be0eff7530232','{postgres=X/postgres}')
 ) v(signature,fingerprint,acl) LOOP
 IF NOT EXISTS(SELECT 1 FROM pg_proc p WHERE p.oid=to_regprocedure(x.signature)
 AND md5(pg_get_functiondef(p.oid))=x.fingerprint AND p.proacl::text=x.acl AND p.proowner='postgres'::regrole)
 THEN RAISE EXCEPTION 'TEMPORAL_ATTENDANCE_BASELINE_CHANGED: %',x.signature; END IF;
 END LOOP;
 FOR x IN SELECT * FROM (VALUES
 ('public.frequencias','pedagogical_attendance_read_scope','87294afeb764eb241e1115b722ca0595','r'),
 ('public.frequencia_status_periodo','pedagogical_attendance_summary_read_scope','d45d74d83ee71eee8c35ef8914a344ff','r'),
 ('public.frequencias','klasse_live_session_guard','5e8864809be015aa7fda5a1e132aed86','*'),
 ('public.frequencia_status_periodo','klasse_live_session_guard','5e8864809be015aa7fda5a1e132aed86','*')
 ) v(rel,policy,fingerprint,cmd) LOOP
 IF NOT EXISTS(SELECT 1 FROM pg_policy p WHERE p.polrelid=to_regclass(x.rel) AND p.polname=x.policy
 AND NOT p.polpermissive AND p.polcmd::text=x.cmd AND p.polroles::regrole[]::text='{authenticated}'
 AND md5(pg_get_expr(p.polqual,p.polrelid))=x.fingerprint)
 THEN RAISE EXCEPTION 'TEMPORAL_ATTENDANCE_POLICY_CHANGED: %',x.policy; END IF;
 END LOOP;
 FOR x IN SELECT * FROM (VALUES
 ('a_00_lock_matricula_academic_evidence','99eb1194987fe34e2ba41a1274364f7d'),
 ('a_01_curricular_eligibility','69c9824d8e90ee78ac6b37ebf87365a2'),
 ('trg_block_frequencias_after_close','39a61380bb0eb81650e4b4972bf07911')
 ) v(name,fingerprint) LOOP
 IF NOT EXISTS(SELECT 1 FROM pg_trigger t WHERE t.tgrelid='public.frequencias'::regclass
 AND t.tgname=x.name AND t.tgenabled='O' AND NOT t.tgisinternal AND md5(pg_get_triggerdef(t.oid))=x.fingerprint)
 THEN RAISE EXCEPTION 'TEMPORAL_ATTENDANCE_TRIGGER_CHANGED: %',x.name; END IF;
 END LOOP;
END $preflight$;

-- Begin exact temporal occurrence core.
-- A persisted frequency is evidence of that occurrence, not proof of an
-- enrollment throughout a period. Before-first-observation or same-day
-- ambiguous *existing* evidence may be read only in its actual class.
-- New writes never use those inferred states. A scheduled hour is not real time.
CREATE FUNCTION internal.academic_attendance_occurrence_v1(
 p_school uuid,p_enrollment uuid,p_aula uuid,p_day date,p_period uuid,p_evidence uuid DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $occurrence$
DECLARE m public.matriculas%ROWTYPE; a record; v_period uuid; membership jsonb;
 v_state text; v_first internal.academic_class_membership_events_v1%ROWTYPE;
BEGIN
 SELECT * INTO m FROM public.matriculas WHERE id=p_enrollment AND escola_id=p_school;
 IF NOT FOUND OR p_day IS NULL THEN RETURN jsonb_build_object('state','invalid'); END IF;
 SELECT al.id,al.data,al.inicio_real,al.shared_attendance_occurrence_id,td.id AS offering_id,t.id AS class_id,t.session_id AS year_id
 INTO a FROM public.aulas al
 JOIN public.turma_disciplinas td ON td.id=al.turma_disciplina_id AND td.escola_id=al.escola_id
 JOIN public.turmas t ON t.id=td.turma_id AND t.escola_id=td.escola_id
 JOIN public.anos_letivos y ON y.id=t.session_id AND y.id=t.ano_letivo_id AND y.escola_id=t.escola_id AND y.ano=t.ano_letivo
 WHERE al.id=p_aula AND al.escola_id=p_school AND al.data=p_day AND t.session_id=m.session_id
 AND (al.shared_attendance_occurrence_id IS NULL OR EXISTS(
   SELECT 1 FROM internal.shared_attendance_occurrences o
   JOIN internal.shared_attendance_occurrence_members om ON om.occurrence_id=o.id
     AND om.school_id=o.school_id AND om.attendance_day=o.attendance_day
   WHERE o.id=al.shared_attendance_occurrence_id AND o.school_id=p_school AND o.year_id=m.session_id
     AND o.attendance_day=p_day AND om.turma_id=t.id AND om.turma_disciplina_id=td.id
     AND om.slot_id=al.slot_id AND o.professor_id=al.professor_id
 ));
 IF NOT FOUND THEN RETURN jsonb_build_object('state','invalid','reason','occurrence_scope'); END IF;
 -- An immutable shared event cannot count twice for one enrollment. If two
 -- member records already disagree, retain both rows but require review.
 IF a.shared_attendance_occurrence_id IS NOT NULL AND EXISTS(
   SELECT 1 FROM public.frequencias f JOIN public.aulas other ON other.id=f.aula_id AND other.escola_id=f.escola_id
   WHERE f.escola_id=p_school AND f.matricula_id=p_enrollment AND f.data=p_day
     AND other.shared_attendance_occurrence_id=a.shared_attendance_occurrence_id AND f.aula_id<>p_aula)
 THEN RETURN jsonb_build_object('state','invalid','reason','shared_duplicate_evidence'); END IF;
 BEGIN
 SELECT p.id INTO STRICT v_period FROM public.periodos_letivos p
 WHERE p.escola_id=p_school AND p.ano_letivo_id=m.session_id AND p.tipo::text='TRIMESTRE'
 AND p.offering_id IS NULL AND p_day BETWEEN p.data_inicio AND p.data_fim;
 EXCEPTION WHEN no_data_found OR too_many_rows THEN RETURN jsonb_build_object('state','invalid','reason','period_scope'); END;
 IF p_period IS NOT NULL AND p_period IS DISTINCT FROM v_period THEN
 RETURN jsonb_build_object('state','invalid','reason','period_mismatch'); END IF;
 membership:=internal.academic_class_membership_at_v1(p_school,p_enrollment,m.session_id,p_day,a.inicio_real);
 IF membership->>'state'='known_class' AND membership->>'turma_id'=a.class_id::text THEN
 v_state:='known_class';
 ELSIF p_evidence IS NOT NULL AND membership->>'reason' IN ('before_observation','same_day_boundary')
 AND EXISTS(SELECT 1 FROM public.frequencias f WHERE f.id=p_evidence AND f.escola_id=p_school
   AND f.matricula_id=p_enrollment AND f.aula_id=p_aula AND f.data=p_day
   AND f.periodo_letivo_id IS NOT DISTINCT FROM p_period) THEN
   SELECT * INTO v_first FROM internal.academic_class_membership_events_v1
     WHERE enrollment_id=m.id AND school_id=p_school AND academic_year_id=m.session_id ORDER BY seq LIMIT 1;
   -- A legacy first transfer observes the source only at the move. The existing
   -- row itself may be read in that source, but missing older rosters stay unknown.
   IF (membership->>'reason'='before_observation' AND v_first.source_class_id=a.class_id
     AND p_day<=v_first.effective_local_date)
   OR (membership->>'reason'='same_day_boundary' AND EXISTS(
      SELECT 1 FROM internal.academic_class_membership_events_v1 e
      WHERE e.enrollment_id=m.id AND e.school_id=p_school AND e.academic_year_id=m.session_id
        AND e.effective_local_date=p_day AND a.class_id IN(e.source_class_id,e.target_class_id))) THEN
     v_state:='recorded_only';
   END IF;
 END IF;
 IF v_state IS NULL THEN RETURN jsonb_build_object('state','invalid','reason',coalesce(membership->>'reason','class_mismatch')); END IF;
 RETURN jsonb_build_object('state',v_state,'class_id',a.class_id,'offering_id',a.offering_id,
   'year_id',a.year_id,'period_id',v_period);
END $occurrence$;
REVOKE ALL ON FUNCTION internal.academic_attendance_occurrence_v1(uuid,uuid,uuid,date,uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;

-- The private RLS adapter receives the primary evidence identity and validates
-- an existing row. Legacy, untracked enrollments keep the exact old scope.
CREATE FUNCTION klasse_private.pedagogical_attendance_event_scope_v1(p_school uuid,p_matricula uuid,p_period uuid,p_record uuid,p_day date)
RETURNS boolean LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $event_scope$
DECLARE f public.frequencias%ROWTYPE; ctx jsonb;
BEGIN
 IF NOT public.klasse_auth_session_live() OR NOT klasse_private.pedagogical_operation_capability(p_school,'attendance.read') THEN RETURN false; END IF;
 IF NOT EXISTS(SELECT 1 FROM internal.academic_class_membership_events_v1 e WHERE e.enrollment_id=p_matricula) THEN
 RETURN klasse_private.pedagogical_attendance_scope(p_school,p_matricula,NULL,p_period);
 END IF;
 BEGIN SELECT * INTO STRICT f FROM public.frequencias WHERE escola_id=p_school AND id=p_record AND data=p_day
 AND matricula_id=p_matricula AND periodo_letivo_id IS NOT DISTINCT FROM p_period;
 EXCEPTION WHEN no_data_found OR too_many_rows THEN RETURN false; END;
 ctx:=internal.academic_attendance_occurrence_v1(p_school,f.matricula_id,f.aula_id,f.data,f.periodo_letivo_id,f.id);
 IF ctx->>'state' NOT IN ('known_class','recorded_only') THEN RETURN false; END IF;
 RETURN klasse_private.pedagogical_operation_turma_scope(p_school,'attendance.read',(ctx->>'class_id')::uuid,(ctx->>'year_id')::uuid);
END $event_scope$;
REVOKE ALL ON FUNCTION klasse_private.pedagogical_attendance_event_scope_v1(uuid,uuid,uuid,uuid,date) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION klasse_private.pedagogical_attendance_event_scope_v1(uuid,uuid,uuid,uuid,date) TO authenticated;

CREATE FUNCTION klasse_private.pedagogical_attendance_summary_scope_v1(p_school uuid,p_matricula uuid,p_turma uuid,p_period uuid,p_record uuid)
RETURNS boolean LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $summary_scope$
DECLARE f public.frequencia_status_periodo%ROWTYPE; m public.matriculas%ROWTYPE; p public.periodos_letivos%ROWTYPE; hist jsonb;
BEGIN
 IF NOT public.klasse_auth_session_live() OR NOT klasse_private.pedagogical_operation_capability(p_school,'attendance.read') THEN RETURN false; END IF;
 IF NOT EXISTS(SELECT 1 FROM internal.academic_class_membership_events_v1 e WHERE e.enrollment_id=p_matricula) THEN
 RETURN klasse_private.pedagogical_attendance_scope(p_school,p_matricula,p_turma,p_period);
 END IF;
 BEGIN SELECT * INTO STRICT f FROM public.frequencia_status_periodo WHERE escola_id=p_school AND id=p_record
 AND matricula_id=p_matricula AND turma_id=p_turma AND periodo_letivo_id=p_period;
 EXCEPTION WHEN no_data_found OR too_many_rows THEN RETURN false; END;
 SELECT * INTO m FROM public.matriculas WHERE id=f.matricula_id AND escola_id=p_school AND aluno_id=f.aluno_id;
 IF NOT FOUND THEN RETURN false; END IF;
 SELECT * INTO p FROM public.periodos_letivos WHERE id=f.periodo_letivo_id AND escola_id=p_school
  AND ano_letivo_id=m.session_id AND tipo::text='TRIMESTRE' AND offering_id IS NULL;
 IF NOT FOUND THEN RETURN false; END IF;
 hist:=internal.academic_class_membership_at_v1(p_school,m.id,m.session_id,(statement_timestamp() AT TIME ZONE 'Africa/Luanda')::date,statement_timestamp());
 IF hist->>'state'<>'known_class' THEN RETURN false; END IF;
 IF NOT EXISTS(SELECT 1 FROM (
   SELECT e.*,lead(e.effective_local_date) OVER(ORDER BY e.seq) AS next_day
   FROM internal.academic_class_membership_events_v1 e WHERE e.enrollment_id=m.id AND e.school_id=p_school AND e.academic_year_id=m.session_id
 ) h WHERE (h.target_class_id=f.turma_id AND h.effective_local_date<=p.data_fim AND (h.next_day IS NULL OR h.next_day>=p.data_inicio))
 OR (h.seq=1 AND h.source_class_id=f.turma_id AND p.data_inicio<=h.effective_local_date))
 THEN RETURN false; END IF;
 RETURN klasse_private.pedagogical_operation_turma_scope(p_school,'attendance.read',f.turma_id,m.session_id);
END $summary_scope$;
REVOKE ALL ON FUNCTION klasse_private.pedagogical_attendance_summary_scope_v1(uuid,uuid,uuid,uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION klasse_private.pedagogical_attendance_summary_scope_v1(uuid,uuid,uuid,uuid,uuid) TO authenticated;

-- Preserve the other restrictive/permissive policies and roles exactly.
ALTER POLICY pedagogical_attendance_read_scope ON public.frequencias USING (
 CASE WHEN (SELECT klasse_private.is_pedagogical_principal()) AND klasse_private.pedagogical_domain_restricted(escola_id)
 THEN klasse_private.pedagogical_attendance_event_scope_v1(escola_id,matricula_id,periodo_letivo_id,id,data) ELSE true END);
ALTER POLICY pedagogical_attendance_summary_read_scope ON public.frequencia_status_periodo USING (
 CASE WHEN (SELECT klasse_private.is_pedagogical_principal()) AND klasse_private.pedagogical_domain_restricted(escola_id)
 THEN klasse_private.pedagogical_attendance_summary_scope_v1(escola_id,matricula_id,turma_id,periodo_letivo_id,id) ELSE true END);

-- Keep the original closure path untouched for untracked enrollments; for
-- tracked ones use the actual event's class, not the current matrícula.
-- Existing first lock trigger serializes this against a concurrent move.
DO $patch$
DECLARE old_def text; new_def text;
 needle text:='begin'||chr(10)||'  select turma_id';
 patch text:='begin'||chr(10)||$body$
  IF EXISTS(SELECT 1 FROM internal.academic_class_membership_events_v1 e WHERE e.enrollment_id=NEW.matricula_id)
  OR (TG_OP='UPDATE' AND EXISTS(SELECT 1 FROM internal.academic_class_membership_events_v1 e WHERE e.enrollment_id=OLD.matricula_id)) THEN
    IF TG_OP='UPDATE' AND (NEW.escola_id,NEW.matricula_id,NEW.aula_id,NEW.data,NEW.periodo_letivo_id)
      IS DISTINCT FROM (OLD.escola_id,OLD.matricula_id,OLD.aula_id,OLD.data,OLD.periodo_letivo_id)
    THEN RAISE EXCEPTION 'TEMPORAL_ATTENDANCE_EVIDENCE_IDENTITY' USING ERRCODE='23514'; END IF;
    DECLARE ctx jsonb;
    BEGIN
      ctx:=internal.academic_attendance_occurrence_v1(NEW.escola_id,NEW.matricula_id,NEW.aula_id,NEW.data,NEW.periodo_letivo_id,NULL);
      IF ctx->>'state' IS DISTINCT FROM 'known_class' THEN
      RAISE EXCEPTION 'TEMPORAL_ATTENDANCE_MEMBERSHIP_UNPROVEN' USING ERRCODE='PT409'; END IF;
      v_turma_id:=(ctx->>'class_id')::uuid; v_periodo_id:=(ctx->>'period_id')::uuid;
      IF EXISTS(SELECT 1 FROM public.frequencia_status_periodo fsp WHERE fsp.escola_id=NEW.escola_id
        AND fsp.turma_id=v_turma_id AND fsp.periodo_letivo_id=v_periodo_id)
      THEN RAISE EXCEPTION 'Período fechado para frequência.'; END IF;
      IF TG_OP='INSERT' THEN NEW.periodo_letivo_id:=v_periodo_id; END IF;
      RETURN NEW;
    END;
  END IF;
  select turma_id$body$;
BEGIN
 old_def:=pg_get_functiondef('public.block_frequencias_after_close()'::regprocedure);
 IF (length(old_def)-length(replace(old_def,needle,'')))<>length(needle) THEN
 RAISE EXCEPTION 'TEMPORAL_ATTENDANCE_CLOSURE_PATCH_FAILED'; END IF;
 new_def:=replace(old_def,needle,patch);
 EXECUTE new_def;
 IF replace(pg_get_functiondef('public.block_frequencias_after_close()'::regprocedure),patch,needle) IS DISTINCT FROM old_def
 THEN RAISE EXCEPTION 'TEMPORAL_ATTENDANCE_CLOSURE_PARITY_FAILED'; END IF;
END $patch$;

-- No DELETE of recorded history while the audited correction flow is pending.
-- A share lock prevents racing a reviewed class move before checking the ledger.
CREATE FUNCTION internal.academic_attendance_history_delete_guard_v1()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $delete$
BEGIN
 IF EXISTS(SELECT 1 FROM klasse_presence_private.institutional_staff_rollout g
     WHERE g.school_id=OLD.escola_id AND g.academic_temporal_membership_enabled)
 OR EXISTS(SELECT 1 FROM internal.academic_class_membership_events_v1 e WHERE e.enrollment_id=OLD.matricula_id) THEN
   PERFORM 1 FROM public.matriculas m WHERE m.id=OLD.matricula_id AND m.escola_id=OLD.escola_id FOR SHARE;
   IF EXISTS(SELECT 1 FROM internal.academic_class_membership_events_v1 e WHERE e.enrollment_id=OLD.matricula_id)
   THEN RAISE EXCEPTION 'TEMPORAL_ATTENDANCE_HISTORY_DELETE_REQUIRES_REVIEW' USING ERRCODE='PT409'; END IF;
 END IF;
 RETURN OLD;
END $delete$;
REVOKE ALL ON FUNCTION internal.academic_attendance_history_delete_guard_v1() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER a_00_temporal_attendance_history_delete_guard BEFORE DELETE ON public.frequencias
 FOR EACH ROW EXECUTE FUNCTION internal.academic_attendance_history_delete_guard_v1();
-- End exact temporal occurrence core.
DO $post$
DECLARE x record;
BEGIN
 FOR x IN SELECT * FROM (VALUES
 ('internal.academic_attendance_occurrence_v1(uuid,uuid,uuid,date,uuid,uuid)','3757e83ce5f7347e112afffcbfa16967','{postgres=X/postgres}'),
 ('klasse_private.pedagogical_attendance_event_scope_v1(uuid,uuid,uuid,uuid,date)','2d6ae8ae9e58eb2e27805df91a133e56','{postgres=X/postgres,authenticated=X/postgres}'),
 ('klasse_private.pedagogical_attendance_summary_scope_v1(uuid,uuid,uuid,uuid,uuid)','80aacc47c515c11b9e2c6b87e67e6ab3','{postgres=X/postgres,authenticated=X/postgres}'),
 ('public.block_frequencias_after_close()','c01779a81fb41307d6bf87e216ab3dae','{postgres=X/postgres,service_role=X/postgres}'),
 ('internal.academic_attendance_history_delete_guard_v1()','95250956f337d376f0eb9274982c53fc','{postgres=X/postgres}')
 ) v(signature,fingerprint,acl) LOOP
 IF NOT EXISTS(SELECT 1 FROM pg_proc p WHERE p.oid=to_regprocedure(x.signature)
 AND md5(pg_get_functiondef(p.oid))=x.fingerprint AND p.proacl::text=x.acl AND p.proowner='postgres'::regrole)
 THEN RAISE EXCEPTION 'TEMPORAL_ATTENDANCE_POSTCONDITION: %',x.signature; END IF;
 END LOOP;
 FOR x IN SELECT * FROM (VALUES
 ('public.frequencias','pedagogical_attendance_read_scope','7313c6bbbfcd4eed064bd68f43787318'),
 ('public.frequencia_status_periodo','pedagogical_attendance_summary_read_scope','af826930daa1fee4f29d36bcf013d007')
 ) v(rel,policy,fingerprint) LOOP
 IF NOT EXISTS(SELECT 1 FROM pg_policy p WHERE p.polrelid=to_regclass(x.rel) AND p.polname=x.policy
 AND NOT p.polpermissive AND p.polcmd='r' AND p.polroles::regrole[]::text='{authenticated}'
 AND md5(pg_get_expr(p.polqual,p.polrelid))=x.fingerprint)
 THEN RAISE EXCEPTION 'TEMPORAL_ATTENDANCE_POLICY_POSTCONDITION: %',x.policy; END IF;
 END LOOP;
 IF EXISTS(SELECT 1 FROM klasse_presence_private.institutional_staff_rollout WHERE academic_temporal_membership_enabled)
 OR EXISTS(SELECT 1 FROM unnest(ARRAY['anon','authenticated','service_role']) r(role_name)
 WHERE has_function_privilege(r.role_name,'internal.academic_attendance_occurrence_v1(uuid,uuid,uuid,date,uuid,uuid)','EXECUTE')
 OR has_function_privilege(r.role_name,'internal.academic_attendance_history_delete_guard_v1()','EXECUTE'))
 OR (SELECT proacl::text FROM pg_proc WHERE oid='public.block_frequencias_after_close()'::regprocedure)
 IS DISTINCT FROM '{postgres=X/postgres,service_role=X/postgres}'
 THEN RAISE EXCEPTION 'TEMPORAL_ATTENDANCE_POSTCONDITION'; END IF;
END $post$;
COMMIT;
