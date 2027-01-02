-- Disposable PG17 only, last step of fiscal_module_pg17_run.sh. Add-on, one issuer answer, credential proof and rollback.
\set ON_ERROR_STOP 1
CREATE TABLE IF NOT EXISTS public.profiles(user_id uuid,role text,deleted_at timestamptz);
INSERT INTO public.profiles(user_id,role) VALUES('00000000-0000-4000-8000-0000000000a1','super_admin'),('00000000-0000-4000-8000-0000000000e1','financeiro');
\ir ../candidates/fiscal_provider_api_setup_v1.sql
\ir ../candidates/fiscal_unified_activation_v1.sql
-- Two schools with their own companies, both without the add-on.
INSERT INTO public.escolas VALUES('e0000000-0000-4000-8000-0000000000a1'),('e0000000-0000-4000-8000-0000000000b1');
INSERT INTO public.test_roles VALUES('00000000-0000-4000-8000-0000000000e1','e0000000-0000-4000-8000-0000000000a1','financeiro',NULL);
INSERT INTO public.fiscal_empresas(id,nome,nif,status) VALUES('e2000000-0000-4000-8000-0000000000a1','Alfa','500000101','active'),('e2000000-0000-4000-8000-0000000000b1','Beta','500000102','active');
INSERT INTO public.fiscal_escola_bindings(escola_id,empresa_id,is_primary,effective_from) VALUES
 ('e0000000-0000-4000-8000-0000000000a1','e2000000-0000-4000-8000-0000000000a1',true,current_date-10),('e0000000-0000-4000-8000-0000000000b1','e2000000-0000-4000-8000-0000000000b1',true,current_date-10);
INSERT INTO public.fiscal_series(id,empresa_id,tipo_documento,prefixo,origem_documento) VALUES
 ('e8000000-0000-4000-8000-0000000000a1','e2000000-0000-4000-8000-0000000000a1','FR','A','interno'),('e8000000-0000-4000-8000-0000000000b1','e2000000-0000-4000-8000-0000000000b1','FR','B','interno');
CREATE FUNCTION public.t_issue(p_school text,p_num int,p_type text) RETURNS text LANGUAGE sql AS $$
 SELECT format('INSERT INTO public.fiscal_documentos(empresa_id,serie_id,tipo_documento,numero,numero_formatado,cliente_nome,invoice_date,total_bruto_aoa,total_impostos_aoa,total_liquido_aoa,assinatura_base64,hash_control,key_version,status) VALUES(%L,%L,%L,%s,''U-%s'',''QA'',current_date,1,0,1,''s'',''h'',1,''emitido'')',
  'e2000000-0000-4000-8000-0000000000'||p_school,'e8000000-0000-4000-8000-0000000000'||p_school,p_type,p_num,p_num) $$;
CREATE FUNCTION public.t_missing(p_school text) RETURNS jsonb LANGUAGE sql AS $$ SELECT public.fiscal_issuer_status_v1(('e0000000-0000-4000-8000-0000000000'||p_school)::uuid) $$;

-- Grants
SELECT public.t_ok(NOT has_function_privilege('anon','public.fiscal_school_entitlement_v1(uuid)','EXECUTE') AND NOT has_function_privilege('service_role','public.fiscal_issuer_status_v1(uuid)','EXECUTE')
 AND NOT has_function_privilege('authenticated','public.fiscal_provider_load_sandbox(uuid,bigint)','EXECUTE')
 AND NOT has_function_privilege('authenticated','public.fiscal_provider_api_setup_verify_v1(uuid,uuid,text,integer,text)','EXECUTE')
 AND NOT has_table_privilege('service_role','public.fiscal_provider_api_setup','SELECT'),'minimal grants');

-- The add-on decides; Super Admin and role do not
SELECT public.t_fails(public.t_issue('a1',1,'FR'),'FISCAL_ENTITLEMENT_REQUIRED','native issue without the add-on');
SET ROLE authenticated; SELECT public.t_as('00000000-0000-4000-8000-0000000000e1');
SELECT public.t_ok(public.fiscal_school_entitlement_v1('e0000000-0000-4000-8000-0000000000a1')=false,'finance sees not subscribed');
SELECT public.t_fails($q$SELECT public.fiscal_school_entitlement_v1('e0000000-0000-4000-8000-0000000000b1')$q$,'FISCAL_SCHOOL_FORBIDDEN','other school');
SELECT public.t_fails($q$SELECT public.fiscal_issuer_status_v1('e0000000-0000-4000-8000-0000000000a1')$q$,'FORBIDDEN','status is for Super Admin');
SELECT public.t_as('00000000-0000-4000-8000-0000000000a1');
SELECT public.t_ok(public.fiscal_school_entitlement_v1('e0000000-0000-4000-8000-0000000000a1')=false,'Super Admin does not bypass');
SELECT public.t_ok(public.t_missing('a1')->'own'->'missing' @> '["NOT_SUBSCRIBED","TAX_RULES_MISSING","CERTIFICATION_MISSING","SIGNING_KEY_MISSING","SERIES_MISSING","OFFICIAL_ISSUANCE_CLOSED"]','own engine lists what is missing');
SELECT public.fiscal_module_command_sandbox('e0000000-0000-4000-8000-0000000000a1',gen_random_uuid(),'entitlement_set',
 jsonb_build_object('status','active','contract_reference','CTR','valid_from',current_date,'expected_revision',0),'Contrato fictício de teste');
SELECT public.t_ok(NOT public.t_missing('a1')->'own'->'missing' ? 'NOT_SUBSCRIBED' AND public.t_missing('b1')->'own'->'missing' ? 'NOT_SUBSCRIBED','subscription belongs to one school');
RESET ROLE;
SELECT public.t_ok(NOT EXISTS(SELECT 1 FROM public.fiscal_provider_connections WHERE empresa_id='e2000000-0000-4000-8000-0000000000a1'),'subscribing connects and activates nothing');
INSERT INTO public.fiscal_chaves(empresa_id,key_version,public_key_pem,key_fingerprint,status)
 SELECT x,1,'fixture','fixture-'||x,'active' FROM unnest(ARRAY['e2000000-0000-4000-8000-0000000000a1','e2000000-0000-4000-8000-0000000000b1']::uuid[]) x;
DO $$ BEGIN EXECUTE public.t_issue('a1',1,'FR'); END $$;
SELECT public.t_fails(public.t_issue('b1',1,'FR'),'FISCAL_ENTITLEMENT_REQUIRED','Beta still closed');
UPDATE public.fiscal_school_entitlements_sandbox SET status='suspended' WHERE escola_id='e0000000-0000-4000-8000-0000000000a1';
SELECT public.t_fails(public.t_issue('a1',2,'FR'),'FISCAL_ENTITLEMENT_REQUIRED','suspension closes new issuance');
INSERT INTO public.fiscal_series(id,empresa_id,tipo_documento,prefixo,origem_documento) VALUES('e9000000-0000-4000-8000-0000000000a1','e2000000-0000-4000-8000-0000000000a1','NC','A','interno');
DO $$ BEGIN EXECUTE replace(public.t_issue('a1',9,'NC'),'e8000000','e9000000'); END $$;
SELECT public.t_ok((SELECT count(*) FROM public.fiscal_documentos WHERE empresa_id='e2000000-0000-4000-8000-0000000000a1')=2,'history kept and corrections still possible');

-- A credential is saved, proven for one revision, and never opens issuance
SET ROLE authenticated;
SELECT public.fiscal_provider_api_setup_write_v1('e0000000-0000-4000-8000-0000000000a1','ulemo','https://api.example.com','co','v1.AAAAAAAAAAAAAAAA.AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA',0,'Chave fictícia');
SELECT public.t_ok((SELECT x->'missing' FROM jsonb_array_elements(public.t_missing('a1')->'external') x WHERE x->>'code'='ulemo') @> '["CREDENTIAL_UNTESTED","PROVIDER_NOT_APPROVED"]','saved is not tested');
RESET ROLE; SET ROLE service_role;
SELECT public.t_fails($q$SELECT public.fiscal_provider_api_setup_verify_v1('00000000-0000-4000-8000-0000000000e1','e0000000-0000-4000-8000-0000000000a1','ulemo',1)$q$,'FORBIDDEN','actor must be Super Admin');
SELECT public.t_fails($q$SELECT public.fiscal_provider_api_setup_verify_v1('00000000-0000-4000-8000-0000000000a1','e0000000-0000-4000-8000-0000000000b1','ulemo',1)$q$,'ENTITY_BINDING_REQUIRED','Beta cannot use the key of Alfa');
SELECT public.t_ok(public.fiscal_provider_api_setup_verify_v1('00000000-0000-4000-8000-0000000000a1','e0000000-0000-4000-8000-0000000000a1','ulemo',1)->>'companyReference'='co','sealed key for the server');
SELECT public.t_ok(public.fiscal_provider_api_setup_verify_v1('00000000-0000-4000-8000-0000000000a1','e0000000-0000-4000-8000-0000000000a1','ulemo',1,'verified')->>'verifiedAt' IS NOT NULL,'verified');
RESET ROLE; SET ROLE authenticated;
SELECT public.t_ok(NOT (SELECT x->'missing' ? 'CREDENTIAL_UNTESTED' FROM jsonb_array_elements(public.t_missing('a1')->'external') x WHERE x->>'code'='ulemo')
 AND (SELECT x->'missing' ? 'PROVIDER_NOT_APPROVED' FROM jsonb_array_elements(public.t_missing('a1')->'external') x WHERE x->>'code'='ulemo'),'a proven key is not an approved provider');
SELECT public.fiscal_provider_api_setup_write_v1('e0000000-0000-4000-8000-0000000000a1','ulemo','https://api.example.com','co','v1.BBBBBBBBBBBBBBBB.AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA',1,'Rotação fictícia');
SELECT public.t_ok((SELECT x->'missing' ? 'CREDENTIAL_UNTESTED' FROM jsonb_array_elements(public.t_missing('a1')->'external') x WHERE x->>'code'='ulemo'),'a new key must be proven again');
RESET ROLE; SET ROLE service_role;
SELECT public.t_fails($q$SELECT public.fiscal_provider_api_setup_verify_v1('00000000-0000-4000-8000-0000000000a1','e0000000-0000-4000-8000-0000000000a1','ulemo',1,'verified')$q$,'STALE_CONFIGURATION','late answer for an old key');
RESET ROLE;
SELECT public.t_ok((SELECT array_agg(action ORDER BY id) FROM public.fiscal_provider_api_setup_events)=ARRAY['configured','verified','configured'],'every decision is recorded');
SELECT public.t_ok(NOT EXISTS(SELECT 1 FROM public.fiscal_provider_connections WHERE environment='production' AND status='active'),'production stays closed');

-- Rollback refuses to discard a stored key, then restores the previous rules
BEGIN; DELETE FROM public.fiscal_provider_api_setup_events; DELETE FROM public.fiscal_provider_api_setup; COMMIT;
\ir ../candidates/fiscal_unified_activation_v1_rollback.sql
SELECT public.t_ok(to_regprocedure('public.fiscal_issuer_status_v1(uuid)') IS NULL AND to_regclass('public.fiscal_provider_api_setup') IS NULL
 AND (SELECT count(*) FROM public.fiscal_documentos WHERE empresa_id='e2000000-0000-4000-8000-0000000000a1')=2,'rollback keeps documents');
DO $$ BEGIN EXECUTE public.t_issue('b1',1,'FR'); END $$;
