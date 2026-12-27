-- CANDIDATO, só após #935 e homologação isolada.
-- Agenda publicada pelos responsáveis CRM. Sem dados inventados ou calendários pessoais.
BEGIN;
CREATE TABLE IF NOT EXISTS public.klasse_central_agenda_slots (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 kind text NOT NULL CHECK(kind IN ('demonstracao','formacao')),
 owner_user_id uuid NOT NULL,
 starts_at timestamptz NOT NULL,
 ends_at timestamptz NOT NULL CHECK(ends_at>starts_at),
 state text NOT NULL DEFAULT 'open' CHECK(state IN ('open','booked','withdrawn')),
 request_key text UNIQUE,
 booking_phone text,
 booked_at timestamptz,
 created_at timestamptz NOT NULL DEFAULT now(),
 CHECK((state='booked' AND request_key IS NOT NULL AND booking_phone IS NOT NULL AND booked_at IS NOT NULL)
       OR (state<>'booked' AND request_key IS NULL AND booking_phone IS NULL AND booked_at IS NULL))
);
ALTER TABLE public.klasse_central_agenda_slots ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.klasse_central_agenda_slots FROM anon,authenticated,service_role;
CREATE INDEX IF NOT EXISTS idx_klasse_central_agenda_open ON public.klasse_central_agenda_slots(kind,starts_at) WHERE state='open';
CREATE INDEX IF NOT EXISTS idx_klasse_central_agenda_booked ON public.klasse_central_agenda_slots(booking_phone,kind,starts_at) WHERE state='booked';

CREATE OR REPLACE FUNCTION public.klasse_central_ops_list_v1()
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE v_area text:=public.crm_internal_access(); v_actor uuid:=auth.uid(); v_tickets jsonb:='[]'; v_agenda jsonb:='[]';
BEGIN
 IF v_actor IS NULL OR coalesce(v_area,'') NOT IN ('admin','suporte','comercial','implementacao') THEN
   RAISE EXCEPTION 'access denied' USING ERRCODE='42501';
 END IF;
 IF v_area IN ('admin','suporte') THEN
   SELECT coalesce(jsonb_agg(to_jsonb(t) ORDER BY (t.status='resolvido'),t.created_at DESC),'[]')
   INTO v_tickets FROM (
     SELECT id,referencia,escola_nome,nome_contacto,phone_norm,categoria,descricao,status,
            feedback_rating,created_at,updated_at,responsavel_user_id
     FROM public.klasse_central_tickets WHERE v_area='admin' OR responsavel_user_id IS NULL OR responsavel_user_id=v_actor
     ORDER BY (status='resolvido'),created_at DESC LIMIT 100
   ) t;
 END IF;
 IF v_area IN ('admin','comercial','implementacao') THEN
   SELECT coalesce(jsonb_agg(to_jsonb(s) ORDER BY s.starts_at),'[]')
   INTO v_agenda FROM (
     SELECT a.id,a.kind,a.starts_at,a.ends_at,a.state,
       coalesce(l.nome_escola,tr.escola_nome) AS escola,
       coalesce(l.nome_contacto,tr.nome_contacto) AS contacto,a.booking_phone AS telefone
     FROM public.klasse_central_agenda_slots a
     LEFT JOIN public.klasse_central_demo_requests dr ON a.kind='demonstracao' AND dr.idempotency_key=a.request_key
     LEFT JOIN public.crm_leads l ON l.id=dr.crm_lead_id
     LEFT JOIN public.klasse_central_training_requests tr ON a.kind='formacao' AND tr.idempotency_key=a.request_key
     WHERE a.state<>'withdrawn' AND a.starts_at>now()-interval '30 days'
       AND (v_area='admin' OR (a.owner_user_id=v_actor AND ((v_area='comercial' AND a.kind='demonstracao') OR (v_area='implementacao' AND a.kind='formacao'))))
     ORDER BY a.starts_at LIMIT 100
   ) s;
 END IF;
 RETURN jsonb_build_object('tickets',v_tickets,'agenda',v_agenda,'area',v_area);
END $$;

CREATE OR REPLACE FUNCTION public.klasse_central_ticket_transition_v1(p_ticket uuid,p_status text,p_expected timestamptz)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE v_area text:=public.crm_internal_access(); v_actor uuid:=auth.uid();
BEGIN
 IF v_actor IS NULL OR coalesce(v_area,'') NOT IN ('admin','suporte') THEN RAISE EXCEPTION 'access denied' USING ERRCODE='42501'; END IF;
 IF p_expected IS NULL OR coalesce(p_status,'') NOT IN ('em_atendimento','aguardando_cliente','escalado_klasse','resolvido') THEN RETURN false; END IF;
 UPDATE public.klasse_central_tickets t SET status=p_status,
  responsavel_user_id=CASE WHEN v_area='suporte' THEN v_actor ELSE t.responsavel_user_id END,
  resolved_at=CASE WHEN p_status='resolvido' THEN coalesce(t.resolved_at,clock_timestamp()) ELSE NULL END,
  updated_at=clock_timestamp()
 WHERE t.id=p_ticket AND t.updated_at=p_expected
  AND (v_area='admin' OR t.responsavel_user_id IS NULL OR t.responsavel_user_id=v_actor);
 RETURN FOUND;
END $$;

CREATE OR REPLACE FUNCTION public.klasse_central_agenda_publish_v1(p_kind text,p_starts timestamptz)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE v_area text:=public.crm_internal_access(); v_actor uuid:=auth.uid(); v_end timestamptz; v_id uuid;
BEGIN
 IF v_actor IS NULL OR coalesce(p_kind,'') NOT IN ('demonstracao','formacao') OR NOT (coalesce(v_area,'')='admin' OR (coalesce(v_area,'')='comercial' AND p_kind='demonstracao') OR (coalesce(v_area,'')='implementacao' AND p_kind='formacao')) THEN RAISE EXCEPTION 'access denied' USING ERRCODE='42501'; END IF;
 IF p_starts IS NULL OR p_starts<=now()+interval '15 minutes' OR p_starts>now()+interval '90 days' OR extract(second FROM p_starts)<>0 OR extract(minute FROM p_starts)::int % 15<>0 THEN RETURN NULL; END IF;
 v_end:=p_starts+CASE WHEN p_kind='demonstracao' THEN interval '30 minutes' ELSE interval '1 hour' END;
 -- Uma agenda institucional sem sobrepor sessões. Não inventar disponibilidade.
 PERFORM pg_advisory_xact_lock(hashtext('klasse_central_agenda_publish'));
 IF EXISTS(SELECT 1 FROM public.klasse_central_agenda_slots WHERE state IN ('open','booked') AND starts_at<v_end AND ends_at>p_starts) THEN RETURN NULL; END IF;
 INSERT INTO public.klasse_central_agenda_slots(kind,owner_user_id,starts_at,ends_at)
 VALUES(p_kind,v_actor,p_starts,v_end) RETURNING id INTO v_id;
 RETURN v_id;
END $$;

CREATE OR REPLACE FUNCTION public.klasse_central_agenda_withdraw_v1(p_slot uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE v_area text:=public.crm_internal_access(); v_actor uuid:=auth.uid();
BEGIN
 IF v_actor IS NULL OR coalesce(v_area,'') NOT IN ('admin','comercial','implementacao') THEN RAISE EXCEPTION 'access denied' USING ERRCODE='42501'; END IF;
 UPDATE public.klasse_central_agenda_slots SET state='withdrawn'
  WHERE id=p_slot AND state='open' AND starts_at>now()
   AND (v_area='admin' OR (owner_user_id=v_actor AND ((v_area='comercial' AND kind='demonstracao') OR (v_area='implementacao' AND kind='formacao'))));
 RETURN FOUND;
END $$;

CREATE OR REPLACE FUNCTION public.klasse_central_agenda_available_v1(p_session_hash text,p_kind text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE s public.klasse_central_sessions%ROWTYPE; v_result jsonb;
BEGIN
 IF coalesce(p_kind,'') NOT IN ('demonstracao','formacao') THEN RETURN '[]'::jsonb; END IF;
 SELECT * INTO s FROM public.klasse_central_sessions WHERE token_hash=p_session_hash AND kind='central' AND state='open' AND expires_at>now() AND exchanges<=20;
 IF NOT FOUND THEN RETURN '[]'::jsonb; END IF;
 SELECT coalesce(jsonb_agg(jsonb_build_object('id',a.id,'starts_at',a.starts_at) ORDER BY a.starts_at),'[]') INTO v_result
 FROM (SELECT id,starts_at FROM public.klasse_central_agenda_slots WHERE kind=p_kind AND state='open' AND starts_at>now()+interval '15 minutes' ORDER BY starts_at LIMIT 8) a;
 RETURN v_result;
END $$;

CREATE OR REPLACE FUNCTION public.klasse_central_agenda_book_v1(p_session_hash text,p_kind text,p_slot uuid,p_request_key text,p_input jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE s public.klasse_central_sessions%ROWTYPE; a public.klasse_central_agenda_slots%ROWTYPE; result jsonb; v_existing boolean;
BEGIN
 IF coalesce(p_kind,'') NOT IN ('demonstracao','formacao') OR p_slot IS NULL OR p_request_key IS NULL OR p_request_key !~ '^[0-9a-f]{64}$' THEN RETURN jsonb_build_object('confirmed',false); END IF;
 SELECT * INTO s FROM public.klasse_central_sessions WHERE token_hash=p_session_hash AND kind='central' AND state='open' AND expires_at>now() AND exchanges<=20;
 IF NOT FOUND THEN RETURN jsonb_build_object('confirmed',false); END IF;
 PERFORM pg_advisory_xact_lock(hashtext('klasse_agenda_booking:'||s.phone_norm||':'||p_kind));
 SELECT * INTO a FROM public.klasse_central_agenda_slots WHERE state='booked' AND kind=p_kind AND booking_phone=s.phone_norm AND (request_key=p_request_key OR starts_at>now()) ORDER BY (request_key=p_request_key) DESC,starts_at LIMIT 1;
 IF FOUND THEN RETURN jsonb_build_object('confirmed',true,'created',false,'starts_at',a.starts_at); END IF;
 SELECT * INTO a FROM public.klasse_central_agenda_slots WHERE id=p_slot AND kind=p_kind AND state='open' AND starts_at>now()+interval '15 minutes' FOR UPDATE;
 IF NOT FOUND THEN RETURN jsonb_build_object('confirmed',false); END IF;
 IF p_kind='demonstracao' THEN
   result:=public.klasse_central_demo_create_v1(p_request_key,s.phone_norm,p_input->>'nome',p_input->>'escola',p_input->>'email',p_input->>'alunosFaixa','qualquer');
   SELECT EXISTS(SELECT 1 FROM public.klasse_central_demo_requests WHERE idempotency_key=p_request_key AND phone_norm=s.phone_norm AND crm_lead_id IS NOT NULL) INTO v_existing;
 ELSE
   result:=public.klasse_central_training_create_v1(p_request_key,s.phone_norm,p_input->>'tipo',p_input->>'escola',p_input->>'nome',p_input->>'participantes','qualquer');
   SELECT EXISTS(SELECT 1 FROM public.klasse_central_training_requests WHERE idempotency_key=p_request_key AND phone_norm=s.phone_norm) INTO v_existing;
 END IF;
 IF NOT v_existing THEN RETURN jsonb_build_object('confirmed',false); END IF;
 UPDATE public.klasse_central_agenda_slots SET state='booked',request_key=p_request_key,booking_phone=s.phone_norm,booked_at=clock_timestamp() WHERE id=a.id;
 RETURN jsonb_build_object('confirmed',true,'created',true,'starts_at',a.starts_at);
END $$;

REVOKE ALL ON FUNCTION public.klasse_central_ops_list_v1(),public.klasse_central_ticket_transition_v1(uuid,text,timestamptz),public.klasse_central_agenda_publish_v1(text,timestamptz),public.klasse_central_agenda_withdraw_v1(uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.klasse_central_ops_list_v1(),public.klasse_central_ticket_transition_v1(uuid,text,timestamptz),public.klasse_central_agenda_publish_v1(text,timestamptz),public.klasse_central_agenda_withdraw_v1(uuid) TO authenticated;
REVOKE ALL ON FUNCTION public.klasse_central_agenda_available_v1(text,text),public.klasse_central_agenda_book_v1(text,text,uuid,text,jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.klasse_central_agenda_available_v1(text,text),public.klasse_central_agenda_book_v1(text,text,uuid,text,jsonb) TO service_role;
COMMIT;
