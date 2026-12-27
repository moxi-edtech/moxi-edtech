-- Run after candidate on a disposable database, or in the same rollback transaction.
DO $qa$
DECLARE
  s1 text:=encode(sha256('qa-self-service-951a'::bytea),'hex');
  s2 text:=encode(sha256('qa-self-service-951b'::bytea),'hex');
  sb text:=encode(sha256('qa-self-service-951c'::bytea),'hex');
  se text:=encode(sha256('qa-self-service-951d'::bytea),'hex');
  ref text; request_id uuid; result jsonb;
BEGIN
  IF NOT has_function_privilege('service_role','public.klasse_central_ticket_status_v1(text,text)','EXECUTE')
     OR has_function_privilege('anon','public.klasse_central_ticket_status_v1(text,text)','EXECUTE')
     OR has_function_privilege('authenticated','public.klasse_central_onboarding_status_v1(text,text)','EXECUTE')
     OR has_function_privilege('service_role','public.klasse_central_owned_ticket_v1(text,text,text)','EXECUTE') THEN
     RAISE EXCEPTION 'bad privilege';
  END IF;
  INSERT INTO public.klasse_central_sessions(token_hash,phone_norm,kind,expires_at) VALUES
    (s1,'244900000951','central',now()+interval '30 minutes'),
    (s2,'244900000952','central',now()+interval '30 minutes'),
    (sb,'244900000951','cobranca',now()+interval '30 minutes'),
    (se,'244900000951','central',now()-interval '1 minute');
  INSERT INTO public.klasse_central_tickets(numero,idempotency_key,phone_norm,escola_nome,nome_contacto,categoria,descricao,first_response_due_at,resolution_due_at)
    OVERRIDING SYSTEM VALUE VALUES(987951,encode(sha256('qa-self-service-951-ticket'::bytea),'hex'),'244900000951','QA fictícia','QA fictício','outro','QA fictício sem dados reais',now(),now())
    RETURNING referencia INTO ref;
  ASSERT public.klasse_central_ticket_status_v1(s1,ref)=jsonb_build_object('status','aberto','rated',false),'right ticket';
  ASSERT public.klasse_central_ticket_status_v1(s2,ref)='null'::jsonb,'other phone';
  ASSERT public.klasse_central_ticket_status_v1(sb,ref)='null'::jsonb,'wrong session kind';
  ASSERT public.klasse_central_ticket_status_v1(se,ref)='null'::jsonb,'expired';
  ASSERT NOT public.klasse_central_ticket_rate_v1(s1,ref,5),'unresolved rating';
  UPDATE public.klasse_central_tickets SET status='resolvido',resolved_at=now() WHERE referencia=ref;
  ASSERT public.klasse_central_ticket_rate_v1(s1,ref,5),'first rating';
  ASSERT public.klasse_central_ticket_rate_v1(s1,ref,5),'idempotent';
  ASSERT NOT public.klasse_central_ticket_rate_v1(s1,ref,1),'immutable';
  ASSERT NOT public.klasse_central_ticket_rate_v1(s2,ref,5),'foreign rating';
  ASSERT public.klasse_central_ticket_status_v1(s1,ref)=jsonb_build_object('status','resolvido','rated',true),'rated state';
  INSERT INTO public.onboarding_requests(escola_nome,escola_tel,tracking_token,status)
   VALUES('QA fictícia WhatsApp 951','244900000951','Q7YZ-TEST-951A','pendente') RETURNING id INTO request_id;
  IF NOT EXISTS (SELECT 1 FROM public.onboarding_steps WHERE onboarding_id=request_id) THEN
    INSERT INTO public.onboarding_steps(onboarding_id,step_code,title,status,owner_type)
      VALUES(request_id,'diagnostico','QA inicial','concluido','escola'),(request_id,'planilhas','QA documentos','pendente','escola');
  END IF;
  result:=public.klasse_central_onboarding_status_v1(s1,'Q7YZ-TEST-951A');
  ASSERT result->>'status'='pendente' AND jsonb_typeof(result->'steps')='array' AND jsonb_array_length(result->'steps')>0,'onboarding visible';
  ASSERT NOT (result ? 'tracking_token' OR result ? 'escola_id' OR result ? 'escola_nome'),'no secrets or PII';
  ASSERT public.klasse_central_onboarding_status_v1(s2,'Q7YZ-TEST-951A')='null'::jsonb,'wrong phone';
  ASSERT public.klasse_central_onboarding_status_v1(s1,'Q7YZ-TEST-951B')='null'::jsonb,'wrong code';
  ASSERT public.klasse_central_onboarding_status_v1(sb,'Q7YZ-TEST-951A')='null'::jsonb,'wrong kind';
END $qa$;
SELECT 'WA_SELF_SERVICE_FIXTURE_OK' AS evidence;
