-- Phase 2c-2: refuse regulatory recomputation when a tracked enrollment's
-- curricular/attendance timeline is not yet certified. No historic decisions
-- are rewritten, no role is added, and the feature remains disabled.
BEGIN;
SET LOCAL lock_timeout='3s';
DO $preflight$
DECLARE x record;
BEGIN
 IF to_regprocedure('internal.academic_attendance_period_recorded_v1(uuid,uuid,uuid)') IS NULL
 OR to_regprocedure('klasse_private.academic_temporal_attendance_assert_closure_v1(uuid,uuid,uuid)') IS NULL
 OR EXISTS(SELECT 1 FROM klasse_presence_private.institutional_staff_rollout WHERE academic_temporal_membership_enabled)
 THEN RAISE EXCEPTION 'TEMPORAL_REGULATORY_PHASE_REQUIRED_INACTIVE'; END IF;
 FOR x IN SELECT * FROM (VALUES
 ('internal.klasse_raw_resolve_raa_decreto_for_matricula(uuid,uuid)','3d99f38e435c28a8cc5a9ff561beec9c','{postgres=X/postgres}'),
 ('internal.klasse_raw_resolve_raa_progression_for_matricula_generic(uuid,uuid)','bf956d8775493b02c125ea68a13387c9','{postgres=X/postgres}'),
 ('internal.klasse_raw_resolve_raa_eja_oficial(uuid,uuid)','82c3d1a676b5a270b6eab8b62e5c03f2','{postgres=X/postgres}'),
 ('public.raa_faltas_atuais(uuid,uuid)','b26ec11b9e6d5596e3e5a2c07c7f6222','{postgres=X/postgres,service_role=X/postgres,authenticated=X/postgres}'),
 ('internal.klasse_raw_resolve_raa_progression_for_matricula(uuid,uuid)','6211091efb8ff1cbc3daa1116b5666af','{postgres=X/postgres}'),
 ('public.resolve_raa_decreto_for_matricula(uuid,uuid)','cec2453325aa171254892f6fe3c791ca','{postgres=X/postgres,authenticated=X/postgres,service_role=X/postgres}'),
 ('public.resolve_raa_eja_oficial(uuid,uuid)','0e9a68e5d458350890d80a5bae0c083e','{postgres=X/postgres,authenticated=X/postgres,service_role=X/postgres}'),
 ('public.resolve_raa_progression_for_matricula_generic(uuid,uuid)','cc5f7c2a16eb6c8c852483ae6bff65db','{postgres=X/postgres,authenticated=X/postgres,service_role=X/postgres}'),
 ('public.resolve_raa_progression_for_matricula(uuid,uuid)','5e530bd3ca2bdd0a47cf541a1641c815','{postgres=X/postgres,authenticated=X/postgres,service_role=X/postgres}'),
 ('internal.klasse_progression_allowed(uuid,uuid)','118fa8bc1e0a00c5444b2b9891c329ed','{postgres=X/postgres}'),
 ('internal.klasse_progression_projection(uuid,uuid,jsonb)','2bff2c187af57e12d104fa07c395f094','{postgres=X/postgres}'),
 ('internal.klasse_raw_resolve_estado_resultado(uuid,uuid)','a8c21744aad969ecfb8ab2ea8eb248f3','{postgres=X/postgres}')
 ) v(signature,fingerprint,acl) LOOP
 IF NOT EXISTS(SELECT 1 FROM pg_proc p WHERE p.oid=to_regprocedure(x.signature) AND p.proowner='postgres'::regrole
  AND md5(pg_get_functiondef(p.oid))=x.fingerprint AND p.proacl::text=x.acl)
 THEN RAISE EXCEPTION 'TEMPORAL_REGULATORY_BASELINE_CHANGED: %',x.signature; END IF;
 END LOOP;
END $preflight$;

-- Even an observed anchor alone is not sufficient proof: the pre-anchor
-- roster/selection and curricular mapping are still unknown. Until a proved
-- reconciliation certificate exists, do not reinterpret old absences as
-- destination-class offerings, or compute a misleading legal result.
CREATE FUNCTION internal.academic_temporal_regulatory_assert_ready_v1(p_school uuid,p_enrollment uuid)
RETURNS void LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $guard$
BEGIN
 IF EXISTS(SELECT 1 FROM internal.academic_class_membership_events_v1 e
 WHERE e.school_id=p_school AND e.enrollment_id=p_enrollment)
 THEN RAISE EXCEPTION 'TEMPORAL_REGULATORY_REQUIRES_RECONCILIATION' USING ERRCODE='PT409'; END IF;
END $guard$;
REVOKE ALL ON FUNCTION internal.academic_temporal_regulatory_assert_ready_v1(uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;

-- Patch only the four raw recomputation entry points. Public authorization,
-- projection, ratified historic snapshots and authorized promotions are
-- unchanged: canonical progression returns those existing decisions before
-- delegating to the raw decree/generic recomputation.
DO $patches$
DECLARE x record; old_def text; new_def text; old_acl text;
BEGIN
 FOR x IN SELECT * FROM (VALUES
 ('internal.klasse_raw_resolve_raa_decreto_for_matricula(uuid,uuid)',$needle$  v_regime := public.resolve_regime_academico(v_matricula.turma_id);$needle$,$patch$  PERFORM internal.academic_temporal_regulatory_assert_ready_v1(p_escola_id,p_matricula_id);
  v_regime := public.resolve_regime_academico(v_matricula.turma_id);$patch$),
 ('internal.klasse_raw_resolve_raa_progression_for_matricula_generic(uuid,uuid)',$needle$  v_regime := public.resolve_regime_academico(v_matricula.turma_id);$needle$,$patch$  PERFORM internal.academic_temporal_regulatory_assert_ready_v1(p_escola_id,p_matricula_id);
  v_regime := public.resolve_regime_academico(v_matricula.turma_id);$patch$),
 ('internal.klasse_raw_resolve_raa_eja_oficial(uuid,uuid)',$needle$ regime:=public.resolve_regime_academico(m.turma_id);$needle$,$patch$ PERFORM internal.academic_temporal_regulatory_assert_ready_v1(p_escola_id,p_matricula_id);
 regime:=public.resolve_regime_academico(m.turma_id);$patch$),
 ('public.raa_faltas_atuais(uuid,uuid)',$needle$ SELECT coalesce(jsonb_object_agg(x.turma_disciplina_id::text,x.faltas),'{}'::jsonb) INTO counts FROM ($needle$,$patch$ PERFORM internal.academic_temporal_regulatory_assert_ready_v1(p_escola_id,p_matricula_id);
 SELECT coalesce(jsonb_object_agg(x.turma_disciplina_id::text,x.faltas),'{}'::jsonb) INTO counts FROM ($patch$)
 ) v(signature,needle,patch) LOOP
 SELECT pg_get_functiondef(p.oid),p.proacl::text INTO old_def,old_acl
 FROM pg_proc p WHERE p.oid=to_regprocedure(x.signature);
 IF (length(old_def)-length(replace(old_def,x.needle,'')))<>length(x.needle)
 THEN RAISE EXCEPTION 'TEMPORAL_REGULATORY_PATCH_TARGET_CHANGED: %',x.signature; END IF;
 new_def:=replace(old_def,x.needle,x.patch);
 EXECUTE new_def;
 IF replace(pg_get_functiondef(to_regprocedure(x.signature)),x.patch,x.needle) IS DISTINCT FROM old_def
 OR (SELECT p.proacl::text FROM pg_proc p WHERE p.oid=to_regprocedure(x.signature)) IS DISTINCT FROM old_acl
 THEN RAISE EXCEPTION 'TEMPORAL_REGULATORY_CONTRACT_CHANGED: %',x.signature; END IF;
 END LOOP;
 IF EXISTS(SELECT 1 FROM unnest(ARRAY['anon','authenticated','service_role']) n(role_name)
  WHERE has_function_privilege(n.role_name,'internal.academic_temporal_regulatory_assert_ready_v1(uuid,uuid)','EXECUTE'))
 OR EXISTS(SELECT 1 FROM klasse_presence_private.institutional_staff_rollout WHERE academic_temporal_membership_enabled)
 THEN RAISE EXCEPTION 'TEMPORAL_REGULATORY_POSTCONDITION'; END IF;
END $patches$;
COMMIT;
