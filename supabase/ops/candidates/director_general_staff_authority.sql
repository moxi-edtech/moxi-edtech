-- Forward only, after institutional_staff_global_rollout. No data conversion.
-- The Director-General may manage only exact departmental staff roles.
-- Teachers retain the academic dossier writer; never create teacher shells here.
BEGIN;
SET LOCAL lock_timeout='5s';
DO $preflight$
BEGIN
 IF current_user <> 'postgres'
 OR (SELECT md5(btrim(prosrc)) FROM pg_proc WHERE oid=to_regprocedure('klasse_presence_private.school_staff_authorized_v1(uuid,uuid,text,text)')) IS DISTINCT FROM 'd00ae4f5bd26f22dc3aa64b8936866cf'
 OR (SELECT md5(btrim(prosrc)) FROM pg_proc WHERE oid=to_regprocedure('public.institutional_staff_provision_available_v1(uuid)')) IS DISTINCT FROM '347bbde046b6009381155dfb81f658c4'
 OR (SELECT md5(btrim(prosrc)) FROM pg_proc WHERE oid=to_regprocedure('public.school_staff_lifecycle_v1(uuid,uuid,text,text,text)')) IS DISTINCT FROM '0d5112d56cdba4f2c6c9fadcc19b9ecd'
 OR (SELECT md5(btrim(prosrc)) FROM pg_proc WHERE oid=to_regprocedure('public.complete_school_staff_provision_v1(uuid,uuid,uuid,text,text,text,text)')) IS DISTINCT FROM 'cd9996db2d4609ae459c2079df57030a'
 OR to_regprocedure('public.director_general_staff_directory_v1(uuid,text,integer,integer)') IS NOT NULL
 THEN RAISE EXCEPTION 'DIRECTOR_GENERAL_STAFF_BASELINE_DRIFT'; END IF;
END $preflight$;
CREATE OR REPLACE FUNCTION klasse_presence_private.school_staff_authorized_v1(
 p_actor_id uuid, p_escola_id uuid, p_papel text, p_action text
) RETURNS boolean LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
DECLARE actual_role text; global_actor boolean; school_type text;
BEGIN
 SELECT p.role::text IN ('super_admin','global_admin') INTO global_actor
 FROM public.profiles p WHERE p.user_id=p_actor_id AND p.deleted_at IS NULL FOR UPDATE;
 IF NOT FOUND THEN RETURN false; END IF;
 SELECT s.tenant_type INTO school_type FROM public.escolas s
 WHERE s.id=p_escola_id AND s.status NOT IN ('suspensa','excluida') FOR SHARE;
 IF NOT FOUND OR school_type NOT IN ('k12','formacao') THEN RETURN false; END IF;
 IF p_papel IS NULL OR NOT (
  (school_type='k12' AND p_papel IN ('admin','admin_escola','staff_admin','admin_financeiro','admin_secretaria','secretaria','financeiro','secretaria_financeiro','aluno','professor','diretor','diretor_pedagogico'))
  OR (school_type='formacao' AND p_papel IN ('formacao_admin','formacao_secretaria','formacao_financeiro','formador','formando'))
 ) THEN RETURN false; END IF;
 IF global_actor THEN RETURN true; END IF;
 SELECT e.papel INTO actual_role FROM public.escola_users e WHERE e.user_id=p_actor_id AND e.escola_id=p_escola_id FOR UPDATE;
 IF NOT FOUND THEN RETURN false; END IF;
 RETURN COALESCE(
    (school_type='k12' AND actual_role IN ('admin','admin_escola','staff_admin'))
    OR (school_type='formacao' AND actual_role='formacao_admin')
    OR (school_type='k12' AND actual_role IN ('admin_secretaria','admin_secretario') AND p_papel='secretaria')
    OR (school_type='k12' AND actual_role='admin_financeiro'
        AND p_action IN ('create','update','activate','deactivate')
        AND p_papel IN ('secretaria','financeiro','diretor_pedagogico')
        AND EXISTS(SELECT 1 FROM public.escolas e WHERE e.id=p_escola_id AND e.status='ativa')
        AND EXISTS(SELECT 1 FROM public.escola_users e WHERE e.escola_id=p_escola_id AND e.user_id=p_actor_id AND e.tenant_type='k12')
        AND NOT EXISTS(SELECT 1 FROM klasse_presence_private.school_staff_suspensions s WHERE s.school_id=p_escola_id AND s.user_id=p_actor_id)),false);
END $$;
REVOKE ALL ON FUNCTION klasse_presence_private.school_staff_authorized_v1(uuid,uuid,text,text) FROM PUBLIC,anon,authenticated;

CREATE OR REPLACE FUNCTION public.institutional_staff_provision_available_v1(p_school uuid)
RETURNS boolean LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE actor uuid:=auth.uid(); rotation jsonb;
BEGIN
 IF actor IS NULL OR p_school IS NULL OR NOT coalesce(public.klasse_auth_session_live(),false) THEN RETURN false; END IF;
 rotation:=public.klasse_password_rotation_status();
 IF (rotation->>'required') IS DISTINCT FROM 'false' OR (rotation->>'session_stale') IS DISTINCT FROM 'false' THEN RETURN false; END IF;
 RETURN EXISTS (
  SELECT 1 FROM public.escolas e JOIN klasse_presence_private.institutional_staff_rollout g ON g.school_id=e.id AND g.enabled
  JOIN public.profiles p ON p.user_id=actor AND p.deleted_at IS NULL
  WHERE e.id=p_school AND e.tenant_type='k12' AND e.status='ativa'
   AND (p.role::text IN ('super_admin','global_admin') OR EXISTS (
    SELECT 1 FROM public.escola_users eu WHERE eu.escola_id=e.id AND eu.user_id=actor AND eu.tenant_type='k12'
     AND eu.papel IN ('admin','admin_escola','staff_admin','admin_financeiro')
     AND NOT EXISTS(SELECT 1 FROM klasse_presence_private.school_staff_suspensions s WHERE s.school_id=e.id AND s.user_id=actor)
   ))
 );
END $$;
REVOKE ALL ON FUNCTION public.institutional_staff_provision_available_v1(uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.institutional_staff_provision_available_v1(uuid) TO authenticated;

-- Read-only directory for the exact, live DG of the requested active K12 school.
-- Suspended staff no longer have a membership; read only their proven school-scoped
-- suspension, and retain all lifecycle fences (shared / specialised identities).
CREATE FUNCTION public.director_general_staff_directory_v1(
 p_school uuid,p_query text DEFAULT '',p_page integer DEFAULT 1,p_page_size integer DEFAULT 20
) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE actor uuid:=auth.uid(); rotation jsonb; term text:=left(trim(coalesce(p_query,'')),120);
 lim integer:=greatest(1,least(50,coalesce(p_page_size,20))); off bigint:=0;
 result jsonb;
BEGIN
 IF actor IS NULL OR p_school IS NULL OR NOT coalesce(public.klasse_auth_session_live(),false)
 OR NOT EXISTS(SELECT 1 FROM public.escola_users m
   JOIN public.profiles p ON p.user_id=m.user_id AND p.deleted_at IS NULL
   JOIN public.escolas e ON e.id=m.escola_id AND e.tenant_type='k12' AND e.status='ativa'
   WHERE m.user_id=actor AND m.escola_id=p_school AND m.tenant_type='k12' AND m.papel='admin_financeiro'
   AND NOT EXISTS(SELECT 1 FROM klasse_presence_private.school_staff_suspensions s WHERE s.school_id=p_school AND s.user_id=actor))
 THEN RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE='42501'; END IF;
 rotation:=public.klasse_password_rotation_status();
 IF (rotation->>'required') IS DISTINCT FROM 'false' OR (rotation->>'session_stale') IS DISTINCT FROM 'false'
 THEN RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE='42501'; END IF;
 off:=(greatest(1,least(100000,coalesce(p_page,1)))::bigint-1)*lim;
 WITH scoped AS (
  SELECT m.user_id,m.papel,m.created_at,true AS active
  FROM public.escola_users m WHERE m.escola_id=p_school AND m.tenant_type='k12'
   AND m.papel IN ('admin','admin_escola','staff_admin','admin_financeiro','admin_secretaria','admin_secretario','secretaria','financeiro','secretaria_financeiro','diretor','diretor_pedagogico','professor')
  UNION ALL
  SELECT s.user_id,s.papel,s.membership_created_at,false
  FROM klasse_presence_private.school_staff_suspensions s WHERE s.school_id=p_school
   AND s.papel IN ('secretaria','financeiro','diretor_pedagogico')
   AND NOT EXISTS(SELECT 1 FROM public.escola_users m WHERE m.escola_id=p_school AND m.user_id=s.user_id)
 ), filtered AS (
  SELECT m.user_id,m.papel,m.created_at,m.active,p.nome,p.email,p.telefone,u.last_sign_in_at AS last_login,
   (m.papel IN ('secretaria','financeiro','diretor_pedagogico') AND m.user_id<>actor
    AND coalesce(p.global_role,'guest') IN ('','guest') AND p.role::text NOT IN ('super_admin','global_admin')
    AND lower(u.email)=lower(p.email)
    AND ((m.active AND p.escola_id=p_school) OR (NOT m.active AND p.role::text='guest' AND p.escola_id IS NULL AND p.current_escola_id IS NULL AND u.banned_until='9999-12-31 00:00:00+00'::timestamptz))
    AND NOT EXISTS(SELECT 1 FROM public.escola_users x WHERE x.user_id=m.user_id AND x.escola_id<>p_school)
    AND NOT EXISTS(SELECT 1 FROM public.escola_administradores x WHERE x.user_id=m.user_id)
    AND NOT EXISTS(SELECT 1 FROM public.escola_user_polos x WHERE x.user_id=m.user_id)
    AND NOT EXISTS(SELECT 1 FROM public.fiscal_empresa_users x WHERE x.user_id=m.user_id)
    AND NOT EXISTS(SELECT 1 FROM public.teachers x WHERE x.profile_id=m.user_id)
    AND NOT EXISTS(SELECT 1 FROM public.alunos x WHERE x.profile_id=m.user_id)) AS manageable
  FROM scoped m JOIN public.profiles p ON p.user_id=m.user_id AND p.deleted_at IS NULL
  JOIN auth.users u ON u.id=m.user_id AND u.deleted_at IS NULL
  WHERE term='' OR concat_ws(' ',p.nome,p.email,p.telefone) ILIKE '%'||term||'%'
 ), page_rows AS (
  SELECT * FROM filtered ORDER BY created_at DESC NULLS LAST,user_id DESC LIMIT lim OFFSET off
 )
 SELECT jsonb_build_object('ok',true,'total',(SELECT count(*) FROM filtered),
  'items',coalesce((SELECT jsonb_agg(to_jsonb(r) ORDER BY r.created_at DESC NULLS LAST,r.user_id DESC) FROM page_rows r),'[]'::jsonb))
 INTO result;
 RETURN result;
END $$;
REVOKE ALL ON FUNCTION public.director_general_staff_directory_v1(uuid,text,integer,integer) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.director_general_staff_directory_v1(uuid,text,integer,integer) TO authenticated;
NOTIFY pgrst,'reload schema';
COMMIT;
