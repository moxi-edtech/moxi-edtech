-- Purpose-bound teacher onboarding for the existing pedagogical assignment rollout.
-- No new role alias, raw identity reads, RLS change, gate change or historical replay.
-- Pole-restricted schools remain closed until new-teacher allocation is explicit.
BEGIN;
SET LOCAL lock_timeout='5s';
DO $preflight$ BEGIN
 IF (SELECT md5(btrim(prosrc)) FROM pg_proc WHERE oid=to_regprocedure('public.create_or_update_professor_academico(uuid,uuid,jsonb,jsonb,uuid[])')) IS DISTINCT FROM '677e759d2e6a5f71bcd08b1917c33c83'
 OR to_regprocedure('public.klasse_pedagogical_teacher_registration_preflight_v1(uuid,text,uuid[])') IS NOT NULL
 OR to_regprocedure('public.klasse_institutional_membership_authority(uuid)') IS NULL
 OR to_regprocedure('cc_security.is_enforced(uuid)') IS NULL
 THEN RAISE EXCEPTION 'PEDAGOGICAL_TEACHER_REGISTRATION_BASELINE_CHANGED'; END IF;
END $preflight$;
-- This single-purpose projection returns only validation status, never BI/email/profile rows.
CREATE FUNCTION public.klasse_pedagogical_teacher_registration_preflight_v1(p_school uuid,p_bi text DEFAULT NULL,p_disciplines uuid[] DEFAULT '{}')
RETURNS text LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $registration$
DECLARE a jsonb;
BEGIN
 a:=public.klasse_institutional_membership_authority(p_school);
 IF auth.uid() IS NULL OR p_school IS NULL OR public.current_tenant_escola_id() IS DISTINCT FROM p_school
 OR public.klasse_auth_session_live() IS DISTINCT FROM true
 OR a->>'user_id' IS DISTINCT FROM auth.uid()::text OR a->>'school_id' IS DISTINCT FROM p_school::text
 OR a->>'membership_role' IS DISTINCT FROM 'diretor_pedagogico'
 OR NOT coalesce(a->'capabilities' ?& ARRAY['teachers.read','teachers.assign'],false)
 OR cc_security.is_enforced(p_school) IS DISTINCT FROM false
 THEN RETURN 'FORBIDDEN'; END IF;
 IF coalesce(cardinality(p_disciplines),0)>200 OR EXISTS(
 SELECT 1 FROM unnest(coalesce(p_disciplines,'{}'::uuid[])) d(id)
 WHERE NOT EXISTS(SELECT 1 FROM public.disciplinas_catalogo c WHERE c.escola_id=p_school AND c.id=d.id))
 THEN RETURN 'INVALID_SKILLS'; END IF;
 IF nullif(btrim(p_bi),'') IS NOT NULL THEN
  IF upper(btrim(p_bi)) !~ '^[A-Z0-9]{14}$' OR btrim(p_bi) ~ '^0+$' THEN RETURN 'INVALID_BI'; END IF;
  IF EXISTS(SELECT 1 FROM public.teachers t WHERE t.escola_id=p_school AND t.numero_bi=upper(btrim(p_bi))) THEN RETURN 'BI_ALREADY_REGISTERED'; END IF;
 END IF;
 RETURN 'OK';
END $registration$;
REVOKE ALL ON FUNCTION public.klasse_pedagogical_teacher_registration_preflight_v1(uuid,text,uuid[]) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.klasse_pedagogical_teacher_registration_preflight_v1(uuid,text,uuid[]) TO authenticated;

DO $writer$
DECLARE src text; marker text; old_guard text; new_guard text;
BEGIN
 SELECT pg_get_functiondef('public.create_or_update_professor_academico(uuid,uuid,jsonb,jsonb,uuid[])'::regprocedure) INTO src;
 marker:='  v_skills_inserted int := 0;';
 IF (length(src)-length(replace(src,marker,'')))/length(marker)<>1 THEN RAISE EXCEPTION 'TEACHER_REGISTRATION_DECLARATION_DRIFT'; END IF;
 src:=replace(src,marker,marker||E'\n  v_pedagogical boolean;');
 marker:=E'  IF NOT (\n    EXISTS (SELECT 1 FROM public.escola_users eu';
 IF (length(src)-length(replace(src,marker,'')))/length(marker)<>1 THEN RAISE EXCEPTION 'TEACHER_REGISTRATION_GUARD_DRIFT'; END IF;
 new_guard:=$guard$  SELECT EXISTS(SELECT 1 FROM public.escola_users eu WHERE eu.escola_id=p_escola_id AND eu.user_id=auth.uid() AND eu.tenant_type='k12' AND eu.papel::text='diretor_pedagogico') INTO v_pedagogical;
  IF v_pedagogical THEN
    IF public.klasse_pedagogical_teacher_registration_preflight_v1(p_escola_id,p_teacher->>'numero_bi',p_disciplina_ids) IS DISTINCT FROM 'OK'
      OR nullif(p_teacher->>'carga_contratual_minutos','') IS NOT NULL
    THEN RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE='42501'; END IF;
  ELS$guard$;
 -- The legacy guard and its exceptions remain unchanged for all other roles.
 src:=replace(src,marker,new_guard||substring(marker from 3));
 marker:=$guard$    RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
  END IF;

  -- Auth's profile trigger$guard$;
 IF (length(src)-length(replace(src,marker,'')))/length(marker)<>1 THEN RAISE EXCEPTION 'TEACHER_REGISTRATION_LEGACY_GUARD_DRIFT'; END IF;
 -- ELSIF is one IF chain, so the existing END IF remains authoritative.
 marker:=$guard$  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('klasse:teacher-assign:'||p_escola_id::text,0));$guard$;
 IF (length(src)-length(replace(src,marker,'')))/length(marker)<>1 THEN RAISE EXCEPTION 'TEACHER_REGISTRATION_LOCK_DRIFT'; END IF;
 src:=replace(src,marker,marker||$guard$
  IF v_pedagogical AND public.klasse_pedagogical_teacher_registration_preflight_v1(p_escola_id,p_teacher->>'numero_bi',p_disciplina_ids) IS DISTINCT FROM 'OK' THEN
    RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE='42501';
  END IF;$guard$);
 EXECUTE src;
END $writer$;
NOTIFY pgrst,'reload schema';
COMMIT;
