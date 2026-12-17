BEGIN;
-- Pre-provisioning has no escola_id. Do not relax the tenant outbox contract.
-- Store a bounded, coalesced notification intent, never message/document content.
CREATE TABLE public.crm_email_notifications (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 onboarding_id uuid NOT NULL REFERENCES public.onboarding_requests(id) ON DELETE CASCADE,
 recipient_side text NOT NULL CHECK(recipient_side IN ('school','klasse')),
 kinds text[] NOT NULL CHECK(cardinality(kinds) BETWEEN 1 AND 6 AND kinds <@ ARRAY['message','intake','intake_correction','document','document_approved','document_correction']::text[]),
 status text NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','processing','failed','sent','dead','skipped')),
 attempts integer NOT NULL DEFAULT 0 CHECK(attempts>=0),
 max_attempts integer NOT NULL DEFAULT 5 CHECK(max_attempts BETWEEN 1 AND 5),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 next_attempt_at timestamptz NOT NULL DEFAULT clock_timestamp()+interval '2 minutes',
 locked_at timestamptz,
 locked_by text,
 processed_at timestamptz,
 last_error text,
 recipient_hash text CHECK(recipient_hash IS NULL OR recipient_hash ~ '^[0-9a-f]{64}$')
);
ALTER TABLE public.crm_email_notifications ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.crm_email_notifications FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT,UPDATE ON public.crm_email_notifications TO service_role;
CREATE UNIQUE INDEX crm_email_one_pending ON public.crm_email_notifications(onboarding_id,recipient_side) WHERE status='pending';
CREATE INDEX crm_email_claim ON public.crm_email_notifications(next_attempt_at,id) WHERE status IN ('pending','failed');
CREATE INDEX crm_email_lease ON public.crm_email_notifications(locked_at,id) WHERE status='processing';
CREATE INDEX crm_email_request_history ON public.crm_email_notifications(onboarding_id,created_at DESC);

CREATE FUNCTION klasse_private.crm_enqueue_email(p_request uuid,p_side text,p_kind text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 -- Only reciprocal, non-archived CRM requests. The existing data is the authority.
 IF NOT EXISTS(SELECT 1 FROM public.onboarding_requests r JOIN public.crm_leads l
   ON l.id=r.crm_lead_id AND l.onboarding_request_id=r.id
   WHERE r.id=p_request AND r.status<>'cancelado' AND l.archived_at IS NULL) THEN RETURN; END IF;
 INSERT INTO public.crm_email_notifications(onboarding_id,recipient_side,kinds)
 VALUES(p_request,p_side,ARRAY[p_kind])
 ON CONFLICT(onboarding_id,recipient_side) WHERE status='pending'
 DO UPDATE SET kinds=ARRAY(SELECT DISTINCT k FROM unnest(public.crm_email_notifications.kinds||EXCLUDED.kinds) k ORDER BY k);
END; $$;
REVOKE ALL ON FUNCTION klasse_private.crm_enqueue_email(uuid,text,text) FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION klasse_private.crm_capture_email_notification()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF TG_TABLE_NAME='onboarding_doubts' THEN
  IF NEW.sender_type='escola' THEN PERFORM klasse_private.crm_enqueue_email(NEW.onboarding_id,'klasse','message');
  ELSIF NEW.sender_type='klasse' THEN PERFORM klasse_private.crm_enqueue_email(NEW.onboarding_id,'school','message'); END IF;
 ELSIF TG_TABLE_NAME='crm_school_intake' THEN
  IF NEW.status='pendente' AND (TG_OP='INSERT' OR NEW.revision IS DISTINCT FROM OLD.revision) THEN
   PERFORM klasse_private.crm_enqueue_email(NEW.onboarding_id,'klasse','intake');
  ELSIF TG_OP='UPDATE' AND NEW.status='corrigir' AND OLD.status IS DISTINCT FROM NEW.status THEN
   PERFORM klasse_private.crm_enqueue_email(NEW.onboarding_id,'school','intake_correction');
  END IF;
 ELSIF TG_TABLE_NAME='onboarding_uploads' AND NEW.created_by='escola' THEN
  IF TG_OP='INSERT' AND NEW.status IN ('pendente','processando','em_revisao_parceiro','pronto_para_klasse') THEN
   PERFORM klasse_private.crm_enqueue_email(NEW.onboarding_id,'klasse','document');
  ELSIF TG_OP='UPDATE' AND OLD.status IS DISTINCT FROM NEW.status THEN
   IF NEW.status='aprovado' THEN PERFORM klasse_private.crm_enqueue_email(NEW.onboarding_id,'school','document_approved');
   ELSIF NEW.status IN ('rejeitado','pendencia_cliente') THEN PERFORM klasse_private.crm_enqueue_email(NEW.onboarding_id,'school','document_correction'); END IF;
  END IF;
 END IF;
 RETURN NEW;
END; $$;
REVOKE ALL ON FUNCTION klasse_private.crm_capture_email_notification() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER crm_email_message AFTER INSERT ON public.onboarding_doubts
 FOR EACH ROW EXECUTE FUNCTION klasse_private.crm_capture_email_notification();
CREATE TRIGGER crm_email_intake AFTER INSERT OR UPDATE OF revision,status ON public.crm_school_intake
 FOR EACH ROW EXECUTE FUNCTION klasse_private.crm_capture_email_notification();
CREATE TRIGGER crm_email_document AFTER INSERT OR UPDATE OF status ON public.onboarding_uploads
 FOR EACH ROW EXECUTE FUNCTION klasse_private.crm_capture_email_notification();

-- Bounded exclusive claims with expiring lease; stop before provider idempotency
-- window (24h), even if the scheduler was unavailable for days.
CREATE FUNCTION public.crm_claim_email_notifications(p_limit integer DEFAULT 10)
RETURNS SETOF public.crm_email_notifications LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
BEGIN
 IF p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 10 THEN RAISE EXCEPTION 'invalid limit' USING ERRCODE='22023'; END IF;
 WITH expired AS (
  SELECT q.id FROM public.crm_email_notifications q
  WHERE (q.status IN ('pending','failed') OR (q.status='processing' AND q.locked_at<clock_timestamp()-interval '10 minutes'))
   AND (q.created_at<clock_timestamp()-interval '20 hours' OR q.attempts>=q.max_attempts)
  ORDER BY q.created_at,q.id LIMIT 50 FOR UPDATE SKIP LOCKED
 )
 UPDATE public.crm_email_notifications q SET status='dead',locked_at=NULL,locked_by=NULL,last_error='CRM_EMAIL_RETRY_WINDOW_EXPIRED'
 FROM expired WHERE q.id=expired.id;
 RETURN QUERY WITH due AS (
  SELECT q.id FROM public.crm_email_notifications q WHERE q.attempts<q.max_attempts
   AND q.created_at>=clock_timestamp()-interval '20 hours'
   AND ((q.status IN ('pending','failed') AND q.next_attempt_at<=clock_timestamp()) OR
    (q.status='processing' AND q.locked_at<clock_timestamp()-interval '10 minutes'))
  ORDER BY q.next_attempt_at,q.id LIMIT p_limit FOR UPDATE SKIP LOCKED
 )
 UPDATE public.crm_email_notifications q SET status='processing',attempts=q.attempts+1,locked_at=clock_timestamp(),locked_by=gen_random_uuid()::text
 FROM due WHERE q.id=due.id RETURNING q.*;
END; $$;
REVOKE ALL ON FUNCTION public.crm_claim_email_notifications(integer) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.crm_claim_email_notifications(integer) TO service_role;
-- Read-only diagnostic projection, scoped to an existing reciprocal CRM request.
CREATE FUNCTION klasse_private.crm_email_notification_history(p_id uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF auth.uid() IS NULL OR klasse_private.crm_admin() IS DISTINCT FROM true THEN
  RAISE EXCEPTION 'forbidden' USING ERRCODE='42501';
 END IF;
 IF NOT EXISTS(SELECT 1 FROM public.onboarding_requests r JOIN public.crm_leads l
   ON l.id=r.crm_lead_id AND l.onboarding_request_id=r.id WHERE r.id=p_id) THEN
  RAISE EXCEPTION 'request unavailable' USING ERRCODE='P0002';
 END IF;
 RETURN coalesce((SELECT jsonb_agg(to_jsonb(q) ORDER BY q.created_at DESC,q.id DESC)
 FROM (SELECT id,recipient_side,kinds,status,attempts,created_at,processed_at
       FROM public.crm_email_notifications WHERE onboarding_id=p_id
       ORDER BY created_at DESC,id DESC LIMIT 20) q),'[]'::jsonb);
END; $$;
REVOKE ALL ON FUNCTION klasse_private.crm_email_notification_history(uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION klasse_private.crm_email_notification_history(uuid) TO authenticated;
CREATE FUNCTION public.crm_email_notification_history(p_id uuid)
RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $$
 SELECT klasse_private.crm_email_notification_history(p_id);
$$;
REVOKE ALL ON FUNCTION public.crm_email_notification_history(uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.crm_email_notification_history(uuid) TO authenticated;
COMMIT;
