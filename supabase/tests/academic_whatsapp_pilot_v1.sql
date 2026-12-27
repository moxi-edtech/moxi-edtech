-- Execute with candidate SQL inside BEGIN/ROLLBACK only on homologação.
DO $qa$
DECLARE school uuid; actor uuid; teacher uuid; period uuid; tri integer; phone text:='244900000953';
 today date:=(now() AT TIME ZONE 'Africa/Luanda')::date; month_start date:=date_trunc('month',now() AT TIME ZONE 'Africa/Luanda')::date;
 deadline timestamptz:=(now()+interval '1 day'); candidate jsonb; pref jsonb; ev uuid; prior uuid; ctx jsonb;
BEGIN
 ASSERT NOT has_function_privilege('anon','public.academic_whatsapp_preference_v1(uuid,boolean)','EXECUTE');
 ASSERT NOT has_function_privilege('authenticated','public.academic_whatsapp_reserve_v1(uuid,jsonb)','EXECUTE');
 ASSERT NOT has_function_privilege('authenticated','public.academic_whatsapp_claim_v1(uuid)','EXECUTE');
 ASSERT has_function_privilege('service_role','public.academic_whatsapp_claim_v1(uuid)','EXECUTE');
 SELECT e.id,p.user_id,pr.id,pl.id,pl.numero INTO school,actor,teacher,period,tri
 FROM public.escolas e JOIN public.profiles p ON p.escola_id=e.id JOIN auth.users u ON u.id=p.user_id
 JOIN public.professores pr ON pr.profile_id=p.user_id AND pr.escola_id=e.id JOIN public.escola_users eu ON eu.escola_id=e.id AND eu.user_id=p.user_id
 JOIN public.periodos_letivos pl ON pl.escola_id=e.id AND pl.tipo::text='TRIMESTRE' AND pl.numero BETWEEN 1 AND 3
 WHERE e.status='ativa' AND e.tenant_type='k12' AND p.role::text='professor' AND p.deleted_at IS NULL AND eu.papel::text='professor'
 AND u.email_confirmed_at IS NOT NULL AND (u.email ILIKE '%@example.invalid' OR u.email ILIKE 'qa-%' OR u.email ILIKE 'qa+%') LIMIT 1;
 ASSERT actor IS NOT NULL,'no synthetic teacher fixture';
 ASSERT NOT EXISTS(SELECT 1 FROM public.klasse_verified_phones WHERE phone_norm=phone OR account_id=actor),'fixture phone collision';
 ASSERT NOT EXISTS(SELECT 1 FROM public.profiles WHERE user_id<>actor AND public.klasse_whatsapp_reset_norm(telefone)=phone),'phone collision';
 UPDATE public.profiles SET telefone=phone WHERE user_id=actor;
 INSERT INTO public.klasse_verified_phones(account_id,phone_norm,verified_at,method) VALUES(actor,phone,now(),'admin_confirmed');
 INSERT INTO public.grade_deadline_digest_gates(escola_id,enabled) VALUES(school,true) ON CONFLICT(escola_id) DO UPDATE SET enabled=true;
 INSERT INTO public.klasse_academic_whatsapp_gates(escola_id,enabled,starts_on,ends_on,monthly_limit,utility_verified_at)
 VALUES(school,true,today,today+1,1,now());
 candidate:=jsonb_build_array(jsonb_build_object('user_id',actor,'professor_id',teacher,'periodo_id',period,'trimestre',tri,'deadline',deadline,'day',today,'turmas',2));
 -- API service-role contract checks role explicitly; synthetic auth claims only in rollback fixture.
 PERFORM set_config('role','service_role',true);
 ASSERT public.academic_whatsapp_reserve_v1(school,candidate)=0,'no implicit consent';
 PERFORM set_config('role','authenticated',true);
 PERFORM set_config('request.jwt.claim.sub',actor::text,true);
 PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',actor,'role','authenticated')::text,true);
 pref:=public.academic_whatsapp_preference_v1(school,true);
 ASSERT pref->>'enabled'='true' AND pref->>'verified'='true','explicit opt-in';
 PERFORM set_config('role','service_role',true);
 -- Exhaust quota using exactly one older synthetic reservation, no send.
 INSERT INTO public.outbox_events(escola_id,event_type,idempotency_key,dedupe_key,payload)
 VALUES(school,'grade_deadline_whatsapp','qa-academic-prior','qa-academic-prior','{}') RETURNING id INTO prior;
 RESET ROLE;
 INSERT INTO public.klasse_academic_whatsapp_dispatch(event_id,escola_id,user_id,professor_id,periodo_id,trimestre,prazo,send_day,billing_month)
 VALUES(prior,school,actor,teacher,period,tri,deadline,today-1,month_start);
 PERFORM set_config('role','service_role',true);
 ASSERT public.academic_whatsapp_reserve_v1(school,candidate)=0,'cap before reservation';
 RESET ROLE;
 UPDATE public.klasse_academic_whatsapp_gates SET monthly_limit=2 WHERE escola_id=school;
 PERFORM set_config('role','service_role',true);
 ASSERT public.academic_whatsapp_reserve_v1(school,candidate)=1,'reserve once';
 ASSERT public.academic_whatsapp_reserve_v1(school,candidate)=0,'dedupe';
 SELECT event_id INTO ev FROM public.klasse_academic_whatsapp_dispatch WHERE escola_id=school AND send_day=today;
 UPDATE public.outbox_events SET status='processing',locked_by='outbox_worker' WHERE id=ev;
 ctx:=public.academic_whatsapp_claim_v1(ev);ASSERT ctx->>'to'=phone,'bound phone';
 ctx:=public.academic_whatsapp_claim_v1(ev);ASSERT ctx->>'review'='true','cannot send again';
 ASSERT public.academic_whatsapp_finish_v1(ev,'accepted','wamid.qa-academic');
 ASSERT public.academic_whatsapp_status_v1('wamid.qa-academic','read');
 ASSERT public.academic_whatsapp_revoke_phone_v1(phone);
 RESET ROLE;
 ASSERT (SELECT read_at IS NOT NULL AND delivered_at IS NOT NULL FROM public.klasse_academic_whatsapp_dispatch WHERE event_id=ev),'actual status receipt';
 ASSERT (SELECT revoked_at IS NOT NULL FROM public.klasse_academic_whatsapp_consents WHERE escola_id=school AND user_id=actor),'opt-out';
END $qa$;
SELECT 'ACADEMIC_WHATSAPP_PILOT_QA_OK' evidence;
