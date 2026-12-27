-- Disposable PG17 only. Minimal schema, no Supabase credentials, no replay.
\set ON_ERROR_STOP on
DO $$ BEGIN
 IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='anon') THEN CREATE ROLE anon; END IF;
 IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='authenticated') THEN CREATE ROLE authenticated; END IF;
 IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='service_role') THEN CREATE ROLE service_role; END IF;
END $$;
CREATE SCHEMA auth;
CREATE SCHEMA klasse_private;
CREATE TABLE auth.users(id uuid PRIMARY KEY, phone text, phone_confirmed_at timestamptz, email_confirmed_at timestamptz, deleted_at timestamptz, banned_until timestamptz);
CREATE TABLE public.escolas(id uuid PRIMARY KEY,nome text,tenant_type text,status text);
CREATE TABLE public.profiles(user_id uuid PRIMARY KEY,telefone text,nome text,deleted_at timestamptz);
CREATE TABLE public.escola_users(escola_id uuid,user_id uuid,papel text);
CREATE TABLE public.alunos(encarregado_telefone text,telefone_responsavel text);
CREATE TABLE public.super_admin_commercial_settings(id boolean PRIMARY KEY,auto_reminders_enabled boolean);
INSERT INTO public.super_admin_commercial_settings VALUES(true,true);
CREATE TABLE public.outbox_events(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),escola_id uuid,event_type text,dedupe_key text UNIQUE,idempotency_key text UNIQUE,payload jsonb,status text DEFAULT 'pending',locked_by text);
ALTER TABLE public.outbox_events ENABLE ROW LEVEL SECURITY;
CREATE POLICY fixture_insert ON public.outbox_events FOR INSERT TO authenticated WITH CHECK (true);
GRANT INSERT ON public.outbox_events TO authenticated;
CREATE TABLE public.assinaturas(id uuid PRIMARY KEY,escola_id uuid,billing_first_due_on date,status text);
CREATE TABLE public.pagamentos_saas(id uuid PRIMARY KEY,escola_id uuid,assinatura_id uuid,billing_proof_path text,status text,billing_confirmation_snapshot jsonb,valor_kz numeric,billing_paid_on date);
CREATE TABLE public.saas_billing_charges(id uuid PRIMARY KEY,escola_id uuid,assinatura_id uuid,due_on date,sequence_no integer,amount_kz numeric);
CREATE FUNCTION klasse_private.saas_billing_balance(p uuid) RETURNS TABLE(confirmed numeric,reserved numeric) LANGUAGE sql AS $$ SELECT 0::numeric,0::numeric $$;
CREATE FUNCTION public.enqueue_outbox_event(p_escola_id uuid,p_topic text,p_payload jsonb,p_request_id uuid,p_idempotency_key text) RETURNS uuid LANGUAGE plpgsql AS $$ BEGIN RETURN p_request_id; END $$;
CREATE FUNCTION public.enqueue_outbox_event_professor(p_escola_id uuid,p_event_type text,p_payload jsonb,p_idempotency_key text) RETURNS uuid LANGUAGE plpgsql AS $$ BEGIN RETURN p_escola_id; END $$;
\ir ../patches/saas_billing_whatsapp_cloud.sql

DO $$
DECLARE esc uuid := '10000000-0000-0000-0000-000000000001';
 other uuid := '10000000-0000-0000-0000-000000000002';
 sub uuid := '20000000-0000-0000-0000-000000000001';
 pay_old uuid := '30000000-0000-0000-0000-000000000001';
 pay_new uuid := '30000000-0000-0000-0000-000000000002';
 fin uuid := '40000000-0000-0000-0000-000000000001';
BEGIN
 INSERT INTO public.escolas VALUES(esc,'Alfa QA','k12','activa'),(other,'Beta QA','k12','activa');
 INSERT INTO auth.users(id,email_confirmed_at) VALUES(fin,now());
 INSERT INTO public.profiles VALUES(fin,'933000001','QA',NULL);
 INSERT INTO public.escola_users VALUES(esc,fin,'admin_financeiro');
 INSERT INTO public.assinaturas VALUES(sub,esc,current_date,'activa');
 INSERT INTO public.pagamentos_saas VALUES(pay_new,esc,sub,'fixture/proof','confirmado','{}',80000,current_date);
 ASSERT NOT (SELECT whatsapp_cloud_billing_enabled FROM public.super_admin_commercial_settings WHERE id),'default gate';
 ASSERT klasse_private.saas_billing_queue_email(esc,'confirmed',pay_old),'email still queues';
 ASSERT (SELECT count(*) FROM public.outbox_events WHERE event_type='saas_billing_whatsapp')=0,'no backlog with gate off';
 UPDATE public.super_admin_commercial_settings SET whatsapp_cloud_billing_enabled=true WHERE id;
 ASSERT NOT klasse_private.saas_billing_queue_email(esc,'confirmed',pay_old),'old email dedupe';
 ASSERT (SELECT count(*) FROM public.outbox_events WHERE event_type='saas_billing_whatsapp')=0,'no replay after opt-in';
 ASSERT klasse_private.saas_billing_queue_email(esc,'confirmed',pay_new),'new email';
 UPDATE public.outbox_events SET status='processing',locked_by='outbox_worker' WHERE event_type='saas_billing_whatsapp';
 ASSERT (public.saas_billing_whatsapp_context((SELECT id FROM public.outbox_events WHERE event_type='saas_billing_whatsapp'))->>'skip')='true','missing verified source fail closed';
 ASSERT NOT has_table_privilege('authenticated','public.klasse_whatsapp_billing_consents','SELECT'),'no consent reads';
 ASSERT NOT has_table_privilege('authenticated','public.klasse_whatsapp_billing_consents','INSERT'),'no consent writes';
 ASSERT NOT has_function_privilege('authenticated','public.saas_billing_whatsapp_context(uuid)','EXECUTE'),'private context';
 BEGIN
   PERFORM public.enqueue_outbox_event(esc,'saas_billing_whatsapp','{}',gen_random_uuid(),'fixture');
   RAISE EXCEPTION 'generic should reject';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN
   PERFORM public.enqueue_outbox_event_professor(esc,'other','{}','saas-billing-whatsapp:fixture');
   RAISE EXCEPTION 'generic professor should reject';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;

-- Same verification source contract as #923, test only. Do not activate
-- any hosted SQL here; this database is confined to the CI PG service.
CREATE TABLE public.klasse_verified_phones(account_id uuid PRIMARY KEY,phone_norm text NOT NULL UNIQUE,method text);
create or replace function public.klasse_whatsapp_reset_norm(p text)
returns text language sql immutable set search_path = '' as $$
  select case
    when d ~ '^2449[0-9]{8}$' then d
    when d ~ '^9[0-9]{8}$' then '244' || d
    else null end
  from (select regexp_replace(coalesce(p,''), '\D', '', 'g') as d) s
$$;


DO $$
DECLARE esc uuid := '10000000-0000-0000-0000-000000000001';
 other uuid := '10000000-0000-0000-0000-000000000002';
 fin uuid := '40000000-0000-0000-0000-000000000001';
 duplicate_user uuid := '40000000-0000-0000-0000-000000000002';
 ev uuid; r jsonb;
BEGIN
 SELECT id INTO ev FROM public.outbox_events WHERE event_type='saas_billing_whatsapp';
 ASSERT (public.saas_billing_whatsapp_context(ev)->>'skip')='true','no consent no send';
 INSERT INTO public.klasse_verified_phones VALUES(fin,'244933000001','whatsapp_code');
 INSERT INTO public.klasse_whatsapp_billing_consents VALUES(other,fin,'244933000001',now(),NULL);
 ASSERT (public.saas_billing_whatsapp_context(ev)->>'skip')='true','wrong school consent rejected';
 DELETE FROM public.klasse_verified_phones WHERE account_id=fin;
 INSERT INTO public.klasse_whatsapp_billing_consents VALUES(esc,fin,'244933000001',now(),NULL);
 ASSERT (public.saas_billing_whatsapp_context(ev)->>'skip')='true','unverified rejected';
 INSERT INTO public.klasse_verified_phones VALUES(fin,'244933000001','whatsapp_code');
 UPDATE public.klasse_whatsapp_billing_consents SET revoked_at=now() WHERE escola_id=esc AND user_id=fin;
 ASSERT (public.saas_billing_whatsapp_context(ev)->>'skip')='true','revoked consent rejected';
 UPDATE public.klasse_whatsapp_billing_consents SET revoked_at=NULL WHERE escola_id=esc AND user_id=fin;
 UPDATE public.profiles SET telefone='933000002' WHERE user_id=fin;
 ASSERT (public.saas_billing_whatsapp_context(ev)->>'skip')='true','changed number rejected';
 UPDATE public.profiles SET telefone='933000001' WHERE user_id=fin;
 INSERT INTO public.profiles VALUES(duplicate_user,'+244933000001','Duplicate QA',NULL);
 ASSERT (public.saas_billing_whatsapp_context(ev)->>'skip')='true','shared profile rejected';
 DELETE FROM public.profiles WHERE user_id=duplicate_user;
 INSERT INTO public.alunos VALUES('933000001',NULL);
 ASSERT (public.saas_billing_whatsapp_context(ev)->>'skip')='true','shared guardian rejected';
 DELETE FROM public.alunos;
 r := public.saas_billing_whatsapp_context(ev);
 ASSERT (r->>'skip')='false' AND r->>'to'='244933000001' AND (r->>'school_id')::uuid=esc,'verified finance consent accepted';
 ASSERT (SELECT payload ? 'dispatch' FROM public.outbox_events WHERE id=ev),'dispatch frozen';
 BEGIN
   PERFORM public.saas_billing_whatsapp_context(ev);
   RAISE EXCEPTION 'second dispatch must be refused';
 EXCEPTION WHEN OTHERS THEN
   IF SQLERRM <> 'SAAS_BILLING_WHATSAPP_DELIVERY_REVIEW_REQUIRED' THEN RAISE; END IF;
 END;
END $$;
SELECT 'WHATSAPP_BILLING_FIXTURE_OK' AS result;
