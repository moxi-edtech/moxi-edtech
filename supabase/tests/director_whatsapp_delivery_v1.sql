-- Run only in a single transaction with the #942 and #944 candidates then ROLLBACK.
DO $qa$
DECLARE school uuid; dp uuid; dg uuid; teacher_user uuid; teacher uuid; period uuid; tri integer; today date:=(now() AT TIME ZONE 'Africa/Luanda')::date;
 month_start date:=date_trunc('month',now() AT TIME ZONE 'Africa/Luanda')::date; phone_dp text:='244900000954'; phone_dg text:='244900000955';
 ref text; candidates jsonb; prior uuid; ev uuid; ctx jsonb; pref jsonb;
BEGIN
 ASSERT NOT has_function_privilege('anon','public.director_whatsapp_preference_v1(uuid,text,boolean)','EXECUTE');
 ASSERT NOT has_function_privilege('authenticated','public.director_whatsapp_context_v1(uuid)','EXECUTE');
 ASSERT NOT has_function_privilege('authenticated','public.director_whatsapp_reserve_v1(uuid,jsonb)','EXECUTE');
 ASSERT NOT has_function_privilege('authenticated','public.director_whatsapp_claim_v1(uuid,uuid,uuid,text,text,integer)','EXECUTE');
 ASSERT has_function_privilege('service_role','public.director_whatsapp_claim_v1(uuid,uuid,uuid,text,text,integer)','EXECUTE');
 WITH qa AS(SELECT p.escola_id,p.user_id,p.role::text AS role FROM public.profiles p
 JOIN auth.users u ON u.id=p.user_id JOIN public.escola_users eu ON eu.escola_id=p.escola_id AND eu.user_id=p.user_id AND eu.papel::text=p.role::text
 JOIN public.escolas e ON e.id=p.escola_id AND e.tenant_type='k12' AND e.status='ativa'
 WHERE p.deleted_at IS NULL AND u.email_confirmed_at IS NOT NULL AND (u.email ILIKE '%@example.invalid' OR u.email ILIKE 'qa-%' OR u.email ILIKE 'qa+%'))
 SELECT dpq.escola_id,dpq.user_id,dgq.user_id,tq.user_id,pr.id,pl.id,pl.numero
 INTO school,dp,dg,teacher_user,teacher,period,tri
 FROM qa dpq JOIN qa dgq ON dgq.escola_id=dpq.escola_id AND dgq.role IN ('diretor','admin_financeiro')
 JOIN qa tq ON tq.escola_id=dpq.escola_id AND tq.role='professor' JOIN public.professores pr ON pr.profile_id=tq.user_id AND pr.escola_id=tq.escola_id
 JOIN public.periodos_letivos pl ON pl.escola_id=dpq.escola_id AND pl.tipo::text='TRIMESTRE' AND pl.numero BETWEEN 1 AND 3
 WHERE dpq.role='diretor_pedagogico' LIMIT 1;
 ASSERT dp IS NOT NULL AND dg IS NOT NULL AND teacher IS NOT NULL,'missing QA-only actors';
 ASSERT NOT EXISTS(SELECT 1 FROM public.klasse_verified_phones WHERE account_id IN (dp,dg) OR phone_norm IN (phone_dp,phone_dg)),'fixture collision';
 ASSERT NOT EXISTS(SELECT 1 FROM public.profiles WHERE public.klasse_whatsapp_reset_norm(telefone) IN (phone_dp,phone_dg)),'phone collision';
 UPDATE public.profiles SET telefone=phone_dp WHERE user_id=dp; UPDATE public.profiles SET telefone=phone_dg WHERE user_id=dg;
 INSERT INTO public.klasse_verified_phones(account_id,phone_norm,verified_at,method) VALUES(dp,phone_dp,now(),'admin_confirmed'),(dg,phone_dg,now(),'admin_confirmed');
 INSERT INTO public.grade_deadline_digest_gates(escola_id,enabled) VALUES(school,true) ON CONFLICT(escola_id) DO UPDATE SET enabled=true;
 INSERT INTO public.klasse_academic_whatsapp_gates(escola_id,enabled,starts_on,ends_on,monthly_limit,utility_verified_at) VALUES(school,true,today,today+1,1,now());
 INSERT INTO public.klasse_director_whatsapp_gates(escola_id,kind,enabled,utility_verified_at) VALUES(school,'academic',true,now()),(school,'collections',true,now());
 ref:=period::text||':'||to_char((now()+interval '1 day') AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')||':1';
 candidates:=jsonb_build_array(jsonb_build_object('escola_id',school,'user_id',dp,'kind','academic','ref',ref,'pending',3,'day',today));
 PERFORM set_config('role','service_role',true);
 ASSERT public.director_whatsapp_reserve_v1(school,candidates)=0,'no implicit consent';
 ASSERT public.director_finance_whatsapp_snapshot_v1(school) IS NULL,'unpopulated models fail closed';
 PERFORM set_config('role','authenticated',true);
 PERFORM set_config('request.jwt.claim.sub',dp::text,true);
 PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',dp,'role','authenticated')::text,true);
 pref:=public.director_whatsapp_preference_v1(school,'collections',true);
 ASSERT pref->>'enabled'='false' AND pref->>'available'='false','pedagogical no financial permission';
 pref:=public.director_whatsapp_preference_v1(school,'academic',true);
 ASSERT pref->>'enabled'='true' AND pref->>'verified'='true','DP academic opted in';
 PERFORM set_config('request.jwt.claim.sub',dg::text,true);
 PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',dg,'role','authenticated')::text,true);
 pref:=public.director_whatsapp_preference_v1(school,'collections',true);ASSERT pref->>'enabled'='true','DG finance opted in';
 pref:=public.director_whatsapp_preference_v1(school,'academic',NULL);ASSERT pref->>'enabled'='false','purposes independent';
 PERFORM set_config('role','service_role',true);
 ctx:=public.director_whatsapp_context_v1(school);
 ASSERT (ctx->>'budget_remaining')::int=1;
 ASSERT EXISTS(SELECT 1 FROM jsonb_array_elements(ctx->'recipients') c WHERE c->>'user_id'=dp::text AND c->>'academic_opt_in'='true' AND c->>'collections_opt_in'='false');
 ASSERT EXISTS(SELECT 1 FROM jsonb_array_elements(ctx->'recipients') c WHERE c->>'user_id'=dg::text AND c->>'academic_opt_in'='false' AND c->>'collections_opt_in'='true');
 INSERT INTO public.outbox_events(escola_id,event_type,idempotency_key,dedupe_key,payload) VALUES(school,'grade_deadline_whatsapp','qa-director-prior','qa-director-prior','{}') RETURNING id INTO prior;
 RESET ROLE;
 INSERT INTO public.klasse_academic_whatsapp_dispatch(event_id,escola_id,user_id,professor_id,periodo_id,trimestre,prazo,send_day,billing_month) VALUES(prior,school,teacher_user,teacher,period,tri,now()+interval '1 day',today-1,month_start);
 PERFORM set_config('role','service_role',true);
 ASSERT public.director_whatsapp_reserve_v1(school,candidates)=0,'teacher consumes shared budget';
 RESET ROLE;
 UPDATE public.klasse_academic_whatsapp_gates SET monthly_limit=2 WHERE escola_id=school;
 PERFORM set_config('role','service_role',true);
 ASSERT public.director_whatsapp_reserve_v1(school,candidates)=1,'director reserves once';
 ASSERT public.director_whatsapp_reserve_v1(school,candidates)=0,'shared cap/dedupe';
 SELECT event_id INTO ev FROM public.klasse_academic_whatsapp_dispatch WHERE escola_id=school AND user_id=dp AND notice_kind='academic';
 UPDATE public.outbox_events SET status='processing',locked_by='outbox_worker' WHERE id=ev;
 ctx:=public.director_whatsapp_claim_v1(ev,school,dp,'academic',ref,2);ASSERT ctx->>'to'=phone_dp,'freeze authorised current phone';
 ctx:=public.director_whatsapp_claim_v1(ev,school,dp,'academic',ref,2);ASSERT ctx->>'review'='true','no retry after freeze';
 ASSERT public.academic_whatsapp_finish_v1(ev,'accepted','wamid.qa-director');
 ASSERT public.academic_whatsapp_status_v1('wamid.qa-director','read');
 ASSERT public.academic_whatsapp_revoke_phone_v1(phone_dp);
 ASSERT public.academic_whatsapp_revoke_phone_v1(phone_dg);
 RESET ROLE;
 ASSERT (SELECT pending_count=2 AND read_at IS NOT NULL AND delivered_at IS NOT NULL FROM public.klasse_academic_whatsapp_dispatch WHERE event_id=ev),'shared receipt and final count';
 ASSERT NOT EXISTS(SELECT 1 FROM public.klasse_director_whatsapp_consents WHERE escola_id=school AND user_id IN(dp,dg) AND revoked_at IS NULL),'STOP revokes purposes';
END $qa$;
SELECT 'DIRECTOR_WHATSAPP_DELIVERY_QA_OK' evidence;
