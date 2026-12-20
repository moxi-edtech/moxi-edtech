-- Incremental candidate. Reuse the already installed language writer.
-- Permit the exact owner-approved frozen quarterly model to survive a language
-- identity correction. No new write endpoint, no snapshot rewrite, no exam
-- ratification, no bypass of the existing evidence and timetable guards.
BEGIN;
SET LOCAL lock_timeout='2s';
CREATE TEMP TABLE raa_language_acl ON COMMIT DROP AS
 SELECT oid,proowner,proacl,prosecdef,proconfig FROM pg_proc WHERE oid IN (
 'internal.language_transition_assert_pair_v1(uuid,uuid,uuid)'::regprocedure,
 'public.curriculo_language_transition_v1(uuid,uuid,uuid,uuid,uuid,jsonb,boolean)'::regprocedure);
DO $fence$ BEGIN
 IF current_user<>'postgres' OR public.safe_auth_uid() IS NOT NULL
 OR (SELECT count(*) FROM pg_temp.raa_language_acl)<>2
 OR NOT EXISTS(SELECT 1 FROM pg_temp.raa_language_acl WHERE oid='internal.language_transition_assert_pair_v1(uuid,uuid,uuid)'::regprocedure AND proowner='postgres'::regrole AND prosecdef)
 OR NOT EXISTS(SELECT 1 FROM pg_temp.raa_language_acl WHERE oid='public.curriculo_language_transition_v1(uuid,uuid,uuid,uuid,uuid,jsonb,boolean)'::regprocedure AND proowner='klasse_curriculum_writer'::regrole AND prosecdef)
 OR has_schema_privilege('klasse_curriculum_writer','public','CREATE')
 THEN RAISE EXCEPTION 'RAA_LANGUAGE_BASELINE_CHANGED'; END IF;
END $fence$;
DO $patch$
DECLARE d text; prev text; nxt text;
BEGIN
 SELECT pg_get_functiondef('internal.language_transition_assert_pair_v1(uuid,uuid,uuid)'::regprocedure) INTO STRICT d;
 prev:=$s$OR o.avaliacao_modelo_snapshot IS DISTINCT FROM internal.raa_offering_model_contract_v1(p_school,om.id)$s$;
 nxt:=$s$OR (o.avaliacao_modelo_snapshot IS DISTINCT FROM internal.raa_offering_model_contract_v1(p_school,om.id)
   AND NOT coalesce(t.ano_letivo=2026 AND o.modelo_avaliacao_id IS NULL
    AND EXISTS(SELECT 1 FROM public.classes cl
      CROSS JOIN LATERAL (SELECT CASE WHEN cl.numero IN (6,9,12) THEN 'exam_class' ELSE 'transition' END AS profile) pr
      CROSS JOIN LATERAL (SELECT '{"1":[{"code":"MAC","peso":50},{"code":"NPT","peso":50}],"2":[{"code":"MAC","peso":50},{"code":"NPT","peso":50}]}'::jsonb ||
        jsonb_build_object('3',CASE WHEN pr.profile='exam_class' THEN '[{"code":"MAC","peso":100}]'::jsonb ELSE '[{"code":"MAC","peso":50},{"code":"NPT","peso":50}]'::jsonb END) AS periods) po
      WHERE cl.escola_id=p_school AND cl.id=t.classe_id AND cl.numero BETWEEN 5 AND 12
      AND o.avaliacao_modelo_snapshot=jsonb_build_object(
       'version',1,'tipo','trimestral','estado','resolvido','origem','raa_106_26_reconciliacao','modelo_id',NULL,
       'componentes',po.periods->'1',
       'regras',jsonb_build_object('raa_profile',pr.profile,'raa_policy_source','owner-quarterly-50-50-2026-12-15',
        'raa_policy_sha256',encode(sha256(convert_to(po.periods::text,'UTF8')),'hex')) ||
        CASE WHEN pr.profile='exam_class' THEN '{"raa_exam_target":"pending","raa_exam_scope_status":"pending"}'::jsonb ELSE '{}'::jsonb END,
       'formula',jsonb_build_object('raa_106_26_periods',po.periods))
    ),false))$s$;
 IF length(d)-length(replace(d,prev,''))<>length(prev) THEN RAISE EXCEPTION 'RAA_LANGUAGE_PAIR_PATCH_MISSING'; END IF;
 EXECUTE replace(d,prev,nxt);
END $patch$;
GRANT CREATE ON SCHEMA public TO klasse_curriculum_writer;
SET LOCAL ROLE klasse_curriculum_writer;
DO $confirm$
DECLARE d text; prev text:='p_provisional IS DISTINCT FROM true';
BEGIN
 SELECT pg_get_functiondef('public.curriculo_language_transition_v1(uuid,uuid,uuid,uuid,uuid,jsonb,boolean)'::regprocedure) INTO STRICT d;
 IF length(d)-length(replace(d,prev,''))<>length(prev) THEN RAISE EXCEPTION 'RAA_LANGUAGE_CONFIRM_PATCH_MISSING'; END IF;
 EXECUTE replace(d,prev,'p_provisional IS NULL');
END $confirm$;
RESET ROLE;
REVOKE CREATE ON SCHEMA public FROM klasse_curriculum_writer;
DO $verify$ BEGIN
 IF has_schema_privilege('klasse_curriculum_writer','public','CREATE') OR EXISTS(
 SELECT 1 FROM pg_temp.raa_language_acl a JOIN pg_proc p ON p.oid=a.oid
 WHERE (p.proowner,p.proacl,p.prosecdef,p.proconfig) IS DISTINCT FROM (a.proowner,a.proacl,a.prosecdef,a.proconfig))
 THEN RAISE EXCEPTION 'RAA_LANGUAGE_AUTHORITY_CHANGED'; END IF;
END $verify$;
-- Deliberately no new EXECUTE grant: existing writer remains unavailable to app
-- roles until marked-offering HTTP and real-schema homologation is complete.
COMMIT;
