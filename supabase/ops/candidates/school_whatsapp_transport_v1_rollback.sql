-- Rollback do transporte WhatsApp escolar. Recusa apagar evidência:
-- mensagens Meta fixadas, eventos de webhook ou segredos guardados.
BEGIN;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM public.communication_outbox WHERE transport = 'whatsapp_meta')
     OR EXISTS (SELECT 1 FROM public.outbox_notificacoes WHERE transport = 'whatsapp_meta')
     OR EXISTS (SELECT 1 FROM public.school_whatsapp_meta_webhook_events)
     OR EXISTS (SELECT 1 FROM public.school_whatsapp_meta_credentials
                 WHERE sealed_app_secret IS NOT NULL) THEN
    RAISE EXCEPTION 'rollback recusado: existe evidência do transporte Meta';
  END IF;
END $$;
DROP FUNCTION IF EXISTS public.school_whatsapp_meta_reconcile_v1(uuid, text, uuid, text, text, text);
DROP FUNCTION IF EXISTS public.school_whatsapp_meta_webhook_apply_v1(uuid, text, text, jsonb);
DROP FUNCTION IF EXISTS public.school_whatsapp_meta_webhook_context_v1(text);
DROP FUNCTION IF EXISTS public.school_whatsapp_meta_dispatch_context_v1(uuid, integer);
DROP FUNCTION IF EXISTS public.school_whatsapp_transport_deactivate_v1(uuid, text, text);
DROP FUNCTION IF EXISTS public.school_whatsapp_transport_activate_v1(uuid, text, text, integer, text);
DROP FUNCTION IF EXISTS public.school_whatsapp_transport_read_v1(uuid);
DROP FUNCTION IF EXISTS public.school_whatsapp_meta_write_v2(uuid, text, text, text, text, integer, text);
DROP TABLE IF EXISTS public.school_whatsapp_meta_webhook_events;
DROP TRIGGER IF EXISTS trg_pin_communication_outbox_transport ON public.communication_outbox;
DROP FUNCTION IF EXISTS public.pin_communication_outbox_transport();
DROP FUNCTION IF EXISTS public.claim_outbox_notificacoes_whatsapp(integer);
DROP TRIGGER IF EXISTS trg_school_whatsapp_meta_sync_provider ON public.school_whatsapp_meta_credentials;
DROP FUNCTION IF EXISTS public.school_whatsapp_meta_sync_provider();
DROP FUNCTION IF EXISTS public.school_whatsapp_active_transport(uuid);
-- claim_communication_outbox volta à forma WAHA anterior a este candidato.
CREATE OR REPLACE FUNCTION public.claim_communication_outbox(p_limit integer DEFAULT 25)
RETURNS SETOF public.communication_outbox
LANGUAGE plpgsql SECURITY DEFINER SET search_path = 'public' AS $$
BEGIN
  RETURN QUERY
  WITH candidate AS (
    SELECT id FROM public.communication_outbox
     WHERE channel = 'whatsapp' AND provider = 'waha'
       AND (status IN ('approved', 'queued')
            OR (status = 'sending' AND sending_at < now() - interval '10 minutes'))
       AND (next_retry_at IS NULL OR next_retry_at <= now())
       AND (requires_approval = false OR approved_by IS NOT NULL)
     ORDER BY queued_at NULLS LAST, created_at
     LIMIT GREATEST(1, LEAST(p_limit, 50))
     FOR UPDATE SKIP LOCKED
  )
  UPDATE public.communication_outbox o
     SET status = 'sending', sending_at = now(), updated_at = now()
   WHERE o.id IN (SELECT id FROM candidate)
  RETURNING o.*;
END $$;
GRANT EXECUTE ON FUNCTION public.claim_communication_outbox(integer) TO service_role;
ALTER TABLE public.communication_outbox
  DROP CONSTRAINT IF EXISTS communication_outbox_provider_channel_check;
ALTER TABLE public.communication_outbox
  ADD CONSTRAINT communication_outbox_provider_channel_check
  CHECK (provider = 'waha' AND channel = 'whatsapp');
ALTER TABLE public.communication_outbox
  DROP COLUMN IF EXISTS transport, DROP COLUMN IF EXISTS credential_revision,
  DROP COLUMN IF EXISTS dispatch_outcome, DROP COLUMN IF EXISTS provider_error_code,
  DROP COLUMN IF EXISTS cost_category, DROP COLUMN IF EXISTS billable;
UPDATE public.outbox_notificacoes SET status = 'pending' WHERE status = 'sending';
ALTER TABLE public.outbox_notificacoes
  DROP CONSTRAINT IF EXISTS outbox_notificacoes_status_check;
ALTER TABLE public.outbox_notificacoes
  ADD CONSTRAINT outbox_notificacoes_status_check
  CHECK (status IN ('pending', 'processing', 'sent', 'error'));
ALTER TABLE public.outbox_notificacoes
  DROP COLUMN IF EXISTS transport, DROP COLUMN IF EXISTS credential_revision,
  DROP COLUMN IF EXISTS dispatch_outcome, DROP COLUMN IF EXISTS claimed_at;
ALTER TABLE public.school_whatsapp_meta_connection_checks
  DROP COLUMN IF EXISTS display_phone_number, DROP COLUMN IF EXISTS verified_name,
  DROP COLUMN IF EXISTS messaging_limit_tier, DROP COLUMN IF EXISTS approved_utility_templates;
ALTER TABLE public.school_whatsapp_meta_credentials DROP COLUMN IF EXISTS sealed_app_secret;
DROP INDEX IF EXISTS public.ux_school_whatsapp_one_active_transport;
ALTER TABLE public.school_notification_providers DROP COLUMN IF EXISTS is_active_transport;
-- Repõe o finish de #1050 (5 argumentos).
DROP FUNCTION IF EXISTS public.school_whatsapp_meta_connection_finish_v1(uuid, integer, uuid, boolean, uuid, jsonb);
CREATE FUNCTION public.school_whatsapp_meta_connection_finish_v1(p_school uuid,p_revision integer,p_attempt uuid,p_verified boolean,p_actor uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE k public.school_whatsapp_meta_credentials%ROWTYPE; c public.school_whatsapp_meta_connection_checks%ROWTYPE;
BEGIN
 IF p_actor IS NULL OR p_verified IS NULL OR p_attempt IS NULL THEN RAISE invalid_parameter_value; END IF;
 SELECT * INTO k FROM public.school_whatsapp_meta_credentials WHERE school_id=p_school FOR UPDATE;
 IF NOT FOUND OR k.revision IS DISTINCT FROM p_revision THEN RAISE serialization_failure; END IF;
 UPDATE public.school_whatsapp_meta_connection_checks SET state=CASE WHEN p_verified THEN 'verified' ELSE 'unverified' END,checked_at=clock_timestamp()
 WHERE school_id=p_school AND revision=p_revision AND attempt_id=p_attempt AND state='checking' AND started_at>clock_timestamp()-interval '30 seconds'
 RETURNING * INTO c;
 IF NOT FOUND THEN RAISE serialization_failure; END IF;
 INSERT INTO public.audit_logs(escola_id,actor_id,action,entity,entity_id,portal,details)
 VALUES(p_school,p_actor,'verify','school_whatsapp_meta_credentials',p_school::text,'super_admin',jsonb_build_object('revision',p_revision,'state',c.state));
 RETURN jsonb_build_object('state',c.state,'checkedAt',c.checked_at,'revision',c.revision);
END $$;
REVOKE ALL ON FUNCTION public.school_whatsapp_meta_connection_finish_v1(uuid,integer,uuid,boolean,uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.school_whatsapp_meta_connection_finish_v1(uuid,integer,uuid,boolean,uuid) TO service_role;
COMMIT;
