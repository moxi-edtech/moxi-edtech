-- Incremental candidate, based on school_provisioning_integrity_561.sql.
-- Compare installed definitions and ACLs before migration; run PostgreSQL 17 tests.
-- Keep existing 9-digit inputs compatible while preserving complete 10-digit NIFs.
BEGIN;
CREATE OR REPLACE FUNCTION public.create_escola_with_admin(
 p_nome text, p_nif text DEFAULT NULL, p_endereco text DEFAULT NULL,
 p_admin_email text DEFAULT NULL, p_admin_telefone text DEFAULT NULL, p_admin_nome text DEFAULT NULL
) RETURNS json LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $function$
DECLARE v_escola_id uuid; v_nome text; v_nif text;
BEGIN
 IF NOT coalesce(klasse_private.crm_admin(),false) THEN
   RAISE EXCEPTION 'ONBOARDING_FORBIDDEN' USING ERRCODE='42501';
 END IF;
 v_nome:=nullif(btrim(p_nome),'');
 IF v_nome IS NULL THEN RAISE EXCEPTION 'Nome obrigatório' USING ERRCODE='22023'; END IF;
 v_nif:=nullif(btrim(p_nif),'');
 IF v_nif IS NOT NULL AND v_nif !~ '^[0-9]{9,10}$' THEN
   RAISE EXCEPTION 'NIF inválido. Confirme o número completo do documento.' USING ERRCODE='22023';
 END IF;
 -- Unique constraints arbitrate concurrent creation. No select-then-reuse or identity mutation.
 INSERT INTO public.escolas(nome,nif,endereco,status,onboarding_finalizado,tenant_type)
 VALUES(v_nome,v_nif,nullif(btrim(p_endereco),''),'ativa',false,'k12')
 RETURNING id,nome INTO v_escola_id,v_nome;
 RETURN json_build_object('ok',true,'escolaId',v_escola_id,'escolaNome',v_nome,'reutilizada',false,
 'mensagemAdmin','Administrador provisionado pelo serviço de autorização.');
END;
$function$;

CREATE OR REPLACE FUNCTION public.school_provisioning_begin(
 p_operation_id uuid, p_request_id uuid, p_nome text, p_nif text, p_endereco text,
 p_plano text, p_email text, p_admin_nome text, p_telefone text, p_papel text
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $provisioning$
DECLARE v_existing public.idempotency_keys%ROWTYPE; v_core jsonb; v_school uuid;
 v_email text := lower(btrim(p_email)); v_input jsonb; v_plan text; v_request public.onboarding_requests%ROWTYPE;
BEGIN
 IF NOT coalesce(klasse_private.crm_admin(),false) THEN RAISE EXCEPTION 'ONBOARDING_FORBIDDEN' USING ERRCODE='42501'; END IF;
 IF p_operation_id IS NULL OR (p_request_id IS NOT NULL AND p_operation_id<>p_request_id)
  OR coalesce(btrim(p_nome),'')='' OR coalesce(btrim(p_admin_nome),'')=''
  OR coalesce(v_email,'') !~ '^[^[:space:]@]+@[^[:space:]@]+[.][^[:space:]@]+$' OR length(v_email)>254
  OR coalesce(p_papel,'') NOT IN ('admin','admin_escola','staff_admin','admin_financeiro')
  OR (p_request_id IS NULL AND (coalesce(p_nif,'') !~ '^[0-9]{9,10}$' OR coalesce(p_plano,'') NOT IN ('essencial','profissional','premium')))
 THEN RAISE EXCEPTION 'Dados de provisionamento inválidos.' USING ERRCODE='22023'; END IF;
 v_input:=jsonb_build_object('request_id',p_request_id,'nome',btrim(p_nome),'nif',nullif(btrim(p_nif),''),
 'endereco',nullif(btrim(p_endereco),''),'plano',CASE WHEN p_request_id IS NULL THEN p_plano ELSE NULL END,
 'email',v_email,'admin_nome',btrim(p_admin_nome),'telefone',nullif(regexp_replace(coalesce(p_telefone,''),'[^0-9]','','g'),''),'papel',p_papel);
 PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('school-provisioning:'||p_operation_id::text,0));
 SELECT * INTO v_existing FROM public.idempotency_keys WHERE scope='school_provisioning_v1' AND key=p_operation_id::text FOR UPDATE;
 IF FOUND THEN
  IF v_existing.result->'input' IS DISTINCT FROM v_input
   OR (p_request_id IS NULL AND v_existing.result->>'actor_id' IS DISTINCT FROM auth.uid()::text)
  THEN RAISE EXCEPTION 'Operação já reservada com outros dados.' USING ERRCODE='23514'; END IF;
  IF NOT EXISTS(SELECT 1 FROM public.escolas WHERE id=v_existing.escola_id AND status='ativa' AND tenant_type='k12')
   OR (p_request_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM public.onboarding_requests WHERE id=p_request_id AND escola_id=v_existing.escola_id AND status='activo'))
  THEN RAISE EXCEPTION 'Operação indisponível para retoma.' USING ERRCODE='23514'; END IF;
  RETURN v_existing.result->'core';
 END IF;
 -- Prevent two unfinished operations for the same identity; never adopt an
 -- unrelated existing Auth account merely because its email matches.
 PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('school-provisioning-email:'||v_email,0));
 IF EXISTS(SELECT 1 FROM auth.users WHERE lower(email)=v_email)
 OR EXISTS(SELECT 1 FROM public.idempotency_keys WHERE scope='school_provisioning_v1' AND result->'input'->>'email'=v_email)
 THEN RAISE EXCEPTION 'Email já associado a uma conta ou operação.' USING ERRCODE='23505'; END IF;
 IF p_request_id IS NULL AND EXISTS(
  SELECT 1 FROM public.onboarding_requests o
  WHERE o.status<>'cancelado'
    AND o.escola_id IS NULL
    AND (o.crm_lead_id IS NOT NULL OR o.condicoes_publicadas IS NOT NULL)
    AND (lower(btrim(o.escola_email))=v_email
      OR (nullif(p_nif,'') IS NOT NULL AND regexp_replace(coalesce(o.escola_nif,''),'[^0-9]','','g')=p_nif))
 ) THEN RAISE EXCEPTION 'Existe um pedido de onboarding para esta escola. Continue pelo CRM para preservar as condições comerciais.' USING ERRCODE='23514'; END IF;
 IF p_request_id IS NULL THEN
  v_core:=public.create_escola_with_admin(p_nome,p_nif,p_endereco,NULL,NULL,NULL)::jsonb;
  v_school:=(v_core->>'escolaId')::uuid;
  UPDATE public.escolas SET plano_atual=p_plano::public.app_plan_tier WHERE id=v_school;
 ELSE
  SELECT * INTO STRICT v_request FROM public.onboarding_requests WHERE id=p_request_id FOR UPDATE;
  IF v_request.escola_id IS NOT NULL THEN
    RAISE EXCEPTION 'Pedido já associado; utilize a gestão da escola existente.' USING ERRCODE='23514';
  END IF;
  v_core:=public.create_and_provision_escola_from_onboarding(p_request_id,p_nome,p_nif,p_endereco,NULL,NULL,NULL,NULL,auth.uid());
  v_school:=(v_core->>'escola_id')::uuid;
  IF v_school IS NULL OR v_core->>'ok' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'Criação não confirmada.'; END IF;
  -- Billing remains canonical; prior CRM payments require explicit review.
  v_core:=v_core||jsonb_build_object('billingProvisioning',public.saas_billing_start_from_onboarding(p_request_id,v_school));
 END IF;
 IF v_school IS NULL OR v_core->>'ok' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'Criação não confirmada.'; END IF;
 SELECT plano_atual::text INTO STRICT v_plan FROM public.escolas WHERE id=v_school;
 v_core:=v_core||jsonb_build_object('escolaId',v_school,'operationId',p_operation_id,'plano',v_plan);
 INSERT INTO public.idempotency_keys(escola_id,scope,key,result)
 VALUES(v_school,'school_provisioning_v1',p_operation_id::text,
 jsonb_build_object('input',v_input,'actor_id',auth.uid(),'core',v_core,'status','pending'));
 RETURN v_core;
END $provisioning$;

COMMIT;
