-- CANDIDATE ONLY. Promote via a generated incremental migration after PG17 tests.
-- The existing SECURITY INVOKER RPC cannot read the four protected family keys.
-- Keep the existing matching algorithm and expose only its existing result shape.
BEGIN;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='klasse_family_lookup_executor') THEN
    CREATE ROLE klasse_family_lookup_executor NOLOGIN NOINHERIT NOBYPASSRLS NOCREATEDB NOCREATEROLE;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname='klasse_family_lookup_executor'
    AND (rolcanlogin OR rolbypassrls OR rolsuper OR rolcreaterole OR rolcreatedb)) THEN
    RAISE EXCEPTION 'unsafe family lookup executor';
  END IF;
END $$;
GRANT klasse_family_lookup_executor TO postgres;
GRANT USAGE ON SCHEMA public, auth, cc_security TO klasse_family_lookup_executor;
GRANT EXECUTE ON FUNCTION auth.uid(), public.current_tenant_escola_id(),
  public.klasse_auth_session_live(), public.user_has_role_in_school(uuid,text[]),
  cc_security.allowed_aluno(uuid,uuid) TO klasse_family_lookup_executor;
GRANT SELECT (id, escola_id, deleted_at, nome, nome_completo,
  family_pai_key, family_mae_key, family_guardian_key, family_phone_key)
ON public.alunos TO klasse_family_lookup_executor;
DROP POLICY IF EXISTS family_lookup_executor_select ON public.alunos;
CREATE POLICY family_lookup_executor_select ON public.alunos
FOR SELECT TO klasse_family_lookup_executor USING (
  escola_id=(SELECT public.current_tenant_escola_id())
  AND deleted_at IS NULL
  AND (SELECT public.klasse_auth_session_live())
  AND public.user_has_role_in_school(escola_id,ARRAY['admin_escola','admin','secretaria','financeiro','admin_financeiro','staff_admin'])
  AND cc_security.allowed_aluno(escola_id,id)
);
-- Keep the pre-existing function body, explicit role gate, school filters and indexed matching.
GRANT CREATE ON SCHEMA public TO klasse_family_lookup_executor;
ALTER FUNCTION public.klasse_sugerir_irmaos_v1(uuid,uuid) SECURITY DEFINER;
ALTER FUNCTION public.klasse_sugerir_irmaos_v1(uuid,uuid) SET search_path='';
ALTER FUNCTION public.klasse_sugerir_irmaos_v1(uuid,uuid) OWNER TO klasse_family_lookup_executor;
REVOKE CREATE ON SCHEMA public FROM klasse_family_lookup_executor;
REVOKE ALL ON FUNCTION public.klasse_sugerir_irmaos_v1(uuid,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.klasse_sugerir_irmaos_v1(uuid,uuid) TO authenticated;
-- Fail closed if raw family keys or role membership were exposed.
DO $$
BEGIN
  IF pg_has_role('authenticated','klasse_family_lookup_executor','MEMBER')
    OR pg_has_role('anon','klasse_family_lookup_executor','MEMBER')
    OR has_column_privilege('authenticated','public.alunos','family_pai_key','SELECT')
    OR has_column_privilege('authenticated','public.alunos','family_mae_key','SELECT')
    OR has_column_privilege('authenticated','public.alunos','family_guardian_key','SELECT')
    OR has_column_privilege('authenticated','public.alunos','family_phone_key','SELECT')
    OR has_function_privilege('anon','public.klasse_sugerir_irmaos_v1(uuid,uuid)','EXECUTE')
    OR has_table_privilege('klasse_family_lookup_executor','public.alunos','INSERT')
    OR has_table_privilege('klasse_family_lookup_executor','public.alunos','UPDATE')
    OR has_table_privilege('klasse_family_lookup_executor','public.alunos','DELETE')
  THEN RAISE EXCEPTION 'family lookup security contract violated'; END IF;
END $$;
COMMIT;
