-- Phase 2d-2: prospective observation at an existing authenticated
-- canonical attendance snapshot. No roster, write, or coverage redesign.
BEGIN;
SET LOCAL lock_timeout='3s';
DO $pre$
DECLARE x record;
BEGIN
 IF to_regprocedure('internal.academic_temporal_attendance_eligibility_at_v1(uuid,uuid,uuid,date,uuid)') IS NULL
 OR EXISTS(SELECT 1 FROM klasse_presence_private.institutional_staff_rollout WHERE academic_temporal_membership_enabled)
 THEN RAISE EXCEPTION 'TEMPORAL_SNAPSHOT_PHASE_REQUIRED_INACTIVE'; END IF;
 FOR x IN SELECT * FROM (VALUES
 ('internal.shared_attendance_member_v1(uuid,uuid,uuid,date,jsonb,uuid)','33b95a42d4177d7b801a11b84377e776','{postgres=X/postgres}'),
 ('klasse_private.school_attendance_coverage_v1(uuid,uuid,date,uuid,uuid)','2e64e458470df1b0dd28936272445d7f','{postgres=X/postgres,authenticated=X/postgres}'),
 ('public.shared_attendance_batch_v1(uuid,text,jsonb,boolean)','d597b11f4e5a372e04097b58f4d8c501','{postgres=X/postgres,authenticated=X/postgres}'),
 ('public.upsert_frequencias_batch(uuid,uuid,uuid,date,jsonb)','b067bee93b60d1881c4295e39115e0be','{postgres=X/postgres,authenticated=X/postgres,service_role=X/postgres}')
 ) v(signature,fingerprint,acl) LOOP
 IF NOT EXISTS(SELECT 1 FROM pg_proc p WHERE p.oid=to_regprocedure(x.signature)
 AND p.proowner='postgres'::regrole AND md5(pg_get_functiondef(p.oid))=x.fingerprint AND p.proacl::text=x.acl)
 THEN RAISE EXCEPTION 'TEMPORAL_SNAPSHOT_BASELINE_CHANGED: %',x.signature; END IF;
 END LOOP;
END $pre$;

CREATE FUNCTION internal.academic_temporal_eligibility_observe_snapshot_v1(p_school uuid,p_class uuid,p_year uuid,p_offer uuid,p_day date)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $observe$
DECLARE v_member uuid;
BEGIN
 -- Existing writer checks the exact teacher, offering, class, year, period,
 -- authorization and shared occurrence first. Repeat essential school/polo
 -- and teacher constraints here; this has no external EXECUTE grant.
 IF p_day IS DISTINCT FROM (statement_timestamp() AT TIME ZONE 'Africa/Luanda')::date
 OR p_school IS DISTINCT FROM public.current_tenant_escola_id()
 OR auth.uid() IS NULL OR public.klasse_auth_session_live() IS DISTINCT FROM true
 OR public.user_has_role_in_school(p_school,ARRAY['professor']) IS DISTINCT FROM true
 OR NOT EXISTS(SELECT 1 FROM public.turma_disciplinas td JOIN public.turmas t ON t.id=td.turma_id AND t.escola_id=td.escola_id
  JOIN public.professores pr ON pr.id=td.professor_id AND pr.escola_id=td.escola_id
  JOIN public.anos_letivos y ON y.id=t.session_id AND y.escola_id=t.escola_id AND y.id=t.ano_letivo_id
  WHERE td.id=p_offer AND td.escola_id=p_school AND t.id=p_class AND t.session_id=p_year
  AND pr.profile_id=auth.uid() AND y.ativo AND y.arquivado_em IS NULL
  AND t.status_validacao='ativo' AND t.status_fecho='ABERTO' AND cc_security.allowed_turma(p_school,t.id,y.ano))
 OR NOT EXISTS(SELECT 1 FROM public.matriculas m JOIN internal.academic_class_membership_events_v1 e ON e.enrollment_id=m.id
  WHERE m.escola_id=p_school AND m.turma_id=p_class AND m.session_id=p_year)
 THEN RETURN; END IF;
 BEGIN
  IF NOT internal.academic_temporal_eligibility_school_lock_v1(p_school) THEN RETURN; END IF;
  -- The existing snapshot has already locked its class/offer/period.
  -- Never wait on enrollment after taking the school fence: the competing
  -- mutation may have its row first. No observation survives this block
  -- if a relevant row cannot be locked.
  PERFORM 1 FROM public.matriculas m WHERE m.escola_id=p_school AND m.turma_id=p_class AND m.session_id=p_year
   AND EXISTS(SELECT 1 FROM internal.academic_class_membership_events_v1 e WHERE e.enrollment_id=m.id)
   ORDER BY m.id FOR SHARE NOWAIT;
  FOR v_member IN
   SELECT m.id FROM public.matriculas m
   LEFT JOIN LATERAL(SELECT x.* FROM internal.academic_temporal_eligibility_events_v1 x
    WHERE x.school_id=p_school AND x.enrollment_id=m.id AND x.kind IN ('observed','unavailable')
    ORDER BY x.observed_at DESC,x.id DESC LIMIT 1) prev ON true
   WHERE m.escola_id=p_school AND m.turma_id=p_class AND m.session_id=p_year
    AND EXISTS(SELECT 1 FROM internal.academic_class_membership_events_v1 e WHERE e.enrollment_id=m.id)
    AND (prev.id IS NULL OR (prev.class_id,prev.year_id,prev.active_value,prev.status_value)
      IS DISTINCT FROM (m.turma_id,m.session_id,m.ativo,m.status)
     OR EXISTS(SELECT 1 FROM internal.academic_temporal_eligibility_events_v1 x
      WHERE x.school_id=p_school AND x.kind='invalidated' AND (x.enrollment_id IS NULL OR x.enrollment_id=m.id)
       AND (x.class_id IS NULL OR x.class_id=p_class) AND (x.observed_at,x.id)>(prev.observed_at,prev.id)))
   ORDER BY m.id LOOP
    PERFORM internal.academic_temporal_eligibility_observe_v1(p_school,v_member);
  END LOOP;
 EXCEPTION WHEN lock_not_available THEN
  RETURN;
 WHEN SQLSTATE 'PT409' THEN
  IF SQLERRM='TEMPORAL_ELIGIBILITY_CONCURRENT_REVIEW' THEN RETURN; END IF;
  RAISE;
 END;
END $observe$;
REVOKE ALL ON FUNCTION internal.academic_temporal_eligibility_observe_snapshot_v1(uuid,uuid,uuid,uuid,date) FROM PUBLIC,anon,authenticated,service_role;

DO $patch$
DECLARE d text; needle text:=' IF v_mode=''snapshot'' THEN'||chr(10)||'  RETURN (CASE WHEN p_occurrence IS NULL'; update_text text;
BEGIN
 d:=pg_get_functiondef('internal.shared_attendance_member_v1(uuid,uuid,uuid,date,jsonb,uuid)'::regprocedure);
 IF (length(d)-length(replace(d,needle,'')))<>length(needle) THEN RAISE EXCEPTION 'TEMPORAL_SNAPSHOT_PATCH_TARGET_CHANGED'; END IF;
 update_text:=' IF v_mode=''snapshot'' THEN'||chr(10)||'  IF NOT v_closed THEN PERFORM internal.academic_temporal_eligibility_observe_snapshot_v1(v_school,p_turma_id,v_year,v_td,p_data); END IF;'||chr(10)||'  RETURN (CASE WHEN p_occurrence IS NULL';
 EXECUTE replace(d,needle,update_text);
 IF replace(pg_get_functiondef('internal.shared_attendance_member_v1(uuid,uuid,uuid,date,jsonb,uuid)'::regprocedure),update_text,needle) IS DISTINCT FROM d
 OR (SELECT proacl::text FROM pg_proc WHERE oid='internal.shared_attendance_member_v1(uuid,uuid,uuid,date,jsonb,uuid)'::regprocedure) IS DISTINCT FROM '{postgres=X/postgres}'
 OR md5(pg_get_functiondef('klasse_private.school_attendance_coverage_v1(uuid,uuid,date,uuid,uuid)'::regprocedure))<>'2e64e458470df1b0dd28936272445d7f'
 THEN RAISE EXCEPTION 'TEMPORAL_SNAPSHOT_CONTRACT_CHANGED'; END IF;
END $patch$;
COMMIT;
