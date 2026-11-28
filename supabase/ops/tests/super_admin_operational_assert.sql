\set ON_ERROR_STOP on
BEGIN;
INSERT INTO public.escolas VALUES ('00000000-0000-4000-8000-000000000001','A'),('00000000-0000-4000-8000-000000000002','B');
INSERT INTO public.profiles VALUES ('00000000-0000-4000-8000-000000000010','super_admin',null),
  ('00000000-0000-4000-8000-000000000011','secretaria',null),('00000000-0000-4000-8000-000000000012','super_admin',now());
INSERT INTO public.assinaturas(escola_id,valor_kz,ciclo,status) VALUES
 ('00000000-0000-4000-8000-000000000001',1200,'anual','activa'),
 ('00000000-0000-4000-8000-000000000002',250,'mensal','activa'),
 ('00000000-0000-4000-8000-000000000002',500,'mensal','suspensa');
INSERT INTO public.pagamentos_saas VALUES (50,'confirmado',now()),(80,'pendente',null),(100,'confirmado',now()-interval '35 days');
INSERT INTO public.servico_pedidos(escola_id,servico_codigo,status,reason_code) SELECT id,'SERV_REMATRICULA','pending_payment','REMATRICULA_RECONCILIATION_REQUIRED' FROM public.escolas;
INSERT INTO public.servico_pedidos(escola_id,servico_codigo,status,reason_code) SELECT id,'SERV_REMATRICULA','granted','REMATRICULA_RECONCILIATION_REQUIRED' FROM public.escolas;
INSERT INTO public.atendimentos_balcao(status) VALUES ('fechado'),('aberto'),('cancelado');
SET LOCAL ROLE service_role;
INSERT INTO public.audit_logs(action,actor_id,portal,entity,command_center_source) VALUES
 ('PAGE_VIEW','00000000-0000-4000-8000-000000000011','secretaria','home','portal_report');
RESET ROLE;
SET LOCAL ROLE authenticated;
INSERT INTO public.audit_logs(action,portal,entity) VALUES ('PAGE_VIEW','secretaria','home');
DO $$
DECLARE u text; payload jsonb;
BEGIN
  IF has_function_privilege('anon','public.klasse_command_center_report(text,integer)','execute') THEN RAISE EXCEPTION 'anon ACL'; END IF;
  BEGIN INSERT INTO public.audit_logs(command_center_source) VALUES ('server_operation');
    RAISE EXCEPTION 'untrusted marker accepted'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  FOREACH u IN ARRAY ARRAY['00000000-0000-4000-8000-000000000011','00000000-0000-4000-8000-000000000012','00000000-0000-4000-8000-000000000013'] LOOP
    PERFORM set_config('request.jwt.claim.sub',u,true);
    BEGIN PERFORM public.klasse_command_center_report('billing'); RAISE EXCEPTION 'role accepted'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  END LOOP;
  PERFORM set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000010',true);
  payload := public.klasse_command_center_report('billing');
  ASSERT payload = '{"mrr":350,"schools":2,"conflicts":0,"received":50}'::jsonb, payload::text;
  payload := public.klasse_command_center_report('academic');
  ASSERT (payload->>'total')::int=2 AND jsonb_array_length(payload->'items')=2;
  ASSERT (payload#>>'{items,0,reconciliation}')::int=1;
  ASSERT public.klasse_command_center_report('academic',25)->'items'='[]'::jsonb;
  payload := public.klasse_command_center_report('usage');
  ASSERT payload->>'visits'='1' AND payload->>'people'='1' AND payload->'desk'='{"started":3,"closed":1,"cancelled":1}'::jsonb;
  ASSERT public.klasse_command_center_report('infra') ? 'blocksRead';
  BEGIN PERFORM public.klasse_command_center_report('academic',-1); RAISE EXCEPTION 'offset accepted'; EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
END $$;
RESET ROLE;
INSERT INTO public.assinaturas(escola_id,valor_kz,ciclo,status) SELECT id,250,'mensal','activa' FROM public.escolas LIMIT 1;
SET LOCAL request.jwt.claim.sub='00000000-0000-4000-8000-000000000010';
DO $$ BEGIN ASSERT public.klasse_command_center_report('billing')->'mrr'='null'::jsonb; END $$;
ROLLBACK;
