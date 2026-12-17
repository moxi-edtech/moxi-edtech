BEGIN;
-- A read receipt belongs to the recipient side, not the sending browser.
-- School links are shared and the CRM inbox is shared by authorized admins.
ALTER TABLE public.onboarding_doubts ADD COLUMN school_read_at timestamptz,
 ADD COLUMN klasse_read_at timestamptz;
CREATE INDEX idx_onboarding_doubts_request_history ON public.onboarding_doubts(onboarding_id,created_at DESC,id DESC);
CREATE INDEX idx_onboarding_doubts_unread_klasse ON public.onboarding_doubts(onboarding_id,created_at,id)
 WHERE sender_type='escola' AND klasse_read_at IS NULL;
CREATE INDEX idx_onboarding_doubts_unread_school ON public.onboarding_doubts(onboarding_id,created_at,id)
 WHERE sender_type<>'escola' AND school_read_at IS NULL;

CREATE FUNCTION klasse_private.crm_message_inbox(p_id uuid,p_school boolean,p_read_ids uuid[] DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE request_status text; msgs jsonb; unread bigint;
BEGIN
 IF p_school IS NULL OR coalesce(cardinality(p_read_ids),0)>100 THEN RAISE EXCEPTION 'invalid inbox request' USING ERRCODE='22023'; END IF;
 SELECT status INTO request_status FROM public.onboarding_requests WHERE id=p_id FOR SHARE;
 IF NOT FOUND OR request_status='cancelado' THEN RAISE EXCEPTION 'request unavailable' USING ERRCODE='P0002'; END IF;
 IF p_read_ids IS NOT NULL AND cardinality(p_read_ids)>0 THEN
  -- Exact IDs observed by the recipient: a concurrent new message is not cleared.
  IF p_school THEN
   UPDATE public.onboarding_doubts SET school_read_at=clock_timestamp()
   WHERE onboarding_id=p_id AND id=ANY(p_read_ids) AND sender_type<>'escola' AND school_read_at IS NULL;
  ELSE
   UPDATE public.onboarding_doubts SET klasse_read_at=clock_timestamp()
   WHERE onboarding_id=p_id AND id=ANY(p_read_ids) AND sender_type='escola' AND klasse_read_at IS NULL;
  END IF;
 END IF;
 SELECT count(*) INTO unread FROM public.onboarding_doubts
 WHERE onboarding_id=p_id AND (CASE WHEN p_school THEN sender_type<>'escola' AND school_read_at IS NULL ELSE sender_type='escola' AND klasse_read_at IS NULL END);
 -- Prioritize oldest unread before recent history; no unread message is trapped
 -- behind the 100-message response limit. Return chronological display order.
 SELECT coalesce(jsonb_agg(jsonb_build_object('id',m.id,'sender_type',CASE WHEN m.sender_type='escola' THEN 'escola' ELSE 'klasse' END,
  'sender_name',CASE WHEN m.sender_type='escola' THEN m.sender_name ELSE 'Equipa KLASSE' END,
  'message',m.message,'created_at',m.created_at,'unread',m.unread) ORDER BY m.created_at NULLS FIRST,m.id),'[]'::jsonb)
 INTO msgs FROM (
  SELECT d.id,d.sender_type,d.sender_name,d.message,d.created_at,
   CASE WHEN p_school THEN d.sender_type<>'escola' AND d.school_read_at IS NULL ELSE d.sender_type='escola' AND d.klasse_read_at IS NULL END AS unread
  FROM public.onboarding_doubts d WHERE d.onboarding_id=p_id
  ORDER BY unread DESC, CASE WHEN (CASE WHEN p_school THEN d.sender_type<>'escola' AND d.school_read_at IS NULL ELSE d.sender_type='escola' AND d.klasse_read_at IS NULL END) THEN d.created_at END ASC NULLS FIRST,
   d.created_at DESC NULLS LAST,d.id DESC LIMIT 100
 ) m;
 RETURN jsonb_build_object('status',request_status,'messages',msgs,'unread',unread);
END; $$;
REVOKE ALL ON FUNCTION klasse_private.crm_message_inbox(uuid,boolean,uuid[]) FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION klasse_private.crm_admin_message_inbox(p_id uuid,p_read_ids uuid[] DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF klasse_private.crm_admin() IS DISTINCT FROM true OR auth.uid() IS NULL THEN RAISE EXCEPTION 'forbidden' USING ERRCODE='42501'; END IF;
 RETURN klasse_private.crm_message_inbox(p_id,false,p_read_ids);
END; $$;
REVOKE ALL ON FUNCTION klasse_private.crm_admin_message_inbox(uuid,uuid[]) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION klasse_private.crm_admin_message_inbox(uuid,uuid[]) TO authenticated;
CREATE FUNCTION public.crm_admin_message_inbox(p_id uuid,p_read_ids uuid[] DEFAULT NULL)
RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path='' AS $$
 SELECT klasse_private.crm_admin_message_inbox(p_id,p_read_ids)
$$;
REVOKE ALL ON FUNCTION public.crm_admin_message_inbox(uuid,uuid[]) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.crm_admin_message_inbox(uuid,uuid[]) TO authenticated;
-- School writes use the same token scope as the existing tracking and message-send
-- endpoints. Only the trusted server can call the RPC; no raw table permissions.
CREATE FUNCTION public.crm_school_message_inbox(p_token text,p_read_ids uuid[] DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE token text:=upper(btrim(coalesce(p_token,''))); request_id uuid; rate jsonb;
BEGIN
 IF token !~ '^[A-Z0-9]{4}-[A-Z0-9]{4}-[A-Z0-9]{4}$' THEN RAISE EXCEPTION 'invalid token' USING ERRCODE='22023'; END IF;
 rate:=public.check_public_rate_limit('crm_school_message_inbox',md5(token),60,300,600);
 IF coalesce((rate->>'allowed')::boolean,false) IS NOT TRUE THEN RAISE EXCEPTION 'rate limited' USING ERRCODE='P0001'; END IF;
 SELECT id INTO request_id FROM public.onboarding_requests WHERE tracking_token=token AND status<>'cancelado' FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'request unavailable' USING ERRCODE='P0002'; END IF;
 RETURN klasse_private.crm_message_inbox(request_id,true,p_read_ids);
END; $$;
REVOKE ALL ON FUNCTION public.crm_school_message_inbox(text,uuid[]) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.crm_school_message_inbox(text,uuid[]) TO service_role;

CREATE FUNCTION public.crm_unread_school_message_counts(p_lead_ids uuid[])
RETURNS TABLE(lead_id uuid,unread_messages bigint) LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path='' AS $$
BEGIN
 IF klasse_private.crm_admin() IS DISTINCT FROM true OR auth.uid() IS NULL THEN RAISE EXCEPTION 'forbidden' USING ERRCODE='42501'; END IF;
 IF coalesce(cardinality(p_lead_ids),0)>50 THEN RAISE EXCEPTION 'page too large' USING ERRCODE='22023'; END IF;
 RETURN QUERY SELECT l.id,count(d.id) FROM public.crm_leads l
 JOIN public.onboarding_requests r ON r.id=l.onboarding_request_id AND r.crm_lead_id=l.id
 LEFT JOIN public.onboarding_doubts d ON d.onboarding_id=r.id AND d.sender_type='escola' AND d.klasse_read_at IS NULL
 WHERE l.id=ANY(p_lead_ids) AND l.archived_at IS NULL AND r.status<>'cancelado'
 GROUP BY l.id;
END; $$;
REVOKE ALL ON FUNCTION public.crm_unread_school_message_counts(uuid[]) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.crm_unread_school_message_counts(uuid[]) TO authenticated;
COMMIT;
