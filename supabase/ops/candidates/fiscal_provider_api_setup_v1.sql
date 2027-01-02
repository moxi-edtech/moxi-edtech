-- Configuration only; after provider foundation. Never authorizes an issuer.
BEGIN;
CREATE TABLE public.fiscal_provider_api_setup (
  connection_id uuid PRIMARY KEY,
  empresa_id uuid NOT NULL,
  escola_id uuid NOT NULL,
  base_url text NOT NULL CHECK (length(base_url) BETWEEN 9 AND 400 AND base_url ~ '^https://[^/?#]+'),
  company_reference text NOT NULL CHECK(length(company_reference) BETWEEN 1 AND 200),
  sealed_key text NOT NULL CHECK(length(sealed_key) BETWEEN 44 AND 5600 AND sealed_key ~ '^v1\.[A-Za-z0-9_-]{16}\.[A-Za-z0-9_-]+$'),
  revision integer NOT NULL CHECK (revision > 0),
  -- Proof that this exact key and address were accepted. Every change clears it.
  verified_at timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid NOT NULL,
  FOREIGN KEY (empresa_id,connection_id) REFERENCES public.fiscal_provider_connections(empresa_id,id) ON DELETE RESTRICT
);
CREATE INDEX fiscal_provider_api_setup_school_idx ON public.fiscal_provider_api_setup(escola_id);
CREATE TABLE public.fiscal_provider_api_setup_events (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  connection_id uuid NOT NULL REFERENCES public.fiscal_provider_api_setup(connection_id),
  revision integer NOT NULL,
  action text NOT NULL DEFAULT 'configured' CHECK (action IN ('configured','verified','refused')),
  escola_id uuid NOT NULL,
  actor_id uuid NOT NULL,
  reason text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX fiscal_provider_api_setup_events_idx ON public.fiscal_provider_api_setup_events(connection_id,id);
ALTER TABLE public.fiscal_provider_api_setup ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.fiscal_provider_api_setup_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.fiscal_provider_api_setup,public.fiscal_provider_api_setup_events FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION public.fiscal_provider_api_setup_read_v1(p_escola uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE e uuid; shared boolean; providers jsonb; configs jsonb;
BEGIN
 IF auth.uid() IS NULL OR NOT coalesce(public.is_super_admin(),false) THEN RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE='42501'; END IF;
 SELECT empresa_id INTO e FROM public.fiscal_escola_bindings WHERE escola_id=p_escola AND is_primary AND effective_to IS NULL AND effective_from<=current_date;
 SELECT EXISTS(SELECT 1 FROM public.fiscal_escola_bindings WHERE empresa_id=e AND escola_id<>p_escola AND is_primary AND effective_to IS NULL) INTO shared;
 -- Only reviewed catalogue entries awaiting integration; the simulated adapter has no credentials.
 SELECT coalesce(jsonb_agg(jsonb_build_object('code',code,'name',display_name) ORDER BY display_name),'[]'::jsonb)
 INTO providers FROM public.fiscal_provider_plugs WHERE state='draft';
 SELECT coalesce(jsonb_agg(jsonb_build_object('provider',c.provider_code,'baseUrl',s.base_url,
   'companyReference',s.company_reference,'revision',s.revision,'updatedAt',s.updated_at,'verifiedAt',s.verified_at) ORDER BY c.provider_code),'[]'::jsonb)
 INTO configs FROM public.fiscal_provider_api_setup s JOIN public.fiscal_provider_connections c ON c.id=s.connection_id
 WHERE s.escola_id=p_escola AND s.empresa_id=e AND c.environment='production' AND NOT shared;
 RETURN jsonb_build_object('binding',e IS NOT NULL,'shared',shared,'providers',providers,'configurations',configs);
END $$;

CREATE FUNCTION public.fiscal_provider_api_setup_write_v1(p_escola uuid,p_provider text,p_base_url text,p_company_reference text,
 p_sealed_key text,p_expected_revision integer,p_reason text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE a uuid:=auth.uid(); e uuid; c uuid; existing public.fiscal_provider_api_setup%ROWTYPE; saved public.fiscal_provider_api_setup%ROWTYPE;
BEGIN
 IF a IS NULL OR NOT coalesce(public.is_super_admin(),false) THEN RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE='42501'; END IF;
 IF p_escola IS NULL OR p_expected_revision IS NULL OR p_expected_revision NOT BETWEEN 0 AND 2147483646 OR
 length(coalesce(p_reason,'')) NOT BETWEEN 10 AND 500 OR length(coalesce(p_company_reference,'')) NOT BETWEEN 1 AND 200 OR
 coalesce(p_base_url,'') !~ '^https://[^/?#]+' OR length(p_base_url)>400 OR
 coalesce(p_sealed_key,'') !~ '^v1\.[A-Za-z0-9_-]{16}\.[A-Za-z0-9_-]+$' OR length(p_sealed_key) NOT BETWEEN 44 AND 5600
 THEN RAISE EXCEPTION 'INVALID_CONFIGURATION' USING ERRCODE='22023'; END IF;
 -- Same binding lock order as the canonical connection administration.
 LOCK TABLE public.fiscal_escola_bindings IN SHARE ROW EXCLUSIVE MODE;
 SELECT empresa_id INTO e FROM public.fiscal_escola_bindings WHERE escola_id=p_escola AND is_primary AND effective_to IS NULL AND effective_from<=current_date;
 IF e IS NULL OR EXISTS(SELECT 1 FROM public.fiscal_escola_bindings WHERE empresa_id=e AND is_primary AND effective_to IS NULL AND escola_id<>p_escola)
 OR EXISTS(SELECT 1 FROM public.fiscal_provider_api_setup WHERE escola_id=p_escola AND empresa_id<>e)
 THEN RAISE EXCEPTION 'ENTITY_BINDING_REQUIRED' USING ERRCODE='23514'; END IF;
 PERFORM 1 FROM public.fiscal_empresas WHERE id=e FOR UPDATE;
 IF NOT EXISTS(SELECT 1 FROM public.fiscal_provider_plugs WHERE code=p_provider AND state='draft') THEN RAISE EXCEPTION 'PROVIDER_UNAVAILABLE' USING ERRCODE='23514'; END IF;
 SELECT s.* INTO existing FROM public.fiscal_provider_api_setup s JOIN public.fiscal_provider_connections fc ON fc.id=s.connection_id
 WHERE s.escola_id=p_escola AND s.empresa_id=e AND fc.provider_code=p_provider AND fc.environment='production';
 IF coalesce(existing.revision,0) IS DISTINCT FROM p_expected_revision THEN RAISE EXCEPTION 'STALE_CONFIGURATION' USING ERRCODE='40001'; END IF;
 IF existing.connection_id IS NULL THEN
  IF EXISTS(SELECT 1 FROM public.fiscal_provider_connections WHERE empresa_id=e AND provider_code=p_provider AND environment='production')
  THEN RAISE EXCEPTION 'CONNECTION_EXISTS' USING ERRCODE='23514'; END IF;
  INSERT INTO public.fiscal_provider_connections(empresa_id,provider_code,environment,status)
  VALUES(e,p_provider,'production','disabled') RETURNING id INTO c;
  INSERT INTO public.fiscal_provider_api_setup(connection_id,empresa_id,escola_id,base_url,company_reference,sealed_key,revision,updated_by)
  VALUES(c,e,p_escola,p_base_url,p_company_reference,p_sealed_key,1,a) RETURNING * INTO saved;
 ELSE
  c:=existing.connection_id;
  PERFORM 1 FROM public.fiscal_provider_connections WHERE id=c AND empresa_id=e AND environment='production' AND status='disabled' FOR UPDATE;
  IF NOT FOUND OR EXISTS(SELECT 1 FROM public.fiscal_operations WHERE connection_id=c AND empresa_id=e)
  THEN RAISE EXCEPTION 'CONNECTION_IN_USE' USING ERRCODE='23514'; END IF;
  UPDATE public.fiscal_provider_api_setup SET base_url=p_base_url,company_reference=p_company_reference,sealed_key=p_sealed_key,
   verified_at=NULL,revision=revision+1,updated_by=a,updated_at=now() WHERE connection_id=c RETURNING * INTO saved;
 END IF;
 INSERT INTO public.fiscal_provider_api_setup_events(connection_id,revision,escola_id,actor_id,reason)
 VALUES(c,saved.revision,p_escola,a,btrim(p_reason));
 RETURN jsonb_build_object('provider',p_provider,'baseUrl',saved.base_url,'companyReference',saved.company_reference,
   'revision',saved.revision,'updatedAt',saved.updated_at,'verifiedAt',saved.verified_at);
END $$;
-- Server only. Without a result it hands the sealed key to the process that will ask the provider;
-- with one it records the answer for that exact revision. It can never activate anything.
CREATE FUNCTION public.fiscal_provider_api_setup_verify_v1(p_actor uuid,p_escola uuid,p_provider text,p_revision integer,p_result text DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE s public.fiscal_provider_api_setup%ROWTYPE;
BEGIN
 IF NOT EXISTS(SELECT 1 FROM public.profiles p WHERE p.user_id=p_actor AND p.role::text='super_admin' AND p.deleted_at IS NULL)
 THEN RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE='42501'; END IF;
 IF p_result IS NOT NULL AND p_result NOT IN ('verified','refused') THEN RAISE EXCEPTION 'INVALID_CONFIGURATION' USING ERRCODE='22023'; END IF;
 SELECT x.* INTO s FROM public.fiscal_provider_api_setup x JOIN public.fiscal_provider_connections c ON c.id=x.connection_id
  JOIN public.fiscal_escola_bindings b ON b.escola_id=x.escola_id AND b.empresa_id=x.empresa_id AND b.is_primary AND b.effective_to IS NULL
  WHERE x.escola_id=p_escola AND c.provider_code=p_provider AND c.environment='production' FOR UPDATE OF x;
 IF NOT FOUND THEN RAISE EXCEPTION 'ENTITY_BINDING_REQUIRED' USING ERRCODE='23514'; END IF;
 IF s.revision IS DISTINCT FROM p_revision THEN RAISE EXCEPTION 'STALE_CONFIGURATION' USING ERRCODE='40001'; END IF;
 IF p_result IS NULL THEN
  RETURN jsonb_build_object('baseUrl',s.base_url,'companyReference',s.company_reference,'sealedKey',s.sealed_key);
 END IF;
 UPDATE public.fiscal_provider_api_setup SET verified_at=CASE WHEN p_result='verified' THEN now() END WHERE connection_id=s.connection_id RETURNING * INTO s;
 INSERT INTO public.fiscal_provider_api_setup_events(connection_id,revision,action,escola_id,actor_id,reason)
  VALUES(s.connection_id,s.revision,p_result,p_escola,p_actor,'Teste da ligação');
 RETURN jsonb_build_object('provider',p_provider,'baseUrl',s.base_url,'companyReference',s.company_reference,
  'revision',s.revision,'updatedAt',s.updated_at,'verifiedAt',s.verified_at);
END $$;
REVOKE ALL ON FUNCTION public.fiscal_provider_api_setup_verify_v1(uuid,uuid,text,integer,text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.fiscal_provider_api_setup_verify_v1(uuid,uuid,text,integer,text) TO service_role;
REVOKE ALL ON FUNCTION public.fiscal_provider_api_setup_read_v1(uuid),public.fiscal_provider_api_setup_write_v1(uuid,text,text,text,text,integer,text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.fiscal_provider_api_setup_read_v1(uuid),public.fiscal_provider_api_setup_write_v1(uuid,text,text,text,text,integer,text) TO authenticated;
COMMIT;
