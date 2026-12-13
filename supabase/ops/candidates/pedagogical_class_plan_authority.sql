-- Reuse the existing school-wide draft and its CAS. No new plan store, ACL or RLS policy.
-- This does not authorize the separate structure/price clone or materialization.
BEGIN;
SET LOCAL lock_timeout='5s';
DO $preflight$ BEGIN
 IF (SELECT md5(prosrc) FROM pg_proc WHERE oid=to_regprocedure('public.school_next_year_class_plan(uuid,integer,integer,jsonb)')) IS DISTINCT FROM '2df63e77be602892ca69e1c0151fd5e8'
 OR to_regprocedure('klasse_private.pedagogical_class_plan_allowed(uuid,integer)') IS NOT NULL
 OR to_regprocedure('klasse_private.institutional_membership_authority(uuid)') IS NULL
 OR to_regprocedure('cc_security.allowed_turma(uuid,uuid,integer)') IS NULL
 OR to_regprocedure('cc_security.is_enforced(uuid)') IS NULL
 OR NOT EXISTS(SELECT 1 FROM pg_class WHERE oid='public.school_next_year_class_plans'::regclass AND relrowsecurity)
 OR has_table_privilege('authenticated','public.school_next_year_class_plans','SELECT,INSERT,UPDATE,DELETE')
 THEN RAISE EXCEPTION 'PEDAGOGICAL_CLASS_PLAN_BASELINE_CHANGED'; END IF;
END $preflight$;

-- The canonical plan has one revision per school/year and no polo key. A
-- polo-scoped principal cannot read or replace the whole-school draft.
CREATE FUNCTION klasse_private.pedagogical_class_plan_allowed(p_school uuid,p_target integer)
RETURNS boolean LANGUAGE sql STABLE SET search_path='' AS $scope$
 SELECT coalesce(p_school=public.current_tenant_escola_id()
 AND a->>'user_id'=auth.uid()::text AND a->>'school_id'=p_school::text
 AND a->>'membership_role'='diretor_pedagogico'
 AND a->'capabilities' ?& ARRAY['classes.read','classes.create','classes.edit','curriculum.manage']
 AND p_target BETWEEN 2000 AND 2100
 AND EXISTS(SELECT 1 FROM public.anos_letivos y WHERE y.escola_id=p_school AND y.ativo AND y.arquivado_em IS NULL AND y.ano=p_target-1)
 AND NOT EXISTS(SELECT 1 FROM public.escola_polos po WHERE po.escola_id=p_school AND po.ativo
  AND NOT EXISTS(SELECT 1 FROM public.escola_user_polos up WHERE up.escola_id=po.escola_id AND up.polo_id=po.id AND up.user_id=auth.uid()))
 AND (NOT cc_security.is_enforced(p_school) OR EXISTS(SELECT 1 FROM public.escola_polos po WHERE po.escola_id=p_school AND po.ativo))
 AND NOT EXISTS(SELECT 1 FROM public.turmas t
  LEFT JOIN public.anos_letivos y ON y.escola_id=t.escola_id AND y.id=t.session_id
  WHERE t.escola_id=p_school AND (t.ano_letivo IN (p_target-1,p_target) OR y.ano IN (p_target-1,p_target)
   OR EXISTS(SELECT 1 FROM public.anos_letivos other WHERE other.escola_id=p_school
    AND other.id=t.ano_letivo_id AND other.ano IN (p_target-1,p_target)))
   AND (y.id IS NULL OR t.ano_letivo_id IS DISTINCT FROM y.id
    OR t.ano_letivo IS DISTINCT FROM y.ano OR NOT coalesce(cc_security.allowed_turma(t.escola_id,t.id,t.ano_letivo),false))),false)
 FROM (SELECT klasse_private.institutional_membership_authority(p_school) a) q
$scope$;
REVOKE ALL ON FUNCTION klasse_private.pedagogical_class_plan_allowed(uuid,integer) FROM PUBLIC,anon,authenticated,service_role;

DO $patch$
DECLARE v text; n text;
BEGIN
 SELECT pg_get_functiondef(oid) INTO STRICT v FROM pg_proc WHERE oid='public.school_next_year_class_plan(uuid,integer,integer,jsonb)'::regprocedure;
 n:=replace(v,'DECLARE v_plan public.school_next_year_class_plans;',
 'DECLARE v_plan public.school_next_year_class_plans;
  v_dp boolean:=false;');
 IF n=v THEN RAISE EXCEPTION 'PLAN_DECLARATION_DRIFT'; END IF; v:=n;
 n:=replace(v,'    OR NOT EXISTS (
      SELECT 1 FROM public.escola_users e JOIN public.profiles p ON p.user_id = e.user_id',
 '    OR NOT (klasse_private.pedagogical_class_plan_allowed(p_escola_id,p_ano_letivo) OR EXISTS (
      SELECT 1 FROM public.escola_users e JOIN public.profiles p ON p.user_id = e.user_id');
 IF n=v THEN RAISE EXCEPTION 'PLAN_ROLE_GUARD_DRIFT'; END IF; v:=n;
 n:=replace(v,chr(10)||'    )'||chr(10)||'  THEN RAISE EXCEPTION ''PLAN_FORBIDDEN''',
 chr(10)||'    ))'||chr(10)||'  THEN RAISE EXCEPTION ''PLAN_FORBIDDEN''');
 IF n=v THEN RAISE EXCEPTION 'PLAN_ROLE_END_DRIFT'; END IF; v:=n;
 n:=replace(v,'  IF p_rev IS NOT NULL OR p_turmas IS NOT NULL THEN',
 '  v_dp:=EXISTS(SELECT 1 FROM public.escola_users e WHERE e.escola_id=p_escola_id AND e.user_id=auth.uid() AND e.tenant_type=''k12'' AND e.papel::text=''diretor_pedagogico'');
  IF p_rev IS NOT NULL OR p_turmas IS NOT NULL THEN');
 IF n=v THEN RAISE EXCEPTION 'PLAN_LOCK_DRIFT'; END IF; v:=n;
 n:=replace(v,'  -- This draft may exist before the new academic year is configured.',
 '  IF v_dp AND NOT klasse_private.pedagogical_class_plan_allowed(p_escola_id,p_ano_letivo)
  THEN RAISE EXCEPTION ''PLAN_FORBIDDEN'' USING ERRCODE=''42501''; END IF;
  -- This draft may exist before the new academic year is configured.');
 IF n=v THEN RAISE EXCEPTION 'PLAN_RECHECK_DRIFT'; END IF; v:=n;
 n:=replace(v,'  RETURN jsonb_build_object(''rev'', v_plan.rev, ''turmas'', v_plan.turmas);',
 '  IF v_dp THEN
    INSERT INTO public.audit_logs(escola_id,actor_id,action,entity,entity_id,portal,details)
    VALUES(p_escola_id,auth.uid(),''NEXT_YEAR_CLASS_PLAN_SAVED'',''school_next_year_class_plans'',p_escola_id::text,''direccao'',
      jsonb_build_object(''ano_letivo'',p_ano_letivo,''revision'',v_plan.rev,''turma_count'',jsonb_array_length(v_plan.turmas)));
  END IF;
  RETURN jsonb_build_object(''rev'', v_plan.rev, ''turmas'', v_plan.turmas);');
 IF n=v THEN RAISE EXCEPTION 'PLAN_AUDIT_DRIFT'; END IF;
 EXECUTE n;
END $patch$;
NOTIFY pgrst,'reload schema';
COMMIT;
