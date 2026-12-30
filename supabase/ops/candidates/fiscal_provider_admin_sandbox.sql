-- Sandbox candidate only; no hosted migration. Apply after provider persistence/worker/resolution.
BEGIN;
CREATE TABLE public.fiscal_provider_admin_scope_sandbox (
 empresa_id uuid PRIMARY KEY REFERENCES public.fiscal_empresas(id),
 escola_id uuid NOT NULL UNIQUE
);
CREATE TABLE public.fiscal_provider_admin_actions_sandbox (
 action_id uuid PRIMARY KEY, actor_id uuid NOT NULL, escola_id uuid NOT NULL,
 empresa_id uuid NOT NULL REFERENCES public.fiscal_empresas(id),
 request jsonb NOT NULL, result jsonb NOT NULL, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX fiscal_provider_admin_actions_school_idx ON public.fiscal_provider_admin_actions_sandbox(escola_id,created_at DESC,action_id);
ALTER TABLE public.fiscal_provider_admin_scope_sandbox ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.fiscal_provider_admin_actions_sandbox ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.fiscal_provider_admin_scope_sandbox,public.fiscal_provider_admin_actions_sandbox FROM PUBLIC,anon,authenticated,service_role;

-- Preserve the canonical native binding writer. While a centrally managed connection is
-- active, reject changes to open primary bindings involving its company or school.
-- Admin commands lock the binding table before checking/altering scope; binding DML takes
-- a conflicting RowExclusiveLock before this trigger, eliminating a concurrent rebind.
CREATE FUNCTION public.fiscal_provider_admin_binding_guard_sandbox() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF TG_OP='UPDATE' THEN
  IF (OLD.escola_id,OLD.empresa_id,OLD.is_primary,OLD.effective_from,OLD.effective_to) IS NOT DISTINCT FROM
     (NEW.escola_id,NEW.empresa_id,NEW.is_primary,NEW.effective_from,NEW.effective_to) THEN RETURN NEW; END IF;
 END IF;
 IF TG_OP <> 'INSERT' THEN
  IF OLD.is_primary AND OLD.effective_to IS NULL AND EXISTS(
   SELECT 1 FROM public.fiscal_provider_admin_scope_sandbox s
   JOIN public.fiscal_provider_connections c ON c.empresa_id=s.empresa_id
   WHERE c.status='active' AND c.environment='sandbox'
     AND (s.empresa_id=OLD.empresa_id OR s.escola_id=OLD.escola_id))
  THEN RAISE EXCEPTION 'FISCAL_ADMIN_ACTIVE_BINDING' USING ERRCODE='23514'; END IF;
 END IF;
 IF TG_OP <> 'DELETE' THEN
  IF NEW.is_primary AND NEW.effective_to IS NULL AND EXISTS(
   SELECT 1 FROM public.fiscal_provider_admin_scope_sandbox s
   JOIN public.fiscal_provider_connections c ON c.empresa_id=s.empresa_id
   WHERE c.status='active' AND c.environment='sandbox'
     AND (s.empresa_id=NEW.empresa_id OR s.escola_id=NEW.escola_id))
  THEN RAISE EXCEPTION 'FISCAL_ADMIN_ACTIVE_BINDING' USING ERRCODE='23514'; END IF;
 END IF;
 IF TG_OP='DELETE' THEN RETURN OLD; END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.fiscal_provider_admin_binding_guard_sandbox() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER fiscal_provider_admin_binding_guard_sandbox BEFORE INSERT OR UPDATE OR DELETE ON public.fiscal_escola_bindings
 FOR EACH ROW EXECUTE FUNCTION public.fiscal_provider_admin_binding_guard_sandbox();

CREATE FUNCTION public.fiscal_provider_admin_read_sandbox(p_escola uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE e uuid; shared boolean; managed uuid; conns jsonb; counts jsonb; history jsonb; plugs jsonb;
BEGIN
 IF auth.uid() IS NULL OR NOT coalesce(public.is_super_admin(),false) THEN RAISE EXCEPTION 'FISCAL_ADMIN_FORBIDDEN' USING ERRCODE='42501'; END IF;
 SELECT b.empresa_id INTO e FROM public.fiscal_escola_bindings b WHERE b.escola_id=p_escola AND b.is_primary AND b.effective_to IS NULL AND b.effective_from<=current_date;
 SELECT coalesce(jsonb_agg(to_jsonb(p) ORDER BY p.display_name,p.code),'[]'::jsonb) INTO plugs FROM public.fiscal_provider_plugs p;
 IF e IS NULL THEN RETURN jsonb_build_object('plugs',plugs,'empresa_id',NULL,'connections','[]'::jsonb,'counts','{}'::jsonb,'history','[]'::jsonb,'shared',false); END IF;
 SELECT EXISTS(SELECT 1 FROM public.fiscal_escola_bindings b WHERE b.empresa_id=e AND b.is_primary AND b.effective_to IS NULL AND b.escola_id<>p_escola) INTO shared;
 SELECT s.escola_id INTO managed FROM public.fiscal_provider_admin_scope_sandbox s WHERE s.empresa_id=e;
 shared:=shared OR (managed IS NOT NULL AND managed<>p_escola);
 SELECT coalesce(jsonb_agg(to_jsonb(x) ORDER BY x.status,x.id),'[]'::jsonb) INTO conns FROM (
 SELECT c.id,c.provider_code,c.status,
 EXISTS(SELECT 1 FROM public.fiscal_provider_admin_actions_sandbox a WHERE a.empresa_id=e AND a.request->>'action'='test' AND a.result->>'connection_id'=c.id::text) AS tested
 FROM public.fiscal_provider_connections c WHERE c.empresa_id=e AND c.environment='sandbox' ORDER BY c.status,c.id LIMIT 50) x;
 SELECT coalesce(jsonb_object_agg(x.status,x.n),'{}'::jsonb) INTO counts FROM (
 SELECT p.status,count(*) n FROM public.fiscal_operation_processing p JOIN public.fiscal_provider_connections c ON c.id=p.connection_id AND c.empresa_id=p.empresa_id
 WHERE p.empresa_id=e AND c.environment='sandbox' GROUP BY p.status) x;
 SELECT coalesce(jsonb_agg(to_jsonb(x) ORDER BY x.created_at DESC,x.action_id),'[]'::jsonb) INTO history FROM (
 SELECT a.action_id,a.actor_id,a.created_at,a.request,a.result FROM public.fiscal_provider_admin_actions_sandbox a
 WHERE a.escola_id=p_escola AND a.empresa_id=e ORDER BY a.created_at DESC,a.action_id DESC LIMIT 20) x;
 -- Shared companies may be inspected by Super Admin, never manipulated by this per-school UI.
 RETURN jsonb_build_object('plugs',plugs,'empresa_id',e,'shared',shared,'connections',conns,'counts',counts,'history',history);
END $$;

CREATE FUNCTION public.fiscal_provider_admin_command_sandbox(p_escola uuid,p_key uuid,p_action text,p_provider text,
 p_connection uuid,p_expected_active uuid,p_reason text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE a uuid:=auth.uid(); e uuid; existing public.fiscal_provider_admin_actions_sandbox%ROWTYPE;
 target public.fiscal_provider_connections%ROWTYPE; active_id uuid; new_id uuid; req jsonb; result jsonb;
BEGIN
 IF a IS NULL OR NOT coalesce(public.is_super_admin(),false) THEN RAISE EXCEPTION 'FISCAL_ADMIN_FORBIDDEN' USING ERRCODE='42501'; END IF;
 IF p_key IS NULL OR p_escola IS NULL OR p_action IS NULL OR p_action NOT IN ('create','test','activate','disable')
 OR length(btrim(coalesce(p_reason,''))) NOT BETWEEN 10 AND 500
 OR (p_action='create' AND (p_provider IS NULL OR p_connection IS NOT NULL))
 OR (p_action<>'create' AND (p_connection IS NULL OR p_provider IS NOT NULL))
 THEN RAISE EXCEPTION 'FISCAL_ADMIN_INVALID' USING ERRCODE='22023'; END IF;
 IF p_action='create' AND NOT EXISTS(SELECT 1 FROM public.fiscal_provider_plugs p WHERE p.code=p_provider)
 THEN RAISE EXCEPTION 'FISCAL_ADMIN_PLUG_UNKNOWN' USING ERRCODE='22023'; END IF;
 req:=jsonb_build_object('action',p_action,'provider',p_provider,'connection_id',p_connection,'expected_active',p_expected_active,'reason',btrim(p_reason));
 -- Global binding lock only for explicit admin actions, not for reads or payments.
 -- Serializes management and native binding writes, including concurrent insertions.
 LOCK TABLE public.fiscal_escola_bindings IN SHARE ROW EXCLUSIVE MODE;
 SELECT * INTO existing FROM public.fiscal_provider_admin_actions_sandbox WHERE action_id=p_key;
 IF FOUND THEN
  IF (existing.actor_id,existing.escola_id,existing.request) IS DISTINCT FROM (a,p_escola,req)
  THEN RAISE EXCEPTION 'FISCAL_ADMIN_REPLAY_CONFLICT' USING ERRCODE='23505'; END IF;
  RETURN existing.result;
 END IF;
 SELECT b.empresa_id INTO e FROM public.fiscal_escola_bindings b WHERE b.escola_id=p_escola AND b.is_primary AND b.effective_to IS NULL AND b.effective_from<=current_date;
 IF e IS NULL THEN RAISE EXCEPTION 'FISCAL_ADMIN_NO_BINDING' USING ERRCODE='23514'; END IF;
 IF EXISTS(SELECT 1 FROM public.fiscal_escola_bindings b WHERE b.empresa_id=e AND b.is_primary AND b.effective_to IS NULL AND b.escola_id<>p_escola)
 OR EXISTS(SELECT 1 FROM public.fiscal_provider_admin_scope_sandbox s WHERE (s.empresa_id=e AND s.escola_id<>p_escola) OR (s.escola_id=p_escola AND s.empresa_id<>e))
 THEN RAISE EXCEPTION 'FISCAL_ADMIN_SHARED_COMPANY' USING ERRCODE='23514'; END IF;
 -- Lock connection rows before inspecting processing state: admission and claim take
 -- share locks on the same rows. No pending or ambiguous operation is redirected.
 PERFORM 1 FROM public.fiscal_empresas WHERE id=e FOR UPDATE;
 PERFORM 1 FROM public.fiscal_provider_connections WHERE empresa_id=e AND environment='sandbox' ORDER BY id FOR UPDATE;
 SELECT c.id INTO active_id FROM public.fiscal_provider_connections c WHERE c.empresa_id=e AND c.environment='sandbox' AND c.status='active';
 IF active_id IS DISTINCT FROM p_expected_active THEN RAISE EXCEPTION 'FISCAL_ADMIN_STALE' USING ERRCODE='40001'; END IF;
 INSERT INTO public.fiscal_provider_admin_scope_sandbox VALUES(e,p_escola) ON CONFLICT DO NOTHING;
 IF p_action='create' THEN
  IF (SELECT count(*) FROM public.fiscal_provider_connections WHERE empresa_id=e AND environment='sandbox')>=50 THEN RAISE EXCEPTION 'FISCAL_ADMIN_LIMIT' USING ERRCODE='23514'; END IF;
  INSERT INTO public.fiscal_provider_connections(empresa_id,provider_code,environment,status) VALUES(e,p_provider,'sandbox','disabled') RETURNING id INTO new_id;
 ELSE
  SELECT * INTO target FROM public.fiscal_provider_connections WHERE id=p_connection AND empresa_id=e AND environment='sandbox';
  IF NOT FOUND THEN RAISE EXCEPTION 'FISCAL_ADMIN_CONNECTION_SCOPE' USING ERRCODE='42501'; END IF;
  new_id:=target.id;
  IF p_action IN ('test','activate') AND NOT public.fiscal_provider_plug_ready(target.provider_code) THEN RAISE EXCEPTION 'FISCAL_ADMIN_ADAPTER_UNAVAILABLE' USING ERRCODE='23514'; END IF;
  IF p_action='activate' THEN
   IF NOT EXISTS(SELECT 1 FROM public.fiscal_provider_admin_actions_sandbox x WHERE x.empresa_id=e AND x.request->>'action'='test' AND x.result->>'connection_id'=new_id::text)
   THEN RAISE EXCEPTION 'FISCAL_ADMIN_TEST_REQUIRED' USING ERRCODE='23514'; END IF;
   IF EXISTS(SELECT 1 FROM public.fiscal_operation_processing p JOIN public.fiscal_provider_connections c ON c.id=p.connection_id AND c.empresa_id=p.empresa_id WHERE p.empresa_id=e AND c.environment='sandbox' AND p.connection_id<>new_id AND p.status NOT IN ('succeeded','failed'))
   THEN RAISE EXCEPTION 'FISCAL_ADMIN_PENDING' USING ERRCODE='23514'; END IF;
   UPDATE public.fiscal_provider_connections SET status='disabled' WHERE id=active_id AND id<>new_id;
   UPDATE public.fiscal_provider_connections SET status='active' WHERE id=new_id;
  ELSIF p_action='disable' THEN
   IF active_id IS DISTINCT FROM new_id THEN RAISE EXCEPTION 'FISCAL_ADMIN_STALE' USING ERRCODE='40001'; END IF;
   IF EXISTS(SELECT 1 FROM public.fiscal_operation_processing p WHERE p.empresa_id=e AND p.connection_id=new_id AND p.status NOT IN ('succeeded','failed'))
   THEN RAISE EXCEPTION 'FISCAL_ADMIN_PENDING' USING ERRCODE='23514'; END IF;
   UPDATE public.fiscal_provider_connections SET status='disabled' WHERE id=new_id;
  END IF;
 END IF;
 result:=jsonb_build_object('connection_id',new_id,'previous_active',active_id,'active_connection_id',
 CASE WHEN p_action='activate' THEN new_id WHEN p_action='disable' THEN NULL ELSE active_id END,
 'test_kind',CASE WHEN p_action='test' THEN 'plug_health' ELSE NULL END);
 INSERT INTO public.fiscal_provider_admin_actions_sandbox(action_id,actor_id,escola_id,empresa_id,request,result) VALUES(p_key,a,p_escola,e,req,result);
 RETURN result;
END $$;
REVOKE ALL ON FUNCTION public.fiscal_provider_admin_read_sandbox(uuid),public.fiscal_provider_admin_command_sandbox(uuid,uuid,text,text,uuid,uuid,text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.fiscal_provider_admin_read_sandbox(uuid),public.fiscal_provider_admin_command_sandbox(uuid,uuid,text,text,uuid,uuid,text) TO authenticated;
COMMIT;
