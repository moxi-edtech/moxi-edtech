-- Run with the two new candidates in an isolated rollback transaction.
DO $qa$
DECLARE
  x record; v_actor uuid; v_session uuid; v_area text; v_ticket uuid; v_updated timestamptz;
  dslot uuid; tslot uuid; open_slot uuid; tstart timestamptz:=date_trunc('hour',now())+interval '2 days';
  s1 text:=encode(sha256('qa-wa-ops-952-a'::bytea),'hex');
  s2 text:=encode(sha256('qa-wa-ops-952-b'::bytea),'hex');
  k1 text:=encode(sha256('qa-wa-ops-952-demo'::bytea),'hex');
  k2 text:=encode(sha256('qa-wa-ops-952-training'::bytea),'hex');
  result jsonb; denied boolean:=false;
BEGIN
  ASSERT NOT has_function_privilege('anon','public.klasse_central_ops_list_v1()','EXECUTE'),'anon denied';
  ASSERT NOT has_function_privilege('authenticated','public.klasse_central_agenda_book_v1(text,text,uuid,text,jsonb)','EXECUTE'),'no direct booking by portal user';
  ASSERT has_function_privilege('authenticated','public.klasse_central_ops_list_v1()','EXECUTE'),'CRM authenticated entry';
  PERFORM set_config('request.jwt.claims','{}',true);PERFORM set_config('request.jwt.claim.sub','',true);
  BEGIN PERFORM public.klasse_central_ops_list_v1(); EXCEPTION WHEN insufficient_privilege THEN denied:=true; END;
  ASSERT denied,'no auth denied';
  -- Only a pre-existing live synthetic QA session; no tokens exported or
  -- fabricated. Membership adjustment exists only inside this rollback.
  FOR x IN SELECT u.id AS actor,s.id AS sid FROM auth.users u JOIN auth.sessions s ON s.user_id=u.id JOIN public.profiles p ON p.user_id=u.id
    WHERE (u.email ILIKE '%@example.invalid' OR u.email ILIKE 'qa-%' OR u.email ILIKE 'qa+%')
      AND p.deleted_at IS NULL AND u.email_confirmed_at IS NOT NULL AND p.role::text NOT IN ('super_admin','global_admin','superadmin')
      AND (s.not_after IS NULL OR s.not_after>now()) ORDER BY s.created_at DESC LIMIT 20
  LOOP
    PERFORM set_config('request.jwt.claim.sub',x.actor::text,true);
    PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',x.actor,'session_id',x.sid,'role','authenticated')::text,true);
    IF klasse_private.crm_password_allows_access() THEN v_actor:=x.actor;v_session:=x.sid;EXIT;END IF;
  END LOOP;
  ASSERT v_actor IS NOT NULL,'missing live synthetic CRM test actor';
  INSERT INTO public.crm_internal_members(user_id,nome,area,ativo) VALUES(v_actor,'QA WhatsApp fictício','suporte',true)
   ON CONFLICT(user_id) DO UPDATE SET area='suporte',ativo=true;
  ASSERT public.crm_internal_access()='suporte','support scope';
  INSERT INTO public.klasse_central_tickets(numero,idempotency_key,phone_norm,escola_nome,nome_contacto,categoria,descricao,first_response_due_at,resolution_due_at)
    OVERRIDING SYSTEM VALUE VALUES(987952,encode(sha256('qa-ops-952-ticket'::bytea),'hex'),'244900000953','QA agenda fictícia','QA fictício','outro','QA fictício sem dados reais',now(),now())
    RETURNING id,updated_at INTO v_ticket,v_updated;
  ASSERT public.klasse_central_ticket_transition_v1(v_ticket,'em_atendimento',v_updated),'assign support';
  ASSERT NOT public.klasse_central_ticket_transition_v1(v_ticket,'resolvido',v_updated),'stale rejected';
  SELECT updated_at INTO v_updated FROM public.klasse_central_tickets WHERE id=v_ticket;
  ASSERT public.klasse_central_ticket_transition_v1(v_ticket,'resolvido',v_updated),'resolve';
  UPDATE public.crm_internal_members SET area='comercial' WHERE user_id=v_actor;
  ASSERT public.crm_internal_access()='comercial','commercial scope';
  denied:=false;BEGIN PERFORM public.klasse_central_ticket_transition_v1(v_ticket,'em_atendimento',v_updated);EXCEPTION WHEN insufficient_privilege THEN denied:=true;END;
  ASSERT denied,'commercial cannot operate ticket';
  dslot:=public.klasse_central_agenda_publish_v1('demonstracao',tstart);
  ASSERT dslot IS NOT NULL,'published demo';
  ASSERT public.klasse_central_agenda_publish_v1('demonstracao',tstart+interval '15 minutes') IS NULL,'overlap denied';
  denied:=false;BEGIN PERFORM public.klasse_central_agenda_publish_v1('formacao',tstart+interval '1 hour');EXCEPTION WHEN insufficient_privilege THEN denied:=true;END;
  ASSERT denied,'wrong area';
  open_slot:=public.klasse_central_agenda_publish_v1('demonstracao',tstart+interval '2 hours');
  ASSERT open_slot IS NOT NULL AND public.klasse_central_agenda_withdraw_v1(open_slot),'withdraw available';
  UPDATE public.crm_internal_members SET area='implementacao' WHERE user_id=v_actor;
  tslot:=public.klasse_central_agenda_publish_v1('formacao',tstart+interval '1 hour');
  ASSERT tslot IS NOT NULL,'published formation';
  INSERT INTO public.klasse_central_sessions(token_hash,phone_norm,kind,expires_at) VALUES(s1,'244900000953','central',now()+interval '30 minutes'),(s2,'244900000954','central',now()+interval '30 minutes');
  result:=public.klasse_central_agenda_available_v1(s1,'demonstracao');
  ASSERT jsonb_array_length(result)=1 AND result->0->>'id'=dslot::text,'only actually available';
  result:=public.klasse_central_agenda_book_v1(s1,'demonstracao',dslot,k1,jsonb_build_object('nome','QA fictício','escola','QA agenda fictícia 952','email','qa-ops-952@example.invalid','alunosFaixa','301_600'));
  ASSERT result->>'confirmed'='true' AND result->>'created'='true','book demo';
  result:=public.klasse_central_agenda_book_v1(s1,'demonstracao',dslot,k1,'{}');
  ASSERT result->>'confirmed'='true' AND result->>'created'='false','replay';
  result:=public.klasse_central_agenda_book_v1(s2,'demonstracao',dslot,encode(sha256('qa-ops-952-other'::bytea),'hex'),'{}');
  ASSERT result->>'confirmed'='false','already booked';
  ASSERT jsonb_array_length(public.klasse_central_agenda_available_v1(s2,'demonstracao'))=0,'booked not offered';
  ASSERT (SELECT count(*)=1 FROM public.klasse_central_demo_requests WHERE idempotency_key=k1 AND crm_lead_id IS NOT NULL),'CRM lead link';
  result:=public.klasse_central_agenda_book_v1(s2,'formacao',tslot,k2,jsonb_build_object('nome','QA fictício B','escola','QA formação fictícia','tipo','primeiros_passos','participantes','2'));
  ASSERT result->>'confirmed'='true' AND result->>'created'='true','book training';
  ASSERT (SELECT count(*)=1 FROM public.klasse_central_training_requests WHERE idempotency_key=k2),'training request link';
  ASSERT NOT public.klasse_central_agenda_withdraw_v1(tslot),'cannot silently cancel booking';
  result:=public.klasse_central_ops_list_v1();
  ASSERT result->>'area'='implementacao' AND jsonb_array_length(result->'tickets')=0 AND EXISTS(SELECT 1 FROM jsonb_array_elements(result->'agenda') a WHERE a->>'id'=tslot::text AND a->>'state'='booked'),'area visibility';
END $qa$;
SELECT 'WA_CRM_AGENDA_FIXTURE_OK' AS evidence;
