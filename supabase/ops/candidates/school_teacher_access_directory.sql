-- Incremental read contract. No changes to memberships, Auth or historical migrations.
BEGIN;
CREATE FUNCTION public.school_teacher_access_directory_v1(p_school uuid,p_users uuid[])
RETURNS TABLE(user_id uuid,access_state text,password_change_required boolean)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $body$
DECLARE actor uuid:=auth.uid(); rotation jsonb;
BEGIN
 IF actor IS NULL OR p_school IS NULL OR p_users IS NULL OR cardinality(p_users)>50
 OR NOT coalesce(public.klasse_auth_session_live(),false)
 OR NOT EXISTS(SELECT 1 FROM public.escola_users m
 JOIN public.profiles p ON p.user_id=m.user_id AND p.deleted_at IS NULL
 JOIN public.escolas e ON e.id=m.escola_id AND e.tenant_type='k12' AND e.status='ativa'
 WHERE m.user_id=actor AND m.escola_id=p_school AND m.tenant_type='k12'
 AND m.papel IN ('admin','admin_escola','staff_admin','admin_financeiro','secretaria','secretaria_financeiro','admin_secretaria','admin_secretario')
 AND NOT EXISTS(SELECT 1 FROM klasse_presence_private.school_staff_suspensions s WHERE s.user_id=actor))
 THEN RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE='42501'; END IF;
 rotation:=public.klasse_password_rotation_status();
 IF (rotation->>'required') IS DISTINCT FROM 'false' OR (rotation->>'session_stale') IS DISTINCT FROM 'false'
 THEN RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE='42501'; END IF;
 RETURN QUERY
 SELECT m.user_id,
 CASE WHEN u.id IS NULL OR nullif(lower(trim(u.email)),'') IS NULL
 OR lower(trim(u.email)) IS DISTINCT FROM lower(trim(coalesce(nullif(p.email_auth,''),p.email)))
 THEN 'unavailable'
 WHEN u.banned_until>statement_timestamp() THEN 'blocked'
 WHEN u.email_confirmed_at IS NULL THEN 'unconfirmed'
 ELSE 'confirmed' END::text,
 CASE WHEN u.id IS NOT NULL AND lower(trim(u.email))=lower(trim(coalesce(nullif(p.email_auth,''),p.email)))
 THEN coalesce(r.required,false) ELSE NULL END
 FROM public.escola_users m
 JOIN public.profiles p ON p.user_id=m.user_id AND p.deleted_at IS NULL
 LEFT JOIN auth.users u ON u.id=m.user_id AND u.deleted_at IS NULL
 LEFT JOIN LATERAL (SELECT x.completed_at IS NULL AS required FROM klasse_auth_security.password_rotations x WHERE x.user_id=m.user_id ORDER BY x.event_id DESC LIMIT 1) r ON true
 WHERE m.escola_id=p_school AND m.tenant_type='k12' AND m.papel='professor'
 AND m.user_id=ANY(p_users)
 AND EXISTS(SELECT 1 FROM public.teachers t WHERE t.escola_id=p_school AND t.profile_id=m.user_id);
END $body$;
REVOKE ALL ON FUNCTION public.school_teacher_access_directory_v1(uuid,uuid[]) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.school_teacher_access_directory_v1(uuid,uuid[]) TO authenticated;
NOTIFY pgrst,'reload schema';
COMMIT;
