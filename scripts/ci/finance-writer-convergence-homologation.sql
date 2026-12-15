DO $test$
DECLARE school uuid; actor uuid; sid uuid; other uuid;
BEGIN
 SELECT escola_id,user_id INTO school,actor FROM public.escola_users WHERE papel='professor' AND tenant_type='k12' LIMIT 1;
 IF school IS NULL THEN RAISE EXCEPTION 'missing negative fixture'; END IF;
 sid:=gen_random_uuid();
 INSERT INTO auth.sessions(id,user_id,created_at,updated_at,not_after) VALUES(sid,actor,now(),now(),now()+interval '10 minutes');
 PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',actor,'role','authenticated','escola_id',school,'session_id',sid)::text,true);
 EXECUTE 'SET LOCAL ROLE authenticated';
 BEGIN PERFORM public.confirmar_conciliacao_transacao(school,gen_random_uuid(),gen_random_uuid(),NULL,actor); RAISE EXCEPTION 'unauthorized reconciliation'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN PERFORM public.financeiro_settle_pagamento(school,gen_random_uuid(),'{}'); RAISE EXCEPTION 'unauthorized settlement'; EXCEPTION WHEN raise_exception OR insufficient_privilege THEN IF SQLERRM NOT LIKE 'AUTH:%' THEN RAISE; END IF; END;
 EXECUTE 'RESET ROLE';
 SELECT escola_id,user_id INTO school,actor FROM public.escola_users WHERE papel='admin_financeiro' AND tenant_type='k12' LIMIT 1;
 SELECT id INTO other FROM public.escolas WHERE id<>school LIMIT 1;
 IF other IS NULL THEN RAISE EXCEPTION 'missing second school'; END IF;
 sid:=gen_random_uuid();
 INSERT INTO auth.sessions(id,user_id,created_at,updated_at,not_after) VALUES(sid,actor,now(),now(),now()+interval '10 minutes');
 PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',actor,'role','authenticated','escola_id',school,'session_id',sid)::text,true);
 EXECUTE 'SET LOCAL ROLE authenticated';
 BEGIN PERFORM public.confirmar_conciliacao_transacao(other,gen_random_uuid(),gen_random_uuid(),NULL,actor); RAISE EXCEPTION 'cross tenant reconciliation'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN PERFORM public.confirmar_conciliacao_transacao(school,gen_random_uuid(),gen_random_uuid(),NULL,gen_random_uuid()); RAISE EXCEPTION 'spoofed actor'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 EXECUTE 'RESET ROLE';
END $test$;
SELECT 'PASS: candidate installed transactionally; teacher denial, foreign tenant, spoofed actor and ACL checks' AS result;

DO $gateway_test$
BEGIN
 EXECUTE 'SET LOCAL ROLE authenticated';
 BEGIN PERFORM public.finance_confirm_payment(gen_random_uuid()); RAISE EXCEPTION 'human confirmed gateway'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN UPDATE public.payment_provider_events SET status='processed' WHERE false; RAISE EXCEPTION 'human event mutation'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 EXECUTE 'RESET ROLE';
 PERFORM set_config('request.jwt.claims','{"role":"service_role"}',true);
 EXECUTE 'SET LOCAL ROLE service_role';
 BEGIN PERFORM public.finance_confirm_payment(gen_random_uuid()); RAISE EXCEPTION 'missing intent accepted'; EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'GATEWAY_INTENT_NOT_FOUND' THEN RAISE; END IF; END;
 EXECUTE 'RESET ROLE';
END $gateway_test$;
SELECT 'PASS: service-only gateway, event mutation denied, missing intent denied' AS result;
