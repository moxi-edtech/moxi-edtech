-- Explicit, opt-in annual tuition due day. No migration-time price or charge
-- changes. Existing price rules remain the sole inputs of billing writers.
CREATE TABLE klasse_private.school_tuition_due_policy (
 escola_id uuid NOT NULL REFERENCES public.escolas(id) ON DELETE CASCADE,
 ano_letivo integer NOT NULL,
 session_id uuid NOT NULL REFERENCES public.anos_letivos(id) ON DELETE CASCADE,
 id uuid GENERATED ALWAYS AS (session_id) STORED,
 dia integer NOT NULL CHECK (dia BETWEEN 1 AND 28),
 PRIMARY KEY(escola_id,ano_letivo),
 UNIQUE(session_id)
);
ALTER TABLE klasse_private.school_tuition_due_policy ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON klasse_private.school_tuition_due_policy FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER trg_audit_school_tuition_due_policy AFTER INSERT OR UPDATE OR DELETE ON klasse_private.school_tuition_due_policy
 FOR EACH ROW EXECUTE FUNCTION public.audit_dml_trigger();

CREATE FUNCTION klasse_private.tuition_due_authority(p_school uuid,p_write boolean)
RETURNS void LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=''
AS $fn$
DECLARE authority jsonb; roles text[];
BEGIN
 roles:=CASE WHEN p_write THEN ARRAY['admin','admin_escola','staff_admin','admin_financeiro','financeiro']
 ELSE ARRAY['admin','admin_escola','staff_admin','admin_financeiro','financeiro','secretaria','diretor'] END;
 IF auth.uid() IS NULL OR current_setting('role',true) IS DISTINCT FROM 'authenticated'
 OR p_school IS DISTINCT FROM public.current_tenant_escola_id()
 OR public.klasse_auth_session_live() IS DISTINCT FROM true
 OR klasse_private.pedagogical_domain_restricted(p_school) IS TRUE
 THEN RAISE EXCEPTION 'TUITION_DUE_FORBIDDEN' USING ERRCODE='42501'; END IF;
 authority:=public.klasse_institutional_membership_context(p_school=>p_school,p_context_only=>true,p_roles=>roles)::jsonb;
 IF authority->>'role_allowed' IS DISTINCT FROM 'true'
 OR authority->>'user_id' IS DISTINCT FROM auth.uid()::text
 OR authority->>'school_id' IS DISTINCT FROM p_school::text
 THEN RAISE EXCEPTION 'TUITION_DUE_FORBIDDEN' USING ERRCODE='42501'; END IF;
END $fn$;
REVOKE ALL ON FUNCTION klasse_private.tuition_due_authority(uuid,boolean) FROM PUBLIC,anon,authenticated,service_role;

-- All price mutations and the common-day command share this short,
-- nonblocking, tenant/year-scoped transaction fence. No global table lock.
CREATE FUNCTION klasse_private.tuition_due_lock(p_school uuid,p_year integer)
RETURNS void LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path=''
AS $fn$
BEGIN
 IF current_setting('transaction_isolation')<>'read committed' THEN RAISE EXCEPTION 'TUITION_DUE_RETRY' USING ERRCODE='40001'; END IF;
 IF NOT pg_try_advisory_xact_lock(hashtextextended('klasse:tuition-due:'||p_school::text||':'||p_year::text,0))
 THEN RAISE EXCEPTION 'TUITION_DUE_CONCURRENT_CHANGE' USING ERRCODE='40001'; END IF;
END $fn$;
REVOKE ALL ON FUNCTION klasse_private.tuition_due_lock(uuid,integer) FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION klasse_private.enforce_tuition_due_policy()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=''
AS $fn$
DECLARE policy klasse_private.school_tuition_due_policy%ROWTYPE;
BEGIN
 IF TG_OP='DELETE' THEN
  PERFORM klasse_private.tuition_due_lock(OLD.escola_id,OLD.ano_letivo);
  RETURN OLD;
 END IF;
 PERFORM klasse_private.tuition_due_lock(NEW.escola_id,NEW.ano_letivo);
 SELECT * INTO policy FROM klasse_private.school_tuition_due_policy p
 WHERE p.escola_id=NEW.escola_id AND p.ano_letivo=NEW.ano_letivo;
 IF FOUND THEN
  IF NEW.session_id IS DISTINCT FROM policy.session_id THEN
   RAISE EXCEPTION 'TUITION_DUE_SESSION_DRIFT' USING ERRCODE='40001';
  END IF;
  IF TG_OP='INSERT' AND NEW.dia_vencimento IS NULL THEN NEW.dia_vencimento:=policy.dia;
  ELSIF NEW.dia_vencimento IS DISTINCT FROM policy.dia THEN
   RAISE EXCEPTION 'TUITION_DUE_COMMON_ACTIVE' USING ERRCODE='40001';
  END IF;
 END IF;
 RETURN NEW;
END $fn$;
REVOKE ALL ON FUNCTION klasse_private.enforce_tuition_due_policy() FROM PUBLIC,anon,authenticated,service_role;
-- AFTER the existing BEFORE scope/zero guards, before the actual row write.
CREATE TRIGGER zz_financeiro_tuition_due_policy BEFORE INSERT OR UPDATE OR DELETE ON public.financeiro_tabelas
 FOR EACH ROW EXECUTE FUNCTION klasse_private.enforce_tuition_due_policy();

CREATE FUNCTION klasse_private.read_school_tuition_due_policy(p_school uuid,p_session uuid,p_year integer)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=''
AS $fn$
DECLARE active boolean; day integer;
BEGIN
 PERFORM klasse_private.tuition_due_authority(p_school,false);
 SELECT y.ativo INTO active FROM public.anos_letivos y WHERE y.id=p_session AND y.escola_id=p_school AND y.ano=p_year;
 IF NOT FOUND OR (SELECT count(*) FROM public.anos_letivos y WHERE y.escola_id=p_school AND y.ano=p_year)<>1
 THEN RAISE EXCEPTION 'TUITION_DUE_YEAR_INVALID' USING ERRCODE='22023'; END IF;
 IF EXISTS(SELECT 1 FROM klasse_private.school_tuition_due_policy p WHERE p.escola_id=p_school AND p.ano_letivo=p_year AND p.session_id<>p_session)
 THEN RAISE EXCEPTION 'TUITION_DUE_SESSION_DRIFT' USING ERRCODE='40001'; END IF;
 SELECT p.dia INTO day FROM klasse_private.school_tuition_due_policy p WHERE p.escola_id=p_school AND p.ano_letivo=p_year AND p.session_id=p_session;
 RETURN jsonb_build_object('ok',true,'escola_id',p_school,'session_id',p_session,'ano_letivo',p_year,'active',active,'common_day',day);
END $fn$;
REVOKE ALL ON FUNCTION klasse_private.read_school_tuition_due_policy(uuid,uuid,integer) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION klasse_private.read_school_tuition_due_policy(uuid,uuid,integer) TO authenticated;
CREATE FUNCTION public.get_school_tuition_due_policy(p_school uuid,p_session uuid,p_year integer)
RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path=''
AS $fn$ SELECT klasse_private.read_school_tuition_due_policy(p_school,p_session,p_year) $fn$;
REVOKE ALL ON FUNCTION public.get_school_tuition_due_policy(uuid,uuid,integer) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.get_school_tuition_due_policy(uuid,uuid,integer) TO authenticated;

CREATE FUNCTION klasse_private.save_school_tuition_due_policy(p_school uuid,p_session uuid,p_year integer,p_day integer,p_expected_day integer,p_expected_rules jsonb)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=''
AS $fn$
DECLARE before_day integer; snapshot jsonb; expected jsonb; changed integer;
BEGIN
 PERFORM klasse_private.tuition_due_authority(p_school,true);
 IF (p_day IS NOT NULL AND p_day NOT BETWEEN 1 AND 28)
 OR jsonb_typeof(p_expected_rules) IS DISTINCT FROM 'array'
 OR jsonb_array_length(p_expected_rules)>50000
 THEN RAISE EXCEPTION 'TUITION_DUE_INVALID' USING ERRCODE='22023'; END IF;
 PERFORM klasse_private.tuition_due_lock(p_school,p_year);
 PERFORM klasse_private.tuition_due_authority(p_school,true);
 PERFORM 1 FROM public.anos_letivos y WHERE y.id=p_session AND y.escola_id=p_school AND y.ano=p_year AND y.ativo FOR SHARE;
 IF NOT FOUND OR (SELECT count(*) FROM public.anos_letivos y WHERE y.escola_id=p_school AND y.ano=p_year)<>1
 THEN RAISE EXCEPTION 'TUITION_DUE_YEAR_INVALID' USING ERRCODE='22023'; END IF;
 IF EXISTS(SELECT 1 FROM klasse_private.school_tuition_due_policy p WHERE p.escola_id=p_school AND p.ano_letivo=p_year AND p.session_id<>p_session)
 THEN RAISE EXCEPTION 'TUITION_DUE_SESSION_DRIFT' USING ERRCODE='40001'; END IF;
 SELECT p.dia INTO before_day FROM klasse_private.school_tuition_due_policy p WHERE p.escola_id=p_school AND p.ano_letivo=p_year AND p.session_id=p_session;
 IF before_day IS DISTINCT FROM p_expected_day OR EXISTS(SELECT 1 FROM public.financeiro_tabelas f WHERE f.escola_id=p_school AND f.ano_letivo=p_year AND f.session_id IS DISTINCT FROM p_session)
 THEN RAISE EXCEPTION 'TUITION_DUE_STALE' USING ERRCODE='40001'; END IF;
 SELECT coalesce(jsonb_agg(jsonb_build_object('id',f.id,'updated_at',f.updated_at) ORDER BY f.id),'[]'::jsonb)
 INTO snapshot FROM public.financeiro_tabelas f WHERE f.escola_id=p_school AND f.ano_letivo=p_year;
 SELECT coalesce(jsonb_agg(jsonb_build_object('id',e.id,'updated_at',e.updated_at) ORDER BY e.id),'[]'::jsonb)
 INTO expected FROM jsonb_to_recordset(p_expected_rules) AS e(id uuid,updated_at timestamptz);
 IF snapshot IS DISTINCT FROM expected THEN RAISE EXCEPTION 'TUITION_DUE_STALE' USING ERRCODE='40001'; END IF;
 IF p_day IS NULL THEN
  DELETE FROM klasse_private.school_tuition_due_policy p WHERE p.escola_id=p_school AND p.ano_letivo=p_year AND p.session_id=p_session;
  RETURN jsonb_build_object('ok',true,'common_day',NULL,'changed_rules',0);
 END IF;
 INSERT INTO klasse_private.school_tuition_due_policy(escola_id,ano_letivo,session_id,dia) VALUES(p_school,p_year,p_session,p_day)
 ON CONFLICT(escola_id,ano_letivo) DO UPDATE SET dia=excluded.dia WHERE school_tuition_due_policy.session_id=excluded.session_id;
 IF NOT FOUND THEN RAISE EXCEPTION 'TUITION_DUE_SESSION_DRIFT' USING ERRCODE='40001'; END IF;
 -- Preserve money, confirmed gratuity, scopes and all issued charges.
 UPDATE public.financeiro_tabelas SET dia_vencimento=p_day WHERE escola_id=p_school AND ano_letivo=p_year AND session_id=p_session AND dia_vencimento IS DISTINCT FROM p_day;
 GET DIAGNOSTICS changed=ROW_COUNT;
 -- Synchronize only the existing school default, never create unrelated defaults.
 UPDATE public.configuracoes_financeiro SET dia_vencimento_padrao=p_day WHERE escola_id=p_school AND dia_vencimento_padrao IS DISTINCT FROM p_day;
 RETURN jsonb_build_object('ok',true,'common_day',p_day,'changed_rules',changed);
END $fn$;
REVOKE ALL ON FUNCTION klasse_private.save_school_tuition_due_policy(uuid,uuid,integer,integer,integer,jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION klasse_private.save_school_tuition_due_policy(uuid,uuid,integer,integer,integer,jsonb) TO authenticated;
CREATE FUNCTION public.set_school_tuition_due_policy(p_school uuid,p_session uuid,p_year integer,p_day integer,p_expected_day integer,p_expected_rules jsonb)
RETURNS jsonb LANGUAGE sql VOLATILE SECURITY INVOKER SET search_path=''
AS $fn$ SELECT klasse_private.save_school_tuition_due_policy(p_school,p_session,p_year,p_day,p_expected_day,p_expected_rules) $fn$;
REVOKE ALL ON FUNCTION public.set_school_tuition_due_policy(uuid,uuid,integer,integer,integer,jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.set_school_tuition_due_policy(uuid,uuid,integer,integer,integer,jsonb) TO authenticated;
