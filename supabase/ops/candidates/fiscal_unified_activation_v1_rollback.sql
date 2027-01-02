-- Undoes fiscal_unified_activation_v1.sql, fiscal_provider_api_setup_v1.sql and fiscal_provider_hosted_executor_v1.sql. Documents, payments and
-- operations are not touched. Refuses while a school credential is stored: remove it deliberately first.
BEGIN;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM public.fiscal_provider_api_setup) THEN RAISE EXCEPTION 'FISCAL_SETUP_IN_USE' USING ERRCODE='55006'; END IF;
END $$;
DROP TRIGGER ab_fiscal_native_entitlement_guard ON public.fiscal_documentos;
DROP FUNCTION public.fiscal_native_entitlement_guard_v1(),public.fiscal_school_entitlement_v1(uuid),
  public.fiscal_provider_load_sandbox(uuid,bigint),public.fiscal_issuer_status_v1(uuid),
  public.fiscal_provider_api_setup_verify_v1(uuid,uuid,text,integer,text),
  public.fiscal_provider_api_setup_write_v1(uuid,text,text,text,text,integer,text),public.fiscal_provider_api_setup_read_v1(uuid);
DROP TABLE public.fiscal_provider_api_setup_events,public.fiscal_provider_api_setup;
COMMIT;
