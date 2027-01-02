-- REVIEW CANDIDATE, after fiscal_module_lifecycle_sandbox.sql and fiscal_provider_api_setup_v1.sql.
-- Opens no issuance. It closes native issuance to schools without the fiscal add-on and gives one
-- answer about who issues for a school and what is still missing.
BEGIN;

-- The add-on is a contract of the school. The Premium plan, a role or Super Admin never replace it.
-- It applies to every writer (route, reprocess job, SQL). Corrections of existing documents pass.
CREATE FUNCTION public.fiscal_native_entitlement_guard_v1() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
  IF NEW.tipo_documento IN ('NC','ND') OR NEW.rectifica_documento_id IS NOT NULL THEN RETURN NEW; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.fiscal_escola_bindings b
    WHERE b.empresa_id=NEW.empresa_id AND b.is_primary AND b.effective_to IS NULL
      AND public.fiscal_school_entitled_sandbox(b.escola_id,(now() AT TIME ZONE 'Africa/Luanda')::date))
  THEN RAISE EXCEPTION 'FISCAL_ENTITLEMENT_REQUIRED' USING ERRCODE='42501'; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER ab_fiscal_native_entitlement_guard BEFORE INSERT ON public.fiscal_documentos
  FOR EACH ROW EXECUTE FUNCTION public.fiscal_native_entitlement_guard_v1();

-- What a member of the school may know: whether the add-on is in force today.
CREATE FUNCTION public.fiscal_school_entitlement_v1(p_escola uuid) RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
BEGIN
  IF auth.uid() IS NULL OR NOT (coalesce(public.is_super_admin(),false) OR coalesce(public.user_has_role_in_school(p_escola,
    ARRAY['financeiro','secretaria_financeiro','admin_financeiro','admin','admin_escola','staff_admin']),false))
  THEN RAISE EXCEPTION 'FISCAL_SCHOOL_FORBIDDEN' USING ERRCODE='42501'; END IF;
  RETURN public.fiscal_school_entitled_sandbox(p_escola,(now() AT TIME ZONE 'Africa/Luanda')::date);
END $$;

-- One answer for the Central: who issues for this school today and what each option still needs.
CREATE FUNCTION public.fiscal_issuer_status_v1(p_escola uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE e uuid; shared boolean; entitled boolean; rules boolean; base text[]:='{}'; own text[]; ext jsonb; current_code text;
BEGIN
  IF auth.uid() IS NULL OR NOT coalesce(public.is_super_admin(),false) THEN RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE='42501'; END IF;
  SELECT b.empresa_id INTO e FROM public.fiscal_escola_bindings b
    WHERE b.escola_id=p_escola AND b.is_primary AND b.effective_to IS NULL AND b.effective_from<=current_date;
  SELECT EXISTS(SELECT 1 FROM public.fiscal_escola_bindings b WHERE b.empresa_id=e AND b.is_primary AND b.effective_to IS NULL AND b.escola_id<>p_escola) INTO shared;
  entitled:=public.fiscal_school_entitled_sandbox(p_escola,(now() AT TIME ZONE 'Africa/Luanda')::date);
  SELECT EXISTS(SELECT 1 FROM public.fiscal_tax_rules_sandbox t WHERE t.empresa_id=e AND t.effective_from<=current_date
    AND (t.effective_to IS NULL OR t.effective_to>=current_date)) INTO rules;
  base:=array_remove(ARRAY[CASE WHEN e IS NULL THEN 'ENTITY_MISSING' END,CASE WHEN shared THEN 'ENTITY_SHARED' END,
    CASE WHEN NOT entitled THEN 'NOT_SUBSCRIBED' END,CASE WHEN NOT rules THEN 'TAX_RULES_MISSING' END],NULL);
  own:=base||array_remove(ARRAY[
    CASE WHEN NOT EXISTS(SELECT 1 FROM public.fiscal_empresas x WHERE x.id=e AND nullif(btrim(x.certificado_agt_numero),'') IS NOT NULL) THEN 'CERTIFICATION_MISSING' END,
    CASE WHEN NOT EXISTS(SELECT 1 FROM public.fiscal_chaves k WHERE k.empresa_id=e AND k.status='active') THEN 'SIGNING_KEY_MISSING' END,
    CASE WHEN (SELECT count(DISTINCT s.tipo_documento) FROM public.fiscal_series s WHERE s.empresa_id=e AND s.ativa AND s.tipo_documento IN ('FR','NC'))<2 THEN 'SERIES_MISSING' END,
    -- No official issuance exists in this catalogue yet: a separate reviewed change must open it.
    'OFFICIAL_ISSUANCE_CLOSED'],NULL);
  SELECT coalesce(jsonb_agg(jsonb_build_object('code',g.code,'name',g.display_name,'test_only',g.state='sandbox','missing',
      base||CASE WHEN g.state='sandbox' THEN '{}'::text[] ELSE array_remove(ARRAY[
        CASE WHEN s.connection_id IS NULL THEN 'CREDENTIAL_MISSING' WHEN s.verified_at IS NULL THEN 'CREDENTIAL_UNTESTED' END,
        'PROVIDER_NOT_APPROVED','OFFICIAL_ISSUANCE_CLOSED'],NULL) END) ORDER BY g.display_name),'[]'::jsonb) INTO ext
    FROM public.fiscal_provider_plugs g
    LEFT JOIN public.fiscal_provider_connections c ON c.provider_code=g.code AND c.empresa_id=e AND c.environment='production'
    LEFT JOIN public.fiscal_provider_api_setup s ON s.connection_id=c.id AND s.escola_id=p_escola;
  SELECT c.provider_code INTO current_code FROM public.fiscal_provider_connections c WHERE c.empresa_id=e AND c.status='active' AND c.environment='sandbox';
  RETURN jsonb_build_object('school_id',p_escola,'test_provider',current_code,'official_issuer',NULL,
    'own',jsonb_build_object('missing',own),'external',ext);
END $$;

REVOKE ALL ON FUNCTION public.fiscal_native_entitlement_guard_v1(),public.fiscal_school_entitlement_v1(uuid),
  public.fiscal_issuer_status_v1(uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.fiscal_school_entitlement_v1(uuid),public.fiscal_issuer_status_v1(uuid) TO authenticated;
COMMIT;
