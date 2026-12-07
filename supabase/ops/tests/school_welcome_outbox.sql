BEGIN;
DO $test$
DECLARE s uuid:=gen_random_uuid(); op uuid:=gen_random_uuid(); u uuid:=gen_random_uuid(); e uuid; e2 uuid; p jsonb;
BEGIN
 INSERT INTO public.escolas(id,nome,slug,login_sigla,tenant_type) VALUES(s,'CI welcome school','ci-welcome-'||left(s::text,8),upper(left(replace(s::text,'-',''),8)),'k12');
 INSERT INTO public.idempotency_keys(escola_id,key,scope,result) VALUES(s,op::text,'school_provisioning_v1',jsonb_build_object('status','complete','user_id',u,'input',jsonb_build_object('email','welcome@example.test','papel','admin')));
 e:=klasse_private.school_welcome_enqueue(op); e2:=klasse_private.school_welcome_enqueue(op);
 IF e IS DISTINCT FROM e2 OR (SELECT count(*) FROM public.outbox_events WHERE escola_id=s AND event_type='school_welcome_email')<>1 THEN RAISE EXCEPTION 'WELCOME_DUPLICATE'; END IF;
 SELECT payload INTO p FROM public.outbox_events WHERE id=e;
 IF p ? 'password' OR p ? 'senha' OR p ? 'token' OR p->>'recipient'<>'welcome@example.test' THEN RAISE EXCEPTION 'WELCOME_PAYLOAD_INVALID'; END IF;
 BEGIN PERFORM public.enqueue_outbox_event(s,'school_welcome_email','{}',op,'school-welcome:'||op::text); RAISE EXCEPTION 'RESERVED_NOT_GUARDED';
 EXCEPTION WHEN insufficient_privilege THEN IF SQLERRM<>'WELCOME_RESERVED_TOPIC' THEN RAISE; END IF; END;
 BEGIN PERFORM public.mark_outbox_event_processed(e); RAISE EXCEPTION 'MARK_NOT_GUARDED';
 EXCEPTION WHEN insufficient_privilege THEN IF SQLERRM<>'WELCOME_RESERVED_TOPIC' THEN RAISE; END IF; END;
 BEGIN PERFORM public.retry_outbox_event(e); RAISE EXCEPTION 'RETRY_NOT_GUARDED';
 EXCEPTION WHEN insufficient_privilege THEN IF SQLERRM<>'WELCOME_RESERVED_TOPIC' THEN RAISE; END IF; END;
 IF has_function_privilege('authenticated','public.school_welcome_claim(integer)','EXECUTE') OR has_function_privilege('authenticated','public.school_welcome_finish(uuid,text,boolean,text)','EXECUTE') OR has_function_privilege('authenticated','klasse_private.school_welcome_enqueue(uuid)','EXECUTE') THEN RAISE EXCEPTION 'WELCOME_PRIVILEGE_LEAK'; END IF;
 IF NOT klasse_private.school_welcome_retryable('failed','WELCOME_DELIVERY_UNCONFIRMED',jsonb_build_object('first_attempt_at',now()-interval '22 hours')) OR klasse_private.school_welcome_retryable('dead','WELCOME_DELIVERY_UNCONFIRMED',jsonb_build_object('first_attempt_at',now()-interval '24 hours')) OR klasse_private.school_welcome_retryable('sent','WELCOME_DELIVERY_UNCONFIRMED',jsonb_build_object('first_attempt_at',now())) THEN RAISE EXCEPTION 'WELCOME_RETRY_WINDOW'; END IF;
 IF public.school_welcome_finish(e,'wrong',true,'fake-provider') THEN RAISE EXCEPTION 'WELCOME_LEASE_BYPASS'; END IF;
 BEGIN PERFORM public.school_welcome_status(s); RAISE EXCEPTION 'STATUS_NOT_GUARDED';
 EXCEPTION WHEN insufficient_privilege THEN IF SQLERRM<>'WELCOME_FORBIDDEN' THEN RAISE; END IF; END;
END $test$;
ROLLBACK;
