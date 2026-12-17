-- Forward-only correction after readiness and setup metrics; no historical SQL edits.
BEGIN;

CREATE OR REPLACE FUNCTION public.horario_assert_writer(p_escola_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=''
AS $$
DECLARE v_actor uuid := auth.uid();
BEGIN
  IF p_escola_id IS NULL THEN RAISE EXCEPTION 'HORARIO_UPSERT_FORBIDDEN' USING ERRCODE='42501'; END IF;
  -- Only the effective database role may take the trusted worker path.
  IF current_setting('role', true) = 'service_role' THEN RETURN; END IF;
  IF NOT coalesce(public.klasse_auth_session_live(), false) THEN
    RAISE EXCEPTION 'HORARIO_UPSERT_FORBIDDEN' USING ERRCODE='42501';
  END IF;
  IF v_actor IS NULL OR NOT EXISTS (
    SELECT 1 FROM public.profiles p WHERE p.user_id=v_actor AND p.deleted_at IS NULL
  ) OR NOT (
    EXISTS (SELECT 1 FROM public.profiles p WHERE p.user_id=v_actor AND p.deleted_at IS NULL AND p.role::text IN ('super_admin','global_admin'))
    OR (public.current_tenant_escola_id() IS NOT DISTINCT FROM p_escola_id AND EXISTS (
      SELECT 1 FROM public.escola_users eu WHERE eu.escola_id=p_escola_id AND eu.user_id=v_actor
      AND lower(trim(coalesce(eu.papel,eu.role))) IN ('admin','admin_escola','staff_admin','admin_financeiro','admin_secretaria','admin_secretario','diretor','secretaria','secretaria_financeiro')
    ))
  ) THEN RAISE EXCEPTION 'HORARIO_UPSERT_FORBIDDEN' USING ERRCODE='42501'; END IF;
END;
$$;
REVOKE ALL ON FUNCTION public.horario_assert_writer(uuid) FROM PUBLIC,anon,authenticated,service_role;

CREATE OR REPLACE FUNCTION public.get_setup_state(
  p_escola_id uuid,
  p_ano_letivo integer
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_overview jsonb;
BEGIN
  IF auth.uid() IS NULL OR NOT coalesce(public.klasse_auth_session_live(), false) THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;

  IF p_escola_id IS DISTINCT FROM public.current_tenant_escola_id() THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;

  IF NOT coalesce(public.user_has_role_in_school(p_escola_id, ARRAY['admin_escola', 'secretaria', 'admin']), false) THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;

  v_overview := klasse_private.school_setup_metrics_core(p_escola_id, p_ano_letivo);
  IF coalesce((v_overview->>'ok')::boolean, false) IS NOT TRUE THEN
    RETURN jsonb_build_object('ok', false, 'error', coalesce(v_overview->>'error', 'setup_unavailable'));
  END IF;

  RETURN v_overview->'setup_state';
END;
$$;

REVOKE ALL ON FUNCTION public.get_setup_state(uuid, integer)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.get_setup_state(uuid, integer)
  TO authenticated;

COMMIT;
