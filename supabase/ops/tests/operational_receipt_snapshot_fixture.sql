-- Extend the existing isolated PostgreSQL 17 reversal fixture only.
ALTER TABLE public.financeiro_pagamento_alocacoes ADD COLUMN valor_bruto_aoa numeric NOT NULL DEFAULT 0;
CREATE OR REPLACE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$
 SELECT CASE WHEN current_setting('qa.receipt.actor',true)='none' THEN NULL::uuid
 ELSE coalesce(nullif(current_setting('qa.receipt.actor',true),''),'00000000-0000-0000-0000-000000000099')::uuid END
$$;
-- Fixture role check: the actual production wrapper uses the existing role
-- function. This stub models a secretariat member of exactly one school.
CREATE FUNCTION public.user_has_role_in_school(p_school uuid,p_roles text[]) RETURNS boolean LANGUAGE sql STABLE AS $$
 SELECT auth.uid()='00000000-0000-0000-0000-000000000099'::uuid
 AND 'secretaria'=ANY(p_roles) AND EXISTS(SELECT 1 FROM public.profiles p WHERE p.user_id=auth.uid() AND p.escola_id=p_school)
$$;
CREATE OR REPLACE FUNCTION public.emitir_recibo(p_mensalidade_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_escola_id uuid;
BEGIN
  SELECT m.escola_id
  INTO v_escola_id
  FROM public.mensalidades m
  WHERE m.id = p_mensalidade_id;

  IF v_escola_id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'Mensalidade não encontrada');
  END IF;

  IF NOT public.user_has_role_in_school(
    v_escola_id,
    ARRAY[
      'secretaria',
      'financeiro',
      'secretaria_financeiro',
      'admin_financeiro',
      'admin',
      'admin_escola',
      'staff_admin'
    ]::text[]
  ) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'FORBIDDEN');
  END IF;

  RETURN public._emitir_recibo_operacional_internal(p_mensalidade_id);
END;
$function$;

CREATE OR REPLACE FUNCTION public.emitir_recibo_servicos(p_pagamento_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_escola_id uuid;
BEGIN
  SELECT p.escola_id
  INTO v_escola_id
  FROM public.pagamentos p
  WHERE p.id = p_pagamento_id;

  IF v_escola_id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'Pagamento não encontrado');
  END IF;

  IF NOT public.user_has_role_in_school(
    v_escola_id,
    ARRAY[
      'secretaria',
      'financeiro',
      'secretaria_financeiro',
      'admin_financeiro',
      'admin',
      'admin_escola',
      'staff_admin'
    ]::text[]
  ) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'FORBIDDEN');
  END IF;

  RETURN public._emitir_recibo_servicos_operacional_internal(p_pagamento_id);
END;
$function$;
REVOKE ALL ON FUNCTION public.emitir_recibo(uuid),public.emitir_recibo_servicos(uuid) FROM PUBLIC,anon,service_role;
GRANT EXECUTE ON FUNCTION public.emitir_recibo(uuid),public.emitir_recibo_servicos(uuid) TO authenticated;
REVOKE ALL ON FUNCTION public._emitir_recibo_operacional_internal(uuid),public._emitir_recibo_servicos_operacional_internal(uuid) FROM PUBLIC,anon,authenticated,service_role;
