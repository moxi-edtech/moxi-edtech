DO $test$
DECLARE school uuid; actor uuid; sid uuid; wrong uuid;
BEGIN
 SELECT escola_id,user_id INTO school,actor FROM public.escola_users WHERE papel='admin_financeiro' AND tenant_type='k12' LIMIT 1;
 SELECT id INTO wrong FROM public.escolas WHERE id<>school LIMIT 1;
 sid:=gen_random_uuid();
 INSERT INTO auth.sessions(id,user_id,created_at,updated_at,not_after) VALUES(sid,actor,now(),now(),now()+interval '10 minutes');
 PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',actor,'role','authenticated','escola_id',school,'session_id',sid)::text,true);
 EXECUTE 'SET LOCAL ROLE authenticated';
 BEGIN PERFORM public.conciliar_transacoes_auto_match(wrong,NULL); RAISE EXCEPTION 'foreign matching accepted'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN UPDATE public.financeiro_transacoes_importadas SET status='conciliado' WHERE false; RAISE EXCEPTION 'direct reconciliation accepted'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN UPDATE public.conciliacao_uploads SET uploaded_by=actor WHERE false; RAISE EXCEPTION 'upload identity mutable'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 EXECUTE 'RESET ROLE';
END $test$;
SELECT 'PASS: provenance ACL, foreign matching denied, direct status and actor mutation denied' AS result;
