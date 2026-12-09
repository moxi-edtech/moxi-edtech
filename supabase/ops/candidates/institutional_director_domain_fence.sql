-- V1 transition only: initial dashboard does not grant direct business-table
-- access. Add reviewed domain policies later, never inherit legacy admin roles.
BEGIN;
SET LOCAL lock_timeout='5s';

CREATE FUNCTION klasse_private.institutional_director_principal()
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT EXISTS(SELECT 1 FROM public.profiles p WHERE p.user_id=auth.uid()
   AND p.deleted_at IS NULL AND p.role::text IN ('diretor_geral','diretor_pedagogico'))
 OR EXISTS(SELECT 1 FROM public.escola_users m WHERE m.user_id=auth.uid() AND m.tenant_type='k12'
   AND m.papel IN ('diretor_geral','diretor_pedagogico'))
$$;
REVOKE ALL ON FUNCTION klasse_private.institutional_director_principal() FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION klasse_private.institutional_director_principal() TO authenticated;

-- Only the explicitly reviewed high-risk relations. Preserve existing
-- permissive policies and every legacy actor's behavior. Not a complete audit.
DO $$
DECLARE rel text; target regclass;
BEGIN
 FOREACH rel IN ARRAY ARRAY['alunos','matriculas','professores','pagamentos','mensalidades','notas','turmas','curso_curriculos','curso_matriz','turma_disciplinas'] LOOP
   target:=to_regclass('public.'||rel);
   IF target IS NULL OR NOT EXISTS(SELECT 1 FROM pg_class c WHERE c.oid=target AND c.relrowsecurity) THEN
     RAISE EXCEPTION 'DIRECTOR_DOMAIN_FENCE_REQUIRES_RLS: %',rel;
   END IF;
   EXECUTE format('CREATE POLICY institutional_director_v1_fence ON %s AS RESTRICTIVE FOR ALL TO authenticated USING (NOT (SELECT klasse_private.institutional_director_principal())) WITH CHECK (NOT (SELECT klasse_private.institutional_director_principal()))',target);
 END LOOP;
END $$;
-- Own membership and profile must still be readable for Auth/context; no
-- direct membership/administrator writes by the two new roles.
CREATE POLICY institutional_director_membership_insert_fence ON public.escola_users AS RESTRICTIVE FOR INSERT TO authenticated
 WITH CHECK (NOT (SELECT klasse_private.institutional_director_principal()));
CREATE POLICY institutional_director_membership_update_fence ON public.escola_users AS RESTRICTIVE FOR UPDATE TO authenticated
 USING (NOT (SELECT klasse_private.institutional_director_principal())) WITH CHECK (NOT (SELECT klasse_private.institutional_director_principal()));
CREATE POLICY institutional_director_membership_delete_fence ON public.escola_users AS RESTRICTIVE FOR DELETE TO authenticated
 USING (NOT (SELECT klasse_private.institutional_director_principal()));
CREATE POLICY institutional_director_admin_links_fence ON public.escola_administradores AS RESTRICTIVE FOR ALL TO authenticated
 USING (NOT (SELECT klasse_private.institutional_director_principal())) WITH CHECK (NOT (SELECT klasse_private.institutional_director_principal()));
COMMIT;
