BEGIN;
INSERT INTO public.profiles(user_id,role,escola_id,email_auth) VALUES
 ('10000000-0000-4000-8000-000000000001','diretor_pedagogico','00000000-0000-4000-8000-000000000001','dp@example.invalid'),
 ('10000000-0000-4000-8000-000000000002','admin_financeiro','00000000-0000-4000-8000-000000000001','finance@example.invalid');
INSERT INTO public.escola_users(user_id,escola_id,tenant_type,papel) VALUES
 ('10000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000001','k12','diretor_pedagogico'),
 ('10000000-0000-4000-8000-000000000002','00000000-0000-4000-8000-000000000001','k12','admin_financeiro');
INSERT INTO public.pagamentos(id,escola_id,payload) VALUES
 ('20000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000001','preserve'),
 ('20000000-0000-4000-8000-000000000002','00000000-0000-4000-8000-000000000002','foreign');
INSERT INTO public.matriculas(id,escola_id,payload) VALUES
 ('30000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000001','preserve');
SET LOCAL ROLE authenticated;
SELECT set_config('test.uid','10000000-0000-4000-8000-000000000001',true),set_config('test.school','00000000-0000-4000-8000-000000000001',true);
DO $$
DECLARE a uuid:='00000000-0000-4000-8000-000000000001'; n integer; rel text;
BEGIN
 IF NOT klasse_private.is_pedagogical_principal() OR NOT klasse_private.pedagogical_domain_restricted(a) THEN RAISE EXCEPTION 'incorrect principal'; END IF;
 FOR rel IN SELECT c.relname FROM pg_policy p JOIN pg_class c ON c.oid=p.polrelid WHERE p.polname='pedagogical_domain_fence' LOOP
  EXECUTE format('SELECT count(*) FROM public.%I',rel) INTO n;
  IF n<>0 THEN RAISE EXCEPTION 'financial read: %',rel; END IF;
  BEGIN
   EXECUTE format('INSERT INTO public.%I(escola_id,payload) VALUES($1,$2)',rel) USING a,'forbidden';
   RAISE EXCEPTION 'financial insert: %',rel;
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 END LOOP;
 IF (SELECT count(*) FROM public.matriculas)<>1 THEN RAISE EXCEPTION 'academic enrolment read regressed'; END IF;
 UPDATE public.matriculas SET payload='forbidden'; GET DIAGNOSTICS n=ROW_COUNT; IF n<>0 THEN RAISE EXCEPTION 'enrolment update'; END IF;
 DELETE FROM public.matriculas; GET DIAGNOSTICS n=ROW_COUNT; IF n<>0 THEN RAISE EXCEPTION 'enrolment delete'; END IF;
 UPDATE public.profiles SET email_auth='forbidden@example.invalid' WHERE user_id='10000000-0000-4000-8000-000000000002';
 GET DIAGNOSTICS n=ROW_COUNT; IF n<>0 THEN RAISE EXCEPTION 'credential alias update'; END IF;
 UPDATE public.escola_users SET papel='admin' WHERE user_id=auth.uid();
 GET DIAGNOSTICS n=ROW_COUNT; IF n<>0 THEN RAISE EXCEPTION 'self escalation'; END IF;
END $$;
SELECT set_config('test.school','00000000-0000-4000-8000-000000000002',true);
DO $$ BEGIN IF EXISTS(SELECT 1 FROM public.pagamentos) THEN RAISE EXCEPTION 'foreign finance read'; END IF; END $$;
SELECT set_config('test.uid','10000000-0000-4000-8000-000000000002',true),set_config('test.school','00000000-0000-4000-8000-000000000001',true);
DO $$ BEGIN IF klasse_private.is_pedagogical_principal() OR (SELECT count(*) FROM public.pagamentos)<>1 THEN RAISE EXCEPTION 'legacy finance access regressed'; END IF; END $$;
RESET ROLE;
ROLLBACK;
SELECT 'PASS pedagogical domain fence: finance deny, academic read, no enrolment mutation, no credential alias change, legacy finance preserved';
