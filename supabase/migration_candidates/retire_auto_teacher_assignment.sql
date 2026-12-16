BEGIN;

-- Retire the legacy name-matching automatic assignment RPC.
-- Keep its signature as a non-writing tombstone: no privileged caller can
-- accidentally revive the old algorithm. Manual assignment RPCs are untouched.
CREATE OR REPLACE FUNCTION public.auto_assign_school_teachers_by_specialty(p_escola_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $function$
BEGIN
  RAISE EXCEPTION USING
    ERRCODE = '0A000',
    MESSAGE = 'A atribuição automática de professores foi desactivada. Utilize a atribuição manual.';
END;
$function$;

REVOKE ALL PRIVILEGES ON FUNCTION public.auto_assign_school_teachers_by_specialty(uuid)
  FROM PUBLIC, anon, authenticated, service_role;

DO $guard$
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_catalog.pg_proc p
    JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public' AND p.proname = 'auto_assign_school_teachers_by_specialty'
      AND (p.oid <> 'public.auto_assign_school_teachers_by_specialty(uuid)'::regprocedure
        OR p.prosecdef
        OR pg_catalog.has_function_privilege('anon',p.oid,'EXECUTE')
        OR pg_catalog.has_function_privilege('authenticated',p.oid,'EXECUTE')
        OR pg_catalog.has_function_privilege('service_role',p.oid,'EXECUTE'))
  ) THEN
    RAISE EXCEPTION 'Legacy automatic teacher assignment RPC is still executable or has an unexpected overload';
  END IF;
END;
$guard$;

NOTIFY pgrst, 'reload schema';
COMMIT;
