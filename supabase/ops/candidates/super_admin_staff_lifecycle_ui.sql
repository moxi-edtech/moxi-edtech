-- Additive adapter for Super Admin UI. The existing lifecycle RPC remains the sole writer.
BEGIN;
SET LOCAL lock_timeout='5s';
DO $preflight$ BEGIN
 IF to_regprocedure('public.school_staff_lifecycle_v1(uuid,uuid,text,text,text)') IS NULL THEN
   RAISE EXCEPTION 'STAFF_LIFECYCLE_BASELINE_MISSING';
 END IF;
END $preflight$;

CREATE FUNCTION klasse_presence_private.global_staff_lifecycle_rows_v1(p_user uuid DEFAULT NULL)
RETURNS TABLE(user_id uuid,school_id uuid,school_name text,papel text,active boolean,manageable boolean,nome text,email text,telefone text,last_access timestamptz)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $rows$
 WITH scoped AS (
  SELECT m.user_id,m.escola_id AS school_id,m.papel,true AS active
  FROM public.escola_users m
  WHERE (p_user IS NULL OR m.user_id=p_user)
    AND m.papel IN ('admin','admin_escola','staff_admin','admin_financeiro','admin_secretaria','admin_secretario','secretaria','financeiro','secretaria_financeiro','diretor','diretor_pedagogico','formacao_admin','formacao_secretaria','formacao_financeiro')
  UNION ALL
  SELECT s.user_id,s.school_id,s.papel,false FROM klasse_presence_private.school_staff_suspensions s
  WHERE (p_user IS NULL OR s.user_id=p_user)
 ), candidates AS (
 SELECT DISTINCT ON (m.user_id) m.*,e.nome AS school_name,e.status AS school_status,e.tenant_type,p.nome,p.email,p.telefone,p.role::text AS profile_role,p.global_role,p.escola_id,p.current_escola_id,p.email_auth,p.email_real,u.email AS auth_email,u.last_sign_in_at,u.banned_until
 FROM scoped m JOIN public.profiles p ON p.user_id=m.user_id AND p.deleted_at IS NULL
 JOIN auth.users u ON u.id=m.user_id AND u.deleted_at IS NULL
 JOIN public.escolas e ON e.id=m.school_id
 ORDER BY m.user_id,m.active DESC,m.school_id
 )
 SELECT c.user_id,c.school_id,c.school_name,c.papel,c.active,
 coalesce(c.user_id<>auth.uid() AND c.school_status NOT IN ('suspensa','excluida')
 AND ((c.tenant_type='k12' AND c.papel IN ('admin','admin_escola','staff_admin','admin_financeiro','admin_secretaria','secretaria','financeiro','secretaria_financeiro','diretor','diretor_pedagogico'))
 OR (c.tenant_type='formacao' AND c.papel IN ('formacao_admin','formacao_secretaria','formacao_financeiro')))
 AND c.profile_role NOT IN ('super_admin','global_admin','superadmin')
 AND coalesce(c.global_role,'guest') IN ('','guest')
 AND lower(c.auth_email)=lower(c.email)
 AND ((c.active AND c.escola_id=c.school_id
   AND (SELECT count(*) FROM public.escola_users x WHERE x.user_id=c.user_id)=1
   AND NOT EXISTS(SELECT 1 FROM klasse_presence_private.school_staff_suspensions x WHERE x.user_id=c.user_id))
 OR (NOT c.active AND c.profile_role='guest' AND c.escola_id IS NULL AND c.current_escola_id IS NULL
   AND c.banned_until='9999-12-31 00:00:00+00'::timestamptz
   AND NOT EXISTS(SELECT 1 FROM public.escola_users x WHERE x.user_id=c.user_id)
   AND (SELECT count(*) FROM klasse_presence_private.school_staff_suspensions x WHERE x.user_id=c.user_id)=1))
 AND NOT EXISTS(SELECT 1 FROM public.escola_administradores x WHERE x.user_id=c.user_id)
 AND NOT EXISTS(SELECT 1 FROM public.escola_user_polos x WHERE x.user_id=c.user_id)
 AND NOT EXISTS(SELECT 1 FROM public.fiscal_empresa_users x WHERE x.user_id=c.user_id)
 AND NOT EXISTS(SELECT 1 FROM public.teachers x WHERE x.profile_id=c.user_id)
 AND NOT EXISTS(SELECT 1 FROM public.professores x WHERE x.profile_id=c.user_id)
 AND NOT EXISTS(SELECT 1 FROM public.alunos x WHERE x.profile_id=c.user_id OR x.usuario_auth_id=c.user_id)
 AND NOT EXISTS(SELECT 1 FROM public.encarregados x WHERE lower(trim(x.email)) IN (lower(trim(c.email)),lower(trim(c.email_auth)),lower(trim(c.email_real))))
 AND NOT EXISTS(SELECT 1 FROM public.alunos x WHERE lower(trim(x.encarregado_email)) IN (lower(trim(c.email)),lower(trim(c.email_auth)),lower(trim(c.email_real)))),false),
 c.nome,c.email,c.telefone,c.last_sign_in_at FROM candidates c;
$rows$;
REVOKE ALL ON FUNCTION klasse_presence_private.global_staff_lifecycle_rows_v1(uuid) FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION public.global_staff_lifecycle_directory_v1(p_user uuid DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $directory$
DECLARE actor uuid:=auth.uid(); rotation jsonb;
BEGIN
 IF actor IS NULL OR NOT public.klasse_auth_session_live()
 OR NOT EXISTS(SELECT 1 FROM public.profiles p WHERE p.user_id=actor AND p.deleted_at IS NULL AND p.role::text IN ('super_admin','global_admin'))
 THEN RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE='42501'; END IF;
 rotation:=public.klasse_password_rotation_status();
 IF (rotation->>'required') IS DISTINCT FROM 'false' OR (rotation->>'session_stale') IS DISTINCT FROM 'false'
 THEN RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE='42501'; END IF;
 RETURN coalesce((SELECT jsonb_agg(to_jsonb(r) ORDER BY r.nome,r.user_id) FROM klasse_presence_private.global_staff_lifecycle_rows_v1(p_user) r),'[]'::jsonb);
END $directory$;
REVOKE ALL ON FUNCTION public.global_staff_lifecycle_directory_v1(uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.global_staff_lifecycle_directory_v1(uuid) TO authenticated;

CREATE FUNCTION public.global_staff_lifecycle_by_id_v1(p_user uuid,p_school uuid,p_email text,p_active boolean)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $writer$
DECLARE actor uuid:=auth.uid(); actor_role text; rotation jsonb; target record; r jsonb;
BEGIN
 IF actor IS NULL OR p_user IS NULL OR p_school IS NULL OR p_active IS NULL OR actor=p_user
 OR nullif(trim(p_email),'') IS NULL OR NOT public.klasse_auth_session_live()
 THEN RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE='42501'; END IF;
 SELECT p.role::text INTO actor_role FROM public.profiles p WHERE p.user_id=actor AND p.deleted_at IS NULL AND p.role::text IN ('super_admin','global_admin') FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE='42501'; END IF;
 rotation:=public.klasse_password_rotation_status();
 IF (rotation->>'required') IS DISTINCT FROM 'false' OR (rotation->>'session_stale') IS DISTINCT FROM 'false'
 THEN RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE='42501'; END IF;
 -- Lock by UUID and compare the expected email before delegating to the existing email-keyed writer.
 PERFORM 1 FROM auth.users u WHERE u.id=p_user AND u.deleted_at IS NULL AND lower(u.email)=lower(trim(p_email)) FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'STAFF_IDENTITY_STALE' USING ERRCODE='40001'; END IF;
 PERFORM 1 FROM public.profiles p WHERE p.user_id=p_user FOR UPDATE;
 PERFORM 1 FROM public.escola_users m WHERE m.user_id=p_user FOR UPDATE;
 PERFORM 1 FROM klasse_presence_private.school_staff_suspensions s WHERE s.user_id=p_user FOR UPDATE;
 SELECT * INTO target FROM klasse_presence_private.global_staff_lifecycle_rows_v1(p_user);
 IF NOT FOUND OR target.school_id IS DISTINCT FROM p_school OR target.manageable IS DISTINCT FROM true
 OR lower(target.email) IS DISTINCT FROM lower(trim(p_email))
 THEN RAISE EXCEPTION 'STAFF_LIFECYCLE_UNAVAILABLE' USING ERRCODE='42501'; END IF;
 IF target.active=p_active THEN RETURN jsonb_build_object('userId',p_user,'papel',target.papel,'active',p_active); END IF;
 r:=public.school_staff_lifecycle_v1(actor,p_school,p_email,CASE WHEN p_active THEN 'activate' ELSE 'deactivate' END,target.papel);
 IF r->>'userId' IS DISTINCT FROM p_user::text OR r->>'active' IS DISTINCT FROM p_active::text
 THEN RAISE EXCEPTION 'STAFF_LIFECYCLE_UNCONFIRMED' USING ERRCODE='40001'; END IF;
 INSERT INTO public.audit_logs(escola_id,acao,action,entity,tabela,entity_id,registro_id,portal,actor_id,user_id,actor_role,details)
 VALUES(p_school,CASE WHEN p_active THEN 'SCHOOL_STAFF_ACTIVATED' ELSE 'SCHOOL_STAFF_DEACTIVATED' END,
 CASE WHEN p_active THEN 'SCHOOL_STAFF_ACTIVATED' ELSE 'SCHOOL_STAFF_DEACTIVATED' END,
 'escola_users','escola_users',p_user::text,p_user::text,'super_admin',actor,actor,actor_role,
 jsonb_build_object('source','super_admin_staff_lifecycle_ui','papel',target.papel,'active',p_active));
 RETURN r;
END $writer$;
REVOKE ALL ON FUNCTION public.global_staff_lifecycle_by_id_v1(uuid,uuid,text,boolean) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.global_staff_lifecycle_by_id_v1(uuid,uuid,text,boolean) TO authenticated;
NOTIFY pgrst,'reload schema';
COMMIT;
