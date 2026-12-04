BEGIN;

-- Membership is evaluated against the live database, never a cached JWT role.
CREATE OR REPLACE FUNCTION klasse_private.crm_staff_area()
RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT m.area FROM public.crm_internal_members m
  JOIN public.profiles p ON p.user_id=m.user_id
  JOIN auth.users u ON u.id=m.user_id
  WHERE klasse_private.crm_password_allows_access() AND m.user_id=(SELECT auth.uid()) AND m.ativo AND p.deleted_at IS NULL
    AND u.email_confirmed_at IS NOT NULL AND (u.banned_until IS NULL OR u.banned_until <= now());
$$;
REVOKE ALL ON FUNCTION klasse_private.crm_staff_area() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION klasse_private.crm_staff_area() TO authenticated;

CREATE OR REPLACE FUNCTION public.crm_internal_access()
RETURNS text LANGUAGE sql STABLE SECURITY INVOKER SET search_path = ''
AS $$
  SELECT CASE WHEN klasse_private.crm_admin() THEN 'admin' ELSE klasse_private.crm_staff_area() END;
$$;
REVOKE ALL ON FUNCTION public.crm_internal_access() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.crm_internal_access() TO authenticated;

-- Match the actual Auth email, not the potentially editable profile email.
CREATE OR REPLACE FUNCTION public.crm_internal_add_member(p_email text, p_area text)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE v_user uuid; v_name text;
BEGIN
  IF NOT klasse_private.crm_admin() THEN RAISE EXCEPTION 'forbidden' USING ERRCODE='42501'; END IF;
  BEGIN
    SELECT p.user_id,p.nome INTO STRICT v_user,v_name FROM public.profiles p
      JOIN auth.users u ON u.id=p.user_id
      WHERE lower(btrim(u.email))=lower(btrim(p_email)) AND p.deleted_at IS NULL
        AND u.email_confirmed_at IS NOT NULL AND (u.banned_until IS NULL OR u.banned_until <= now())
      FOR SHARE OF p,u;
  EXCEPTION WHEN no_data_found OR too_many_rows THEN
    RAISE EXCEPTION 'Conta activa não encontrada ou ambígua' USING ERRCODE='22023';
  END;
  INSERT INTO public.crm_internal_members(user_id,nome,area) VALUES(v_user,v_name,p_area);
  RETURN v_user;
END;
$$;
REVOKE ALL ON FUNCTION public.crm_internal_add_member(text,text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.crm_internal_add_member(text,text) TO authenticated;

-- Staff cannot query the underlying global leads table. Only this projection is exposed.
CREATE OR REPLACE FUNCTION klasse_private.crm_staff_list(p_page integer)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = ''
AS $$
DECLARE v_uid uuid := auth.uid(); v_area text; v_member jsonb; v_rows jsonb; v_total bigint;
BEGIN
  v_area := klasse_private.crm_staff_area();
  IF v_uid IS NULL OR v_area IS NULL THEN RAISE EXCEPTION 'forbidden' USING ERRCODE='42501'; END IF;
  IF p_page IS NULL OR p_page NOT BETWEEN 0 AND 100000 THEN RAISE EXCEPTION 'invalid page' USING ERRCODE='22023'; END IF;
  SELECT jsonb_build_object('user_id',m.user_id,'nome',m.nome,'area',m.area,'ativo',m.ativo)
    INTO v_member FROM public.crm_internal_members m WHERE m.user_id=v_uid;
  -- Only commercial and implementation need assigned school contacts for now.
  IF v_area IN ('comercial','implementacao') THEN
    SELECT count(*) INTO v_total FROM public.crm_leads l WHERE l.internal_owner_id=v_uid;
    SELECT coalesce(jsonb_agg(to_jsonb(q) ORDER BY q.updated_at DESC NULLS LAST,q.id), '[]'::jsonb) INTO v_rows
    FROM (SELECT l.id,l.nome_escola,l.nome_contacto,l.telefone,l.etapa,l.motivo_perda,l.proxima_acao,
       l.proxima_acao_data,l.internal_owner_id,l.onboarding_request_id,l.updated_at
      FROM public.crm_leads l WHERE l.internal_owner_id=v_uid
      ORDER BY l.updated_at DESC NULLS LAST,l.id LIMIT 50 OFFSET p_page*50) q;
  ELSE
    v_total := 0; v_rows := '[]'::jsonb;
  END IF;
  RETURN jsonb_build_object('leads',v_rows,'total',v_total,'members',jsonb_build_array(v_member),
    'access',jsonb_build_object('area',v_area,'manageTeam',false,'editLeads',v_area='comercial','userId',v_uid));
END;
$$;
REVOKE ALL ON FUNCTION klasse_private.crm_staff_list(integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION klasse_private.crm_staff_list(integer) TO authenticated;
CREATE OR REPLACE FUNCTION public.crm_internal_staff_list(p_page integer)
RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path = ''
AS $$ SELECT klasse_private.crm_staff_list(p_page); $$;
REVOKE ALL ON FUNCTION public.crm_internal_staff_list(integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.crm_internal_staff_list(integer) TO authenticated;

-- Serialize mutations with deactivation and profile revocation. Restrict every field explicitly.
CREATE OR REPLACE FUNCTION klasse_private.crm_staff_save(p_command jsonb)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE v_uid uuid := auth.uid(); v_id uuid; v_stage text; v_action text; v_area text;
BEGIN
  IF v_uid IS NULL OR NOT klasse_private.crm_password_allows_access() THEN RAISE EXCEPTION 'forbidden' USING ERRCODE='42501'; END IF;
  SELECT m.area INTO v_area FROM public.crm_internal_members m JOIN public.profiles p ON p.user_id=m.user_id
    JOIN auth.users u ON u.id=m.user_id
    WHERE m.user_id=v_uid AND m.ativo AND p.deleted_at IS NULL
      AND u.email_confirmed_at IS NOT NULL AND (u.banned_until IS NULL OR u.banned_until <= now()) FOR SHARE OF m,p,u;
  IF v_area IS DISTINCT FROM 'comercial' THEN RAISE EXCEPTION 'forbidden' USING ERRCODE='42501'; END IF;
  IF jsonb_typeof(p_command) IS DISTINCT FROM 'object' THEN RAISE EXCEPTION 'invalid command' USING ERRCODE='22023'; END IF;
  v_action := p_command->>'action';
  IF p_command->>'internal_owner_id' IS DISTINCT FROM v_uid::text THEN
    RAISE EXCEPTION 'forbidden owner' USING ERRCODE='42501';
  END IF;
  IF v_action='create' THEN
    IF length(btrim(coalesce(p_command->>'nome_escola',''))) NOT BETWEEN 1 AND 255
       OR length(coalesce(p_command->>'nome_contacto',''))>255 OR length(coalesce(p_command->>'telefone',''))>50 THEN
      RAISE EXCEPTION 'invalid fields' USING ERRCODE='22023';
    END IF;
    INSERT INTO public.crm_leads(nome_escola,nome_contacto,telefone,internal_owner_id)
      VALUES(btrim(p_command->>'nome_escola'),nullif(btrim(p_command->>'nome_contacto'),''),nullif(btrim(p_command->>'telefone'),''),v_uid)
      RETURNING id INTO v_id;
  ELSIF v_action='edit' THEN
    v_stage := p_command->>'etapa';
    IF v_stage IS NULL OR v_stage NOT IN ('prospeccao','contacto','apresentacao','negociacao','perdido')
       OR length(coalesce(p_command->>'motivo_perda',''))>2000 OR length(coalesce(p_command->>'proxima_acao',''))>255
       OR (v_stage='perdido' AND btrim(coalesce(p_command->>'motivo_perda',''))='') THEN
      RAISE EXCEPTION 'invalid fields' USING ERRCODE='22023';
    END IF;
    UPDATE public.crm_leads l SET etapa=v_stage, motivo_perda=CASE WHEN v_stage='perdido' THEN btrim(p_command->>'motivo_perda') ELSE NULL END,
      proxima_acao=nullif(btrim(p_command->>'proxima_acao'),''),proxima_acao_data=(p_command->>'proxima_acao_data')::timestamptz
      WHERE l.id=(p_command->>'id')::uuid AND l.internal_owner_id=v_uid AND l.onboarding_request_id IS NULL
        AND l.etapa<>'ganho' AND l.updated_at IS NOT DISTINCT FROM (p_command->>'updated_at')::timestamptz
      RETURNING l.id INTO v_id;
    IF v_id IS NULL THEN RAISE EXCEPTION 'not found or changed' USING ERRCODE='40001'; END IF;
  ELSE RAISE EXCEPTION 'forbidden command' USING ERRCODE='42501';
  END IF;
  INSERT INTO public.audit_logs(user_id,acao,entity,entity_id,details)
    VALUES(v_uid,'CRM_INTERNAL_STAFF_'||upper(v_action),'crm_leads',v_id::text,jsonb_build_object('owner',v_uid,'stage',v_stage));
  RETURN v_id;
END;
$$;
REVOKE ALL ON FUNCTION klasse_private.crm_staff_save(jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION klasse_private.crm_staff_save(jsonb) TO authenticated;
CREATE OR REPLACE FUNCTION public.crm_internal_staff_save(p_command jsonb)
RETURNS uuid LANGUAGE sql SECURITY INVOKER SET search_path = ''
AS $$ SELECT klasse_private.crm_staff_save(p_command); $$;
REVOKE ALL ON FUNCTION public.crm_internal_staff_save(jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.crm_internal_staff_save(jsonb) TO authenticated;

CREATE INDEX crm_leads_owner_activity_idx ON public.crm_leads(internal_owner_id,updated_at DESC NULLS LAST,id);
COMMIT;
