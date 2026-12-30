-- REVIEW CANDIDATE only. Not a migration. No payment or fiscal issuance is performed.
-- Requires an active connection on a ready plug and the same school role authority as payment.
BEGIN;
CREATE TABLE public.fiscal_acquirer_catalog_sandbox (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  escola_id uuid NOT NULL,
  kind text NOT NULL CHECK (kind IN ('person','organization')),
  name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 200),
  nif text NOT NULL CHECK (nif ~ '^[A-Z0-9]{1,32}$' AND nif ~ '[0-9]' AND nif !~ '^(0+|9+)$'),
  created_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (escola_id,nif),
  UNIQUE (escola_id,id)
);
CREATE TABLE public.fiscal_acquirer_defaults_sandbox (
  escola_id uuid NOT NULL,
  aluno_id uuid NOT NULL,
  acquirer_id uuid NOT NULL,
  responsibility text NOT NULL CHECK (responsibility IN ('self','responsible_person','sponsor')),
  updated_by uuid NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (escola_id,aluno_id),
  FOREIGN KEY (escola_id,acquirer_id) REFERENCES public.fiscal_acquirer_catalog_sandbox(escola_id,id)
);
CREATE TABLE public.fiscal_acquirer_intents_sandbox (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  escola_id uuid NOT NULL,
  aluno_id uuid NOT NULL,
  checkout_key uuid NOT NULL,
  actor_id uuid NOT NULL,
  -- Pending declaration, not proof of identity, a payment, or a fiscal document.
  declaration jsonb NOT NULL CHECK (jsonb_typeof(declaration) = 'object'),
  selected_acquirer_id uuid,
  save_default boolean NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (escola_id,checkout_key),
  FOREIGN KEY (escola_id,selected_acquirer_id) REFERENCES public.fiscal_acquirer_catalog_sandbox(escola_id,id)
);
ALTER TABLE public.fiscal_acquirer_catalog_sandbox ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.fiscal_acquirer_defaults_sandbox ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.fiscal_acquirer_intents_sandbox ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.fiscal_acquirer_catalog_sandbox, public.fiscal_acquirer_defaults_sandbox,
  public.fiscal_acquirer_intents_sandbox FROM PUBLIC, anon, authenticated, service_role;

CREATE FUNCTION public.fiscal_acquirer_authorize_sandbox(p_escola uuid,p_aluno uuid)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE v_actor uuid := auth.uid();
BEGIN
  IF v_actor IS NULL OR public.user_has_role_in_school(p_escola,
    ARRAY['secretaria','financeiro','secretaria_financeiro','admin_financeiro','admin_escola','admin','staff_admin']) IS DISTINCT FROM true
    OR NOT EXISTS (SELECT 1 FROM public.alunos a WHERE a.id=p_aluno AND a.escola_id=p_escola)
  THEN RAISE EXCEPTION 'FISCAL_ACQUIRER_FORBIDDEN' USING ERRCODE='42501'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.fiscal_escola_bindings b
    JOIN public.fiscal_provider_connections c ON c.empresa_id=b.empresa_id
    WHERE b.escola_id=p_escola AND b.is_primary AND b.effective_to IS NULL
      AND b.effective_from<=current_date AND c.environment='sandbox' AND public.fiscal_provider_plug_ready(c.provider_code) AND c.status='active'
    FOR SHARE OF b,c)
  THEN RAISE EXCEPTION 'FISCAL_ACQUIRER_SANDBOX_DISABLED' USING ERRCODE='42501'; END IF;
  RETURN v_actor;
END $$;
REVOKE ALL ON FUNCTION public.fiscal_acquirer_authorize_sandbox(uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;

-- Only current school + target student; exact-NIF lookup avoids listing all sponsors.
CREATE FUNCTION public.fiscal_acquirer_read_sandbox(p_escola uuid,p_aluno uuid,p_nif text DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE v_default jsonb; v_match jsonb;
BEGIN
  PERFORM public.fiscal_acquirer_authorize_sandbox(p_escola,p_aluno);
  SELECT jsonb_build_object('id',c.id,'kind',c.kind,'name',c.name,'nif',c.nif,'role',d.responsibility)
    INTO v_default FROM public.fiscal_acquirer_defaults_sandbox d
    JOIN public.fiscal_acquirer_catalog_sandbox c ON c.escola_id=d.escola_id AND c.id=d.acquirer_id
    WHERE d.escola_id=p_escola AND d.aluno_id=p_aluno;
  IF p_nif IS NOT NULL THEN
    SELECT jsonb_build_object('id',id,'kind',kind,'name',name,'nif',nif) INTO v_match
      FROM public.fiscal_acquirer_catalog_sandbox WHERE escola_id=p_escola AND nif=upper(btrim(p_nif));
  END IF;
  RETURN jsonb_build_object('default',v_default,'match',v_match);
END $$;
REVOKE ALL ON FUNCTION public.fiscal_acquirer_read_sandbox(uuid,uuid,text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.fiscal_acquirer_read_sandbox(uuid,uuid,text) TO authenticated;

CREATE FUNCTION public.fiscal_acquirer_capture_sandbox(
  p_escola uuid,p_aluno uuid,p_checkout uuid,p_role text,p_existing uuid DEFAULT NULL,
  p_kind text DEFAULT NULL,p_name text DEFAULT NULL,p_nif text DEFAULT NULL,p_save_default boolean DEFAULT false
) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE
  v_actor uuid; v_kind text; v_name text; v_nif text; v_declaration jsonb;
  v_existing public.fiscal_acquirer_intents_sandbox%ROWTYPE;
  v_catalog public.fiscal_acquirer_catalog_sandbox%ROWTYPE;
  v_selected uuid; v_result uuid;
BEGIN
  v_actor := public.fiscal_acquirer_authorize_sandbox(p_escola,p_aluno);
  IF p_checkout IS NULL OR p_save_default IS NULL OR p_role IS NULL
    OR p_role NOT IN ('self','responsible_person','sponsor') THEN
    RAISE EXCEPTION 'FISCAL_ACQUIRER_INVALID' USING ERRCODE='22023';
  END IF;
  -- Serialize the intent key before checking replay; never overwrite old snapshots.
  PERFORM pg_advisory_xact_lock(hashtextextended('fiscal-acquirer:'||p_escola::text||':'||p_checkout::text,0));
  IF p_existing IS NOT NULL THEN
    IF p_kind IS NOT NULL OR p_name IS NOT NULL OR p_nif IS NOT NULL THEN
      RAISE EXCEPTION 'FISCAL_ACQUIRER_INVALID' USING ERRCODE='22023';
    END IF;
    SELECT * INTO v_catalog FROM public.fiscal_acquirer_catalog_sandbox WHERE escola_id=p_escola AND id=p_existing;
    IF NOT FOUND THEN RAISE EXCEPTION 'FISCAL_ACQUIRER_FORBIDDEN' USING ERRCODE='42501'; END IF;
    v_kind:=v_catalog.kind; v_name:=v_catalog.name; v_nif:=v_catalog.nif; v_selected:=v_catalog.id;
  ELSE
    v_kind:=p_kind; v_name:=btrim(regexp_replace(p_name,'[[:space:]]+',' ','g')); v_nif:=upper(btrim(p_nif));
  END IF;
  IF v_kind IS NULL OR v_kind NOT IN ('person','organization') OR v_name IS NULL
    OR char_length(v_name) NOT BETWEEN 1 AND 200 OR lower(v_name)='consumidor final'
    OR v_nif IS NULL OR v_nif !~ '^[A-Z0-9]{1,32}$' OR v_nif !~ '[0-9]' OR v_nif ~ '^(0+|9+)$'
    OR (v_kind='organization' AND p_role<>'sponsor')
  THEN RAISE EXCEPTION 'FISCAL_ACQUIRER_INVALID' USING ERRCODE='22023'; END IF;
  v_declaration:=jsonb_build_object('kind',v_kind,'name',v_name,'nif',v_nif,'role',p_role,'source_id',p_existing);
  SELECT * INTO v_existing FROM public.fiscal_acquirer_intents_sandbox WHERE escola_id=p_escola AND checkout_key=p_checkout;
  IF FOUND THEN
    IF (v_existing.aluno_id,v_existing.actor_id,v_existing.declaration,v_existing.save_default)
      IS DISTINCT FROM (p_aluno,v_actor,v_declaration,p_save_default)
    THEN RAISE EXCEPTION 'FISCAL_ACQUIRER_REPLAY_CONFLICT' USING ERRCODE='23505'; END IF;
    RETURN v_existing.id;
  END IF;
  IF p_save_default THEN
    IF v_selected IS NULL THEN
      INSERT INTO public.fiscal_acquirer_catalog_sandbox(escola_id,kind,name,nif,created_by)
        VALUES(p_escola,v_kind,v_name,v_nif,v_actor) ON CONFLICT(escola_id,nif) DO NOTHING;
      SELECT * INTO v_catalog FROM public.fiscal_acquirer_catalog_sandbox WHERE escola_id=p_escola AND nif=v_nif;
      IF (v_catalog.kind,v_catalog.name) IS DISTINCT FROM (v_kind,v_name) THEN
        RAISE EXCEPTION 'FISCAL_ACQUIRER_NIF_CONFLICT' USING ERRCODE='23505';
      END IF;
      v_selected:=v_catalog.id;
    END IF;
    INSERT INTO public.fiscal_acquirer_defaults_sandbox(escola_id,aluno_id,acquirer_id,responsibility,updated_by)
      VALUES(p_escola,p_aluno,v_selected,p_role,v_actor)
      ON CONFLICT(escola_id,aluno_id) DO UPDATE SET acquirer_id=excluded.acquirer_id,
        responsibility=excluded.responsibility,updated_by=excluded.updated_by,updated_at=now();
  END IF;
  INSERT INTO public.fiscal_acquirer_intents_sandbox(escola_id,aluno_id,checkout_key,actor_id,declaration,selected_acquirer_id,save_default)
    VALUES(p_escola,p_aluno,p_checkout,v_actor,v_declaration,v_selected,p_save_default) RETURNING id INTO v_result;
  RETURN v_result;
END $$;
REVOKE ALL ON FUNCTION public.fiscal_acquirer_capture_sandbox(uuid,uuid,uuid,text,uuid,text,text,text,boolean)
  FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.fiscal_acquirer_capture_sandbox(uuid,uuid,uuid,text,uuid,text,text,text,boolean) TO authenticated;
COMMIT;
