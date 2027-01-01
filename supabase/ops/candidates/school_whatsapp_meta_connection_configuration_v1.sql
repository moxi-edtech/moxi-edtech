BEGIN;
CREATE TABLE public.school_whatsapp_meta_connection_checks (
 school_id uuid PRIMARY KEY REFERENCES public.school_whatsapp_meta_credentials(school_id) ON DELETE CASCADE,
 revision integer NOT NULL CHECK (revision>0),
 attempt_id uuid NOT NULL,
 state text NOT NULL CHECK (state IN ('checking','verified','unverified')),
 started_at timestamptz NOT NULL,
 checked_at timestamptz,
 CHECK ((state='checking' AND checked_at IS NULL) OR (state<>'checking' AND checked_at IS NOT NULL))
);
ALTER TABLE public.school_whatsapp_meta_connection_checks ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.school_whatsapp_meta_connection_checks FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION public.school_whatsapp_meta_connection_read_v1(p_school uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE c public.school_whatsapp_meta_connection_checks%ROWTYPE;
BEGIN
 IF auth.uid() IS NULL OR public.is_super_admin() IS NOT TRUE OR public.klasse_auth_session_live() IS NOT TRUE THEN RAISE insufficient_privilege; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.escolas WHERE id=p_school) THEN RAISE invalid_parameter_value; END IF;
 SELECT x.* INTO c FROM public.school_whatsapp_meta_connection_checks x
 JOIN public.school_whatsapp_meta_credentials k ON k.school_id=x.school_id AND k.revision=x.revision
 WHERE x.school_id=p_school;
 RETURN jsonb_build_object('state',CASE WHEN c.school_id IS NULL THEN 'unverified'
  WHEN c.state='checking' AND c.started_at<statement_timestamp()-interval '30 seconds' THEN 'unverified'
  ELSE c.state END,'checkedAt',c.checked_at,'revision',c.revision);
END $$;

-- Only the backend may start a read-only provider check. It first authenticates
-- the live Super Admin and obtains the current school revision through the normal RPC.
CREATE FUNCTION public.school_whatsapp_meta_connection_begin_v1(p_school uuid,p_revision integer) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE k public.school_whatsapp_meta_credentials%ROWTYPE; a uuid:=gen_random_uuid(); t timestamptz:=clock_timestamp();
BEGIN
 SELECT * INTO k FROM public.school_whatsapp_meta_credentials WHERE school_id=p_school FOR UPDATE;
 IF NOT FOUND OR k.revision IS DISTINCT FROM p_revision THEN RAISE serialization_failure; END IF;
 IF EXISTS(SELECT 1 FROM public.school_whatsapp_meta_connection_checks WHERE school_id=p_school AND revision=p_revision AND started_at>t-interval '15 seconds' AND state='checking') THEN RAISE serialization_failure; END IF;
 INSERT INTO public.school_whatsapp_meta_connection_checks(school_id,revision,attempt_id,state,started_at,checked_at)
 VALUES(p_school,p_revision,a,'checking',t,NULL)
 ON CONFLICT(school_id) DO UPDATE SET revision=EXCLUDED.revision,attempt_id=EXCLUDED.attempt_id,state='checking',started_at=EXCLUDED.started_at,checked_at=NULL;
 RETURN jsonb_build_object('accountId',k.account_id,'phoneId',k.phone_id,'sealedToken',k.sealed_token,'attemptId',a,'revision',k.revision);
END $$;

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
REVOKE ALL ON FUNCTION public.school_whatsapp_meta_connection_read_v1(uuid),public.school_whatsapp_meta_connection_begin_v1(uuid,integer),public.school_whatsapp_meta_connection_finish_v1(uuid,integer,uuid,boolean,uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.school_whatsapp_meta_connection_read_v1(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.school_whatsapp_meta_connection_begin_v1(uuid,integer),public.school_whatsapp_meta_connection_finish_v1(uuid,integer,uuid,boolean,uuid) TO service_role;
COMMIT;
