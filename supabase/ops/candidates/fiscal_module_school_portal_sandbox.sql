-- REVIEW CANDIDATE. QA/disposable PG17 only, after fiscal_module_lifecycle_sandbox.sql.
-- Read projection only; no native issuance, no provider activation or historical changes.
BEGIN;
CREATE FUNCTION public.fiscal_module_school_read_sandbox(p_escola uuid, p_include_documents boolean DEFAULT false)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE ctx jsonb; actor uuid:=auth.uid(); role_name text; docs jsonb:='[]'::jsonb; more boolean:=false;
BEGIN
  IF actor IS NULL OR p_escola IS NULL THEN RAISE EXCEPTION 'FISCAL_SCHOOL_FORBIDDEN' USING ERRCODE='42501'; END IF;
  -- Use the live institutional authority, never JWT metadata or fiscal-company membership.
  ctx:=public.klasse_institutional_membership_context(p_escola,true,ARRAY['financeiro','admin_financeiro','diretor']);
  role_name:=ctx->>'membership_role';
  IF ctx->>'user_id' IS DISTINCT FROM actor::text OR ctx->>'school_id' IS DISTINCT FROM p_escola::text
     OR ctx->'global_actor' IS DISTINCT FROM 'false'::jsonb OR ctx->'role_allowed' IS DISTINCT FROM 'true'::jsonb
     OR role_name IS NULL OR role_name NOT IN ('financeiro','admin_financeiro','diretor')
  THEN RAISE EXCEPTION 'FISCAL_SCHOOL_FORBIDDEN' USING ERRCODE='42501'; END IF;

  IF public.fiscal_school_active_sandbox(p_escola) IS DISTINCT FROM true THEN
    RETURN jsonb_build_object('active',false);
  END IF;
  IF p_include_documents IS TRUE THEN
    -- Only the actual payment's school grants visibility (not the current company binding).
    -- No purchaser name/NIF, provider credentials, payload or other-school documents.
    WITH recent AS (
      SELECT d.operation_id AS id,d.document_number AS number,d.document_type AS type,
        d.issue_date AS date,d.total_amount::text AS total
      FROM public.fiscal_external_documents_sandbox d
      JOIN public.pagamentos p ON p.id=d.payment_id AND p.escola_id=p_escola
      WHERE d.simulated IS TRUE
      ORDER BY d.issue_date DESC, d.operation_id DESC LIMIT 51
    ), page AS (
      SELECT * FROM recent ORDER BY date DESC,id DESC LIMIT 50
    )
    SELECT coalesce((SELECT jsonb_agg(to_jsonb(page) ORDER BY date DESC,id DESC) FROM page),'[]'::jsonb),
      (SELECT count(*)>50 FROM recent) INTO docs,more;
  END IF;
  RETURN jsonb_build_object('active',true,'role',role_name,'documents',docs,'has_more',more);
END $$;
REVOKE ALL ON FUNCTION public.fiscal_module_school_read_sandbox(uuid,boolean) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.fiscal_module_school_read_sandbox(uuid,boolean) TO authenticated;
COMMIT;
