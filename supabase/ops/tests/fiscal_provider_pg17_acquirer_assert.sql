-- Disposable fixture only, after the existing provider migrations/tests.
CREATE TABLE public.alunos(id uuid PRIMARY KEY,escola_id uuid NOT NULL);
CREATE FUNCTION public.user_has_role_in_school(uuid,text[]) RETURNS boolean LANGUAGE sql STABLE
AS $$ SELECT auth.uid()='00000000-0000-4000-8000-0000000000b1'::uuid
    AND $1='10000000-0000-4000-8000-000000000001'::uuid AND 'secretaria'=ANY($2) $$;
INSERT INTO public.alunos VALUES
 ('20000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000001'),
 ('20000000-0000-4000-8000-000000000002','10000000-0000-4000-8000-000000000001'),
 ('20000000-0000-4000-8000-000000000003','10000000-0000-4000-8000-000000000002');
INSERT INTO public.fiscal_empresas VALUES ('30000000-0000-4000-8000-000000000001');
INSERT INTO public.fiscal_escola_bindings(escola_id,empresa_id) VALUES
 ('10000000-0000-4000-8000-000000000001','30000000-0000-4000-8000-000000000001');
INSERT INTO public.fiscal_provider_connections(empresa_id,provider_code,environment,status)
 VALUES ('30000000-0000-4000-8000-000000000001','mock','sandbox','active');
\ir ../candidates/fiscal_acquirer_selection_sandbox.sql

SET ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','00000000-0000-4000-8000-0000000000b1',false);
DO $$
DECLARE
 s uuid:='10000000-0000-4000-8000-000000000001';
 a uuid:='20000000-0000-4000-8000-000000000001';
 b uuid:='20000000-0000-4000-8000-000000000002';
 key1 uuid:=gen_random_uuid(); key2 uuid:=gen_random_uuid(); first_id uuid; saved uuid;
BEGIN
 first_id:=public.fiscal_acquirer_capture_sandbox(s,a,key1,'sponsor',NULL,'organization','Empresa QA','1234567890',false);
 IF public.fiscal_acquirer_read_sandbox(s,a,'1234567890')->'match' IS DISTINCT FROM 'null'::jsonb THEN
   RAISE EXCEPTION 'one-time declaration unexpectedly saved';
 END IF;
 IF public.fiscal_acquirer_capture_sandbox(s,a,key1,'sponsor',NULL,'organization','Empresa QA','1234567890',false)<>first_id THEN
   RAISE EXCEPTION 'replay did not return original';
 END IF;
 BEGIN
   PERFORM public.fiscal_acquirer_capture_sandbox(s,a,key1,'sponsor',NULL,'organization','Empresa QA','1234567891',false);
   RAISE EXCEPTION 'changed NIF accepted';
 EXCEPTION WHEN unique_violation THEN NULL; END;
 PERFORM public.fiscal_acquirer_capture_sandbox(s,a,key2,'sponsor',NULL,'organization','Empresa QA','1234567890',true);
 saved:=(public.fiscal_acquirer_read_sandbox(s,a)->'default'->>'id')::uuid;
 IF saved IS NULL THEN RAISE EXCEPTION 'default not saved'; END IF;
 PERFORM public.fiscal_acquirer_capture_sandbox(s,b,gen_random_uuid(),'sponsor',saved,NULL,NULL,NULL,true);
 IF (public.fiscal_acquirer_read_sandbox(s,b)->'default'->>'id')::uuid IS DISTINCT FROM saved THEN
   RAISE EXCEPTION 'sponsor duplicated instead of reused';
 END IF;
 BEGIN
   PERFORM public.fiscal_acquirer_read_sandbox(s,'20000000-0000-4000-8000-000000000003');
   RAISE EXCEPTION 'other-school learner exposed';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN
   PERFORM public.fiscal_acquirer_read_sandbox('10000000-0000-4000-8000-000000000002','20000000-0000-4000-8000-000000000003');
   RAISE EXCEPTION 'other school exposed';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN
   PERFORM public.fiscal_acquirer_capture_sandbox(s,a,gen_random_uuid(),'self',saved);
   RAISE EXCEPTION 'company as student accepted';
 EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
 BEGIN
   PERFORM public.fiscal_acquirer_capture_sandbox(s,a,gen_random_uuid(),'sponsor',NULL,'person','QA','999999999',false);
   RAISE EXCEPTION 'anonymous NIF accepted';
 EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
 IF has_table_privilege('authenticated','public.fiscal_acquirer_intents_sandbox','SELECT')
   OR has_table_privilege('authenticated','public.fiscal_acquirer_catalog_sandbox','UPDATE')
   OR has_function_privilege('anon','public.fiscal_acquirer_capture_sandbox(uuid,uuid,uuid,text,uuid,text,text,text,boolean)','EXECUTE')
 THEN RAISE EXCEPTION 'direct access granted'; END IF;
END $$;
RESET ROLE;
