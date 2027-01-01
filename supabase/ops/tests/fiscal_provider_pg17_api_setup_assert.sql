-- Disposable only. The real issuer remains disabled.
\ir ../candidates/fiscal_provider_api_setup_v1.sql
INSERT INTO public.fiscal_empresas VALUES ('83000000-0000-4000-8000-000000000001'),('83000000-0000-4000-8000-000000000002');
INSERT INTO public.fiscal_escola_bindings(escola_id,empresa_id) VALUES
 ('84000000-0000-4000-8000-000000000001','83000000-0000-4000-8000-000000000001'),
 ('84000000-0000-4000-8000-000000000002','83000000-0000-4000-8000-000000000002');
SET ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','00000000-0000-4000-8000-0000000000b1',false);
DO $$ BEGIN
 BEGIN PERFORM public.fiscal_provider_api_setup_read_v1('84000000-0000-4000-8000-000000000001'); RAISE EXCEPTION 'school read allowed'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN PERFORM public.fiscal_provider_api_setup_write_v1('84000000-0000-4000-8000-000000000001','ulemo','https://api.example.com','fixture','v1.AAAAAAAAAAAAAAAA.AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA',0,'Configure fixture'); RAISE EXCEPTION 'school write allowed'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
SELECT set_config('request.jwt.claim.sub','00000000-0000-4000-8000-0000000000a1',false);
DO $$
DECLARE a uuid:='84000000-0000-4000-8000-000000000001'; b uuid:='84000000-0000-4000-8000-000000000002'; out jsonb; envelope text:='v1.AAAAAAAAAAAAAAAA.AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA';
BEGIN
 out:=public.fiscal_provider_api_setup_write_v1(a,'ulemo','https://api.example.com','fixture',envelope,0,'Configure fixture');
 IF out->>'revision'<>'1' OR out::text LIKE '%'||envelope||'%' THEN RAISE EXCEPTION 'revision or secret projection'; END IF;
 out:=public.fiscal_provider_api_setup_read_v1(a);
 IF jsonb_array_length(out->'configurations')<>1 OR out::text LIKE '%'||envelope||'%' THEN RAISE EXCEPTION 'read projection'; END IF;
 IF public.fiscal_provider_api_setup_read_v1(b)->'configurations'<>'[]'::jsonb THEN RAISE EXCEPTION 'cross school changed'; END IF;
 BEGIN PERFORM public.fiscal_provider_api_setup_write_v1(a,'ulemo','https://api.example.com','fixture',envelope,0,'Stale fixture write'); RAISE EXCEPTION 'stale accepted'; EXCEPTION WHEN serialization_failure THEN NULL; END;
 BEGIN PERFORM public.fiscal_provider_api_setup_write_v1(a,'mock','https://api.example.com','fixture',envelope,0,'Unavailable provider'); RAISE EXCEPTION 'simulation credential accepted'; EXCEPTION WHEN check_violation THEN NULL; END;
 BEGIN PERFORM sealed_key FROM public.fiscal_provider_api_setup; RAISE EXCEPTION 'direct secret access'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 out:=public.fiscal_provider_api_setup_write_v1(a,'ulemo','https://api.example.com/v2','fixture',envelope,1,'Rotate fixture key');
 IF out->>'revision'<>'2' THEN RAISE EXCEPTION 'rotation revision'; END IF;
END $$;
RESET ROLE;
DO $$ BEGIN
 IF (SELECT count(*) FROM public.fiscal_provider_connections WHERE empresa_id='83000000-0000-4000-8000-000000000001' AND environment='production' AND status='disabled')<>1 THEN RAISE EXCEPTION 'not exactly one disabled draft'; END IF;
 IF EXISTS(SELECT 1 FROM public.fiscal_provider_connections WHERE environment='production' AND status='active') THEN RAISE EXCEPTION 'production active'; END IF;
 IF (SELECT count(*) FROM public.fiscal_provider_api_setup_events)<>2 THEN RAISE EXCEPTION 'audit missing'; END IF;
END $$;
INSERT INTO public.fiscal_escola_bindings(escola_id,empresa_id) VALUES('84000000-0000-4000-8000-000000000003','83000000-0000-4000-8000-000000000002');
SET ROLE authenticated;
DO $$ BEGIN
 BEGIN PERFORM public.fiscal_provider_api_setup_write_v1('84000000-0000-4000-8000-000000000002','ulemo','https://api.example.com','fixture','v1.AAAAAAAAAAAAAAAA.AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA',0,'Shared entity refused'); RAISE EXCEPTION 'shared allowed'; EXCEPTION WHEN check_violation THEN NULL; END;
END $$;
RESET ROLE;
SELECT 'Fiscal provider API setup: PASS' AS result;
