-- Run after the incremental candidate on an isolated effective PostgreSQL 17 schema.
-- Synthetic actors and all financial effects are rolled back.
BEGIN;
DO $test$
DECLARE
 admin_id uuid:=gen_random_uuid(); other_id uuid:=gen_random_uuid();
 admin_session uuid:=gen_random_uuid(); other_session uuid:=gen_random_uuid();
 s uuid:=gen_random_uuid(); t date:=(now() AT TIME ZONE 'Africa/Luanda')::date;
 a uuid; result jsonb; repeat_result jsonb;
BEGIN
 INSERT INTO auth.users(id,email,email_confirmed_at,raw_app_meta_data,raw_user_meta_data)
 VALUES(admin_id,admin_id||'@example.invalid',now(),'{}','{}'),
       (other_id,other_id||'@example.invalid',now(),'{}','{}');
 INSERT INTO public.profiles(user_id,nome,role) VALUES(admin_id,'Synthetic billing admin','super_admin'),(other_id,'Synthetic billing student','aluno')
 ON CONFLICT(user_id) DO UPDATE SET role=EXCLUDED.role;
 INSERT INTO auth.sessions(id,user_id,created_at,updated_at)
 VALUES(admin_session,admin_id,now(),now()),(other_session,other_id,now(),now());
 INSERT INTO public.escolas(id,nome,slug,login_sigla,tenant_type,status,plano_atual)
 VALUES(s,'CI legacy activation','ci-activate-'||left(s::text,8),upper(left(replace(s::text,'-',''),8)),'k12','ativa','premium');
 PERFORM set_config('request.jwt.claim.sub',other_id::text,true);
 PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',other_id,'session_id',other_session,'role','authenticated')::text,true);
 BEGIN
  PERFORM public.saas_billing_activate_legacy(s,'premium',70000,t,t,12);
  RAISE EXCEPTION 'STUDENT_ACTIVATION_ALLOWED';
 EXCEPTION WHEN insufficient_privilege THEN
  IF SQLERRM<>'SAAS_BILLING_FORBIDDEN' THEN RAISE; END IF;
 END;
 BEGIN
  PERFORM public.saas_billing_unconfigured_schools();
  RAISE EXCEPTION 'STUDENT_LIST_ALLOWED';
 EXCEPTION WHEN insufficient_privilege THEN
  IF SQLERRM<>'SAAS_BILLING_FORBIDDEN' THEN RAISE; END IF;
 END;
 PERFORM set_config('request.jwt.claim.sub',admin_id::text,true);
 PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',admin_id,'session_id',admin_session,'role','authenticated')::text,true);
 IF klasse_private.crm_admin() IS DISTINCT FROM true THEN RAISE EXCEPTION 'ADMIN_FIXTURE_INVALID'; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.saas_billing_unconfigured_schools() WHERE escola_id=s) THEN RAISE EXCEPTION 'SCHOOL_NOT_VISIBLE'; END IF;
 BEGIN
  PERFORM public.saas_billing_activate_legacy(s,'premium',70000,t,t,0);
  RAISE EXCEPTION 'INVALID_TERM_ACCEPTED';
 EXCEPTION WHEN check_violation THEN
  IF SQLERRM<>'SAAS_BILLING_START_REVIEW_REQUIRED' THEN RAISE; END IF;
 END;
 BEGIN
  PERFORM public.saas_billing_activate_legacy(s,'premium',70000,t-1,t-1,12);
  RAISE EXCEPTION 'BACKDATED_ACCEPTED';
 EXCEPTION WHEN check_violation THEN
  IF SQLERRM<>'SAAS_BILLING_LEGACY_BACKDATED' THEN RAISE; END IF;
 END;
 BEGIN
  PERFORM public.saas_billing_activate_legacy(s,'premium',70000,t,t+367,12);
  RAISE EXCEPTION 'INVALID_CALENDAR_ACCEPTED';
 EXCEPTION WHEN check_violation THEN
  IF SQLERRM<>'SAAS_BILLING_START_REVIEW_REQUIRED' THEN RAISE; END IF;
 END;
 IF EXISTS(SELECT 1 FROM public.assinaturas WHERE escola_id=s) THEN RAISE EXCEPTION 'FAILED_ACTIVATION_LEFT_CONTRACT'; END IF;
 result:=public.saas_billing_activate_legacy(s,'premium',70000,t,t,12);
 a:=(result->>'subscription_id')::uuid;
 IF result->>'ok' IS DISTINCT FROM 'true' OR a IS NULL THEN RAISE EXCEPTION 'ACTIVATION_FAILED'; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.assinaturas WHERE id=a AND status='pendente' AND valor_kz=70000 AND plano='premium') OR
 (SELECT count(*) FROM public.saas_billing_charges WHERE assinatura_id=a)<>12 OR
 EXISTS(SELECT 1 FROM public.pagamentos_saas WHERE escola_id=s) THEN RAISE EXCEPTION 'WRONG_FINANCIAL_EFFECTS'; END IF;
 repeat_result:=public.saas_billing_activate_legacy(s,'premium',70000,t,t,12);
 IF repeat_result->>'subscription_id' IS DISTINCT FROM a::text OR repeat_result->>'already_started' IS DISTINCT FROM 'true'
 OR (SELECT count(*) FROM public.assinaturas WHERE escola_id=s)<>1
 OR (SELECT count(*) FROM public.saas_billing_charges WHERE assinatura_id=a)<>12 THEN RAISE EXCEPTION 'RETRY_DUPLICATED'; END IF;
 BEGIN
  PERFORM public.saas_billing_activate_legacy(s,'premium',71000,t,t,12);
  RAISE EXCEPTION 'CONFLICT_ACCEPTED';
 EXCEPTION WHEN check_violation THEN
  IF SQLERRM<>'SAAS_BILLING_START_CONFLICT' THEN RAISE; END IF;
 END;
 IF EXISTS(SELECT 1 FROM public.saas_billing_unconfigured_schools() WHERE escola_id=s) THEN RAISE EXCEPTION 'ACTIVATED_STILL_VISIBLE'; END IF;
 IF has_function_privilege('anon','public.saas_billing_activate_legacy(uuid,public.app_plan_tier,integer,date,date,integer)','EXECUTE')
 OR has_function_privilege('anon','public.saas_billing_unconfigured_schools()','EXECUTE') THEN RAISE EXCEPTION 'ANON_EXECUTE_ALLOWED'; END IF;
END $test$;
ROLLBACK;
