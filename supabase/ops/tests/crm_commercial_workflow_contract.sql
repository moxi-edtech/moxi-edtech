\set ON_ERROR_STOP on
\ir ../../migrations/20280121000000_crm_canonical_commercial_workflow.sql
INSERT INTO public.crm_leads(id,nome_escola) VALUES('10000000-0000-0000-0000-000000000001','Escola teste');
SET ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000001',false);
DO $$
DECLARE lid uuid:='10000000-0000-0000-0000-000000000001'; expected timestamptz; rid uuid; data jsonb;
BEGIN
 SELECT updated_at INTO expected FROM public.crm_leads WHERE id=lid;
 BEGIN PERFORM public.crm_commercial_command(lid,expected,'convert','{}'); RAISE EXCEPTION 'unaccepted conversion'; EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
 data:='{"nome_escola":"Escola teste","nome_contacto":"Director","telefone":"123","email":"director@test.invalid","segmento":"privada","alunos_estimados":500,"plano_estimado":"profissional","trial_days":0,"taxa_ativacao":0,"mensalidade_kz":40000,"commercial_status":"aceite_comercial","etapa":"ganho","motivo_perda":"","curriculum_preset":"primario_generico","niveis_ensino":["primario"],"contacto_secretaria":{"nome":"Secretaria","email":"sec@test.invalid","telefone":"123"},"contacto_financeiro":null,"contacto_pedagogico":null}';
 PERFORM public.crm_commercial_command(lid,expected,'save',data);
 BEGIN PERFORM public.crm_commercial_command(lid,expected,'save',data); RAISE EXCEPTION 'stale update accepted'; EXCEPTION WHEN serialization_failure THEN NULL; END;
 SELECT updated_at INTO expected FROM public.crm_leads WHERE id=lid;
 PERFORM public.crm_commercial_command(lid,expected,'note','{"notes":"Reuniao confirmada"}');
 IF NOT EXISTS(SELECT 1 FROM jsonb_array_elements(public.crm_commercial_history(lid)) j WHERE j->>'notes'='Reuniao confirmada') THEN RAISE EXCEPTION 'history missing'; END IF;
 INSERT INTO storage.objects(bucket_id,name) VALUES('onboarding','crm-leads/internal/10000000-0000-0000-0000-000000000001/10000000-0000-0000-0000-000000000002.pdf');
 PERFORM public.crm_commercial_command(lid,expected,'attach','{"path":"crm-leads/internal/10000000-0000-0000-0000-000000000001/10000000-0000-0000-0000-000000000002.pdf","name":"proposta.pdf"}');
 SELECT updated_at INTO expected FROM public.crm_leads WHERE id=lid;
 rid:=(public.crm_commercial_command(lid,expected,'convert','{}')->>'id')::uuid;
 IF rid IS NULL OR (public.crm_commercial_command(lid,expected,'convert','{}')->>'id')::uuid IS DISTINCT FROM rid THEN RAISE EXCEPTION 'conversion not idempotent'; END IF;
 IF (SELECT count(*) FROM public.onboarding_requests WHERE crm_lead_id=lid)<>1 THEN RAISE EXCEPTION 'duplicate request'; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.onboarding_requests WHERE id=rid AND status='pendente' AND escola_id IS NULL AND condicoes_publicadas IS NULL AND estrutura_revisao_obrigatoria AND financeiro->>'mensalidade_kz'='40000' AND financeiro->>'taxa_ativacao'='0' AND utilizadores->'contactos_primeiro_acesso'->0->>'email'='sec@test.invalid' AND tracking_token IS NOT NULL) THEN RAISE EXCEPTION 'conversion invariant'; END IF;
 BEGIN PERFORM public.crm_commercial_command(lid,(SELECT updated_at FROM public.crm_leads WHERE id=lid),'save',data); RAISE EXCEPTION 'converted lead editable'; EXCEPTION WHEN serialization_failure THEN NULL; END;
END$$;
RESET ROLE;
DO $$BEGIN IF (SELECT count(*) FROM public.onboarding_steps WHERE onboarding_id=(SELECT onboarding_request_id FROM public.crm_leads WHERE id='10000000-0000-0000-0000-000000000001'))<>6 THEN RAISE EXCEPTION 'onboarding steps missing'; END IF; END$$;
SET ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000004',false);
DO $$BEGIN
 BEGIN PERFORM public.crm_commercial_history('10000000-0000-0000-0000-000000000001'); RAISE EXCEPTION 'unauthorized history'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN PERFORM public.crm_commercial_command('10000000-0000-0000-0000-000000000001',NULL,'convert','{}'); RAISE EXCEPTION 'unauthorized conversion'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END$$;
RESET ROLE;
SET ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000001',false);
SELECT set_config('fixture.rotation_required','true',false);
DO $$BEGIN
 BEGIN PERFORM public.crm_commercial_history('10000000-0000-0000-0000-000000000001'); RAISE EXCEPTION 'password rotation not enforced'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END$$;
SELECT set_config('fixture.rotation_required','false',false);
RESET ROLE;
SET ROLE anon;
DO $$BEGIN
 IF has_function_privilege(current_user,'public.crm_commercial_history(uuid)','EXECUTE') OR has_function_privilege(current_user,'public.crm_commercial_command(uuid,timestamptz,text,jsonb)','EXECUTE') THEN RAISE EXCEPTION 'anonymous RPC grant'; END IF;
END$$;
RESET ROLE;
SELECT 'CRM commercial contract passed' AS result;
