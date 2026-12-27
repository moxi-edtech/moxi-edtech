-- Incremento candidato (não aplicado). Dependências: reset, Central e cobrança.
-- Só metadados de estado e avaliação; nunca descrições, tokens, ficheiros,
-- dados de alunos ou outras escolas. Sessão vem do Flow cifrado e assinado.
BEGIN;
ALTER TABLE public.klasse_central_tickets
  ADD COLUMN IF NOT EXISTS feedback_rating smallint CHECK(feedback_rating BETWEEN 1 AND 5),
  ADD COLUMN IF NOT EXISTS feedback_rated_at timestamptz;

CREATE OR REPLACE FUNCTION public.klasse_central_owned_ticket_v1(p_session_hash text,p_reference text,p_bucket text)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE s public.klasse_central_sessions%ROWTYPE; v_ticket uuid;
BEGIN
  IF p_reference IS NULL OR p_reference !~ '^KLS-[0-9]{6}$' OR p_bucket NOT IN ('status','feedback') THEN RETURN NULL; END IF;
  SELECT * INTO s FROM public.klasse_central_sessions
   WHERE token_hash=p_session_hash AND kind='central' AND state='open' AND expires_at>now() AND exchanges<=20;
  IF NOT FOUND THEN RETURN NULL; END IF;
  IF public.klasse_whatsapp_reset_rate_hit('central:'||p_bucket||':'||encode(sha256(s.phone_norm::bytea),'hex'),8) THEN RETURN NULL; END IF;
  SELECT t.id INTO v_ticket FROM public.klasse_central_tickets t
   WHERE t.referencia=p_reference AND t.phone_norm=s.phone_norm
     AND (t.account_id IS NULL OR (t.account_id=s.account_id
          AND t.escola_id IS NOT DISTINCT FROM s.escola_id
          AND public.klasse_central_account_for_phone(s.phone_norm)=s.account_id
          AND public.klasse_whatsapp_reset_eligible(s.account_id,s.phone_norm)));
  RETURN v_ticket;
END $$;

CREATE OR REPLACE FUNCTION public.klasse_central_ticket_status_v1(p_session_hash text,p_reference text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE v_ticket uuid := public.klasse_central_owned_ticket_v1(p_session_hash,p_reference,'status'); v_result jsonb;
BEGIN
  IF v_ticket IS NULL THEN RETURN 'null'::jsonb; END IF;
  SELECT jsonb_build_object('status',t.status,'rated',t.feedback_rating IS NOT NULL) INTO v_result
    FROM public.klasse_central_tickets t WHERE t.id=v_ticket;
  RETURN coalesce(v_result,'null'::jsonb);
END $$;

CREATE OR REPLACE FUNCTION public.klasse_central_ticket_rate_v1(p_session_hash text,p_reference text,p_rating integer)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE v_ticket uuid;
BEGIN
  IF p_rating IS NULL OR p_rating NOT BETWEEN 1 AND 5 THEN RETURN false; END IF;
  v_ticket:=public.klasse_central_owned_ticket_v1(p_session_hash,p_reference,'feedback');
  IF v_ticket IS NULL THEN RETURN false; END IF;
  UPDATE public.klasse_central_tickets SET feedback_rating=p_rating,feedback_rated_at=clock_timestamp()
   WHERE id=v_ticket AND status='resolvido' AND feedback_rating IS NULL;
  IF FOUND THEN RETURN true; END IF;
  RETURN EXISTS(SELECT 1 FROM public.klasse_central_tickets WHERE id=v_ticket AND status='resolvido' AND feedback_rating=p_rating);
END $$;

CREATE OR REPLACE FUNCTION public.klasse_central_onboarding_status_v1(p_session_hash text,p_code text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE s public.klasse_central_sessions%ROWTYPE; v_request uuid; v_status text; v_steps jsonb;
BEGIN
  IF p_code IS NULL OR p_code !~ '^[A-Z0-9]{4}-[A-Z0-9]{4}-[A-Z0-9]{4}$' THEN RETURN 'null'::jsonb; END IF;
  SELECT * INTO s FROM public.klasse_central_sessions
   WHERE token_hash=p_session_hash AND kind='central' AND state='open' AND expires_at>now() AND exchanges<=20;
  IF NOT FOUND THEN RETURN 'null'::jsonb; END IF;
  IF public.klasse_whatsapp_reset_rate_hit('central:onboarding:'||encode(sha256(s.phone_norm::bytea),'hex'),6) THEN RETURN 'null'::jsonb; END IF;
  -- O código já é o segredo de acompanhamento do portal. Exigir também
  -- posse do contacto registado. Nunca devolver código/link, nomes ou docs.
  SELECT r.id,r.status INTO v_request,v_status FROM public.onboarding_requests r
    WHERE r.tracking_token=p_code AND r.status IN ('pendente','em_configuracao','activo')
      AND (public.klasse_whatsapp_reset_norm(r.escola_tel)=s.phone_norm OR public.klasse_whatsapp_reset_norm(r.director_tel)=s.phone_norm)
      AND (r.escola_id IS NULL OR s.escola_id IS NULL OR r.escola_id=s.escola_id)
    LIMIT 1;
  IF v_request IS NULL THEN RETURN 'null'::jsonb; END IF;
  SELECT coalesce(jsonb_agg(jsonb_build_object('step_code',st.step_code,'status',st.status,'owner_type',st.owner_type)
      ORDER BY public.onboarding_step_sort_order(st.step_code),st.created_at),'[]'::jsonb)
    INTO v_steps FROM public.onboarding_steps st WHERE st.onboarding_id=v_request;
  RETURN jsonb_build_object('status',v_status,'steps',v_steps);
END $$;

REVOKE ALL ON FUNCTION public.klasse_central_owned_ticket_v1(text,text,text) FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION public.klasse_central_ticket_status_v1(text,text) FROM PUBLIC,anon,authenticated;
REVOKE ALL ON FUNCTION public.klasse_central_ticket_rate_v1(text,text,integer) FROM PUBLIC,anon,authenticated;
REVOKE ALL ON FUNCTION public.klasse_central_onboarding_status_v1(text,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.klasse_central_ticket_status_v1(text,text),public.klasse_central_ticket_rate_v1(text,text,integer),public.klasse_central_onboarding_status_v1(text,text) TO service_role;
COMMIT;
