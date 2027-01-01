BEGIN;
CREATE FUNCTION public.configure_school_waha(
  p_school uuid, p_name text, p_phone text, p_daily integer, p_monthly integer, p_expected timestamptz
) RETURNS timestamptz LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE saved public.school_notification_providers;
BEGIN
  IF auth.uid() IS NULL OR public.is_super_admin() IS NOT TRUE OR public.klasse_auth_session_live() IS NOT TRUE THEN
    RAISE insufficient_privilege;
  END IF;
  IF p_school IS NULL OR length(trim(coalesce(p_name,''))) NOT BETWEEN 1 AND 120
    OR length(p_phone) > 40 OR p_daily IS NULL OR p_daily NOT BETWEEN 0 AND 500
    OR p_monthly IS NULL OR p_monthly NOT BETWEEN 0 AND 5000 THEN
    RAISE invalid_parameter_value;
  END IF;
  IF p_expected IS NULL THEN
    INSERT INTO public.school_notification_providers
      (school_id,provider_type,display_name,daily_limit,monthly_limit,session_name,config)
    VALUES (p_school,'whatsapp_waha',trim(p_name),p_daily,p_monthly,
      'klasse_school_' || replace(p_school::text,'-',''),jsonb_build_object('fallback_phone',nullif(trim(p_phone),'')))
    ON CONFLICT (school_id,provider_type) DO NOTHING RETURNING * INTO saved;
  ELSE
    UPDATE public.school_notification_providers SET display_name=trim(p_name),
      daily_limit=p_daily, monthly_limit=p_monthly, updated_at=clock_timestamp(),
      config=config || jsonb_build_object('fallback_phone',nullif(trim(p_phone),''))
    WHERE school_id=p_school AND provider_type='whatsapp_waha' AND updated_at=p_expected
    RETURNING * INTO saved;
  END IF;
  IF saved.id IS NULL THEN RAISE serialization_failure; END IF;
  INSERT INTO public.audit_logs(escola_id,actor_id,action,entity,entity_id,portal,details)
  VALUES (p_school,auth.uid(),'configure','school_notification_providers',saved.id::text,'super_admin',
    jsonb_build_object('provider','whatsapp_waha','daily_limit',p_daily,'monthly_limit',p_monthly));
  RETURN saved.updated_at;
END;
$$;
REVOKE ALL ON FUNCTION public.configure_school_waha FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.configure_school_waha TO authenticated;
COMMIT;
