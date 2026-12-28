-- Increment only: prerequisite existing CRM email notification migration + lead qualification v1.
-- Neither backfills nor activates. Do not replay historical migrations.
BEGIN;
SET LOCAL lock_timeout='5s';
DO $guard$
DECLARE f regprocedure:=to_regprocedure('public.klasse_landing_commercial_lead_v1(uuid,text,text,text,text,text,integer,integer,jsonb,text,jsonb)');
BEGIN
 IF f IS NULL OR md5(pg_get_functiondef(f)) IS DISTINCT FROM '67e040bbd7731f8eda070ce90eb7ebf7'
 OR has_function_privilege('anon',f,'EXECUTE') OR has_function_privilege('authenticated',f,'EXECUTE')
 OR NOT has_function_privilege('service_role',f,'EXECUTE')
 OR to_regclass('public.crm_email_notifications') IS NULL
 OR to_regprocedure('public.crm_claim_email_notifications(integer)') IS NULL
 OR NOT (SELECT relrowsecurity FROM pg_class WHERE oid='public.crm_email_notifications'::regclass)
 THEN RAISE EXCEPTION 'CRM_COMMERCIAL_EMAIL_PREDECESSOR_CHANGED'; END IF;
END $guard$;

-- Same bounded, exclusive notification queue; no fictional onboarding request.
ALTER TABLE public.crm_email_notifications ALTER COLUMN onboarding_id DROP NOT NULL,
 ADD COLUMN marketing_lead_id uuid REFERENCES public.marketing_leads(id) ON DELETE CASCADE;
ALTER TABLE public.crm_email_notifications DROP CONSTRAINT crm_email_notifications_kinds_check;
ALTER TABLE public.crm_email_notifications ADD CONSTRAINT crm_email_event_scope_v1 CHECK (
 (onboarding_id IS NOT NULL AND marketing_lead_id IS NULL AND cardinality(kinds) BETWEEN 1 AND 6
  AND kinds <@ ARRAY['message','intake','intake_correction','document','document_approved','document_correction']::text[])
 OR (onboarding_id IS NULL AND marketing_lead_id IS NOT NULL AND kinds=ARRAY['lead_received']::text[])
);
CREATE UNIQUE INDEX crm_email_one_commercial_event ON public.crm_email_notifications(marketing_lead_id,recipient_side)
 WHERE marketing_lead_id IS NOT NULL;
CREATE TABLE klasse_private.crm_commercial_email_gate_v1 (
 singleton boolean PRIMARY KEY CHECK(singleton), enabled boolean NOT NULL DEFAULT false
);
ALTER TABLE klasse_private.crm_commercial_email_gate_v1 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON klasse_private.crm_commercial_email_gate_v1 FROM PUBLIC,anon,authenticated,service_role;
INSERT INTO klasse_private.crm_commercial_email_gate_v1(singleton,enabled) VALUES(true,false);

CREATE FUNCTION klasse_private.crm_capture_landing_email_v1(p_marketing uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF NOT EXISTS(SELECT 1 FROM klasse_private.crm_commercial_email_gate_v1 WHERE singleton AND enabled) THEN RETURN; END IF;
 -- Called only by the canonical NEW submission branch, never by a table trigger.
 -- Preserve recipient identity at enqueue; an edited address cannot redirect later.
 INSERT INTO public.crm_email_notifications(marketing_lead_id,recipient_side,kinds,recipient_hash)
 SELECT m.id,s.side,ARRAY['lead_received']::text[],
   CASE WHEN s.side='school' THEN encode(extensions.digest(convert_to(lower(btrim(m.email)),'UTF8'),'sha256'),'hex') ELSE NULL END
 FROM public.marketing_leads m
 JOIN public.crm_leads l ON l.id=m.crm_lead_id
 CROSS JOIN (VALUES('school'),('klasse')) s(side)
 WHERE m.id=p_marketing AND m.submission_id IS NOT NULL AND m.converted_at IS NOT NULL
   AND m.origem IN ('demonstracao','diagnostico_gestao')
   AND m.metadata_json->>'crm_link_source'='landing_commercial'
   AND l.archived_at IS NULL AND lower(btrim(l.email))=lower(btrim(m.email))
 ON CONFLICT(marketing_lead_id,recipient_side) WHERE marketing_lead_id IS NOT NULL DO NOTHING;
END $$;
REVOKE ALL ON FUNCTION klasse_private.crm_capture_landing_email_v1(uuid) FROM PUBLIC,anon,authenticated,service_role;

-- Apply only a single exact insertion to the already verified writer; preserve
-- owner, signature, ACL, validation, advisory lock, duplicate and conflict branches.
DO $patch$
DECLARE f regprocedure:='public.klasse_landing_commercial_lead_v1(uuid,text,text,text,text,text,integer,integer,jsonb,text,jsonb)'::regprocedure;
 d text:=pg_get_functiondef(f);
 anchor text:='RETURNING id INTO v_id;';
 replacement text:='RETURNING id INTO v_id;'||chr(10)||' PERFORM klasse_private.crm_capture_landing_email_v1(v_id);';
BEGIN
 IF (length(d)-length(replace(d,anchor,'')))/length(anchor)<>1 THEN RAISE EXCEPTION 'CRM_LANDING_EMAIL_ANCHOR_CHANGED'; END IF;
 EXECUTE replace(d,anchor,replacement);
END $patch$;

CREATE FUNCTION klasse_private.crm_commercial_email_history_v1(p_id uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF auth.uid() IS NULL OR klasse_private.crm_admin() IS DISTINCT FROM true THEN RAISE EXCEPTION 'forbidden' USING ERRCODE='42501'; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.crm_leads l WHERE l.id=p_id) THEN RAISE EXCEPTION 'lead unavailable' USING ERRCODE='P0002'; END IF;
 RETURN coalesce((SELECT jsonb_agg(to_jsonb(q) ORDER BY q.created_at DESC,q.id DESC) FROM (
  SELECT e.id,e.recipient_side,e.kinds,e.status,e.attempts,e.created_at,e.processed_at
  FROM public.crm_email_notifications e JOIN public.marketing_leads m ON m.id=e.marketing_lead_id
  WHERE m.crm_lead_id=p_id ORDER BY e.created_at DESC,e.id DESC LIMIT 20) q),'[]'::jsonb);
END $$;
REVOKE ALL ON FUNCTION klasse_private.crm_commercial_email_history_v1(uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION klasse_private.crm_commercial_email_history_v1(uuid) TO authenticated;
CREATE FUNCTION public.crm_commercial_email_history_v1(p_id uuid)
RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $$ SELECT klasse_private.crm_commercial_email_history_v1(p_id); $$;
REVOKE ALL ON FUNCTION public.crm_commercial_email_history_v1(uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.crm_commercial_email_history_v1(uuid) TO authenticated;
COMMIT;
