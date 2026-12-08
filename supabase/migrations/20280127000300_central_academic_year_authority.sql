-- Central release of an exact school/year transition. School operators retain
-- the existing canonical execution paths; they cannot authorize themselves.
SET LOCAL lock_timeout = '5s';
-- This is an additive successor to the installed #575 authority. Fail
-- closed if the grants or session dependency have not been reconciled.
DO $preflight$
DECLARE r text; t regclass; f regprocedure;
BEGIN
 IF to_regprocedure('public.klasse_auth_session_live()') IS NULL
    OR to_regprocedure('public.check_super_admin_role()') IS NULL THEN
   RAISE EXCEPTION 'ACADEMIC_YEAR_SESSION_AUTHORITY_REQUIRED';
 END IF;
 FOREACH r IN ARRAY ARRAY['anon','authenticated'] LOOP
   FOREACH t IN ARRAY ARRAY['public.anos_letivos'::regclass,'public.periodos_letivos'::regclass] LOOP
     IF has_table_privilege(r,t,'INSERT,UPDATE,DELETE,TRUNCATE,TRIGGER')
       OR has_any_column_privilege(r,t,'INSERT,UPDATE') THEN
       RAISE EXCEPTION 'ACADEMIC_YEAR_BASE_AUTHORITY_REQUIRED';
     END IF;
   END LOOP;
   FOREACH f IN ARRAY ARRAY['public.cutover_ano_letivo_v1(uuid,uuid,uuid)'::regprocedure,
     'public.cutover_ano_letivo_v2(uuid,uuid,uuid,text)'::regprocedure] LOOP
     IF has_function_privilege(r,f,'EXECUTE') THEN
       RAISE EXCEPTION 'ACADEMIC_YEAR_LEGACY_WRITER_STILL_EXPOSED';
     END IF;
   END LOOP;
 END LOOP;
END $preflight$;

CREATE TABLE internal.academic_year_releases (
  escola_id uuid NOT NULL REFERENCES public.escolas(id) ON DELETE CASCADE,
  ano_base integer NOT NULL CHECK (ano_base BETWEEN 2026 AND 2100),
  origem_id uuid REFERENCES public.anos_letivos(id) ON DELETE CASCADE,
  source_version text NOT NULL,
  approved_by uuid NOT NULL,
  approved_at timestamptz NOT NULL DEFAULT now(),
  reason text NOT NULL CHECK (length(btrim(reason)) BETWEEN 5 AND 500),
  PRIMARY KEY (escola_id, ano_base)
);
ALTER TABLE internal.academic_year_releases ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON internal.academic_year_releases FROM PUBLIC, anon, authenticated, service_role;

CREATE FUNCTION internal.academic_year_release_exists(p_school uuid,p_year integer,p_source uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
  SELECT EXISTS (
    SELECT 1 FROM internal.academic_year_releases r
    JOIN public.calendarios_oficiais_anos c ON c.ano_base=r.ano_base
      AND c.estado='PUBLICADO' AND c.versao_documento=r.source_version
    WHERE r.escola_id=p_school AND r.ano_base=p_year
      AND r.origem_id IS NOT DISTINCT FROM p_source
  );
$$;
REVOKE ALL ON FUNCTION internal.academic_year_release_exists(uuid,integer,uuid) FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION public.academic_year_transition_is_released(p_escola_id uuid,p_ano_base integer,p_from_session_id uuid)
RETURNS boolean LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
BEGIN
  IF auth.uid() IS NULL OR public.klasse_auth_session_live() IS DISTINCT FROM TRUE THEN RETURN false; END IF;
  IF public.check_super_admin_role() IS TRUE THEN RETURN internal.academic_year_release_exists(p_escola_id,p_ano_base,p_from_session_id); END IF;
  IF public.current_tenant_escola_id() IS DISTINCT FROM p_escola_id OR
    public.user_has_role_in_school(p_escola_id,ARRAY['admin','admin_escola','staff_admin','diretor','admin_secretaria','secretaria','admin_financeiro']) IS DISTINCT FROM TRUE THEN RETURN false; END IF;
  RETURN internal.academic_year_release_exists(p_escola_id,p_ano_base,p_from_session_id);
END;
$$;
REVOKE ALL ON FUNCTION public.academic_year_transition_is_released(uuid,integer,uuid) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.academic_year_transition_is_released(uuid,integer,uuid) TO authenticated;

CREATE FUNCTION public.release_academic_year_transition(p_escola_id uuid,p_ano_base integer,p_reason text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE
  v_actor uuid:=auth.uid();
  v_source public.anos_letivos%ROWTYPE;
  v_calendar public.calendarios_oficiais_anos%ROWTYPE;
  v_release internal.academic_year_releases%ROWTYPE;
BEGIN
  IF v_actor IS NULL OR public.klasse_auth_session_live() IS DISTINCT FROM TRUE
     OR public.check_super_admin_role() IS DISTINCT FROM TRUE THEN
    RAISE EXCEPTION 'ACADEMIC_YEAR_CENTRAL_AUTHORITY_REQUIRED' USING ERRCODE='42501';
  END IF;
  IF p_ano_base IS NULL OR p_ano_base NOT BETWEEN 2026 AND 2100 OR p_reason IS NULL OR length(btrim(p_reason)) NOT BETWEEN 5 AND 500 THEN
    RAISE EXCEPTION 'ACADEMIC_YEAR_RELEASE_INVALID' USING ERRCODE='23514';
  END IF;
  PERFORM 1 FROM public.escolas WHERE id=p_escola_id AND tenant_type='k12' AND status='ativa' FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'ACADEMIC_SCHOOL_NOT_AVAILABLE' USING ERRCODE='23514'; END IF;
  SELECT * INTO v_source FROM public.anos_letivos WHERE escola_id=p_escola_id AND ativo IS TRUE FOR UPDATE;
  IF v_source.id IS NOT NULL THEN
    IF p_ano_base<>v_source.ano+1 THEN RAISE EXCEPTION 'ACADEMIC_YEAR_RELEASE_NOT_NEXT' USING ERRCODE='23514'; END IF;
  ELSIF EXISTS(SELECT 1 FROM public.anos_letivos WHERE escola_id=p_escola_id AND (ano<>p_ano_base OR arquivado_em IS NOT NULL))
      OR EXISTS(SELECT 1 FROM public.escolas WHERE id=p_escola_id AND onboarding_finalizado IS TRUE) THEN
    RAISE EXCEPTION 'ACADEMIC_YEAR_INITIAL_ACTIVATION_REQUIRED' USING ERRCODE='23514';
  END IF;
  IF EXISTS(SELECT 1 FROM public.anos_letivos WHERE escola_id=p_escola_id AND ano=p_ano_base AND arquivado_em IS NOT NULL) THEN
    RAISE EXCEPTION 'ACADEMIC_YEAR_CLOSED' USING ERRCODE='23514';
  END IF;
  SELECT * INTO v_calendar FROM public.calendarios_oficiais_anos WHERE ano_base=p_ano_base AND estado='PUBLICADO' FOR SHARE;
  IF NOT FOUND OR v_calendar.versao_documento IS NULL THEN RAISE EXCEPTION 'OFFICIAL_CALENDAR_NOT_PUBLISHED' USING ERRCODE='23514'; END IF;
  SELECT * INTO v_release FROM internal.academic_year_releases WHERE escola_id=p_escola_id AND ano_base=p_ano_base;
  IF FOUND AND v_release.origem_id IS NOT DISTINCT FROM v_source.id AND v_release.source_version=v_calendar.versao_documento THEN
    RETURN jsonb_build_object('ok',true,'already_released',true,'ano_base',p_ano_base,'approved_at',v_release.approved_at);
  END IF;
  INSERT INTO internal.academic_year_releases(escola_id,ano_base,origem_id,source_version,approved_by,reason)
  VALUES(p_escola_id,p_ano_base,v_source.id,v_calendar.versao_documento,v_actor,btrim(p_reason))
  ON CONFLICT(escola_id,ano_base) DO UPDATE SET origem_id=excluded.origem_id,source_version=excluded.source_version,approved_by=excluded.approved_by,reason=excluded.reason,approved_at=now()
  RETURNING * INTO v_release;
  INSERT INTO public.audit_logs(escola_id,actor_id,action,entity,entity_id,portal,details)
  VALUES(p_escola_id,v_actor,'ACADEMIC_YEAR_TRANSITION_RELEASED','anos_letivos',p_escola_id::text,'super-admin',
    jsonb_build_object('ano_base',p_ano_base,'origem_id',v_source.id,'source_version',v_calendar.versao_documento,'reason',btrim(p_reason)));
  RETURN jsonb_build_object('ok',true,'ano_base',p_ano_base,'approved_at',v_release.approved_at);
END;
$$;
REVOKE ALL ON FUNCTION public.release_academic_year_transition(uuid,integer,text) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.release_academic_year_transition(uuid,integer,text) TO authenticated;

CREATE FUNCTION public.academic_year_release_overview(p_escola_id uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE v_source public.anos_letivos%ROWTYPE; v_options jsonb;
BEGIN
  IF auth.uid() IS NULL OR public.klasse_auth_session_live() IS DISTINCT FROM TRUE OR public.check_super_admin_role() IS DISTINCT FROM TRUE THEN
    RAISE EXCEPTION 'ACADEMIC_YEAR_CENTRAL_AUTHORITY_REQUIRED' USING ERRCODE='42501';
  END IF;
  IF NOT EXISTS(SELECT 1 FROM public.escolas WHERE id=p_escola_id AND tenant_type='k12') THEN RAISE EXCEPTION 'ACADEMIC_SCHOOL_NOT_AVAILABLE' USING ERRCODE='23514'; END IF;
  SELECT * INTO v_source FROM public.anos_letivos WHERE escola_id=p_escola_id AND ativo IS TRUE;
  SELECT coalesce(jsonb_agg(jsonb_build_object('ano_base',c.ano_base,'released',internal.academic_year_release_exists(p_escola_id,c.ano_base,v_source.id)) ORDER BY c.ano_base),'[]'::jsonb) INTO v_options
  FROM public.calendarios_oficiais_anos c WHERE c.estado='PUBLICADO' AND c.ano_base>=2026
    AND ((v_source.id IS NOT NULL AND c.ano_base=v_source.ano+1)
      OR (v_source.id IS NULL AND NOT EXISTS(SELECT 1 FROM public.anos_letivos a WHERE a.escola_id=p_escola_id AND (a.ano<>c.ano_base OR a.arquivado_em IS NOT NULL))
        AND NOT EXISTS(SELECT 1 FROM public.escolas e WHERE e.id=p_escola_id AND e.onboarding_finalizado IS TRUE)))
    AND NOT EXISTS(SELECT 1 FROM public.anos_letivos a WHERE a.escola_id=p_escola_id AND a.ano=c.ano_base AND a.arquivado_em IS NOT NULL);
  RETURN jsonb_build_object('active_year',v_source.ano,'options',v_options);
END;
$$;
REVOKE ALL ON FUNCTION public.academic_year_release_overview(uuid) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.academic_year_release_overview(uuid) TO authenticated;

-- Guard the physical year write, regardless of which exposed RPC reaches it.
-- Trusted SQL maintenance with no JWT remains possible only under the actual
-- postgres login, not a PostgREST role. Existing rows are not rewritten.
CREATE FUNCTION internal.guard_central_academic_year_release()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE v_source uuid;
BEGIN
  IF auth.uid() IS NULL AND session_user='postgres' AND current_setting('role',true) IN ('none','postgres') THEN RETURN NEW; END IF;
  IF auth.uid() IS NULL OR public.klasse_auth_session_live() IS DISTINCT FROM TRUE THEN
    RAISE EXCEPTION 'ACADEMIC_SESSION_NOT_LIVE' USING ERRCODE='42501';
  END IF;
  IF public.check_super_admin_role() IS TRUE THEN RETURN NEW; END IF;
  IF public.current_tenant_escola_id() IS DISTINCT FROM NEW.escola_id
     OR public.user_has_role_in_school(NEW.escola_id,ARRAY['admin','admin_escola','staff_admin','diretor','admin_secretaria','secretaria','admin_financeiro']) IS DISTINCT FROM TRUE THEN
    RAISE EXCEPTION 'ACADEMIC_YEAR_CENTRAL_AUTHORITY_REQUIRED' USING ERRCODE='42501';
  END IF;
  -- Serialize with central approval and the canonical writers. The target
  -- calendar row is also locked against a version change until commit.
  PERFORM 1 FROM public.escolas WHERE id=NEW.escola_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'ACADEMIC_SCHOOL_NOT_AVAILABLE' USING ERRCODE='23514'; END IF;
  IF TG_OP='UPDATE' THEN
    IF (NEW.escola_id,NEW.ano,NEW.data_inicio,NEW.data_fim) IS DISTINCT FROM (OLD.escola_id,OLD.ano,OLD.data_inicio,OLD.data_fim) THEN
      RAISE EXCEPTION 'ACADEMIC_YEAR_CENTRAL_AUTHORITY_REQUIRED' USING ERRCODE='42501';
    END IF;
    IF NEW.ativo IS NOT DISTINCT FROM OLD.ativo THEN RETURN NEW; END IF;
    IF OLD.ativo IS TRUE AND NEW.ativo IS FALSE THEN
      PERFORM 1 FROM public.calendarios_oficiais_anos WHERE ano_base=OLD.ano+1 FOR SHARE;
      IF NOT internal.academic_year_release_exists(OLD.escola_id,OLD.ano+1,OLD.id) THEN
        RAISE EXCEPTION 'ACADEMIC_YEAR_RELEASE_REQUIRED' USING ERRCODE='23514';
      END IF;
      RETURN NEW;
    END IF;
    -- Canonical cutover deactivates the source first; validate its exact ID
    -- even after the active pointer has changed within the transaction.
    SELECT a.id INTO v_source FROM public.anos_letivos a WHERE a.escola_id=NEW.escola_id AND a.ano=NEW.ano-1;
  ELSE
    SELECT a.id INTO v_source FROM public.anos_letivos a WHERE a.escola_id=NEW.escola_id AND a.ativo IS TRUE;
  END IF;
  PERFORM 1 FROM public.calendarios_oficiais_anos WHERE ano_base=NEW.ano FOR SHARE;
  IF NOT internal.academic_year_release_exists(NEW.escola_id,NEW.ano,v_source) THEN
    RAISE EXCEPTION 'ACADEMIC_YEAR_RELEASE_REQUIRED' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION internal.guard_central_academic_year_release() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER aa_guard_central_academic_year_release BEFORE INSERT OR UPDATE OF ativo,escola_id,ano,data_inicio,data_fim
ON public.anos_letivos FOR EACH ROW EXECUTE FUNCTION internal.guard_central_academic_year_release();
NOTIFY pgrst,'reload schema';
