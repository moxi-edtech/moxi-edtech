BEGIN;
UPDATE auth.users SET email=CASE WHEN id=public.test_id(1) THEN 'actor@example.invalid' ELSE 'old@example.invalid' END;
UPDATE public.profiles SET email=CASE WHEN user_id=public.test_id(1) THEN 'actor@example.invalid' ELSE 'old@example.invalid' END,role='professor';
UPDATE public.profiles SET email_auth=email,email_real='contact@example.invalid',telefone='923000123' WHERE user_id=public.test_id(2);
UPDATE public.profiles SET telefone='+244 923 000 123' WHERE user_id=public.test_id(1);
INSERT INTO klasse_identity.domain_transition VALUES(public.test_id(100),'identity_admin','read_only');
SELECT public.test_assert(NOT klasse_identity.email_mirror_enabled(public.test_id(2)),'read-only does not enable email writes');
INSERT INTO klasse_identity.domain_transition VALUES(public.test_id(100),'identity_credentials','controlled');
UPDATE public.profiles SET role='super_admin' WHERE user_id=public.test_id(1);
SELECT public.test_assert(klasse_identity.phone_key('00244 923 000 123')=klasse_identity.phone_key('923000123'),'Angolan normalized aliases');
SET LOCAL ROLE service_role;
SELECT public.test_assert(public.klasse_identity_resolve_numeric_login('923000123')->>'state'='ambiguous','shared phone denied');
RESET ROLE;
UPDATE public.profiles SET telefone=NULL,numero_processo_login='923000123' WHERE user_id=public.test_id(1);
SET LOCAL ROLE service_role;
SELECT public.test_assert(public.klasse_identity_resolve_numeric_login('923000123')->>'state'='ambiguous','process and phone collision denied');
RESET ROLE;
UPDATE public.profiles SET numero_processo_login=NULL WHERE user_id=public.test_id(1);
SET LOCAL ROLE service_role;
SELECT public.test_assert(public.klasse_identity_resolve_numeric_login('+244923000123')->>'email'='old@example.invalid','unambiguous phone resolves live Auth');
RESET ROLE;
DO $$ BEGIN
 BEGIN UPDATE auth.users SET email='unreserved@example.invalid' WHERE id=public.test_id(2);
 RAISE EXCEPTION 'unreserved email write'; EXCEPTION WHEN check_violation THEN NULL; END;
END $$;
SET LOCAL ROLE service_role;
SELECT public.test_assert(public.klasse_identity_reserve_email_change(public.test_id(2),public.test_id(1),'old@example.invalid','new@example.invalid',public.test_id(9100)),'reserve exact change');
DO $$ BEGIN
 BEGIN PERFORM public.klasse_identity_reserve_email_change(public.test_id(2),public.test_id(1),'old@example.invalid','other@example.invalid',public.test_id(9101));
 RAISE EXCEPTION 'second writer accepted'; EXCEPTION WHEN serialization_failure THEN NULL; END;
END $$;
RESET ROLE;
UPDATE auth.users SET email='new@example.invalid' WHERE id=public.test_id(2);
SELECT public.test_assert(NOT EXISTS(SELECT 1 FROM klasse_identity.email_change_leases WHERE user_id=public.test_id(2)),'lease consumed');
SELECT public.test_assert(EXISTS(SELECT 1 FROM public.audit_logs WHERE action='IDENTITY_EMAIL_CHANGED' AND actor_id=public.test_id(1) AND entity_id=public.test_id(2)::text),'atomic email audit');
SET LOCAL ROLE service_role;
DO $$ BEGIN
 BEGIN PERFORM public.klasse_identity_reserve_email_change(public.test_id(2),public.test_id(1),'old@example.invalid','stale@example.invalid',public.test_id(9102));
 RAISE EXCEPTION 'stale writer accepted'; EXCEPTION WHEN serialization_failure THEN NULL; END;
END $$;
RESET ROLE;
SELECT public.test_assert((SELECT email='new@example.invalid' AND email_auth=email AND email_real='contact@example.invalid' FROM public.profiles WHERE user_id=public.test_id(2)),'atomic mirror preserves distinct contact');
DO $$ BEGIN
 BEGIN UPDATE public.profiles SET email='forged@example.invalid' WHERE user_id=public.test_id(2);
 RAISE EXCEPTION 'direct profile mismatch accepted'; EXCEPTION WHEN check_violation THEN NULL; END;
END $$;

-- Inject a synthetic mirror failure via a check constraint, not a production change.
ALTER TABLE public.profiles ADD CONSTRAINT fixture_email_failure CHECK(email<>'fail@example.invalid');
SET LOCAL ROLE service_role;
SELECT public.test_assert(public.klasse_identity_reserve_email_change(public.test_id(2),public.test_id(1),'new@example.invalid','fail@example.invalid',public.test_id(9103)),'reserve before injected failure');
RESET ROLE;
DO $$ BEGIN
 BEGIN UPDATE auth.users SET email='fail@example.invalid' WHERE id=public.test_id(2);
 RAISE EXCEPTION 'mirror failure committed'; EXCEPTION WHEN check_violation THEN NULL; END;
END $$;
SELECT public.test_assert((SELECT email='new@example.invalid' FROM auth.users WHERE id=public.test_id(2)),'failed mirror rolls back Auth');
SELECT public.test_assert(EXISTS(SELECT 1 FROM klasse_identity.email_change_leases WHERE user_id=public.test_id(2)),'failure preserves reservation until expiry');
UPDATE klasse_identity.email_change_leases SET expires_at=clock_timestamp()-interval '1 second' WHERE user_id=public.test_id(2);
DO $$ BEGIN
 BEGIN UPDATE auth.users SET email='fail@example.invalid' WHERE id=public.test_id(2);
 RAISE EXCEPTION 'expired lease accepted'; EXCEPTION WHEN check_violation THEN NULL; END;
END $$;
SELECT set_config('test.uid',public.test_id(1)::text,false),set_config('test.sid',public.test_id(10)::text,false);
-- test session may have been revoked in earlier fixtures; insert independent session.
INSERT INTO auth.sessions(id,user_id) VALUES(public.test_id(9104),public.test_id(1));
SELECT set_config('test.sid',public.test_id(9104)::text,false),set_config('test.rotation','false',false);
SET LOCAL ROLE authenticated;
SELECT public.test_assert(public.klasse_identity_admin_update_profile(public.test_id(2),'Contact','923000123','Funcionário de teste','923000123')->>'nome'='Contact','authenticated profile write with phone index');
RESET ROLE;
SELECT public.test_assert(NOT has_function_privilege('authenticated','public.klasse_identity_resolve_numeric_login(text)','EXECUTE'),'numeric resolver private');
SELECT public.test_assert(NOT has_function_privilege('anon','public.klasse_identity_resolve_numeric_login(text)','EXECUTE'),'anon resolver denied');
GRANT INSERT ON public.audit_logs TO authenticated;
CREATE POLICY fixture_audit_insert ON public.audit_logs FOR INSERT TO authenticated WITH CHECK(true);
SET LOCAL ROLE authenticated;
DO $$ BEGIN
 BEGIN INSERT INTO public.audit_logs(action) VALUES('IDENTITY_RECOVERY_ACCEPTED');
 RAISE EXCEPTION 'forged recovery outcome'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
RESET ROLE;
ROLLBACK;
SELECT 'PASS credential candidate: normalized ambiguity, transactional email mirror, audit namespace fence';
