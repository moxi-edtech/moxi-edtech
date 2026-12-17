BEGIN;
-- Scope direct administrative reads to the live CRM authority, never to the public.
DROP POLICY IF EXISTS onboarding_doubts_select_policy ON public.onboarding_doubts;
ALTER TABLE public.onboarding_doubts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.onboarding_doubts FROM PUBLIC,anon,authenticated;
GRANT SELECT ON public.onboarding_doubts TO authenticated;
CREATE POLICY crm_doubts_admin_read ON public.onboarding_doubts FOR SELECT TO authenticated USING ((SELECT klasse_private.crm_admin()));

CREATE OR REPLACE FUNCTION public.get_onboarding_tracking_payload(p_token text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_catalog, pg_temp
AS $$
DECLARE
  v_token text := upper(trim(coalesce(p_token, '')));
  v_request jsonb;
  v_onboarding_id uuid;
  v_steps jsonb;
  v_uploads jsonb;
  v_rate_limit jsonb;
BEGIN
  IF v_token !~ '^[A-Z0-9]{4}-[A-Z0-9]{4}-[A-Z0-9]{4}$' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Pedido não encontrado');
  END IF;

  v_rate_limit := public.check_public_rate_limit(
    'onboarding_tracking_payload', md5(v_token), 60, 300, 600
  );
  IF NOT coalesce((v_rate_limit->>'allowed')::boolean, false) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'rate_limited');
  END IF;

  SELECT r.id,
         jsonb_build_object(
           'id', r.id,
           'escola_nome', r.escola_nome,
           'escola_id', r.escola_id,
           'tracking_token', r.tracking_token,
           'status', r.status
         )
    INTO v_onboarding_id, v_request
  FROM public.onboarding_requests r
  WHERE r.tracking_token = v_token
  LIMIT 1;

  IF v_onboarding_id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Pedido não encontrado');
  END IF;

  IF v_request->>'status'='cancelado' THEN
    RETURN jsonb_build_object('ok',true,'request',v_request,'steps','[]'::jsonb,'uploads','[]'::jsonb);
  END IF;

  SELECT coalesce(
    jsonb_agg(jsonb_build_object(
      'id', s.id,
      'step_code', s.step_code,
      'title', s.title,
      'status', s.status,
      'owner_type', s.owner_type,
      'sla_days', s.sla_days,
      'deadline_at', s.deadline_at,
      'completed_at', s.completed_at
    ) ORDER BY public.onboarding_step_sort_order(s.step_code), s.created_at ASC),
    '[]'::jsonb
  ) INTO v_steps
  FROM public.onboarding_steps s
  WHERE s.onboarding_id = v_onboarding_id;

  SELECT coalesce(
    jsonb_agg(jsonb_build_object(
      'id', u.id,
      'step_code', u.step_code,
      'status', u.status,
      'rejection_reason', CASE WHEN u.status IN ('rejeitado','pendencia_cliente') THEN u.rejection_reason END,
      'original_name', u.original_name,
      'intake_category', u.intake_category,
      'created_by', u.created_by,
      'created_at', u.created_at
    ) ORDER BY u.created_at DESC),
    '[]'::jsonb
  ) INTO v_uploads
  FROM public.onboarding_uploads u
  WHERE u.onboarding_id = v_onboarding_id AND u.created_by='escola';

  RETURN jsonb_build_object(
    'ok', true,
    'request', v_request,
    'steps', v_steps,
    'uploads', v_uploads
  );
END;
$$;


CREATE OR REPLACE FUNCTION public.get_onboarding_tracking_with_terms(p_token text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  payload jsonb;
  approved jsonb;
  v_uploads jsonb;
  v_messages jsonb;
  v_contacts boolean;
  v_id uuid;
BEGIN
  payload := public.get_onboarding_tracking_payload(p_token);
  IF (payload->'ok') IS DISTINCT FROM 'true'::jsonb OR payload->'request' IS NULL THEN
    RETURN payload;
  END IF;
  SELECT r.id INTO v_id FROM public.onboarding_requests r
  WHERE r.id=(payload->'request'->>'id')::uuid AND r.tracking_token=upper(btrim(p_token))
    AND r.status::text=payload->'request'->>'status' FOR SHARE;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok',false,'error','Pedido indisponível'); END IF;
  IF payload->'request'->>'status' = 'cancelado' THEN
    RETURN jsonb_build_object('ok',true,'request',payload->'request','steps','[]'::jsonb,'uploads','[]'::jsonb,'messages','[]'::jsonb,'condicoes',NULL,'contacts_received',false);
  END IF;
  -- Only the validated request; never return storage paths, internal notes or personal contact data.
  SELECT coalesce(jsonb_agg(jsonb_build_object(
     'id',u.id,'step_code',u.step_code,'status',u.status,
     'intake_category',u.intake_category,'original_name',u.original_name,
     'rejection_reason',CASE WHEN u.status IN ('rejeitado','pendencia_cliente') THEN u.rejection_reason END,
     'created_at',u.created_at
  ) ORDER BY u.created_at DESC,u.id),'[]'::jsonb) INTO v_uploads
  FROM public.onboarding_uploads u WHERE u.onboarding_id=v_id AND u.created_by='escola';
  SELECT coalesce(jsonb_agg(to_jsonb(m) ORDER BY m.created_at,m.id),'[]'::jsonb) INTO v_messages
  FROM (SELECT id,CASE WHEN sender_type='escola' THEN 'escola' ELSE 'klasse' END AS sender_type,
    CASE WHEN sender_type='escola' THEN sender_name ELSE 'Equipa KLASSE' END AS sender_name,
    message,step_code,created_at FROM public.onboarding_doubts
    WHERE onboarding_id=v_id ORDER BY created_at DESC,id DESC LIMIT 100) m;
  SELECT CASE WHEN jsonb_typeof(r.utilizadores::jsonb->'contactos_primeiro_acesso')='array'
    THEN jsonb_array_length(r.utilizadores::jsonb->'contactos_primeiro_acesso')>0 ELSE false END
    INTO v_contacts FROM public.onboarding_requests r WHERE r.id=v_id;
  SELECT jsonb_build_object(
    'plano', r.condicoes_publicadas->'plano',
    'mensalidade_kz', r.condicoes_publicadas->'mensalidade_kz',
    'taxa_ativacao_kz', r.condicoes_publicadas->'taxa_ativacao_kz',
    'dias_teste', r.condicoes_publicadas->'dias_teste'
  ) INTO approved
  FROM public.onboarding_requests r
  WHERE r.tracking_token = upper(btrim(p_token))
    AND r.id::text = payload->'request'->>'id'
    AND r.status <> 'cancelado'
    AND r.condicoes_publicadas IS NOT NULL;
  RETURN payload || jsonb_build_object('condicoes',approved,'uploads',v_uploads,'messages',v_messages,'contacts_received',coalesce(v_contacts,false));
END;
$$;

REVOKE ALL ON FUNCTION public.get_onboarding_tracking_with_terms(text) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.get_onboarding_tracking_with_terms(text) TO anon, authenticated;

CREATE OR REPLACE FUNCTION public.create_onboarding_doubt_by_token(
  p_token text,
  p_sender_name text,
  p_message text,
  p_step_code text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, extensions
AS $function$
DECLARE
  v_token text := upper(trim(coalesce(p_token, '')));
  v_sender_name text := trim(coalesce(p_sender_name, ''));
  v_message text := trim(coalesce(p_message, ''));
  v_step_code text := nullif(trim(coalesce(p_step_code, '')), '');
  v_onboarding_id uuid;
  v_rate_limit jsonb;
  v_doubt public.onboarding_doubts%ROWTYPE;
BEGIN
  IF v_token !~ '^[A-Z0-9]{4}-[A-Z0-9]{4}-[A-Z0-9]{4}$' THEN
    RAISE EXCEPTION 'invalid_token' USING ERRCODE = '22023';
  END IF;
  IF length(v_sender_name) < 2 OR length(v_sender_name) > 120 THEN
    RAISE EXCEPTION 'invalid_sender_name' USING ERRCODE = '22023';
  END IF;
  IF length(v_message) < 2 OR length(v_message) > 4000 THEN
    RAISE EXCEPTION 'invalid_message' USING ERRCODE = '22023';
  END IF;
  IF v_step_code IS NOT NULL AND length(v_step_code) > 80 THEN
    RAISE EXCEPTION 'invalid_step_code' USING ERRCODE = '22023';
  END IF;

  SELECT id INTO v_onboarding_id
  FROM public.onboarding_requests
  WHERE tracking_token = v_token AND status <> 'cancelado'
  FOR SHARE;

  IF v_onboarding_id IS NULL THEN
    RAISE EXCEPTION 'onboarding_not_found' USING ERRCODE = 'P0002';
  END IF;

  IF v_step_code IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.onboarding_steps WHERE onboarding_id=v_onboarding_id AND step_code=v_step_code) THEN
    RAISE EXCEPTION 'invalid_step_code' USING ERRCODE='22023';
  END IF;

  v_rate_limit := public.check_public_rate_limit(
    'onboarding_doubt',
    encode(extensions.digest(v_token, 'sha256'), 'hex'),
    10,
    300,
    900
  );
  IF coalesce((v_rate_limit ->> 'allowed')::boolean, false) IS NOT TRUE THEN
    RAISE EXCEPTION 'rate_limit_exceeded' USING ERRCODE = 'P0001';
  END IF;

  INSERT INTO public.onboarding_doubts (
    onboarding_id, sender_type, sender_name, message, step_code
  ) VALUES (
    v_onboarding_id, 'escola', v_sender_name, v_message, v_step_code
  )
  RETURNING * INTO v_doubt;

  RETURN jsonb_build_object('id',v_doubt.id,'sender_type','escola','sender_name',v_doubt.sender_name,'message',v_doubt.message,'step_code',v_doubt.step_code,'created_at',v_doubt.created_at);
END;
$function$;

REVOKE ALL ON FUNCTION public.create_onboarding_doubt_by_token(text, text, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.create_onboarding_doubt_by_token(text, text, text, text)
  TO anon, authenticated, service_role;


CREATE FUNCTION klasse_private.crm_reply_school(p_id uuid,p_message text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE m text:=btrim(coalesce(p_message,'')); r public.onboarding_doubts%ROWTYPE;
BEGIN
 IF NOT klasse_private.crm_admin() THEN RAISE EXCEPTION 'forbidden' USING ERRCODE='42501'; END IF;
 IF length(m) NOT BETWEEN 2 AND 4000 THEN RAISE EXCEPTION 'invalid message' USING ERRCODE='22023'; END IF;
 PERFORM 1 FROM public.onboarding_requests WHERE id=p_id AND status<>'cancelado' FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'request unavailable' USING ERRCODE='P0002'; END IF;
 INSERT INTO public.onboarding_doubts(onboarding_id,sender_type,sender_name,message)
 VALUES(p_id,'klasse','Equipa KLASSE',m) RETURNING * INTO r;
 RETURN jsonb_build_object('id',r.id,'sender_type',r.sender_type,'sender_name',r.sender_name,'message',r.message,'created_at',r.created_at);
END; $$;
REVOKE ALL ON FUNCTION klasse_private.crm_reply_school(uuid,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION klasse_private.crm_reply_school(uuid,text) TO authenticated;
CREATE FUNCTION public.crm_reply_school(p_id uuid,p_message text) RETURNS jsonb
LANGUAGE sql SECURITY INVOKER SET search_path='' AS $$ SELECT klasse_private.crm_reply_school(p_id,p_message); $$;
REVOKE ALL ON FUNCTION public.crm_reply_school(uuid,text) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.crm_reply_school(uuid,text) TO authenticated;
-- Existing public reads continue via the token-bound RPC. Only the live CRM admin reads documents directly.
CREATE POLICY crm_onboarding_docs_live_scope ON public.onboarding_uploads AS RESTRICTIVE FOR ALL TO authenticated USING ((SELECT klasse_private.crm_admin())) WITH CHECK ((SELECT klasse_private.crm_admin()));
CREATE POLICY crm_onboarding_docs_anon_scope ON public.onboarding_uploads AS RESTRICTIVE FOR ALL TO anon USING (false) WITH CHECK (false);
-- School submissions are staged, never account authorization or direct provisioning.
CREATE TABLE public.crm_school_intake(
 onboarding_id uuid NOT NULL REFERENCES public.onboarding_requests(id) ON DELETE RESTRICT,
 section text NOT NULL CHECK(section IN ('instituicao','contactos','estrutura')),
 revision integer NOT NULL CHECK(revision>0),
 status text NOT NULL CHECK(status IN ('pendente','aprovado','corrigir')),
 data jsonb NOT NULL CHECK(octet_length(data::text)<=262144),
 reason text, updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 reviewed_by uuid, PRIMARY KEY(onboarding_id,section)
);
ALTER TABLE public.crm_school_intake ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.crm_school_intake FROM PUBLIC,anon,authenticated;
GRANT SELECT ON public.crm_school_intake TO authenticated;
CREATE POLICY crm_school_intake_admin ON public.crm_school_intake FOR SELECT TO authenticated USING ((SELECT klasse_private.crm_admin()));

-- The server validates the structured schema before calling this service-only token boundary.
CREATE FUNCTION public.crm_school_intake_token(p_token text,p_section text DEFAULT NULL,p_revision integer DEFAULT NULL,p_data jsonb DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE r public.onboarding_requests%ROWTYPE; v public.crm_school_intake%ROWTYPE; t text:=upper(btrim(coalesce(p_token,''))); lim jsonb;
BEGIN
 IF t !~ '^[A-Z0-9]{4}-[A-Z0-9]{4}-[A-Z0-9]{4}$' THEN RAISE EXCEPTION 'invalid request' USING ERRCODE='P0002'; END IF;
 lim:=public.check_public_rate_limit('crm_school_intake',md5(t),60,300,600);
 IF coalesce((lim->>'allowed')::boolean,false) IS NOT TRUE THEN RAISE EXCEPTION 'rate_limit_exceeded' USING ERRCODE='P0001'; END IF;
 SELECT * INTO r FROM public.onboarding_requests WHERE tracking_token=t AND status IN ('pendente','em_configuracao') FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'request unavailable' USING ERRCODE='P0002'; END IF;
 IF p_section IS NULL THEN
   RETURN jsonb_build_object('school_name',r.escola_nome,'entries',coalesce((SELECT jsonb_agg(jsonb_build_object('section',i.section,'revision',i.revision,'status',i.status,'data',i.data,'reason',i.reason,'updated_at',i.updated_at) ORDER BY i.section) FROM public.crm_school_intake i WHERE i.onboarding_id=r.id),'[]'::jsonb));
 END IF;
 IF p_section NOT IN ('instituicao','contactos','estrutura') OR p_revision IS NULL OR p_revision<0 OR p_data IS NULL OR octet_length(p_data::text)>262144
 OR (p_section='contactos' AND jsonb_typeof(p_data)<>'array') OR (p_section<>'contactos' AND jsonb_typeof(p_data)<>'object')
 THEN RAISE EXCEPTION 'invalid submission' USING ERRCODE='22023'; END IF;
 SELECT * INTO v FROM public.crm_school_intake WHERE onboarding_id=r.id AND section=p_section;
 IF coalesce(v.revision,0)<>p_revision THEN RAISE EXCEPTION 'submission changed' USING ERRCODE='40001'; END IF;
 IF v.revision IS NOT NULL AND v.data=p_data AND v.status<>'corrigir' THEN RETURN jsonb_build_object('revision',v.revision,'status',v.status); END IF;
 INSERT INTO public.crm_school_intake(onboarding_id,section,revision,status,data)
 VALUES(r.id,p_section,p_revision+1,'pendente',p_data)
 ON CONFLICT(onboarding_id,section) DO UPDATE SET revision=excluded.revision,status='pendente',data=excluded.data,reason=NULL,reviewed_by=NULL,updated_at=clock_timestamp();
 RETURN jsonb_build_object('revision',p_revision+1,'status','pendente');
END; $$;
REVOKE ALL ON FUNCTION public.crm_school_intake_token(text,text,integer,jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.crm_school_intake_token(text,text,integer,jsonb) TO service_role;

CREATE FUNCTION klasse_private.crm_review_school_intake(p_id uuid,p_section text,p_revision integer,p_decision text,p_reason text,p_expected timestamptz)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE r public.onboarding_requests%ROWTYPE; v public.crm_school_intake%ROWTYPE; d jsonb;
BEGIN
 IF NOT klasse_private.crm_admin() THEN RAISE EXCEPTION 'forbidden' USING ERRCODE='42501'; END IF;
 SELECT * INTO r FROM public.onboarding_requests WHERE id=p_id AND status IN ('pendente','em_configuracao') FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'request unavailable' USING ERRCODE='P0002'; END IF;
 IF r.updated_at IS DISTINCT FROM p_expected THEN RAISE EXCEPTION 'request changed' USING ERRCODE='40001'; END IF;
 SELECT * INTO v FROM public.crm_school_intake WHERE onboarding_id=p_id AND section=p_section FOR UPDATE;
 IF NOT FOUND OR v.revision IS DISTINCT FROM p_revision OR v.status<>'pendente' THEN RAISE EXCEPTION 'submission changed' USING ERRCODE='40001'; END IF;
 IF p_decision NOT IN ('aprovado','corrigir') OR p_decision IS NULL OR length(coalesce(p_reason,''))>500 OR (p_decision='corrigir' AND length(btrim(coalesce(p_reason,'')))<2) THEN RAISE EXCEPTION 'invalid decision' USING ERRCODE='22023'; END IF;
 d:=v.data;
 IF p_decision='aprovado' THEN
   IF p_section='instituicao' THEN
     UPDATE public.onboarding_requests SET escola_nome=d->>'escola_nome',escola_nif=d->>'escola_nif',
       escola_provincia=d->>'escola_provincia',escola_municipio=d->>'escola_municipio',escola_morada=d->>'escola_morada',
       escola_email=d->>'escola_email',escola_tel=d->>'escola_tel',director_nome=d->>'director_nome',director_tel=d->>'director_tel',updated_at=clock_timestamp() WHERE id=p_id;
   ELSIF p_section='contactos' THEN
     UPDATE public.onboarding_requests SET utilizadores=coalesce(utilizadores,'{}'::jsonb)||jsonb_build_object('contactos_primeiro_acesso',d),updated_at=clock_timestamp() WHERE id=p_id;
   ELSIF p_section='estrutura' THEN
     UPDATE public.onboarding_requests SET ano_letivo=d->>'ano_letivo',cursos_curriculares=d->'cursos_curriculares',curso_personalizado=NULL,updated_at=clock_timestamp() WHERE id=p_id;
   END IF;
 END IF;
 UPDATE public.crm_school_intake SET status=p_decision,reason=CASE WHEN p_decision='corrigir' THEN btrim(p_reason) END,reviewed_by=auth.uid(),updated_at=clock_timestamp() WHERE onboarding_id=p_id AND section=p_section;
 INSERT INTO public.audit_logs(user_id,acao,entity,entity_id,details) VALUES(auth.uid(),'CRM_SCHOOL_INTAKE_REVIEW','onboarding_requests',p_id::text,jsonb_build_object('section',p_section,'revision',p_revision,'decision',p_decision));
 RETURN jsonb_build_object('ok',true);
END; $$;
REVOKE ALL ON FUNCTION klasse_private.crm_review_school_intake(uuid,text,integer,text,text,timestamptz) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION klasse_private.crm_review_school_intake(uuid,text,integer,text,text,timestamptz) TO authenticated;
CREATE FUNCTION public.crm_review_school_intake(p_id uuid,p_section text,p_revision integer,p_decision text,p_reason text,p_expected timestamptz)
RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path='' AS $$SELECT klasse_private.crm_review_school_intake(p_id,p_section,p_revision,p_decision,p_reason,p_expected)$$;
REVOKE ALL ON FUNCTION public.crm_review_school_intake(uuid,text,integer,text,text,timestamptz) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.crm_review_school_intake(uuid,text,integer,text,text,timestamptz) TO authenticated;

CREATE FUNCTION klasse_private.crm_guard_intake_activation() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF NEW.status='activo' AND OLD.status IS DISTINCT FROM 'activo' AND EXISTS(SELECT 1 FROM public.crm_school_intake WHERE onboarding_id=OLD.id AND status<>'aprovado') THEN
   RAISE EXCEPTION 'Revise as informações enviadas pela escola antes de provisionar.' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END; $$;
REVOKE ALL ON FUNCTION klasse_private.crm_guard_intake_activation() FROM PUBLIC,anon,authenticated;
CREATE TRIGGER crm_guard_intake_activation BEFORE UPDATE ON public.onboarding_requests FOR EACH ROW EXECUTE FUNCTION klasse_private.crm_guard_intake_activation();
COMMIT;
