-- Incremental candidate; install only after #561 and homologation.
-- Do not manufacture debt from legacy renewal dates.
BEGIN;
ALTER TABLE public.assinaturas ADD COLUMN IF NOT EXISTS billing_first_due_on date;
ALTER TABLE public.assinaturas ADD COLUMN IF NOT EXISTS billing_contract_start_on date;
ALTER TABLE public.assinaturas ADD COLUMN IF NOT EXISTS billing_contract_months integer;
ALTER TABLE public.assinaturas ADD COLUMN IF NOT EXISTS billing_contract_end_on date;
ALTER TABLE public.assinaturas ADD COLUMN IF NOT EXISTS billing_previous_contract_id uuid REFERENCES public.assinaturas(id) ON DELETE RESTRICT;
ALTER TABLE public.assinaturas ADD COLUMN IF NOT EXISTS billing_renewal_reference text;
CREATE UNIQUE INDEX IF NOT EXISTS saas_billing_one_successor ON public.assinaturas(billing_previous_contract_id) WHERE billing_previous_contract_id IS NOT NULL;
ALTER TABLE public.assinaturas ADD COLUMN IF NOT EXISTS billing_onboarding_id uuid REFERENCES public.onboarding_requests(id) ON DELETE RESTRICT;
ALTER TABLE public.assinaturas ADD CONSTRAINT saas_billing_fixed_term_check CHECK (
 (billing_first_due_on IS NULL AND billing_contract_start_on IS NULL AND billing_contract_months IS NULL AND billing_contract_end_on IS NULL AND billing_onboarding_id IS NULL)
 OR (billing_first_due_on IS NOT NULL AND billing_contract_start_on IS NOT NULL AND billing_contract_months IS NOT NULL AND billing_contract_months BETWEEN 1 AND 60 AND billing_contract_end_on IS NOT NULL
 AND billing_contract_end_on=(billing_contract_start_on+make_interval(months=>billing_contract_months))::date
 AND billing_first_due_on>=billing_contract_start_on AND billing_first_due_on<billing_contract_end_on
 AND (ciclo='mensal' OR billing_contract_months%12=0)));

ALTER TABLE public.assinaturas ADD COLUMN IF NOT EXISTS billing_issued_count integer NOT NULL DEFAULT 0 CHECK (billing_issued_count>=0);
ALTER TABLE public.pagamentos_saas ADD COLUMN IF NOT EXISTS billing_proof_path text;
ALTER TABLE public.pagamentos_saas ADD COLUMN IF NOT EXISTS billing_paid_on date;
ALTER TABLE public.pagamentos_saas ADD COLUMN IF NOT EXISTS billing_reject_reason text;
ALTER TABLE public.pagamentos_saas ADD COLUMN IF NOT EXISTS billing_confirmation_snapshot jsonb;
ALTER TABLE public.pagamentos_saas ADD COLUMN IF NOT EXISTS crm_payment_confirmation_id uuid REFERENCES public.crm_payment_confirmations(id) ON DELETE RESTRICT;
CREATE UNIQUE INDEX IF NOT EXISTS saas_billing_proof_unique ON public.pagamentos_saas(billing_proof_path) WHERE billing_proof_path IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS saas_billing_crm_confirmation_unique ON public.pagamentos_saas(crm_payment_confirmation_id) WHERE crm_payment_confirmation_id IS NOT NULL;
CREATE TABLE IF NOT EXISTS public.saas_billing_charges (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 assinatura_id uuid NOT NULL REFERENCES public.assinaturas(id) ON DELETE RESTRICT,
 escola_id uuid NOT NULL REFERENCES public.escolas(id) ON DELETE RESTRICT,
 sequence_no integer NOT NULL CHECK(sequence_no>=0),
 due_on date NOT NULL,
 period_end date NOT NULL CHECK(period_end>=due_on),
 amount_kz integer NOT NULL CHECK(amount_kz>0),
 created_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(assinatura_id,sequence_no), UNIQUE(assinatura_id,due_on)
);
CREATE INDEX IF NOT EXISTS saas_billing_charges_school_due ON public.saas_billing_charges(escola_id,due_on);
CREATE TABLE IF NOT EXISTS public.saas_billing_allocations (
 payment_id uuid NOT NULL REFERENCES public.pagamentos_saas(id) ON DELETE RESTRICT,
 charge_id uuid NOT NULL REFERENCES public.saas_billing_charges(id) ON DELETE RESTRICT,
 amount_kz integer NOT NULL CHECK(amount_kz>0),
 PRIMARY KEY(payment_id,charge_id)
);
CREATE INDEX IF NOT EXISTS saas_billing_allocations_charge ON public.saas_billing_allocations(charge_id);
ALTER TABLE public.saas_billing_charges ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.saas_billing_allocations ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.saas_billing_charges,public.saas_billing_allocations FROM PUBLIC,anon,authenticated;
-- Every allocation is denominated in integer Kz. Only confirmed amounts
-- reduce debt; pending amounts reserve capacity until review.
CREATE OR REPLACE FUNCTION klasse_private.saas_billing_balance(p_charge uuid)
RETURNS TABLE(confirmed bigint,reserved bigint) LANGUAGE sql STABLE SET search_path='' AS $$
 SELECT coalesce(sum(al.amount_kz) FILTER(WHERE p.status='confirmado'),0)::bigint,
        coalesce(sum(al.amount_kz) FILTER(WHERE p.status='pendente'),0)::bigint
 FROM public.saas_billing_allocations al JOIN public.pagamentos_saas p ON p.id=al.payment_id
 WHERE al.charge_id=p_charge;
$$;
REVOKE ALL ON FUNCTION klasse_private.saas_billing_balance(uuid) FROM PUBLIC,anon,authenticated,service_role;
-- Private canonical allocator. Every writer holds the subscription lock before
-- inspecting balances. Reject duplicates, overpayments and cross-contract rows.
CREATE OR REPLACE FUNCTION klasse_private.saas_billing_allocate(p_payment uuid,p_allocations jsonb)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE p public.pagamentos_saas%ROWTYPE; a public.assinaturas%ROWTYPE; item record; c public.saas_billing_charges%ROWTYPE; b record; total bigint:=0; seen uuid[]:='{}'; last_sequence integer:=-1;
BEGIN
 SELECT * INTO STRICT p FROM public.pagamentos_saas WHERE id=p_payment;
 SELECT * INTO STRICT a FROM public.assinaturas WHERE id=p.assinatura_id FOR UPDATE;
 IF p.escola_id<>a.escola_id OR p.status NOT IN ('pendente','confirmado') OR jsonb_typeof(p_allocations) IS DISTINCT FROM 'array' THEN RAISE EXCEPTION 'SAAS_BILLING_INVALID_ALLOCATION' USING ERRCODE='22023'; END IF;
 IF jsonb_array_length(p_allocations) NOT BETWEEN 1 AND 60 OR EXISTS(SELECT 1 FROM public.saas_billing_allocations WHERE payment_id=p.id) THEN RAISE EXCEPTION 'SAAS_BILLING_INVALID_ALLOCATION' USING ERRCODE='22023'; END IF;
 FOR item IN SELECT * FROM jsonb_to_recordset(p_allocations) AS x(charge_id uuid,amount_kz integer) ORDER BY charge_id LOOP
   IF item.charge_id IS NULL OR item.amount_kz IS NULL OR item.amount_kz<=0 OR item.charge_id=ANY(seen) THEN RAISE EXCEPTION 'SAAS_BILLING_INVALID_ALLOCATION' USING ERRCODE='22023'; END IF;
   seen:=array_append(seen,item.charge_id);
   SELECT * INTO c FROM public.saas_billing_charges WHERE id=item.charge_id AND assinatura_id=a.id AND escola_id=a.escola_id;
   IF NOT FOUND THEN RAISE EXCEPTION 'SAAS_BILLING_CHARGE_UNAVAILABLE' USING ERRCODE='23514'; END IF;
   SELECT * INTO b FROM klasse_private.saas_billing_balance(c.id);
   IF b.confirmed<>0 OR b.reserved<>0 THEN RAISE EXCEPTION 'SAAS_BILLING_CHARGE_UNAVAILABLE' USING ERRCODE='23514'; END IF;
   IF item.amount_kz<>c.amount_kz THEN RAISE EXCEPTION 'SAAS_BILLING_FULL_AMOUNT_REQUIRED' USING ERRCODE='23514'; END IF;
   last_sequence:=greatest(last_sequence,c.sequence_no);
   total:=total+item.amount_kz;
   INSERT INTO public.saas_billing_allocations(payment_id,charge_id,amount_kz) VALUES(p.id,c.id,item.amount_kz);
 END LOOP;
 IF total<>p.valor_kz THEN RAISE EXCEPTION 'SAAS_BILLING_ALLOCATION_TOTAL_MISMATCH' USING ERRCODE='23514'; END IF;
 -- Pending proofs do not unlock later months. Only confirmed or included charges count.
 IF EXISTS(SELECT 1 FROM public.saas_billing_charges prior_charge
   CROSS JOIN LATERAL klasse_private.saas_billing_balance(prior_charge.id) bal
   WHERE prior_charge.assinatura_id=a.id AND prior_charge.sequence_no<last_sequence
     AND NOT(prior_charge.id=ANY(seen)) AND bal.confirmed<>prior_charge.amount_kz)
 THEN RAISE EXCEPTION 'SAAS_BILLING_OLDEST_FIRST' USING ERRCODE='23514'; END IF;
END $$;
REVOKE ALL ON FUNCTION klasse_private.saas_billing_allocate(uuid,jsonb) FROM PUBLIC,anon,authenticated,service_role;
-- Only authenticated RPCs expose scoped, explicit fields. No client DML.
CREATE OR REPLACE FUNCTION klasse_private.saas_school_billing_access(p_school uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT klasse_private.crm_password_allows_access() AND EXISTS (
 SELECT 1 FROM public.escolas e JOIN public.escola_users eu ON eu.escola_id=e.id
 JOIN public.profiles p ON p.user_id=eu.user_id JOIN auth.users u ON u.id=p.user_id
 WHERE e.id=p_school AND e.tenant_type='k12' AND eu.user_id=auth.uid()
 AND eu.papel IN ('admin','admin_escola','staff_admin','diretor','admin_financeiro','financeiro')
 AND p.deleted_at IS NULL AND u.email_confirmed_at IS NOT NULL
 AND (u.banned_until IS NULL OR u.banned_until<=now()));
$$;
REVOKE ALL ON FUNCTION klasse_private.saas_school_billing_access(uuid) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION klasse_private.saas_school_billing_access(uuid) TO authenticated;
CREATE OR REPLACE FUNCTION klasse_private.saas_billing_unmanaged(p_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT EXISTS(SELECT 1 FROM public.assinaturas a WHERE a.id=p_id AND a.billing_first_due_on IS NULL);
$$;
REVOKE ALL ON FUNCTION klasse_private.saas_billing_unmanaged(uuid) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION klasse_private.saas_billing_unmanaged(uuid) TO authenticated;
-- No old direct payment writer may bypass allocation semantics.
DROP POLICY IF EXISTS saas_managed_payment_select ON public.pagamentos_saas;
CREATE POLICY saas_managed_payment_select ON public.pagamentos_saas AS RESTRICTIVE FOR SELECT TO authenticated
 USING(klasse_private.saas_billing_unmanaged(assinatura_id) OR klasse_private.crm_admin() OR klasse_private.saas_school_billing_access(escola_id));
DROP POLICY IF EXISTS saas_managed_no_direct_insert ON public.pagamentos_saas;
CREATE POLICY saas_managed_no_direct_insert ON public.pagamentos_saas AS RESTRICTIVE FOR INSERT TO authenticated
 WITH CHECK(klasse_private.saas_billing_unmanaged(assinatura_id) AND billing_proof_path IS NULL AND crm_payment_confirmation_id IS NULL);
DROP POLICY IF EXISTS saas_managed_no_direct_update ON public.pagamentos_saas;
CREATE POLICY saas_managed_no_direct_update ON public.pagamentos_saas AS RESTRICTIVE FOR UPDATE TO authenticated
 USING(klasse_private.saas_billing_unmanaged(assinatura_id)) WITH CHECK(klasse_private.saas_billing_unmanaged(assinatura_id) AND billing_proof_path IS NULL AND crm_payment_confirmation_id IS NULL);
DROP POLICY IF EXISTS saas_managed_no_direct_delete ON public.pagamentos_saas;
CREATE POLICY saas_managed_no_direct_delete ON public.pagamentos_saas AS RESTRICTIVE FOR DELETE TO authenticated
 USING(klasse_private.saas_billing_unmanaged(assinatura_id));
-- Keep unrelated Formation / pupil storage paths unchanged; restrict this new namespace.
DROP POLICY IF EXISTS saas_proofs_read_guard ON storage.objects;
CREATE POLICY saas_proofs_read_guard ON storage.objects AS RESTRICTIVE FOR SELECT TO authenticated
 USING(bucket_id<>'billing-proofs' OR coalesce((storage.foldername(name))[2],'')<>'saas'
 OR klasse_private.crm_admin() OR CASE WHEN (storage.foldername(name))[1] ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
 THEN klasse_private.saas_school_billing_access(((storage.foldername(name))[1])::uuid) ELSE false END);
DROP POLICY IF EXISTS saas_proofs_insert_guard ON storage.objects;
CREATE POLICY saas_proofs_insert_guard ON storage.objects AS RESTRICTIVE FOR INSERT TO authenticated
 WITH CHECK(bucket_id<>'billing-proofs' OR coalesce((storage.foldername(name))[2],'')<>'saas'
 OR CASE WHEN (storage.foldername(name))[1] ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
 THEN klasse_private.saas_school_billing_access(((storage.foldername(name))[1])::uuid) ELSE false END);
-- Proofs in the new namespace are immutable through the application roles.
DROP POLICY IF EXISTS saas_proofs_immutable_update ON storage.objects;
CREATE POLICY saas_proofs_immutable_update ON storage.objects AS RESTRICTIVE FOR UPDATE TO authenticated
 USING(bucket_id<>'billing-proofs' OR coalesce((storage.foldername(name))[2],'')<>'saas')
 WITH CHECK(bucket_id<>'billing-proofs' OR coalesce((storage.foldername(name))[2],'')<>'saas');
DROP POLICY IF EXISTS saas_proofs_immutable_delete ON storage.objects;
CREATE POLICY saas_proofs_immutable_delete ON storage.objects AS RESTRICTIVE FOR DELETE TO authenticated
 USING(bucket_id<>'billing-proofs' OR coalesce((storage.foldername(name))[2],'')<>'saas');
CREATE OR REPLACE FUNCTION klasse_private.saas_billing_payment_guard()
RETURNS trigger LANGUAGE plpgsql SET search_path='' AS $$
DECLARE managed boolean;
BEGIN
 IF TG_OP='UPDATE' AND OLD.billing_confirmation_snapshot IS NOT NULL AND NEW.billing_confirmation_snapshot IS DISTINCT FROM OLD.billing_confirmation_snapshot THEN RAISE EXCEPTION 'SAAS_BILLING_CONFIRMATION_IMMUTABLE' USING ERRCODE='23514'; END IF;
 IF current_user IN ('authenticated','anon','service_role') THEN
   IF TG_OP<>'INSERT' THEN
     SELECT (billing_first_due_on IS NOT NULL) INTO managed FROM public.assinaturas WHERE id=OLD.assinatura_id FOR UPDATE;
     IF managed THEN RAISE EXCEPTION 'SAAS_BILLING_USE_REVIEW' USING ERRCODE='42501'; END IF;
   END IF;
   IF TG_OP<>'DELETE' THEN
     SELECT (billing_first_due_on IS NOT NULL) INTO managed FROM public.assinaturas WHERE id=NEW.assinatura_id FOR UPDATE;
     IF managed OR NEW.billing_proof_path IS NOT NULL OR NEW.crm_payment_confirmation_id IS NOT NULL
       OR NEW.billing_paid_on IS NOT NULL OR NEW.billing_reject_reason IS NOT NULL OR NEW.billing_confirmation_snapshot IS NOT NULL THEN
       RAISE EXCEPTION 'SAAS_BILLING_USE_SUBMIT' USING ERRCODE='42501';
     END IF;
   END IF;
 END IF;
 IF TG_OP='DELETE' THEN RETURN OLD; END IF;
 RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS saas_billing_payment_guard ON public.pagamentos_saas;
CREATE TRIGGER saas_billing_payment_guard BEFORE INSERT OR UPDATE OR DELETE ON public.pagamentos_saas FOR EACH ROW EXECUTE FUNCTION klasse_private.saas_billing_payment_guard();
-- Prevent even the old school/Stripe/SA writers from changing an issued contract
-- or its cursor. Contract amendments need their own effective-date operation.
CREATE OR REPLACE FUNCTION klasse_private.saas_billing_contract_guard()
RETURNS trigger LANGUAGE plpgsql SET search_path='' AS $$
BEGIN
 IF TG_OP='INSERT' THEN
   PERFORM 1 FROM public.escolas WHERE id=NEW.escola_id FOR UPDATE;
   IF NEW.status<>'cancelada' AND EXISTS(SELECT 1 FROM public.assinaturas WHERE escola_id=NEW.escola_id AND billing_first_due_on IS NOT NULL AND status<>'cancelada') THEN
     RAISE EXCEPTION 'SAAS_BILLING_CURRENT_CONTRACT_EXISTS' USING ERRCODE='23514';
   END IF;
   IF (NEW.billing_previous_contract_id IS NOT NULL OR NEW.billing_renewal_reference IS NOT NULL) AND current_user IN ('authenticated','anon','service_role') THEN RAISE EXCEPTION 'SAAS_BILLING_USE_RENEW' USING ERRCODE='42501'; END IF;
   IF NEW.billing_first_due_on IS NOT NULL OR NEW.billing_issued_count<>0 THEN
     RAISE EXCEPTION 'SAAS_BILLING_USE_START' USING ERRCODE='42501';
   END IF;
   RETURN NEW;
 END IF;
 IF OLD.billing_first_due_on IS NOT NULL AND NEW.status='cancelada' AND OLD.status IS DISTINCT FROM NEW.status AND current_user IN ('authenticated','anon','service_role') THEN
   RAISE EXCEPTION 'SAAS_BILLING_USE_RENEW_OR_TERMINATION' USING ERRCODE='42501';
 END IF;
 IF EXISTS(SELECT 1 FROM public.assinaturas WHERE billing_previous_contract_id=OLD.id) AND NEW.status IS DISTINCT FROM OLD.status THEN
   RAISE EXCEPTION 'SAAS_BILLING_RENEWED_CONTRACT_IMMUTABLE' USING ERRCODE='23514';
 END IF;
 IF NEW.billing_previous_contract_id IS DISTINCT FROM OLD.billing_previous_contract_id OR NEW.billing_renewal_reference IS DISTINCT FROM OLD.billing_renewal_reference THEN
   RAISE EXCEPTION 'SAAS_BILLING_RENEWAL_IMMUTABLE' USING ERRCODE='23514';
 END IF;
 IF OLD.billing_first_due_on IS NOT NULL AND (
   NEW.escola_id IS DISTINCT FROM OLD.escola_id OR NEW.plano IS DISTINCT FROM OLD.plano
   OR NEW.ciclo IS DISTINCT FROM OLD.ciclo OR NEW.valor_kz IS DISTINCT FROM OLD.valor_kz
   OR NEW.billing_first_due_on IS DISTINCT FROM OLD.billing_first_due_on
   OR NEW.billing_contract_start_on IS DISTINCT FROM OLD.billing_contract_start_on
   OR NEW.billing_contract_months IS DISTINCT FROM OLD.billing_contract_months
   OR NEW.billing_contract_end_on IS DISTINCT FROM OLD.billing_contract_end_on
   OR NEW.billing_onboarding_id IS DISTINCT FROM OLD.billing_onboarding_id
   OR NEW.metodo_pagamento IS DISTINCT FROM OLD.metodo_pagamento) THEN
   RAISE EXCEPTION 'SAAS_BILLING_CONTRACT_AMENDMENT_REQUIRED' USING ERRCODE='23514';
 END IF;
 IF current_user IN ('authenticated','anon','service_role') AND
 (NEW.billing_first_due_on IS DISTINCT FROM OLD.billing_first_due_on OR NEW.billing_contract_start_on IS DISTINCT FROM OLD.billing_contract_start_on
 OR NEW.billing_contract_months IS DISTINCT FROM OLD.billing_contract_months OR NEW.billing_contract_end_on IS DISTINCT FROM OLD.billing_contract_end_on
 OR NEW.billing_onboarding_id IS DISTINCT FROM OLD.billing_onboarding_id OR NEW.billing_issued_count IS DISTINCT FROM OLD.billing_issued_count
 OR (OLD.billing_first_due_on IS NOT NULL AND NEW.data_renovacao IS DISTINCT FROM OLD.data_renovacao)) THEN
   RAISE EXCEPTION 'SAAS_BILLING_USE_COMMAND' USING ERRCODE='42501';
 END IF;
 RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS saas_billing_contract_guard ON public.assinaturas;
CREATE TRIGGER saas_billing_contract_guard BEFORE INSERT OR UPDATE ON public.assinaturas FOR EACH ROW EXECUTE FUNCTION klasse_private.saas_billing_contract_guard();
CREATE OR REPLACE FUNCTION klasse_private.saas_billing_issue(p_subscription uuid)
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE a public.assinaturas%ROWTYPE; n integer; due date; following date; issued integer:=0; months integer;
BEGIN
 SELECT * INTO STRICT a FROM public.assinaturas WHERE id=p_subscription FOR UPDATE;
 IF a.billing_first_due_on IS NULL OR a.billing_contract_end_on IS NULL OR a.status NOT IN ('activa','pendente') OR a.valor_kz<=0 THEN RETURN 0; END IF;
 n:=a.billing_issued_count; months:=CASE WHEN a.ciclo='anual' THEN 12 ELSE 1 END;
 LOOP
   due:=(a.billing_first_due_on+make_interval(months=>n*months))::date;
   following:=(a.billing_first_due_on+make_interval(months=>(n+1)*months))::date;
   EXIT WHEN due>=a.billing_contract_end_on OR issued>=60;
   INSERT INTO public.saas_billing_charges(assinatura_id,escola_id,sequence_no,due_on,period_end,amount_kz)
   VALUES(a.id,a.escola_id,n,due,least(following,a.billing_contract_end_on)-1,a.valor_kz);
   n:=n+1; issued:=issued+1;
 END LOOP;
 UPDATE public.assinaturas SET billing_issued_count=n WHERE id=a.id AND billing_issued_count<>n;
 RETURN issued;
END $$;
REVOKE ALL ON FUNCTION klasse_private.saas_billing_issue(uuid) FROM PUBLIC,anon,authenticated,service_role;
CREATE OR REPLACE FUNCTION klasse_private.saas_billing_refresh_renewal(p_subscription uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE a public.assinaturas%ROWTYPE; due date;
BEGIN
 SELECT * INTO STRICT a FROM public.assinaturas WHERE id=p_subscription FOR UPDATE;
 SELECT min(c.due_on) INTO due FROM public.saas_billing_charges c WHERE c.assinatura_id=a.id
 AND (SELECT b.confirmed FROM klasse_private.saas_billing_balance(c.id) b)<c.amount_kz;
 IF due IS NULL THEN due:=a.billing_contract_end_on; END IF;
 UPDATE public.assinaturas SET data_renovacao=due::timestamp AT TIME ZONE 'Africa/Luanda' WHERE id=a.id;
END $$;
REVOKE ALL ON FUNCTION klasse_private.saas_billing_refresh_renewal(uuid) FROM PUBLIC,anon,authenticated,service_role;
-- Stable, non-fiscal confirmation of a real, fully allocated payment.
CREATE OR REPLACE FUNCTION klasse_private.saas_billing_capture_confirmation(p_payment uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE p public.pagamentos_saas%ROWTYPE; a public.assinaturas%ROWTYPE; school_name text; school_nif text; items jsonb; total bigint;
BEGIN
 SELECT * INTO STRICT p FROM public.pagamentos_saas WHERE id=p_payment FOR UPDATE;
 IF p.status<>'confirmado' OR p.confirmado_em IS NULL OR p.billing_paid_on IS NULL THEN RAISE EXCEPTION 'SAAS_BILLING_CONFIRMATION_INVALID' USING ERRCODE='23514'; END IF;
 IF p.billing_confirmation_snapshot IS NOT NULL THEN RETURN; END IF;
 SELECT * INTO STRICT a FROM public.assinaturas WHERE id=p.assinatura_id AND escola_id=p.escola_id AND billing_first_due_on IS NOT NULL;
 SELECT e.nome,e.nif INTO STRICT school_name,school_nif FROM public.escolas e WHERE id=a.escola_id AND tenant_type='k12';
 SELECT jsonb_agg(jsonb_build_object('due_on',c.due_on,'period_end',c.period_end,'amount_kz',al.amount_kz) ORDER BY c.sequence_no),sum(al.amount_kz)
 INTO items,total FROM public.saas_billing_allocations al JOIN public.saas_billing_charges c ON c.id=al.charge_id
 WHERE al.payment_id=p.id AND c.assinatura_id=a.id AND c.escola_id=a.escola_id AND al.amount_kz=c.amount_kz;
 IF items IS NULL OR total IS DISTINCT FROM p.valor_kz::bigint THEN RAISE EXCEPTION 'SAAS_BILLING_CONFIRMATION_INVALID' USING ERRCODE='23514'; END IF;
 UPDATE public.pagamentos_saas SET billing_confirmation_snapshot=jsonb_build_object(
 'reference','KLS-'||upper(replace(p.id::text,'-','')),'payment_id',p.id,'school_name',school_name,'school_nif',school_nif,
 'plan',a.plano,'method',p.metodo,'amount_kz',p.valor_kz,'paid_on',p.billing_paid_on,'confirmed_at',p.confirmado_em,'charges',items)
 WHERE id=p.id;
END $$;
REVOKE ALL ON FUNCTION klasse_private.saas_billing_capture_confirmation(uuid) FROM PUBLIC,anon,authenticated,service_role;
CREATE OR REPLACE FUNCTION public.saas_billing_confirmation(p_school uuid,p_payment uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE snapshot jsonb;
BEGIN
 IF NOT klasse_private.crm_admin() AND NOT klasse_private.saas_school_billing_access(p_school) THEN RAISE EXCEPTION 'SAAS_BILLING_FORBIDDEN' USING ERRCODE='42501'; END IF;
 SELECT p.billing_confirmation_snapshot INTO snapshot FROM public.pagamentos_saas p JOIN public.assinaturas a ON a.id=p.assinatura_id AND a.escola_id=p.escola_id
 WHERE p.id=p_payment AND p.escola_id=p_school AND p.status='confirmado' AND a.billing_first_due_on IS NOT NULL;
 RETURN snapshot;
END $$;
REVOKE ALL ON FUNCTION public.saas_billing_confirmation(uuid,uuid) FROM PUBLIC,anon,service_role;
GRANT EXECUTE ON FUNCTION public.saas_billing_confirmation(uuid,uuid) TO authenticated;
-- Reuse outbox_events; never accept recipient or message text from browser input.
DROP POLICY IF EXISTS saas_billing_outbox_direct_guard ON public.outbox_events;
CREATE POLICY saas_billing_outbox_direct_guard ON public.outbox_events AS RESTRICTIVE FOR INSERT TO authenticated,anon
 WITH CHECK(event_type<>'saas_billing_email' AND coalesce(dedupe_key,'') NOT LIKE 'saas-billing:%' AND coalesce(idempotency_key,'') NOT LIKE 'saas-billing:%');
-- Existing generic enqueue RPCs also need to reserve the topic/key prefix.
DO $reserve$
DECLARE sig regprocedure; d text; revised text; parameter_name text;
BEGIN
 FOREACH sig IN ARRAY ARRAY['public.enqueue_outbox_event(uuid,text,jsonb,uuid,text)'::regprocedure,'public.enqueue_outbox_event_professor(uuid,text,jsonb,text)'::regprocedure] LOOP
   d:=pg_get_functiondef(sig);
   parameter_name:=CASE WHEN sig::text LIKE '%_professor(%' THEN 'p_event_type' ELSE 'p_topic' END;
   revised:=regexp_replace(d,'\mbegin\M','begin'||chr(10)||'  if '||parameter_name||' = ''saas_billing_email'' or coalesce(p_idempotency_key,'''') like ''saas-billing:%'' then raise exception ''SAAS_BILLING_RESERVED_TOPIC'' using errcode=''42501''; end if;', 'i');
   IF revised=d THEN RAISE EXCEPTION 'SAAS_BILLING_OUTBOX_CONTRACT_CHANGED'; END IF;
   EXECUTE revised;
 END LOOP;
END $reserve$;
CREATE OR REPLACE FUNCTION klasse_private.saas_billing_queue_email(p_school uuid,p_kind text,p_entity uuid,p_milestone integer DEFAULT NULL)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE k text; event_id uuid;
BEGIN
 IF p_kind NOT IN ('confirmed','rejected','charge','renewal') OR p_entity IS NULL OR p_school IS NULL THEN RAISE EXCEPTION 'SAAS_BILLING_EMAIL_INVALID'; END IF;
 k:='saas-billing:'||p_kind||':'||p_entity::text||':'||coalesce(p_milestone::text,'event');
 INSERT INTO public.outbox_events(escola_id,event_type,dedupe_key,idempotency_key,payload)
 VALUES(p_school,'saas_billing_email',k,k,jsonb_build_object('kind',p_kind,'entity_id',p_entity,'milestone',p_milestone))
 ON CONFLICT DO NOTHING RETURNING id INTO event_id;
 RETURN event_id IS NOT NULL;
END $$;
REVOKE ALL ON FUNCTION klasse_private.saas_billing_queue_email(uuid,text,uuid,integer) FROM PUBLIC,anon,authenticated,service_role;
-- Enqueue before the existing daily outbox consumer claims this topic.
CREATE OR REPLACE FUNCTION public.saas_billing_queue_reminders()
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE item record; n integer:=0; today date:=(now() AT TIME ZONE 'Africa/Luanda')::date; milestone integer;
BEGIN
 IF NOT EXISTS(SELECT 1 FROM public.super_admin_commercial_settings WHERE id=true AND auto_reminders_enabled) THEN RETURN 0; END IF;
 FOR item IN SELECT a.id,a.escola_id,a.billing_contract_end_on,c.id charge_id,c.due_on,c.reserved
 FROM public.assinaturas a JOIN public.escolas e ON e.id=a.escola_id AND e.tenant_type='k12' AND e.status IS DISTINCT FROM 'excluida'
 LEFT JOIN LATERAL(
   SELECT c.id,c.due_on,b.reserved FROM public.saas_billing_charges c CROSS JOIN LATERAL klasse_private.saas_billing_balance(c.id)b
   WHERE c.assinatura_id=a.id AND c.escola_id=a.escola_id AND b.confirmed<c.amount_kz ORDER BY c.sequence_no LIMIT 1
 )c ON true
 WHERE a.billing_first_due_on IS NOT NULL AND a.status IN ('activa','pendente') LOOP
   IF item.charge_id IS NOT NULL AND item.reserved=0 THEN
     milestone:=item.due_on-today;
     IF milestone IN (7,3,0,-1,-7) AND klasse_private.saas_billing_queue_email(item.escola_id,'charge',item.charge_id,milestone) THEN n:=n+1; END IF;
   END IF;
   IF item.billing_contract_end_on-today=30 AND klasse_private.saas_billing_queue_email(item.escola_id,'renewal',item.id,30) THEN n:=n+1; END IF;
 END LOOP;
 RETURN n;
END $$;
REVOKE ALL ON FUNCTION public.saas_billing_queue_reminders() FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.saas_billing_queue_reminders() TO service_role;
-- Resolve the event's live authoritative state, then freeze the intended recipient
-- and first attempt time before contacting the email provider.
CREATE OR REPLACE FUNCTION public.saas_billing_email_context(p_event uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE ev public.outbox_events%ROWTYPE; a public.assinaturas%ROWTYPE; p public.pagamentos_saas%ROWTYPE; c public.saas_billing_charges%ROWTYPE;
 kind text; entity_id uuid; milestone integer; expected text; school_name text; recipient text; recipient_id uuid;
 content jsonb; today date:=(now() AT TIME ZONE 'Africa/Luanda')::date; old_dispatch jsonb;
BEGIN
 SELECT * INTO ev FROM public.outbox_events WHERE id=p_event AND event_type='saas_billing_email' AND status='processing' AND locked_by='outbox_worker' FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'SAAS_BILLING_EMAIL_EVENT_INVALID'; END IF;
 kind:=ev.payload->>'kind'; entity_id:=(ev.payload->>'entity_id')::uuid; milestone:=(ev.payload->>'milestone')::integer;
 expected:='saas-billing:'||kind||':'||entity_id::text||':'||coalesce(milestone::text,'event');
 IF ev.dedupe_key IS DISTINCT FROM expected OR ev.idempotency_key IS DISTINCT FROM expected OR kind NOT IN ('confirmed','rejected','charge','renewal') THEN RAISE EXCEPTION 'SAAS_BILLING_EMAIL_EVENT_INVALID'; END IF;
 SELECT e.nome INTO school_name FROM public.escolas e WHERE id=ev.escola_id AND tenant_type='k12' AND status IS DISTINCT FROM 'excluida';
 IF NOT FOUND THEN RETURN jsonb_build_object('skip',true); END IF;
 IF kind IN ('confirmed','rejected') THEN
   SELECT * INTO p FROM public.pagamentos_saas WHERE id=entity_id AND escola_id=ev.escola_id;
   IF NOT FOUND OR milestone IS NOT NULL OR p.billing_proof_path IS NULL OR p.status IS DISTINCT FROM (CASE WHEN kind='confirmed' THEN 'confirmado' ELSE 'falhado' END) THEN RETURN jsonb_build_object('skip',true); END IF;
   SELECT * INTO a FROM public.assinaturas WHERE id=p.assinatura_id AND escola_id=ev.escola_id AND billing_first_due_on IS NOT NULL;
   IF NOT FOUND OR (kind='confirmed' AND p.billing_confirmation_snapshot IS NULL) THEN RETURN jsonb_build_object('skip',true); END IF;
   content:=jsonb_build_object('amount_kz',p.valor_kz,'paid_on',p.billing_paid_on,'reason',p.billing_reject_reason,'payment_id',p.id,'reference',p.billing_confirmation_snapshot->>'reference');
 ELSE
   IF NOT EXISTS(SELECT 1 FROM public.super_admin_commercial_settings WHERE id=true AND auto_reminders_enabled) THEN RETURN jsonb_build_object('skip',true); END IF;
   IF kind='charge' THEN
     SELECT * INTO c FROM public.saas_billing_charges WHERE id=entity_id AND escola_id=ev.escola_id;
     IF NOT FOUND OR milestone NOT IN (7,3,0,-1,-7) OR c.due_on-today IS DISTINCT FROM milestone THEN RETURN jsonb_build_object('skip',true); END IF;
     SELECT * INTO a FROM public.assinaturas WHERE id=c.assinatura_id AND escola_id=ev.escola_id AND status IN ('activa','pendente') AND billing_first_due_on IS NOT NULL;
     IF NOT FOUND OR EXISTS(SELECT 1 FROM public.saas_billing_charges prior CROSS JOIN LATERAL klasse_private.saas_billing_balance(prior.id)b WHERE prior.assinatura_id=a.id AND prior.sequence_no<c.sequence_no AND b.confirmed<prior.amount_kz)
     OR EXISTS(SELECT 1 FROM klasse_private.saas_billing_balance(c.id)b WHERE b.confirmed>0 OR b.reserved>0) THEN RETURN jsonb_build_object('skip',true); END IF;
     content:=jsonb_build_object('amount_kz',c.amount_kz,'due_on',c.due_on,'milestone',milestone);
   ELSE
     SELECT * INTO a FROM public.assinaturas WHERE id=entity_id AND escola_id=ev.escola_id AND status IN ('activa','pendente') AND billing_first_due_on IS NOT NULL;
     IF NOT FOUND OR milestone IS DISTINCT FROM 30 OR a.billing_contract_end_on-today IS DISTINCT FROM 30 THEN RETURN jsonb_build_object('skip',true); END IF;
     content:=jsonb_build_object('contract_end',a.billing_contract_end_on);
   END IF;
 END IF;
 -- Finance first, then current school administrators; verified Auth address only.
 SELECT u.id,lower(btrim(u.email)) INTO recipient_id,recipient
 FROM public.escola_users eu JOIN public.profiles pf ON pf.user_id=eu.user_id JOIN auth.users u ON u.id=eu.user_id
 WHERE eu.escola_id=ev.escola_id AND eu.papel IN ('admin_financeiro','financeiro','admin_escola','admin','staff_admin','diretor')
 AND pf.deleted_at IS NULL AND u.email_confirmed_at IS NOT NULL AND (u.banned_until IS NULL OR u.banned_until<=now())
 AND u.email ~* '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$'
 AND u.email !~* '@[^@]*\.(local|invalid|test|example)$' AND u.email !~* '@example\.(com|net|org)$'
 ORDER BY CASE WHEN eu.papel IN ('admin_financeiro','financeiro') THEN 0 ELSE 1 END,u.id LIMIT 1;
 IF recipient IS NULL THEN RAISE EXCEPTION 'SAAS_BILLING_EMAIL_RECIPIENT_MISSING'; END IF;
 old_dispatch:=ev.payload->'dispatch';
 IF old_dispatch IS NOT NULL THEN
   -- Resend deduplicates for 24 hours only. An ambiguous old delivery needs
   -- operator review rather than an automatic duplicate after the key expires.
   IF (old_dispatch->>'started_at')::timestamptz < now()-interval '23 hours' OR old_dispatch->>'recipient_id' IS DISTINCT FROM recipient_id::text OR old_dispatch->>'email' IS DISTINCT FROM recipient THEN
      RAISE EXCEPTION 'SAAS_BILLING_EMAIL_DELIVERY_REVIEW_REQUIRED';
   END IF;
 ELSE
   UPDATE public.outbox_events SET payload=payload||jsonb_build_object('dispatch',jsonb_build_object('started_at',now(),'recipient_id',recipient_id,'email',recipient)) WHERE id=ev.id;
 END IF;
 RETURN jsonb_build_object('skip',false,'to',recipient,'school_name',school_name,'school_id',ev.escola_id,'kind',kind,'data',content,'idempotency_key',expected);
END $$;
REVOKE ALL ON FUNCTION public.saas_billing_email_context(uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.saas_billing_email_context(uuid) TO service_role;
-- Explicit first due and CRM payment mapping; no inference from date of receipt.
CREATE OR REPLACE FUNCTION public.saas_billing_start(p_subscription uuid,p_first_due date,p_contract_start date,p_contract_months integer,p_crm_allocations jsonb DEFAULT '[]'::jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE a public.assinaturas%ROWTYPE; r public.crm_payment_confirmations%ROWTYPE;
 n integer; pid uuid; v_commission jsonb; v_count integer; v_end date; v_request public.onboarding_requests%ROWTYPE; v_terms jsonb; v_calendar jsonb; entry record; mapping jsonb; expected jsonb; actual jsonb; ids uuid[]:='{}'; imported integer:=0; v_start date; v_finish date;
BEGIN
 IF NOT klasse_private.crm_admin() THEN RAISE EXCEPTION 'SAAS_BILLING_FORBIDDEN' USING ERRCODE='42501'; END IF;
 SELECT * INTO STRICT a FROM public.assinaturas WHERE id=p_subscription;
 PERFORM 1 FROM public.escolas WHERE id=a.escola_id FOR UPDATE;
 SELECT * INTO STRICT a FROM public.assinaturas WHERE id=p_subscription FOR UPDATE;
 IF p_contract_start IS NULL OR p_contract_months IS NULL OR p_contract_months NOT BETWEEN 1 AND 60 THEN RAISE EXCEPTION 'SAAS_BILLING_START_REVIEW_REQUIRED' USING ERRCODE='23514'; END IF;
 IF jsonb_typeof(p_crm_allocations) IS DISTINCT FROM 'array' THEN RAISE EXCEPTION 'SAAS_BILLING_INVALID_ALLOCATION' USING ERRCODE='22023'; END IF;
 IF jsonb_array_length(p_crm_allocations)>120 THEN RAISE EXCEPTION 'SAAS_BILLING_INVALID_ALLOCATION' USING ERRCODE='22023'; END IF;
 v_end:=(p_contract_start+make_interval(months=>p_contract_months))::date;
 IF NOT EXISTS(SELECT 1 FROM public.escolas e WHERE e.id=a.escola_id AND e.tenant_type='k12')
 OR a.status NOT IN ('activa','pendente') OR a.metodo_pagamento<>'transferencia' OR a.valor_kz<=0
 OR p_contract_start IS NULL OR p_contract_months IS NULL OR p_contract_months NOT BETWEEN 1 AND 60
 OR (a.ciclo='anual' AND p_contract_months%12<>0)
 OR p_first_due IS NULL OR p_first_due<p_contract_start OR p_first_due>=v_end
 OR p_first_due<(now() AT TIME ZONE 'Africa/Luanda')::date-365
 OR p_first_due>(now() AT TIME ZONE 'Africa/Luanda')::date+365
 THEN RAISE EXCEPTION 'SAAS_BILLING_START_REVIEW_REQUIRED' USING ERRCODE='23514'; END IF;
 IF a.billing_first_due_on IS NOT NULL THEN
   IF a.billing_first_due_on IS DISTINCT FROM p_first_due OR a.billing_contract_start_on IS DISTINCT FROM p_contract_start OR a.billing_contract_months IS DISTINCT FROM p_contract_months
   THEN RAISE EXCEPTION 'SAAS_BILLING_START_CONFLICT' USING ERRCODE='23514'; END IF;
   SELECT coalesce(jsonb_agg(jsonb_build_object('payment_id',q.crm_payment_confirmation_id,'allocations',q.allocations) ORDER BY q.crm_payment_confirmation_id),'[]'::jsonb) INTO actual
   FROM (SELECT p.crm_payment_confirmation_id,jsonb_agg(jsonb_build_object('sequence_no',c.sequence_no,'amount_kz',al.amount_kz) ORDER BY c.sequence_no) allocations
    FROM public.pagamentos_saas p JOIN public.saas_billing_allocations al ON al.payment_id=p.id JOIN public.saas_billing_charges c ON c.id=al.charge_id
    WHERE p.assinatura_id=a.id AND p.crm_payment_confirmation_id IS NOT NULL GROUP BY p.crm_payment_confirmation_id) q;
   SELECT coalesce(jsonb_agg(jsonb_build_object('payment_id',x.payment_id,'allocations',(SELECT jsonb_agg(jsonb_build_object('sequence_no',v.sequence_no,'amount_kz',v.amount_kz) ORDER BY v.sequence_no) FROM jsonb_to_recordset(x.allocations) v(sequence_no integer,amount_kz integer))) ORDER BY x.payment_id),'[]'::jsonb) INTO expected FROM jsonb_to_recordset(p_crm_allocations) x(payment_id uuid,allocations jsonb);
   IF actual IS DISTINCT FROM expected THEN RAISE EXCEPTION 'SAAS_BILLING_START_CONFLICT' USING ERRCODE='23514'; END IF;
   RETURN jsonb_build_object('ok',true,'already_started',true);
 END IF;
 -- Linked CRM terms are authoritative. Do not permit a different schedule or price.
 SELECT count(*) INTO n FROM public.onboarding_requests o WHERE o.escola_id=a.escola_id AND o.status='activo' AND NOT o.crm_intake_only;
 IF n>1 THEN RAISE EXCEPTION 'SAAS_BILLING_CRM_RECONCILIATION_REQUIRED' USING ERRCODE='23514'; END IF;
 IF n=1 THEN
   SELECT * INTO STRICT v_request FROM public.onboarding_requests o WHERE o.escola_id=a.escola_id AND o.status='activo' AND NOT o.crm_intake_only;
   v_terms:=v_request.condicoes_publicadas; v_calendar:=v_terms->'calendario_contrato';
   IF jsonb_typeof(v_calendar) IS DISTINCT FROM 'object' OR v_terms->>'plano' IS DISTINCT FROM a.plano::text
   OR v_terms->>'mensalidade_kz' IS DISTINCT FROM a.valor_kz::text OR a.ciclo<>'mensal'
   OR v_calendar->>'inicio' IS DISTINCT FROM p_contract_start::text
   OR v_calendar->>'primeiro_vencimento' IS DISTINCT FROM p_first_due::text
   OR v_calendar->>'meses' IS DISTINCT FROM p_contract_months::text
   OR p_first_due<p_contract_start+coalesce((v_terms->>'dias_teste')::integer,0)
   THEN RAISE EXCEPTION 'SAAS_BILLING_CRM_TERMS_MISMATCH' USING ERRCODE='23514'; END IF;
 END IF;
 PERFORM 1 FROM public.crm_leads l WHERE EXISTS(SELECT 1 FROM public.onboarding_requests o WHERE o.escola_id=a.escola_id AND o.crm_lead_id=l.id) ORDER BY l.id FOR UPDATE;
 SELECT count(*) INTO n FROM public.assinaturas WHERE escola_id=a.escola_id AND status<>'cancelada';
 IF n<>1 OR EXISTS(SELECT 1 FROM public.pagamentos_saas WHERE escola_id=a.escola_id) THEN
   RAISE EXCEPTION 'SAAS_BILLING_LEGACY_RECONCILIATION_REQUIRED' USING ERRCODE='23514';
 END IF;
 -- No automatic activation-fee invoicing; preserve all CRM records.
 SELECT count(*) INTO v_count FROM public.crm_payment_confirmations x
 WHERE x.kind='mensalidade' AND x.voided_at IS NULL AND EXISTS(SELECT 1 FROM public.onboarding_requests o WHERE o.escola_id=a.escola_id AND o.crm_lead_id=x.crm_lead_id);
 IF v_count<>jsonb_array_length(p_crm_allocations) THEN RAISE EXCEPTION 'SAAS_BILLING_CRM_RECONCILIATION_REQUIRED' USING ERRCODE='23514'; END IF;
 UPDATE public.assinaturas SET billing_first_due_on=p_first_due,billing_contract_start_on=p_contract_start,billing_contract_months=p_contract_months,billing_contract_end_on=v_end,billing_onboarding_id=v_request.id WHERE id=a.id;
 PERFORM klasse_private.saas_billing_issue(a.id);
 FOR entry IN SELECT x.* FROM jsonb_to_recordset(p_crm_allocations) x(payment_id uuid,allocations jsonb)
 ORDER BY (SELECT min(y.sequence_no) FROM jsonb_to_recordset(x.allocations) y(sequence_no integer)),x.payment_id LOOP
   IF entry.payment_id IS NULL OR entry.payment_id=ANY(ids) OR jsonb_typeof(entry.allocations) IS DISTINCT FROM 'array' THEN RAISE EXCEPTION 'SAAS_BILLING_INVALID_ALLOCATION' USING ERRCODE='22023'; END IF;
   IF jsonb_array_length(entry.allocations) NOT BETWEEN 1 AND 60 THEN RAISE EXCEPTION 'SAAS_BILLING_INVALID_ALLOCATION' USING ERRCODE='22023'; END IF;
   ids:=array_append(ids,entry.payment_id);
   SELECT x.* INTO r FROM public.crm_payment_confirmations x WHERE x.id=entry.payment_id AND x.kind='mensalidade'
    AND x.voided_at IS NULL AND EXISTS(SELECT 1 FROM public.onboarding_requests o WHERE o.escola_id=a.escola_id AND o.crm_lead_id=x.crm_lead_id) FOR UPDATE;
   IF NOT FOUND OR r.amount_kz NOT BETWEEN 1 AND 2147483647 OR EXISTS(SELECT 1 FROM public.partner_commissions pc WHERE pc.crm_lead_id=r.crm_lead_id AND pc.tipo='recorrente' AND pc.pagamento_saas_id IS NULL) THEN RAISE EXCEPTION 'SAAS_BILLING_CRM_AMOUNT_OR_OWNER_MISMATCH' USING ERRCODE='23514'; END IF;
   SELECT jsonb_agg(jsonb_build_object('charge_id',c.id,'amount_kz',x.amount_kz) ORDER BY c.id),count(*),min(c.due_on),max(c.period_end)
   INTO mapping,n,v_start,v_finish FROM jsonb_to_recordset(entry.allocations) x(sequence_no integer,amount_kz integer)
    JOIN public.saas_billing_charges c ON c.assinatura_id=a.id AND c.sequence_no=x.sequence_no;
   IF n<>jsonb_array_length(entry.allocations) OR n=0 THEN RAISE EXCEPTION 'SAAS_BILLING_CHARGE_UNAVAILABLE' USING ERRCODE='23514'; END IF;
   INSERT INTO public.pagamentos_saas(assinatura_id,escola_id,valor_kz,metodo,status,referencia_ext,confirmado_por,confirmado_em,periodo_inicio,periodo_fim,crm_payment_confirmation_id,billing_paid_on)
   VALUES(a.id,a.escola_id,r.amount_kz::integer,'transferencia','confirmado',r.reference,r.confirmed_by,r.confirmed_at,v_start,v_finish,r.id,r.paid_on) RETURNING id INTO pid;
   PERFORM klasse_private.saas_billing_allocate(pid,mapping);
   PERFORM klasse_private.saas_billing_capture_confirmation(pid);
   v_commission:=public.generate_partner_commission_for_saas_payment(pid,auth.uid());
   IF coalesce((v_commission->>'ok')::boolean,false) IS NOT TRUE THEN RAISE EXCEPTION 'SAAS_BILLING_COMMISSION_FAILED'; END IF;
   imported:=imported+1;
 END LOOP;
 IF imported>0 AND NOT EXISTS(SELECT 1 FROM public.saas_billing_charges c WHERE c.assinatura_id=a.id AND c.sequence_no=0 AND (SELECT b.confirmed FROM klasse_private.saas_billing_balance(c.id)b)<c.amount_kz) THEN
   UPDATE public.assinaturas SET status='activa' WHERE id=a.id AND status='pendente';
 END IF;
 PERFORM klasse_private.saas_billing_refresh_renewal(a.id);
 RETURN jsonb_build_object('ok',true,'imported_count',imported);
END $$;
REVOKE ALL ON FUNCTION public.saas_billing_start(uuid,date,date,integer,jsonb) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.saas_billing_start(uuid,date,date,integer,jsonb) TO authenticated;
-- No post-provision edits to the published terms of a managed contract.
CREATE OR REPLACE FUNCTION klasse_private.saas_billing_terms_guard()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF NEW.condicoes_publicadas IS DISTINCT FROM OLD.condicoes_publicadas AND OLD.escola_id IS NOT NULL THEN
   PERFORM 1 FROM public.escolas WHERE id=OLD.escola_id FOR UPDATE;
   IF EXISTS(SELECT 1 FROM public.assinaturas a WHERE a.billing_onboarding_id=OLD.id AND a.billing_first_due_on IS NOT NULL) THEN
     RAISE EXCEPTION 'SAAS_BILLING_CONTRACT_AMENDMENT_REQUIRED' USING ERRCODE='23514';
   END IF;
 END IF;
 RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS z_saas_billing_terms_guard ON public.onboarding_requests;
CREATE TRIGGER z_saas_billing_terms_guard BEFORE UPDATE ON public.onboarding_requests FOR EACH ROW EXECUTE FUNCTION klasse_private.saas_billing_terms_guard();
CREATE OR REPLACE FUNCTION public.saas_billing_start_from_onboarding(p_request uuid,p_school uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE r public.onboarding_requests%ROWTYPE; a public.assinaturas%ROWTYPE; cal jsonb; cnt integer;
BEGIN
 IF NOT klasse_private.crm_admin() THEN RAISE EXCEPTION 'SAAS_BILLING_FORBIDDEN' USING ERRCODE='42501'; END IF;
 PERFORM 1 FROM public.escolas WHERE id=p_school FOR UPDATE;
 SELECT * INTO r FROM public.onboarding_requests WHERE id=p_request AND escola_id=p_school AND status='activo' AND NOT crm_intake_only;
 IF NOT FOUND THEN RETURN jsonb_build_object('status','pending_review'); END IF;
 SELECT count(*) INTO cnt FROM public.assinaturas WHERE escola_id=p_school AND status<>'cancelada';
 IF cnt<>1 THEN RETURN jsonb_build_object('status','pending_review'); END IF;
 SELECT * INTO STRICT a FROM public.assinaturas WHERE escola_id=p_school AND status<>'cancelada' FOR UPDATE;
 IF a.billing_first_due_on IS NOT NULL THEN RETURN jsonb_build_object('status',CASE WHEN a.billing_onboarding_id=r.id THEN 'already_started' ELSE 'pending_review' END); END IF;
 cal:=r.condicoes_publicadas->'calendario_contrato';
 IF jsonb_typeof(cal) IS DISTINCT FROM 'object' OR a.valor_kz<=0 OR a.metodo_pagamento<>'transferencia'
 OR EXISTS(SELECT 1 FROM public.crm_payment_confirmations p WHERE p.crm_lead_id=r.crm_lead_id AND p.kind='mensalidade' AND p.voided_at IS NULL)
 OR EXISTS(SELECT 1 FROM public.pagamentos_saas p WHERE p.escola_id=p_school)
 THEN RETURN jsonb_build_object('status','pending_review'); END IF;
 PERFORM public.saas_billing_start(a.id,(cal->>'primeiro_vencimento')::date,(cal->>'inicio')::date,(cal->>'meses')::integer,'[]'::jsonb);
 RETURN jsonb_build_object('status','started');
END $$;
REVOKE ALL ON FUNCTION public.saas_billing_start_from_onboarding(uuid,uuid) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.saas_billing_start_from_onboarding(uuid,uuid) TO authenticated;
-- An existing CRM confirmation cannot be voided or rewritten once allocated
-- until a compensating, auditable reversal is implemented.
CREATE OR REPLACE FUNCTION klasse_private.saas_billing_crm_guard()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF TG_OP='INSERT' THEN
   PERFORM 1 FROM public.crm_leads WHERE id=NEW.crm_lead_id FOR UPDATE;
   IF NEW.kind='mensalidade' AND EXISTS(SELECT 1 FROM public.onboarding_requests o JOIN public.assinaturas a ON a.escola_id=o.escola_id
     WHERE o.crm_lead_id=NEW.crm_lead_id AND a.billing_first_due_on IS NOT NULL AND a.status<>'cancelada') THEN
     RAISE EXCEPTION 'SAAS_BILLING_RECORD_PAYMENT_IN_SUBSCRIPTION' USING ERRCODE='23514';
   END IF;
   RETURN NEW;
 END IF;
 IF EXISTS(SELECT 1 FROM public.pagamentos_saas WHERE crm_payment_confirmation_id=OLD.id) THEN
   RAISE EXCEPTION 'SAAS_BILLING_CRM_REVERSAL_REQUIRED' USING ERRCODE='23514';
 END IF;
 IF TG_OP='DELETE' THEN RETURN OLD; END IF;
 RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS saas_billing_crm_guard ON public.crm_payment_confirmations;
CREATE TRIGGER saas_billing_crm_guard BEFORE INSERT OR UPDATE OR DELETE ON public.crm_payment_confirmations FOR EACH ROW EXECUTE FUNCTION klasse_private.saas_billing_crm_guard();
CREATE OR REPLACE FUNCTION public.saas_billing_issue_due()
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE item record; n integer:=0;
BEGIN
 FOR item IN SELECT id FROM public.assinaturas WHERE billing_first_due_on IS NOT NULL AND status IN ('activa','pendente') ORDER BY id LOOP
   n:=n+klasse_private.saas_billing_issue(item.id);
 END LOOP;
 RETURN n;
END $$;
REVOKE ALL ON FUNCTION public.saas_billing_issue_due() FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.saas_billing_issue_due() TO service_role;
CREATE OR REPLACE FUNCTION public.saas_billing_submit(p_subscription uuid,p_payment uuid,p_allocations jsonb,p_proof_path text,p_paid_on date)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE a public.assinaturas%ROWTYPE; existing public.pagamentos_saas%ROWTYPE; n integer; total bigint; start_on date; end_on date; previous jsonb; normalized jsonb;
BEGIN
 SELECT * INTO a FROM public.assinaturas WHERE id=p_subscription;
 IF NOT FOUND OR NOT klasse_private.saas_school_billing_access(a.escola_id) THEN RAISE EXCEPTION 'SAAS_BILLING_FORBIDDEN' USING ERRCODE='42501'; END IF;
 SELECT * INTO STRICT a FROM public.assinaturas WHERE id=p_subscription FOR UPDATE;
 IF a.billing_first_due_on IS NULL OR a.status='cancelada' OR a.metodo_pagamento<>'transferencia'
 OR p_payment IS NULL OR jsonb_typeof(p_allocations) IS DISTINCT FROM 'array'
 OR p_paid_on IS NULL OR p_paid_on>(now() AT TIME ZONE 'Africa/Luanda')::date
 OR p_proof_path IS NULL OR p_proof_path NOT IN (
 a.escola_id::text||'/saas/'||p_payment::text||'/proof.pdf',
 a.escola_id::text||'/saas/'||p_payment::text||'/proof.png',
 a.escola_id::text||'/saas/'||p_payment::text||'/proof.jpg')
 THEN RAISE EXCEPTION 'SAAS_BILLING_INVALID_SUBMISSION' USING ERRCODE='22023'; END IF;
 IF jsonb_array_length(p_allocations) NOT BETWEEN 1 AND 60 THEN RAISE EXCEPTION 'SAAS_BILLING_INVALID_ALLOCATION' USING ERRCODE='22023'; END IF;
 SELECT jsonb_agg(jsonb_build_object('charge_id',x.charge_id,'amount_kz',x.amount_kz) ORDER BY x.charge_id),sum(x.amount_kz) INTO normalized,total FROM jsonb_to_recordset(p_allocations) x(charge_id uuid,amount_kz integer);
 IF total IS NULL OR total NOT BETWEEN 1 AND 2147483647 THEN RAISE EXCEPTION 'SAAS_BILLING_INVALID_ALLOCATION' USING ERRCODE='22023'; END IF;
 SELECT * INTO existing FROM public.pagamentos_saas WHERE id=p_payment;
 IF FOUND THEN
   SELECT jsonb_agg(jsonb_build_object('charge_id',charge_id,'amount_kz',amount_kz) ORDER BY charge_id) INTO previous FROM public.saas_billing_allocations WHERE payment_id=p_payment;
   IF existing.assinatura_id IS DISTINCT FROM a.id OR existing.escola_id IS DISTINCT FROM a.escola_id
   OR existing.billing_proof_path IS DISTINCT FROM p_proof_path OR existing.billing_paid_on IS DISTINCT FROM p_paid_on OR previous IS DISTINCT FROM normalized
   THEN RAISE EXCEPTION 'SAAS_BILLING_RETRY_CONFLICT' USING ERRCODE='23514'; END IF;
   RETURN jsonb_build_object('ok',true,'payment_id',p_payment,'status',existing.status);
 END IF;
 IF NOT EXISTS(SELECT 1 FROM storage.objects o WHERE o.bucket_id='billing-proofs' AND o.name=p_proof_path
 AND o.owner_id=auth.uid()::text AND (o.metadata->>'size')~'^[0-9]{1,9}$'
 AND (o.metadata->>'size')::bigint BETWEEN 1 AND 10485760 AND o.metadata->>'mimetype' IN ('application/pdf','image/png','image/jpeg'))
 THEN RAISE EXCEPTION 'SAAS_BILLING_PROOF_NOT_FOUND' USING ERRCODE='23514'; END IF;
 SELECT count(*),min(c.due_on),max(c.period_end) INTO n,start_on,end_on FROM jsonb_to_recordset(normalized) x(charge_id uuid,amount_kz integer)
 JOIN public.saas_billing_charges c ON c.id=x.charge_id AND c.assinatura_id=a.id AND c.escola_id=a.escola_id;
 IF n<>jsonb_array_length(normalized) THEN RAISE EXCEPTION 'SAAS_BILLING_CHARGE_UNAVAILABLE' USING ERRCODE='23514'; END IF;
 INSERT INTO public.pagamentos_saas(id,assinatura_id,escola_id,valor_kz,metodo,status,billing_proof_path,billing_paid_on,periodo_inicio,periodo_fim)
 VALUES(p_payment,a.id,a.escola_id,total::integer,'transferencia','pendente',p_proof_path,p_paid_on,start_on,end_on);
 PERFORM klasse_private.saas_billing_allocate(p_payment,normalized);
 RETURN jsonb_build_object('ok',true,'payment_id',p_payment,'status','pendente');
END $$;
REVOKE ALL ON FUNCTION public.saas_billing_submit(uuid,uuid,jsonb,text,date) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.saas_billing_submit(uuid,uuid,jsonb,text,date) TO authenticated;
CREATE OR REPLACE FUNCTION public.saas_billing_review(p_subscription uuid,p_payment uuid,p_confirm boolean,p_reason text DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE a public.assinaturas%ROWTYPE; p public.pagamentos_saas%ROWTYPE; target text; commission jsonb;
BEGIN
 IF NOT klasse_private.crm_admin() OR p_confirm IS NULL THEN RAISE EXCEPTION 'SAAS_BILLING_FORBIDDEN' USING ERRCODE='42501'; END IF;
 SELECT * INTO STRICT a FROM public.assinaturas WHERE id=p_subscription;
 PERFORM 1 FROM public.escolas WHERE id=a.escola_id FOR UPDATE;
 SELECT * INTO STRICT a FROM public.assinaturas WHERE id=p_subscription FOR UPDATE;
 SELECT * INTO p FROM public.pagamentos_saas WHERE id=p_payment AND assinatura_id=a.id AND escola_id=a.escola_id FOR UPDATE;
 IF NOT FOUND OR a.billing_first_due_on IS NULL OR p.billing_proof_path IS NULL OR
 NOT EXISTS(SELECT 1 FROM public.saas_billing_allocations WHERE payment_id=p.id) THEN RAISE EXCEPTION 'SAAS_BILLING_PAYMENT_NOT_FOUND' USING ERRCODE='23514'; END IF;
 target:=CASE WHEN p_confirm THEN 'confirmado' ELSE 'falhado' END;
 IF p.status=target THEN RETURN jsonb_build_object('ok',true,'already_reviewed',true); END IF;
 IF p.status<>'pendente' THEN RAISE EXCEPTION 'SAAS_BILLING_PAYMENT_ALREADY_REVIEWED' USING ERRCODE='23514'; END IF;
 IF NOT p_confirm AND (nullif(btrim(p_reason),'') IS NULL OR length(p_reason)>500) THEN RAISE EXCEPTION 'SAAS_BILLING_REJECTION_REASON_REQUIRED' USING ERRCODE='22023'; END IF;
 UPDATE public.pagamentos_saas SET status=target,confirmado_por=auth.uid(),confirmado_em=now(),billing_reject_reason=CASE WHEN p_confirm THEN NULL ELSE btrim(p_reason) END WHERE id=p.id;
 IF p_confirm THEN
   PERFORM klasse_private.saas_billing_capture_confirmation(p.id);
   IF a.status='pendente' AND EXISTS(SELECT 1 FROM public.saas_billing_charges c WHERE c.assinatura_id=a.id AND c.sequence_no=0 AND (SELECT b.confirmed FROM klasse_private.saas_billing_balance(c.id)b)=c.amount_kz) THEN UPDATE public.assinaturas SET status='activa' WHERE id=a.id; END IF;
   commission:=public.generate_partner_commission_for_saas_payment(p.id,auth.uid());
   IF coalesce((commission->>'ok')::boolean,false) IS NOT TRUE THEN RAISE EXCEPTION 'SAAS_BILLING_COMMISSION_FAILED'; END IF;
   PERFORM klasse_private.saas_billing_issue(a.id);
   PERFORM klasse_private.saas_billing_refresh_renewal(a.id);
 END IF;
 INSERT INTO public.audit_logs(escola_id,user_id,acao,entity,entity_id,details)
 VALUES(a.escola_id,auth.uid(),CASE WHEN p_confirm THEN 'BILLING_RECEIPT_CONFIRMED' ELSE 'BILLING_RECEIPT_REJECTED' END,'pagamentos_saas',p.id::text,jsonb_build_object('assinatura_id',a.id,'status',target,'amount_kz',p.valor_kz));
 -- Durable enqueue is in the same DB transaction; provider delivery is not.
 PERFORM klasse_private.saas_billing_queue_email(a.escola_id,CASE WHEN p_confirm THEN 'confirmed' ELSE 'rejected' END,p.id,NULL);
 RETURN jsonb_build_object('ok',true,'status',target,'partner_commission',commission);
END $$;
REVOKE ALL ON FUNCTION public.saas_billing_review(uuid,uuid,boolean,text) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.saas_billing_review(uuid,uuid,boolean,text) TO authenticated;
-- Explicit renewal after expiry. Preserve the old contract and its evidence.
-- Outstanding obligations are not discarded; this conservative first version
-- requires a settled previous term and no pending transfers.
CREATE OR REPLACE FUNCTION public.saas_billing_renew(p_subscription uuid,p_months integer,p_plan public.app_plan_tier,p_amount integer,p_reference text,p_start_on date,p_first_due date)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE a public.assinaturas%ROWTYPE; successor public.assinaturas%ROWTYPE; nid uuid; start_on date; end_on date;
BEGIN
 IF NOT klasse_private.crm_admin() THEN RAISE EXCEPTION 'SAAS_BILLING_FORBIDDEN' USING ERRCODE='42501'; END IF;
 IF p_start_on IS NULL OR p_first_due IS NULL OR p_months IS NULL OR p_months NOT BETWEEN 1 AND 60 OR p_plan IS NULL OR p_amount IS NULL OR p_amount NOT BETWEEN 1 AND 100000000 OR nullif(btrim(p_reference),'') IS NULL OR length(p_reference)>200 THEN RAISE EXCEPTION 'SAAS_BILLING_RENEWAL_INVALID' USING ERRCODE='22023'; END IF;
 SELECT * INTO STRICT a FROM public.assinaturas WHERE id=p_subscription;
 PERFORM 1 FROM public.escolas WHERE id=a.escola_id FOR UPDATE;
 SELECT * INTO STRICT a FROM public.assinaturas WHERE id=p_subscription FOR UPDATE;
 SELECT * INTO successor FROM public.assinaturas WHERE billing_previous_contract_id=a.id;
 IF FOUND THEN
   IF successor.billing_contract_months IS DISTINCT FROM p_months OR successor.plano IS DISTINCT FROM p_plan OR successor.valor_kz IS DISTINCT FROM p_amount OR successor.billing_renewal_reference IS DISTINCT FROM btrim(p_reference) OR successor.billing_contract_start_on IS DISTINCT FROM p_start_on OR successor.billing_first_due_on IS DISTINCT FROM p_first_due THEN RAISE EXCEPTION 'SAAS_BILLING_RENEWAL_CONFLICT' USING ERRCODE='23514'; END IF;
   RETURN jsonb_build_object('ok',true,'subscription_id',successor.id,'already_renewed',true);
 END IF;
 IF a.billing_contract_end_on IS NULL OR a.billing_contract_end_on>(now() AT TIME ZONE 'Africa/Luanda')::date OR a.status NOT IN ('activa','pendente') OR a.ciclo<>'mensal' OR a.metodo_pagamento<>'transferencia'
 OR NOT EXISTS(SELECT 1 FROM public.escolas e WHERE e.id=a.escola_id AND e.tenant_type='k12') OR (SELECT count(*) FROM public.assinaturas WHERE escola_id=a.escola_id AND status<>'cancelada')<>1
 THEN RAISE EXCEPTION 'SAAS_BILLING_RENEWAL_NOT_DUE' USING ERRCODE='23514'; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.saas_billing_charges WHERE assinatura_id=a.id) OR EXISTS(SELECT 1 FROM public.saas_billing_charges c WHERE c.assinatura_id=a.id AND (SELECT b.confirmed FROM klasse_private.saas_billing_balance(c.id)b)<c.amount_kz) OR EXISTS(SELECT 1 FROM public.pagamentos_saas WHERE assinatura_id=a.id AND status='pendente') THEN RAISE EXCEPTION 'SAAS_BILLING_RENEWAL_UNSETTLED' USING ERRCODE='23514'; END IF;
 start_on:=p_start_on;
 end_on:=(start_on+make_interval(months=>p_months))::date;
 IF start_on<a.billing_contract_end_on OR start_on>(now() AT TIME ZONE 'Africa/Luanda')::date OR p_first_due<start_on OR p_first_due>=end_on THEN RAISE EXCEPTION 'SAAS_BILLING_RENEWAL_INVALID' USING ERRCODE='22023'; END IF;
 UPDATE public.assinaturas SET status='cancelada' WHERE id=a.id;
 INSERT INTO public.assinaturas(escola_id,plano,ciclo,status,metodo_pagamento,data_inicio,data_renovacao,valor_kz,origem_registo,motivo_origem,billing_previous_contract_id,billing_renewal_reference)
 VALUES(a.escola_id,p_plan,'mensal','activa','transferencia',start_on::timestamp AT TIME ZONE 'Africa/Luanda',start_on::timestamp AT TIME ZONE 'Africa/Luanda',p_amount,'manual','Renovação contratual',a.id,btrim(p_reference)) RETURNING id INTO nid;
 UPDATE public.assinaturas SET billing_first_due_on=p_first_due,billing_contract_start_on=start_on,billing_contract_months=p_months,billing_contract_end_on=end_on WHERE id=nid;
 PERFORM klasse_private.saas_billing_issue(nid);
 PERFORM klasse_private.saas_billing_refresh_renewal(nid);
 INSERT INTO public.audit_logs(escola_id,user_id,acao,entity,entity_id,details) VALUES(a.escola_id,auth.uid(),'BILLING_CONTRACT_RENEWED','assinaturas',nid::text,jsonb_build_object('previous_contract_id',a.id,'start',start_on,'end',end_on,'amount_kz',p_amount,'reference',btrim(p_reference)));
 RETURN jsonb_build_object('ok',true,'subscription_id',nid);
END $$;
REVOKE ALL ON FUNCTION public.saas_billing_renew(uuid,integer,public.app_plan_tier,integer,text,date,date) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.saas_billing_renew(uuid,integer,public.app_plan_tier,integer,text,date,date) TO authenticated;
CREATE OR REPLACE FUNCTION public.saas_billing_workspace(p_school uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE a public.assinaturas%ROWTYPE; n integer; charges jsonb; payments jsonb; bank jsonb; crm jsonb:='[]'::jsonb; v_calendar jsonb; contracts jsonb; today date:=(now() AT TIME ZONE 'Africa/Luanda')::date;
BEGIN
 IF NOT klasse_private.crm_admin() AND NOT klasse_private.saas_school_billing_access(p_school) THEN RAISE EXCEPTION 'SAAS_BILLING_FORBIDDEN' USING ERRCODE='42501'; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.escolas e WHERE e.id=p_school AND e.tenant_type='k12') THEN RETURN jsonb_build_object('state','not_applicable'); END IF;
 SELECT count(*) INTO n FROM public.assinaturas WHERE escola_id=p_school AND status<>'cancelada';
 IF n>1 THEN RETURN jsonb_build_object('state','reconciliation_required'); END IF;
 SELECT * INTO a FROM public.assinaturas WHERE escola_id=p_school AND status<>'cancelada';
 IF NOT FOUND THEN RETURN jsonb_build_object('state','no_subscription'); END IF;
 SELECT coalesce(jsonb_agg(jsonb_build_object('id',c.id,'due_on',c.due_on,'period_end',c.period_end,'amount_kz',c.amount_kz,'subscription_id',c.assinatura_id,'confirmed_kz',b.confirmed,'pending_kz',b.reserved,'remaining_kz',c.amount_kz-b.confirmed,'available_kz',c.amount_kz-b.confirmed-b.reserved,'status',
 CASE WHEN b.confirmed=c.amount_kz THEN 'paid'
 WHEN b.reserved>0 THEN 'pending'
 WHEN c.due_on<today THEN 'overdue' WHEN c.due_on>today THEN 'future' ELSE 'open' END) ORDER BY c.due_on),'[]'::jsonb) INTO charges
 FROM public.saas_billing_charges c CROSS JOIN LATERAL klasse_private.saas_billing_balance(c.id)b WHERE c.escola_id=p_school AND (c.assinatura_id=a.id OR EXISTS(SELECT 1 FROM public.assinaturas z WHERE z.id=c.assinatura_id AND z.billing_contract_end_on IS NOT NULL AND z.status='cancelada'));
 SELECT coalesce(jsonb_agg(jsonb_build_object('id',p.id,'status',p.status,'valor_kz',p.valor_kz,'created_at',p.created_at,'periodo_inicio',p.periodo_inicio,'periodo_fim',p.periodo_fim,'proof_path',coalesce(p.billing_proof_path,CASE WHEN split_part(p.comprovativo_url,'/storage/v1/object/public/billing-proofs/',2) LIKE p.escola_id::text||'/%' THEN split_part(p.comprovativo_url,'/storage/v1/object/public/billing-proofs/',2) END),'from_crm',p.crm_payment_confirmation_id IS NOT NULL,'paid_on',p.billing_paid_on,'reject_reason',p.billing_reject_reason,'confirmation_available',p.status='confirmado' AND p.billing_confirmation_snapshot IS NOT NULL,'charge_ids',coalesce((SELECT jsonb_agg(al.charge_id) FROM public.saas_billing_allocations al WHERE al.payment_id=p.id),'[]'::jsonb),'allocations',coalesce((SELECT jsonb_agg(jsonb_build_object('charge_id',al.charge_id,'amount_kz',al.amount_kz)) FROM public.saas_billing_allocations al WHERE al.payment_id=p.id),'[]'::jsonb)) ORDER BY p.created_at DESC),'[]'::jsonb) INTO payments
 FROM public.pagamentos_saas p WHERE p.escola_id=a.escola_id AND (p.assinatura_id=a.id OR EXISTS(SELECT 1 FROM public.assinaturas z WHERE z.id=p.assinatura_id AND z.billing_contract_end_on IS NOT NULL AND z.status='cancelada'));
 SELECT coalesce(jsonb_agg(jsonb_build_object('id',z.id,'plano',z.plano,'valor_kz',z.valor_kz,'inicio',z.billing_contract_start_on,'fim',z.billing_contract_end_on) ORDER BY z.billing_contract_start_on DESC),'[]'::jsonb) INTO contracts FROM public.assinaturas z WHERE z.escola_id=p_school AND z.billing_contract_end_on IS NOT NULL AND z.status='cancelada';
 SELECT jsonb_build_object('banco',s.banco,'titular',s.titular_conta,'iban',s.iban,'conta',s.numero_conta,'kwik',s.kwik_chave) INTO bank FROM public.super_admin_commercial_settings s WHERE s.id=true;
 IF klasse_private.crm_admin() AND a.billing_first_due_on IS NULL THEN
 SELECT coalesce(jsonb_agg(jsonb_build_object('id',x.id,'amount_kz',x.amount_kz,'paid_on',x.paid_on,'reference',x.reference) ORDER BY x.paid_on),'[]'::jsonb) INTO crm
 FROM public.crm_payment_confirmations x WHERE x.kind='mensalidade' AND x.voided_at IS NULL AND EXISTS(SELECT 1 FROM public.onboarding_requests o WHERE o.escola_id=p_school AND o.crm_lead_id=x.crm_lead_id);
 END IF;
 IF a.billing_first_due_on IS NULL THEN
 SELECT o.condicoes_publicadas->'calendario_contrato' INTO v_calendar FROM public.onboarding_requests o WHERE o.escola_id=p_school AND o.status='activo' AND NOT o.crm_intake_only ORDER BY o.id LIMIT 1;
 END IF;
 RETURN jsonb_build_object('state',CASE WHEN a.billing_first_due_on IS NULL THEN 'not_started' ELSE 'ready' END,
 'subscription',jsonb_build_object('id',a.id,'plano',a.plano,'ciclo',a.ciclo,'status',a.status,'valor_kz',a.valor_kz,'metodo_pagamento',a.metodo_pagamento,'data_renovacao',a.data_renovacao,'contract_start',a.billing_contract_start_on,'contract_end',a.billing_contract_end_on,'contract_months',a.billing_contract_months,'first_due',a.billing_first_due_on,'contract_expired',a.billing_contract_end_on<=today,'payment_reference','KLASSE-'||upper(replace(p_school::text,'-',''))),
 'charges',charges,'payments',payments,'bank',bank,'crm_confirmations',crm,'contract_calendar',v_calendar,'previous_contracts',contracts);
END $$;
REVOKE ALL ON FUNCTION public.saas_billing_workspace(uuid) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.saas_billing_workspace(uuid) TO authenticated;
-- Preserve the current tracking/token and upload/message authorization implementation.
DO $projection$
DECLARE d text; changed text;
BEGIN
 d:=pg_get_functiondef('public.get_onboarding_tracking_with_terms(text)'::regprocedure);
 changed:=replace(d,'''dias_teste'', r.condicoes_publicadas->''dias_teste''', $p$'dias_teste', r.condicoes_publicadas->'dias_teste',
    'calendario_contrato', CASE WHEN jsonb_typeof(r.condicoes_publicadas->'calendario_contrato')='object' THEN jsonb_build_object(
      'inicio',r.condicoes_publicadas->'calendario_contrato'->'inicio',
      'meses',r.condicoes_publicadas->'calendario_contrato'->'meses',
      'primeiro_vencimento',r.condicoes_publicadas->'calendario_contrato'->'primeiro_vencimento') END$p$);
 IF changed=d THEN RAISE EXCEPTION 'TRACKING_PROJECTION_RECONCILIATION_REQUIRED'; END IF;
 EXECUTE changed;
END $projection$;
COMMIT;
