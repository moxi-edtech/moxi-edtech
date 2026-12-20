-- KLASSE: Secretaria shares financial collections with Financeiro.
-- Preserve the deployed finance_request implementation (including consent, limits,
-- deduplication, contact verification and the fixed search_path). Fail closed on drift.
DO $migration$
DECLARE
  target regprocedure := 'klasse_connect_private.finance_request(uuid,text,uuid,text,boolean)'::regprocedure;
  definition text;
  changed text;
  previous_roles constant text := $roles$IN ('admin','admin_escola','staff_admin','diretor','admin_financeiro','financeiro')$roles$;
  expanded_roles constant text := $roles$IN ('admin','admin_escola','staff_admin','diretor','admin_financeiro','financeiro','secretaria','secretaria_financeiro','admin_secretaria','admin_secretario')$roles$;
BEGIN
  definition := pg_get_functiondef(target);
  IF strpos(definition, expanded_roles) > 0 THEN
    RETURN;
  END IF;
  IF strpos(definition, previous_roles) = 0 THEN
    RAISE EXCEPTION 'Unexpected finance_request authorization contract';
  END IF;
  changed := replace(definition, previous_roles, expanded_roles);
  -- The ordinary RPC write paths already require a live session; do not bypass
  -- that fence through the SECURITY DEFINER SMS entry point.
  IF strpos(changed, 'IF u IS NULL OR p_school IS NULL OR NOT EXISTS') = 0 THEN
    RAISE EXCEPTION 'Unexpected finance_request identity contract';
  END IF;
  changed := replace(changed, 'IF u IS NULL OR p_school IS NULL OR NOT EXISTS',
    'IF u IS NULL OR p_school IS NULL OR NOT public.klasse_auth_session_live() OR NOT EXISTS');
  EXECUTE changed;
END
$migration$;
