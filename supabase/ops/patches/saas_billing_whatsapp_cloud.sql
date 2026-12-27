-- CANDIDATO — NAO APLICADO. WhatsApp Cloud API KLASSE -> escolas
-- (topico outbox saas_billing_whatsapp), irmao do saas_billing_email.
-- Predecessor: supabase/ops/patches/saas_billing_school_workspace.sql
-- aplicado. Aplicar uma vez, apos homologacao, por ordem expressa.
-- Gate proprio na BD e WHATSAPP_CLOUD_ENABLED na app (ambos false por omissao).
-- Charge continua sob auto_reminders_enabled, como o e-mail. Sem backlog
-- WhatsApp criado enquanto desligado; nunca reabrir e-mails historicos.
BEGIN;

ALTER TABLE public.super_admin_commercial_settings
  ADD COLUMN IF NOT EXISTS whatsapp_cloud_billing_enabled boolean NOT NULL DEFAULT false;

-- Consentimento do canal institucional KLASSE -> escola, distinto da
-- preferência WAHA escola -> encarregado. Sem opt-in explícito, nada sai.
CREATE TABLE IF NOT EXISTS public.klasse_whatsapp_billing_consents (
  escola_id uuid NOT NULL REFERENCES public.escolas(id),
  user_id uuid NOT NULL REFERENCES auth.users(id),
  phone_norm text NOT NULL CHECK (phone_norm ~ '^2449[0-9]{8}$'),
  consent_at timestamptz NOT NULL,
  revoked_at timestamptz,
  PRIMARY KEY (escola_id,user_id),
  CHECK (revoked_at IS NULL OR revoked_at >= consent_at)
);
ALTER TABLE public.klasse_whatsapp_billing_consents ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.klasse_whatsapp_billing_consents FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT,INSERT,UPDATE ON public.klasse_whatsapp_billing_consents TO service_role;

-- Reservar topico/prefixo como o e-mail (direct insert + enqueue generico).
DROP POLICY IF EXISTS saas_billing_whatsapp_outbox_direct_guard ON public.outbox_events;
CREATE POLICY saas_billing_whatsapp_outbox_direct_guard ON public.outbox_events AS RESTRICTIVE FOR INSERT TO authenticated,anon
 WITH CHECK(event_type<>'saas_billing_whatsapp' AND coalesce(dedupe_key,'') NOT LIKE 'saas-billing-whatsapp:%' AND coalesce(idempotency_key,'') NOT LIKE 'saas-billing-whatsapp:%');
DO $reserve$
DECLARE sig regprocedure; d text; revised text; parameter_name text;
BEGIN
 FOREACH sig IN ARRAY ARRAY['public.enqueue_outbox_event(uuid,text,jsonb,uuid,text)'::regprocedure,'public.enqueue_outbox_event_professor(uuid,text,jsonb,text)'::regprocedure] LOOP
   d:=pg_get_functiondef(sig);
   IF d LIKE '%saas_billing_whatsapp%' THEN CONTINUE; END IF;
   parameter_name:=CASE WHEN sig::text LIKE '%_professor(%' THEN 'p_event_type' ELSE 'p_topic' END;
   revised:=regexp_replace(d,'\mbegin\M','begin'||chr(10)||'  if '||parameter_name||' = ''saas_billing_whatsapp'' or coalesce(p_idempotency_key,'''') like ''saas-billing-whatsapp:%'' then raise exception ''SAAS_BILLING_RESERVED_TOPIC'' using errcode=''42501''; end if;', 'i');
   IF revised=d THEN RAISE EXCEPTION 'SAAS_BILLING_OUTBOX_CONTRACT_CHANGED'; END IF;
   EXECUTE revised;
 END LOOP;
END $reserve$;

CREATE OR REPLACE FUNCTION klasse_private.saas_billing_queue_whatsapp(p_school uuid,p_kind text,p_entity uuid,p_milestone integer DEFAULT NULL)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE k text; event_id uuid;
BEGIN
 -- So kinds com template Meta aprovado/criado; renewal/rejected sem template.
 IF NOT EXISTS(SELECT 1 FROM public.super_admin_commercial_settings WHERE id=true AND whatsapp_cloud_billing_enabled) THEN RETURN false; END IF;
 IF p_kind NOT IN ('confirmed','charge') OR p_entity IS NULL OR p_school IS NULL THEN RETURN false; END IF;
 k:='saas-billing-whatsapp:'||p_kind||':'||p_entity::text||':'||coalesce(p_milestone::text,'event');
 INSERT INTO public.outbox_events(escola_id,event_type,dedupe_key,idempotency_key,payload)
 VALUES(p_school,'saas_billing_whatsapp',k,k,jsonb_build_object('kind',p_kind,'entity_id',p_entity,'milestone',p_milestone))
 ON CONFLICT DO NOTHING RETURNING id INTO event_id;
 RETURN event_id IS NOT NULL;
END $$;
REVOKE ALL ON FUNCTION klasse_private.saas_billing_queue_whatsapp(uuid,text,uuid,integer) FROM PUBLIC,anon,authenticated,service_role;

-- Mesmo gatilho do e-mail: queue_email passa a enfileirar tambem WhatsApp.
-- Corpo identico ao predecessor + 1 PERFORM; marcos agrupados 7/3/0/-1/-7
-- herdados de saas_billing_queue_reminders (nunca por evento/nota).
CREATE OR REPLACE FUNCTION klasse_private.saas_billing_queue_email(p_school uuid,p_kind text,p_entity uuid,p_milestone integer DEFAULT NULL)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE k text; event_id uuid;
BEGIN
 IF p_kind NOT IN ('confirmed','rejected','charge','renewal') OR p_entity IS NULL OR p_school IS NULL THEN RAISE EXCEPTION 'SAAS_BILLING_EMAIL_INVALID'; END IF;
 k:='saas-billing:'||p_kind||':'||p_entity::text||':'||coalesce(p_milestone::text,'event');
 INSERT INTO public.outbox_events(escola_id,event_type,dedupe_key,idempotency_key,payload)
 VALUES(p_school,'saas_billing_email',k,k,jsonb_build_object('kind',p_kind,'entity_id',p_entity,'milestone',p_milestone))
 ON CONFLICT DO NOTHING RETURNING id INTO event_id;
 IF event_id IS NOT NULL THEN
   PERFORM klasse_private.saas_billing_queue_whatsapp(p_school,p_kind,p_entity,p_milestone);
 END IF;
 RETURN event_id IS NOT NULL;
END $$;
REVOKE ALL ON FUNCTION klasse_private.saas_billing_queue_email(uuid,text,uuid,integer) FROM PUBLIC,anon,authenticated,service_role;

-- Contexto autoritativo no momento do envio (espelho do email_context):
-- revalida estado, destinatario financeiro-primeiro com telefone do perfil,
-- congela dispatch. Meta nao tem chave de idempotencia: retry apos dispatch
-- congelado exige revisao do operador, nunca reenvio automatico duplicado.
CREATE OR REPLACE FUNCTION public.saas_billing_whatsapp_context(p_event uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE ev public.outbox_events%ROWTYPE; a public.assinaturas%ROWTYPE; p public.pagamentos_saas%ROWTYPE; c public.saas_billing_charges%ROWTYPE;
 kind text; entity_id uuid; milestone integer; expected text; school_name text;
 recipient_phone text; recipient_name text; recipient_id uuid; content jsonb;
 today date:=(now() AT TIME ZONE 'Africa/Luanda')::date;
BEGIN
 SELECT * INTO ev FROM public.outbox_events WHERE id=p_event AND event_type='saas_billing_whatsapp' AND status='processing' AND locked_by='outbox_worker' FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'SAAS_BILLING_WHATSAPP_EVENT_INVALID'; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.super_admin_commercial_settings WHERE id=true AND whatsapp_cloud_billing_enabled) THEN RETURN jsonb_build_object('skip',true); END IF;
 kind:=ev.payload->>'kind'; entity_id:=(ev.payload->>'entity_id')::uuid; milestone:=(ev.payload->>'milestone')::integer;
 expected:='saas-billing-whatsapp:'||kind||':'||entity_id::text||':'||coalesce(milestone::text,'event');
 IF ev.dedupe_key IS DISTINCT FROM expected OR ev.idempotency_key IS DISTINCT FROM expected OR kind NOT IN ('confirmed','charge') THEN RAISE EXCEPTION 'SAAS_BILLING_WHATSAPP_EVENT_INVALID'; END IF;
 SELECT e.nome INTO school_name FROM public.escolas e WHERE id=ev.escola_id AND tenant_type='k12' AND status IS DISTINCT FROM 'excluida';
 IF NOT FOUND THEN RETURN jsonb_build_object('skip',true); END IF;
 IF kind='confirmed' THEN
   SELECT * INTO p FROM public.pagamentos_saas WHERE id=entity_id AND escola_id=ev.escola_id;
   IF NOT FOUND OR milestone IS NOT NULL OR p.billing_proof_path IS NULL OR p.status IS DISTINCT FROM 'confirmado' THEN RETURN jsonb_build_object('skip',true); END IF;
   SELECT * INTO a FROM public.assinaturas WHERE id=p.assinatura_id AND escola_id=ev.escola_id AND billing_first_due_on IS NOT NULL;
   IF NOT FOUND OR p.billing_confirmation_snapshot IS NULL THEN RETURN jsonb_build_object('skip',true); END IF;
   content:=jsonb_build_object('amount_kz',p.valor_kz,'paid_on',p.billing_paid_on);
 ELSE
   IF NOT EXISTS(SELECT 1 FROM public.super_admin_commercial_settings WHERE id=true AND auto_reminders_enabled) THEN RETURN jsonb_build_object('skip',true); END IF;
   SELECT * INTO c FROM public.saas_billing_charges WHERE id=entity_id AND escola_id=ev.escola_id;
   IF NOT FOUND OR milestone NOT IN (7,3,0,-1,-7) OR c.due_on-today IS DISTINCT FROM milestone THEN RETURN jsonb_build_object('skip',true); END IF;
   SELECT * INTO a FROM public.assinaturas WHERE id=c.assinatura_id AND escola_id=ev.escola_id AND status IN ('activa','pendente') AND billing_first_due_on IS NOT NULL;
   IF NOT FOUND OR EXISTS(SELECT 1 FROM public.saas_billing_charges prior CROSS JOIN LATERAL klasse_private.saas_billing_balance(prior.id)b WHERE prior.assinatura_id=a.id AND prior.sequence_no<c.sequence_no AND b.confirmed<prior.amount_kz)
   OR EXISTS(SELECT 1 FROM klasse_private.saas_billing_balance(c.id)b WHERE b.confirmed>0 OR b.reserved>0) THEN RETURN jsonb_build_object('skip',true); END IF;
   content:=jsonb_build_object('amount_kz',c.amount_kz,'due_on',c.due_on,'milestone',milestone);
 END IF;
 -- A fonte canónica de telefone verificado chega na #923. A base #920
 -- isolada pode ser instalada desligada sem tentar aceder à tabela futura.
 IF to_regclass('public.klasse_verified_phones') IS NULL
 OR to_regprocedure('public.klasse_whatsapp_reset_norm(text)') IS NULL THEN
   RETURN jsonb_build_object('skip',true);
 END IF;
 -- Financeiro primeiro; só conta activa, telefone actual verificado, opt-in
 -- específico da escola e do número, sem número partilhado. Não herdar a
 -- exclusão de cargos privilegiados do reset: aqui são os responsáveis.
 SELECT eu.user_id, opt.phone_norm, pf.nome INTO recipient_id, recipient_phone, recipient_name
 FROM public.escola_users eu JOIN public.profiles pf ON pf.user_id=eu.user_id JOIN auth.users u ON u.id=eu.user_id
 JOIN public.klasse_whatsapp_billing_consents opt ON opt.escola_id=eu.escola_id AND opt.user_id=eu.user_id
 WHERE eu.escola_id=ev.escola_id AND eu.papel IN ('admin_financeiro','financeiro','admin_escola','admin','staff_admin','diretor')
 AND pf.deleted_at IS NULL AND u.deleted_at IS NULL AND u.email_confirmed_at IS NOT NULL
 AND (u.banned_until IS NULL OR u.banned_until<=now())
 AND opt.revoked_at IS NULL AND opt.consent_at<=now()
 AND public.klasse_whatsapp_reset_norm(pf.telefone)=opt.phone_norm
 AND (EXISTS(SELECT 1 FROM public.klasse_verified_phones v WHERE v.account_id=eu.user_id AND v.phone_norm=opt.phone_norm)
   OR (u.phone_confirmed_at IS NOT NULL AND public.klasse_whatsapp_reset_norm(u.phone)=opt.phone_norm))
 AND NOT EXISTS(SELECT 1 FROM public.klasse_verified_phones v WHERE v.account_id<>eu.user_id AND v.phone_norm=opt.phone_norm)
 AND NOT EXISTS(SELECT 1 FROM public.profiles p2 WHERE p2.user_id<>eu.user_id AND p2.deleted_at IS NULL AND public.klasse_whatsapp_reset_norm(p2.telefone)=opt.phone_norm)
 AND NOT EXISTS(SELECT 1 FROM public.alunos al WHERE public.klasse_whatsapp_reset_norm(al.encarregado_telefone)=opt.phone_norm OR public.klasse_whatsapp_reset_norm(al.telefone_responsavel)=opt.phone_norm)
 ORDER BY CASE WHEN eu.papel IN ('admin_financeiro','financeiro') THEN 0 ELSE 1 END,u.id LIMIT 1;
 IF recipient_phone IS NULL THEN RETURN jsonb_build_object('skip',true); END IF;
 IF ev.payload->'dispatch' IS NOT NULL THEN
   RAISE EXCEPTION 'SAAS_BILLING_WHATSAPP_DELIVERY_REVIEW_REQUIRED';
 END IF;
 UPDATE public.outbox_events SET payload=payload||jsonb_build_object('dispatch',jsonb_build_object('started_at',now(),'recipient_id',recipient_id)) WHERE id=ev.id;
 RETURN jsonb_build_object('skip',false,'to',recipient_phone,'recipient_name',coalesce(nullif(btrim(recipient_name),''),'Direcção'),'school_name',school_name,'school_id',ev.escola_id,'kind',kind,'data',content,'idempotency_key',expected);
END $$;
REVOKE ALL ON FUNCTION public.saas_billing_whatsapp_context(uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.saas_billing_whatsapp_context(uuid) TO service_role;
COMMIT;
