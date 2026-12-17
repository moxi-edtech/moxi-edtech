-- Run only in hosted synthetic homologation, after candidate in same BEGIN transaction.
DO $test$
DECLARE a uuid; b uuid; m record; sess uuid; allowed boolean; j jsonb; n int:=0;
BEGIN
 SELECT id INTO STRICT a FROM public.escolas WHERE nome='KLASSE Homologação Alfa';
 SELECT id INTO STRICT b FROM public.escolas WHERE nome='KLASSE Homologação Beta';
 FOR m IN SELECT user_id,papel,escola_id FROM public.escola_users WHERE escola_id IN (a,b) AND papel IN ('admin_escola','admin_financeiro','secretaria','professor','aluno') ORDER BY escola_id,papel LOOP
   sess:=gen_random_uuid();
   INSERT INTO auth.sessions(id,user_id,created_at,updated_at,not_after) VALUES(sess,m.user_id,now(),now(),now()+interval '10 minutes');
   PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',m.user_id,'role','authenticated','session_id',sess,'escola_id',m.escola_id)::text,true);
   PERFORM set_config('request.jwt.claim.sub',m.user_id::text,true);
   EXECUTE 'SET LOCAL ROLE authenticated';
   allowed:=m.papel IN ('admin_escola','admin_financeiro','secretaria');
   BEGIN
     j:=public.get_school_tuition_readiness(m.escola_id,2026);
     IF NOT allowed OR j->>'ok' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'unexpected allow %',m.papel; END IF;
   EXCEPTION WHEN insufficient_privilege THEN IF allowed THEN RAISE EXCEPTION 'unexpected deny %',m.papel; END IF; END;
   BEGIN PERFORM public.get_classes_sem_preco(CASE WHEN m.escola_id=a THEN b ELSE a END,2026); RAISE EXCEPTION 'cross tenant accepted %',m.papel; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
   EXECUTE 'RESET ROLE';
   PERFORM set_config('request.jwt.claim.sub','',true); PERFORM set_config('request.jwt.claims','{}',true);
   n:=n+1;
 END LOOP;
 IF n<>6 THEN RAISE EXCEPTION 'fixture role count %',n; END IF;
END $test$;
ROLLBACK; SELECT 'canonical_tuition_six_actors_acl_passed' result;