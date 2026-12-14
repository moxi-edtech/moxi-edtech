-- Forward-only: preserve the installed notification resolver signature.
-- No new grants to anon, no generic role aliases, no profile-only actor authorization.
BEGIN;
SET LOCAL lock_timeout='5s';
DO $preflight$
BEGIN
 IF (SELECT md5(btrim(prosrc)) FROM pg_proc WHERE oid=to_regprocedure('public.get_users_by_role(uuid,public.user_role[])')) IS DISTINCT FROM '11b022cfee6fd176628e00827eee204a'
 THEN RAISE EXCEPTION 'NOTIFICATION_RECIPIENT_BASELINE_CHANGED'; END IF;
END $preflight$;
CREATE OR REPLACE FUNCTION public.get_users_by_role(p_escola_id uuid,p_roles public.user_role[])
RETURNS TABLE(user_id uuid,role public.user_role)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $scope$
DECLARE v_actor uuid:=auth.uid(); v_role text; v_role_count int; v_authority jsonb; v_rotation jsonb;
 v_targets text[]:=p_roles::text[];
 v_allowed constant text[]:=ARRAY['professor','secretaria','secretaria_financeiro','admin_secretaria','admin_secretario','admin_financeiro','admin','admin_escola','staff_admin','diretor','financeiro'];
BEGIN
 IF p_escola_id IS NULL OR coalesce(cardinality(v_targets),0)=0 OR array_position(v_targets,NULL) IS NOT NULL
 OR NOT v_targets <@ v_allowed THEN RAISE EXCEPTION 'NOTIFICATION_RECIPIENT_FORBIDDEN' USING ERRCODE='42501'; END IF;
 IF current_setting('role',true) IS DISTINCT FROM 'service_role' THEN
   IF current_setting('role',true) IS DISTINCT FROM 'authenticated' OR v_actor IS NULL
   OR NOT coalesce(public.klasse_auth_session_live(),false)
   OR public.current_tenant_escola_id() IS DISTINCT FROM p_escola_id
   THEN RAISE EXCEPTION 'NOTIFICATION_RECIPIENT_FORBIDDEN' USING ERRCODE='42501'; END IF;
   v_rotation:=public.klasse_password_rotation_status();
   IF v_rotation->>'required' IS DISTINCT FROM 'false' OR v_rotation->>'session_stale' IS DISTINCT FROM 'false'
   THEN RAISE EXCEPTION 'NOTIFICATION_RECIPIENT_FORBIDDEN' USING ERRCODE='42501'; END IF;
   SELECT min(eu.papel::text),count(DISTINCT eu.papel::text) INTO v_role,v_role_count FROM public.escola_users eu
   JOIN public.escolas e ON e.id=eu.escola_id AND e.tenant_type='k12' AND e.status='ativa'
   JOIN public.profiles p ON p.user_id=eu.user_id AND p.deleted_at IS NULL
   WHERE eu.user_id=v_actor AND eu.escola_id=p_escola_id AND eu.tenant_type='k12'
   AND NOT EXISTS(SELECT 1 FROM klasse_presence_private.school_staff_suspensions s WHERE s.school_id=p_escola_id AND s.user_id=v_actor);
   IF v_role_count<>1 OR v_role IS NULL OR v_role NOT IN ('admin','admin_escola','staff_admin','admin_financeiro','admin_secretaria','admin_secretario','diretor','diretor_pedagogico','secretaria','secretaria_financeiro','financeiro','professor')
   THEN RAISE EXCEPTION 'NOTIFICATION_RECIPIENT_FORBIDDEN' USING ERRCODE='42501'; END IF;
   IF v_role='diretor_pedagogico' THEN
     v_authority:=public.klasse_institutional_membership_authority(p_escola_id);
     IF v_authority->>'user_id' IS DISTINCT FROM v_actor::text OR v_authority->>'membership_role' IS DISTINCT FROM v_role
     OR NOT v_targets <@ ARRAY['professor','admin','secretaria']::text[]
     OR ('professor'=ANY(v_targets) AND NOT coalesce((v_authority->'capabilities') ? 'teachers.read',false))
     THEN RAISE EXCEPTION 'NOTIFICATION_RECIPIENT_FORBIDDEN' USING ERRCODE='42501'; END IF;
   ELSIF v_role='professor' AND NOT v_targets <@ ARRAY['secretaria','secretaria_financeiro','admin_escola','admin_secretaria','admin_financeiro','admin','staff_admin','diretor']::text[]
   THEN RAISE EXCEPTION 'NOTIFICATION_RECIPIENT_FORBIDDEN' USING ERRCODE='42501'; END IF;
 END IF;
 RETURN QUERY
 SELECT DISTINCT p.user_id,p.role
 FROM public.profiles p
 JOIN public.escola_users eu ON eu.user_id=p.user_id AND eu.escola_id=p_escola_id
   AND eu.tenant_type='k12' AND eu.papel::text=p.role::text
 WHERE p.escola_id=p_escola_id AND p.role=ANY(p_roles) AND p.deleted_at IS NULL
 AND NOT EXISTS(SELECT 1 FROM klasse_presence_private.school_staff_suspensions s WHERE s.school_id=p_escola_id AND s.user_id=p.user_id)
 AND (v_role IS DISTINCT FROM 'diretor_pedagogico' OR p.role::text<>'professor' OR EXISTS(
   SELECT 1 FROM public.professores pr JOIN public.turma_disciplinas td ON td.escola_id=pr.escola_id AND td.professor_id=pr.id
   JOIN public.turmas t ON t.id=td.turma_id AND t.escola_id=td.escola_id
   JOIN public.anos_letivos y ON y.id=t.session_id AND y.escola_id=t.escola_id AND y.ativo
   WHERE pr.profile_id=p.user_id AND pr.escola_id=p_escola_id AND cc_security.allowed_turma(p_escola_id,t.id,t.ano_letivo)
 ));
END $scope$;
REVOKE ALL ON FUNCTION public.get_users_by_role(uuid,public.user_role[]) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.get_users_by_role(uuid,public.user_role[]) TO authenticated,service_role;
NOTIFY pgrst,'reload schema';
COMMIT;
