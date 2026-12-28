-- Phase 2c-1: protect official attendance closure while temporal roster,
-- curriculum and unresolved evidence are not proved. No new RLS grants or
-- relaxation of enrollment guards. No closure/summary is rewritten.
BEGIN;
SET LOCAL lock_timeout='3s';
DO $preflight$
DECLARE x record;
BEGIN
 IF to_regclass('internal.academic_class_membership_events_v1') IS NULL
 OR EXISTS(SELECT 1 FROM klasse_presence_private.institutional_staff_rollout WHERE academic_temporal_membership_enabled)
 THEN RAISE EXCEPTION 'TEMPORAL_CLOSURE_PHASE1_REQUIRED_INACTIVE'; END IF;
 FOR x IN SELECT * FROM (VALUES
 ('internal.academic_attendance_class_period_requires_reconciliation_v1(uuid,uuid,uuid)','8a822cc10e2d67707f785919fe59b1dd','{postgres=X/postgres}'),
 ('public.frequencia_resumo_periodo(uuid,uuid)','718a2f3434db66b87b8cc5a393cb180a','{=X/postgres,postgres=X/postgres,anon=X/postgres,authenticated=X/postgres,service_role=X/postgres}'),
 ('klasse_private.fechar_periodo_academico_core(uuid,uuid,uuid)','b88e8874cdf458a135bc5eabbb1bd647','{postgres=X/postgres,authenticated=X/postgres}'),
 ('public.fechar_periodo_academico(uuid,uuid,uuid)','cc0ff1ba95e19f3023f8793d1c5d33f8','{=X/postgres,postgres=X/postgres,anon=X/postgres,authenticated=X/postgres,service_role=X/postgres}'),
 ('klasse_private.pedagogical_close_period(uuid,uuid,uuid)','76c12387f1ddf560b5df6c9483fe3dce','{postgres=X/postgres,authenticated=X/postgres}'),
 ('klasse_private.pedagogical_closure_scope(uuid,uuid,uuid[],uuid[])','1d5da9e39f18ec3a4985e8c6a2cc16a9','{postgres=X/postgres,authenticated=X/postgres}'),
 ('public.refresh_frequencia_status_periodo_deprecated(uuid,uuid)','e59e8f86f5ad7faf374e57627ef2c5f5','{=X/postgres,postgres=X/postgres,anon=X/postgres,authenticated=X/postgres,service_role=X/postgres}'),
 ('public.lock_matricula_for_academic_evidence_v1()','ae87f4c16e09d4aa2418441d4f5ad1e8','{postgres=X/postgres,service_role=X/postgres}')
 ) v(signature,fingerprint,acl) LOOP
 IF NOT EXISTS(SELECT 1 FROM pg_proc p WHERE p.oid=to_regprocedure(x.signature)
   AND md5(pg_get_functiondef(p.oid))=x.fingerprint AND p.proacl::text=x.acl AND p.proowner='postgres'::regrole)
 THEN RAISE EXCEPTION 'TEMPORAL_CLOSURE_BASELINE_CHANGED: %',x.signature; END IF;
 END LOOP;
 IF NOT EXISTS(SELECT 1 FROM pg_trigger t WHERE t.tgrelid='public.frequencia_status_periodo'::regclass
    AND t.tgname='a_00_lock_matricula_academic_evidence' AND t.tgenabled='O'
    AND NOT t.tgisinternal AND md5(pg_get_triggerdef(t.oid))='e2333f62bd17db8892c091b22b42749c')
 OR (SELECT relacl::text FROM pg_class WHERE oid='public.frequencia_status_periodo'::regclass) IS DISTINCT FROM
   '{postgres=arwdDxtm/postgres,anon=arwdDxtm/postgres,authenticated=arwdDxtm/postgres,service_role=arwdDxtm/postgres}'
 THEN RAISE EXCEPTION 'TEMPORAL_CLOSURE_SUMMARY_BASELINE_CHANGED'; END IF;
END $preflight$;

-- A class/year scoped index limits the private readiness checks; the table
-- remains owner-only and inactive on installation.
CREATE INDEX academic_class_membership_school_year_v1
 ON internal.academic_class_membership_events_v1(school_id,academic_year_id,enrollment_id,seq);

-- This is an assertion, not a reader. The invoker core only grants execute
-- to authenticated; it cannot itself see the private temporal ledger.
-- Direct invocation repeats the existing closure authorization, tenant and
-- live session checks before any readiness information. No mark, roster or
-- learner ID is returned. The old core keeps all of its existing checks.
CREATE FUNCTION klasse_private.academic_temporal_attendance_assert_closure_v1(
 p_school uuid,p_class uuid,p_period uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $assert$
DECLARE enabled boolean; year_id uuid;
BEGIN
 IF p_school IS DISTINCT FROM public.current_tenant_escola_id() OR p_school IS NULL
 OR auth.uid() IS NULL OR public.klasse_auth_session_live() IS DISTINCT FROM true
 OR NOT coalesce(public.user_has_role_in_school(p_school,ARRAY['admin','admin_escola'])
   OR klasse_private.pedagogical_closure_scope(p_school,NULL,ARRAY[p_class],NULL),false)
 THEN RAISE EXCEPTION 'TEMPORAL_ATTENDANCE_CLOSURE_FORBIDDEN' USING ERRCODE='42501'; END IF;
 -- Serialize activation; tracked rows remain protected even after disabling
 -- the feature. Legacy schools with no tracking retain the original path.
 SELECT academic_temporal_membership_enabled INTO enabled
 FROM klasse_presence_private.institutional_staff_rollout WHERE school_id=p_school FOR SHARE;
 IF NOT coalesce(enabled,false) AND NOT EXISTS(SELECT 1 FROM internal.academic_class_membership_events_v1 e WHERE e.school_id=p_school)
 THEN RETURN; END IF;
 -- The canonical transfer writer locks both classes first, and attendance
 -- takes a class SHARE lock before its period lock. Preserve that ordering.
 SELECT t.session_id INTO year_id FROM public.turmas t
  WHERE t.id=p_class AND t.escola_id=p_school AND t.session_id=t.ano_letivo_id FOR UPDATE;
 IF NOT FOUND OR NOT EXISTS(SELECT 1 FROM public.periodos_letivos p WHERE p.id=p_period
   AND p.escola_id=p_school AND p.ano_letivo_id=year_id AND p.tipo::text='TRIMESTRE' AND p.offering_id IS NULL)
 OR public.klasse_auth_session_live() IS DISTINCT FROM true
 OR NOT coalesce(public.user_has_role_in_school(p_school,ARRAY['admin','admin_escola'])
   OR klasse_private.pedagogical_closure_scope(p_school,year_id,ARRAY[p_class],NULL),false)
 THEN RAISE EXCEPTION 'TEMPORAL_ATTENDANCE_CLOSURE_FORBIDDEN' USING ERRCODE='42501'; END IF;
 IF internal.academic_attendance_class_period_requires_reconciliation_v1(p_school,p_class,p_period)
 THEN RAISE EXCEPTION 'TEMPORAL_ATTENDANCE_CLOSURE_REQUIRES_RECONCILIATION' USING ERRCODE='PT409'; END IF;
END $assert$;
REVOKE ALL ON FUNCTION klasse_private.academic_temporal_attendance_assert_closure_v1(uuid,uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION klasse_private.academic_temporal_attendance_assert_closure_v1(uuid,uuid,uuid) TO authenticated;

-- The check is placed before the canonical period fence and before the
-- INSERT/AUDIT, including the zero-row case. Nothing in the calculation,
-- existing authorization, calendar validation or conflict clause changes.
DO $patch$
DECLARE old_def text; new_def text;
 needle text:=$needle$  -- Exclusive period fence, shared by every canonical attendance write.$needle$;
 patch text:=$patch_text$  -- Temporal class/period readiness must be established before taking the
  -- period lock. The adapter serializes with the reviewed writer's class lock.
  PERFORM klasse_private.academic_temporal_attendance_assert_closure_v1(p_escola_id,p_turma_id,p_periodo_letivo_id);

  -- Exclusive period fence, shared by every canonical attendance write.$patch_text$;
BEGIN
 old_def:=pg_get_functiondef('klasse_private.fechar_periodo_academico_core(uuid,uuid,uuid)'::regprocedure);
 IF (length(old_def)-length(replace(old_def,needle,'')))<>length(needle)
 THEN RAISE EXCEPTION 'TEMPORAL_CLOSURE_CORE_PATCH_FAILED'; END IF;
 new_def:=replace(old_def,needle,patch);
 EXECUTE new_def;
 IF replace(pg_get_functiondef('klasse_private.fechar_periodo_academico_core(uuid,uuid,uuid)'::regprocedure),patch,needle) IS DISTINCT FROM old_def
 THEN RAISE EXCEPTION 'TEMPORAL_CLOSURE_CORE_PARITY_FAILED'; END IF;
END $patch$;

-- Deprecated refresh and direct DML must not sidestep the canonical gate.
-- For direct writes the existing row/evidence lock may already be held;
-- class/rollout locks use NOWAIT to avoid a reverse-lock-order deadlock.
-- Untracked school/scope behavior is unchanged.
CREATE FUNCTION internal.academic_temporal_attendance_assert_summary_write_v1(
 p_school uuid,p_class uuid,p_period uuid,p_enrollment uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $row$
DECLARE enabled boolean; year_id uuid;
BEGIN
 IF EXISTS(SELECT 1 FROM internal.academic_class_membership_events_v1 e WHERE e.enrollment_id=p_enrollment)
 THEN RAISE EXCEPTION 'TEMPORAL_ATTENDANCE_SUMMARY_REQUIRES_RECONCILIATION' USING ERRCODE='PT409'; END IF;
 BEGIN
 SELECT academic_temporal_membership_enabled INTO enabled
 FROM klasse_presence_private.institutional_staff_rollout WHERE school_id=p_school FOR SHARE NOWAIT;
 EXCEPTION WHEN lock_not_available THEN
 RAISE EXCEPTION 'TEMPORAL_ATTENDANCE_SUMMARY_CONCURRENT_REVIEW' USING ERRCODE='PT409'; END;
 IF NOT coalesce(enabled,false) AND NOT EXISTS(SELECT 1 FROM internal.academic_class_membership_events_v1 e WHERE e.school_id=p_school)
 THEN RETURN; END IF;
 BEGIN
 SELECT t.session_id INTO year_id FROM public.turmas t
 WHERE t.id=p_class AND t.escola_id=p_school AND t.session_id=t.ano_letivo_id FOR SHARE NOWAIT;
 EXCEPTION WHEN lock_not_available THEN
 RAISE EXCEPTION 'TEMPORAL_ATTENDANCE_SUMMARY_CONCURRENT_REVIEW' USING ERRCODE='PT409'; END;
 -- A legacy malformed row unrelated to a tracked enrollment is outside
 -- this guard; the existing validators remain responsible for its scope.
 IF year_id IS NULL OR NOT EXISTS(SELECT 1 FROM public.periodos_letivos p WHERE p.id=p_period
 AND p.escola_id=p_school AND p.ano_letivo_id=year_id AND p.tipo::text='TRIMESTRE' AND p.offering_id IS NULL) THEN RETURN; END IF;
 -- Re-read under class lock: a reviewed move may have committed while the
 -- row waited on the existing evidence lock.
 IF EXISTS(SELECT 1 FROM internal.academic_class_membership_events_v1 e WHERE e.enrollment_id=p_enrollment)
 OR internal.academic_attendance_class_period_requires_reconciliation_v1(p_school,p_class,p_period)
 THEN RAISE EXCEPTION 'TEMPORAL_ATTENDANCE_SUMMARY_REQUIRES_RECONCILIATION' USING ERRCODE='PT409'; END IF;
END $row$;
REVOKE ALL ON FUNCTION internal.academic_temporal_attendance_assert_summary_write_v1(uuid,uuid,uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION internal.academic_temporal_attendance_summary_guard_v1()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $guard$
BEGIN
 IF TG_OP='TRUNCATE' THEN
   IF EXISTS(SELECT 1 FROM internal.academic_class_membership_events_v1)
   OR EXISTS(SELECT 1 FROM klasse_presence_private.institutional_staff_rollout WHERE academic_temporal_membership_enabled)
   THEN RAISE EXCEPTION 'TEMPORAL_ATTENDANCE_SUMMARY_REQUIRES_RECONCILIATION' USING ERRCODE='PT409'; END IF;
   RETURN NULL;
 END IF;
 IF TG_OP IN ('UPDATE','DELETE') THEN
   PERFORM internal.academic_temporal_attendance_assert_summary_write_v1(OLD.escola_id,OLD.turma_id,OLD.periodo_letivo_id,OLD.matricula_id);
 END IF;
 IF TG_OP IN ('INSERT','UPDATE') THEN
   PERFORM internal.academic_temporal_attendance_assert_summary_write_v1(NEW.escola_id,NEW.turma_id,NEW.periodo_letivo_id,NEW.matricula_id);
   RETURN NEW;
 END IF;
 RETURN OLD;
END $guard$;
REVOKE ALL ON FUNCTION internal.academic_temporal_attendance_summary_guard_v1() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER a_01_temporal_attendance_summary_guard BEFORE INSERT OR UPDATE OR DELETE ON public.frequencia_status_periodo
 FOR EACH ROW EXECUTE FUNCTION internal.academic_temporal_attendance_summary_guard_v1();
CREATE TRIGGER temporal_attendance_summary_truncate_guard BEFORE TRUNCATE ON public.frequencia_status_periodo
 FOR EACH STATEMENT EXECUTE FUNCTION internal.academic_temporal_attendance_summary_guard_v1();

DO $post$
BEGIN
 IF md5(pg_get_functiondef('klasse_private.fechar_periodo_academico_core(uuid,uuid,uuid)'::regprocedure)) IS DISTINCT FROM '63d01427ad93c3525e855227050128d8'
 OR md5(pg_get_functiondef('public.frequencia_resumo_periodo(uuid,uuid)'::regprocedure)) IS DISTINCT FROM '718a2f3434db66b87b8cc5a393cb180a'
 OR md5(pg_get_functiondef('public.refresh_frequencia_status_periodo_deprecated(uuid,uuid)'::regprocedure)) IS DISTINCT FROM 'e59e8f86f5ad7faf374e57627ef2c5f5'
 OR (SELECT relacl::text FROM pg_class WHERE oid='public.frequencia_status_periodo'::regclass) IS DISTINCT FROM
   '{postgres=arwdDxtm/postgres,anon=arwdDxtm/postgres,authenticated=arwdDxtm/postgres,service_role=arwdDxtm/postgres}'
 OR (SELECT proacl::text FROM pg_proc WHERE oid='klasse_private.fechar_periodo_academico_core(uuid,uuid,uuid)'::regprocedure)
    IS DISTINCT FROM '{postgres=X/postgres,authenticated=X/postgres}'
 OR (SELECT proacl::text FROM pg_proc WHERE oid='klasse_private.academic_temporal_attendance_assert_closure_v1(uuid,uuid,uuid)'::regprocedure)
    IS DISTINCT FROM '{postgres=X/postgres,authenticated=X/postgres}'
 OR EXISTS(SELECT 1 FROM unnest(ARRAY['anon','authenticated','service_role']) n(role_name)
  WHERE has_function_privilege(n.role_name,'internal.academic_temporal_attendance_assert_summary_write_v1(uuid,uuid,uuid,uuid)','EXECUTE')
  OR has_function_privilege(n.role_name,'internal.academic_temporal_attendance_summary_guard_v1()','EXECUTE'))
 OR EXISTS(SELECT 1 FROM klasse_presence_private.institutional_staff_rollout WHERE academic_temporal_membership_enabled)
 THEN RAISE EXCEPTION 'TEMPORAL_CLOSURE_POSTCONDITION'; END IF;
END $post$;
COMMIT;
