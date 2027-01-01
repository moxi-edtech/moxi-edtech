BEGIN;
CREATE TABLE public.school_whatsapp_meta_credentials (
  school_id uuid PRIMARY KEY REFERENCES public.escolas(id) ON DELETE RESTRICT,
  account_id text NOT NULL CHECK(account_id ~ '^[0-9]{5,32}$'),
  phone_id text NOT NULL UNIQUE CHECK(phone_id ~ '^[0-9]{5,32}$'),
  sealed_token text NOT NULL CHECK(sealed_token ~ '^v1\.[A-Za-z0-9_-]{16}\.[A-Za-z0-9_-]+$' AND length(sealed_token) BETWEEN 44 AND 5600),
  revision integer NOT NULL CHECK(revision>0),
  updated_at timestamptz NOT NULL,
  updated_by uuid NOT NULL
);
ALTER TABLE public.school_whatsapp_meta_credentials ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.school_whatsapp_meta_credentials FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION public.school_whatsapp_meta_read_v1(p_school uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE c public.school_whatsapp_meta_credentials%ROWTYPE;
BEGIN
 IF auth.uid() IS NULL OR NOT coalesce(public.is_super_admin(),false) OR public.klasse_auth_session_live() IS NOT TRUE THEN RAISE insufficient_privilege; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.escolas WHERE id=p_school) THEN RAISE invalid_parameter_value; END IF;
 SELECT * INTO c FROM public.school_whatsapp_meta_credentials WHERE school_id=p_school;
 RETURN jsonb_build_object('accountId',c.account_id,'phoneId',c.phone_id,'revision',coalesce(c.revision,0),'updatedAt',c.updated_at);
END $$;

CREATE FUNCTION public.school_whatsapp_meta_write_v1(p_school uuid,p_account text,p_phone text,p_sealed text,p_revision integer,p_reason text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE c public.school_whatsapp_meta_credentials%ROWTYPE;
BEGIN
 IF auth.uid() IS NULL OR NOT coalesce(public.is_super_admin(),false) OR public.klasse_auth_session_live() IS NOT TRUE THEN RAISE insufficient_privilege; END IF;
 IF p_school IS NULL OR p_revision IS NULL OR p_revision NOT BETWEEN 0 AND 2147483646
 OR coalesce(p_account,'') !~ '^[0-9]{5,32}$' OR coalesce(p_phone,'') !~ '^[0-9]{5,32}$'
 OR coalesce(p_sealed,'') !~ '^v1\.[A-Za-z0-9_-]{16}\.[A-Za-z0-9_-]+$' OR length(p_sealed) NOT BETWEEN 44 AND 5600
 OR length(coalesce(btrim(p_reason),'')) NOT BETWEEN 10 AND 500 THEN RAISE invalid_parameter_value; END IF;
 -- No connection or sender is activated by configuring credentials.
 PERFORM 1 FROM public.escolas WHERE id=p_school FOR UPDATE;
 IF NOT FOUND THEN RAISE invalid_parameter_value; END IF;
 IF p_revision=0 THEN
  INSERT INTO public.school_whatsapp_meta_credentials(school_id,account_id,phone_id,sealed_token,revision,updated_at,updated_by)
  VALUES(p_school,p_account,p_phone,p_sealed,1,clock_timestamp(),auth.uid())
  ON CONFLICT(school_id) DO NOTHING RETURNING * INTO c;
 ELSE
  UPDATE public.school_whatsapp_meta_credentials SET account_id=p_account,phone_id=p_phone,sealed_token=p_sealed,
   revision=revision+1,updated_at=clock_timestamp(),updated_by=auth.uid()
  WHERE school_id=p_school AND revision=p_revision RETURNING * INTO c;
 END IF;
 IF c.school_id IS NULL THEN RAISE serialization_failure; END IF;
 INSERT INTO public.audit_logs(escola_id,actor_id,action,entity,entity_id,portal,details)
 VALUES(p_school,auth.uid(),'configure','school_whatsapp_meta_credentials',p_school::text,'super_admin',
  jsonb_build_object('revision',c.revision,'reason',btrim(p_reason)));
 RETURN jsonb_build_object('accountId',c.account_id,'phoneId',c.phone_id,'revision',c.revision,'updatedAt',c.updated_at);
END $$;
REVOKE ALL ON FUNCTION public.school_whatsapp_meta_read_v1(uuid),public.school_whatsapp_meta_write_v1(uuid,text,text,text,integer,text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.school_whatsapp_meta_read_v1(uuid),public.school_whatsapp_meta_write_v1(uuid,text,text,text,integer,text) TO authenticated;
COMMIT;
