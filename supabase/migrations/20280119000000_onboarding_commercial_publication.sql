ALTER TABLE public.onboarding_requests ADD COLUMN IF NOT EXISTS condicoes_publicadas jsonb;

CREATE FUNCTION public.guard_onboarding_commercial_publication()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    NEW.condicoes_publicadas := NULL;
  ELSIF NEW.status = 'cancelado' THEN
    NEW.condicoes_publicadas := NULL;
  ELSIF NEW.condicoes_publicadas IS DISTINCT FROM OLD.condicoes_publicadas
    AND (auth.uid() IS NULL OR public.check_super_admin_role() IS DISTINCT FROM true) THEN
    RAISE EXCEPTION 'Somente o Super Admin disponibiliza as condições.' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.guard_onboarding_commercial_publication() FROM PUBLIC, anon, authenticated, service_role;
CREATE TRIGGER trg_onboarding_commercial_publication
  BEFORE INSERT OR UPDATE ON public.onboarding_requests
  FOR EACH ROW EXECUTE FUNCTION public.guard_onboarding_commercial_publication();

-- Apply the existing tracking validation and request throttle before exposing a fixed projection.
CREATE FUNCTION public.get_onboarding_tracking_with_terms(p_token text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  payload jsonb;
  approved jsonb;
BEGIN
  payload := public.get_onboarding_tracking_payload(p_token);
  IF (payload->'ok') IS DISTINCT FROM 'true'::jsonb OR payload->'request' IS NULL THEN
    RETURN payload;
  END IF;
  SELECT jsonb_build_object(
    'plano', r.condicoes_publicadas->'plano',
    'mensalidade_kz', r.condicoes_publicadas->'mensalidade_kz',
    'taxa_ativacao_kz', r.condicoes_publicadas->'taxa_ativacao_kz',
    'dias_teste', r.condicoes_publicadas->'dias_teste'
  ) INTO approved
  FROM public.onboarding_requests r
  WHERE r.tracking_token = upper(btrim(p_token))
    AND r.id::text = payload->'request'->>'id'
    AND r.status <> 'cancelado'
    AND r.condicoes_publicadas IS NOT NULL;
  RETURN payload || jsonb_build_object('condicoes', approved);
END;
$$;

REVOKE ALL ON FUNCTION public.get_onboarding_tracking_with_terms(text) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.get_onboarding_tracking_with_terms(text) TO anon, authenticated;
