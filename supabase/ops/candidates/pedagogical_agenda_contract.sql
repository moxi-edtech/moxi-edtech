-- Forward-only purpose-specific agenda readers/writer. Existing table/columns/ACLs preserved.
BEGIN;
SET LOCAL lock_timeout='5s';
DO $preflight$ BEGIN
 IF to_regprocedure('public.klasse_pedagogical_agenda_event_v1(uuid,uuid,text,text,timestamp with time zone,timestamp with time zone,text)') IS NOT NULL
 OR to_regprocedure('klasse_private.pedagogical_domain_restricted(uuid)') IS NULL
 OR NOT EXISTS(SELECT 1 FROM pg_class WHERE oid='public.events'::regclass AND relrowsecurity)
 OR (SELECT count(*) FROM pg_attribute WHERE attrelid='public.events'::regclass AND attnum>0 AND NOT attisdropped)<>7
 THEN RAISE EXCEPTION 'PEDAGOGICAL_AGENDA_BASELINE_CHANGED'; END IF;
END $preflight$;

CREATE FUNCTION klasse_private.pedagogical_agenda_year_scope(p_school uuid,p_year uuid,p_write boolean)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $scope$
 SELECT coalesce(p_school=public.current_tenant_escola_id()
  AND a->>'user_id'=auth.uid()::text AND a->>'school_id'=p_school::text
  AND a->>'membership_role'='diretor_pedagogico'
  AND a->'capabilities' ? (CASE WHEN p_write THEN 'calendar.manage' ELSE 'calendar.read' END)
  AND EXISTS(SELECT 1 FROM public.anos_letivos y WHERE y.id=p_year AND y.escola_id=p_school
   AND y.data_inicio IS NOT NULL AND y.data_fim>=y.data_inicio
   AND (NOT p_write OR (y.ativo AND y.arquivado_em IS NULL)))
  AND NOT EXISTS(SELECT 1 FROM public.turmas t WHERE t.escola_id=p_school AND t.session_id=p_year
    AND (t.ano_letivo_id IS DISTINCT FROM p_year
     OR NOT coalesce(cc_security.allowed_turma(t.escola_id,t.id,t.ano_letivo),false))),false)
 FROM (SELECT public.klasse_institutional_membership_authority(p_school) a) q
$scope$;
REVOKE ALL ON FUNCTION klasse_private.pedagogical_agenda_year_scope(uuid,uuid,boolean) FROM PUBLIC,anon,service_role;
GRANT EXECUTE ON FUNCTION klasse_private.pedagogical_agenda_year_scope(uuid,uuid,boolean) TO authenticated;

-- Table has no academic-year column. The year is validated against the event
-- interval and frozen in the audit, rather than trusting a caller's tenant hint.
CREATE FUNCTION public.klasse_pedagogical_agenda_event_v1(p_school uuid,p_year uuid,p_title text,p_description text,p_start timestamptz,p_end timestamptz,p_audience text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $event$
DECLARE y public.anos_letivos%ROWTYPE; e public.events%ROWTYPE;
BEGIN
 SELECT * INTO y FROM public.anos_letivos WHERE id=p_year AND escola_id=p_school FOR SHARE;
 IF NOT FOUND OR NOT klasse_private.pedagogical_agenda_year_scope(p_school,p_year,true) THEN
  RAISE EXCEPTION 'PEDAGOGICAL_AGENDA_FORBIDDEN' USING ERRCODE='42501'; END IF;
 IF length(btrim(coalesce(p_title,''))) NOT BETWEEN 1 AND 200
 OR length(coalesce(p_description,''))>4000
 OR p_start IS NULL OR (p_end IS NOT NULL AND p_end<p_start)
 OR (p_start AT TIME ZONE 'Africa/Luanda')::date NOT BETWEEN y.data_inicio AND y.data_fim
 OR (coalesce(p_end,p_start) AT TIME ZONE 'Africa/Luanda')::date NOT BETWEEN y.data_inicio AND y.data_fim
 OR p_audience IS NULL OR p_audience NOT IN ('todos','alunos','professores','responsaveis') THEN
  RAISE EXCEPTION 'PEDAGOGICAL_AGENDA_INVALID' USING ERRCODE='22023'; END IF;
 INSERT INTO public.events(escola_id,titulo,descricao,inicio_at,fim_at,publico_alvo)
 VALUES(p_school,btrim(p_title),nullif(btrim(p_description),''),p_start,p_end,p_audience) RETURNING * INTO e;
 INSERT INTO public.audit_logs(escola_id,actor_id,action,entity,entity_id,portal,details)
 VALUES(p_school,auth.uid(),'ACADEMIC_AGENDA_EVENT_CREATED','events',e.id::text,'direccao',
  jsonb_build_object('ano_letivo_id',p_year,'publico_alvo',p_audience,'inicio_at',p_start,'fim_at',p_end));
 RETURN to_jsonb(e);
END $event$;
REVOKE ALL ON FUNCTION public.klasse_pedagogical_agenda_event_v1(uuid,uuid,text,text,timestamptz,timestamptz,text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.klasse_pedagogical_agenda_event_v1(uuid,uuid,text,text,timestamptz,timestamptz,text) TO authenticated;

-- Direct writes cannot skip the authoritative scope checks or atomic audit.
CREATE FUNCTION klasse_private.guard_pedagogical_agenda_event()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $guard$
BEGIN
 IF current_user IN ('authenticated','anon') THEN
  IF TG_OP='INSERT' THEN
   IF klasse_private.pedagogical_domain_restricted(NEW.escola_id) THEN
    RAISE EXCEPTION 'PEDAGOGICAL_AGENDA_USE_WRITER' USING ERRCODE='42501'; END IF;
  ELSIF TG_OP='DELETE' THEN
   IF klasse_private.pedagogical_domain_restricted(OLD.escola_id) THEN
    RAISE EXCEPTION 'PEDAGOGICAL_AGENDA_USE_WRITER' USING ERRCODE='42501'; END IF;
  ELSIF klasse_private.pedagogical_domain_restricted(OLD.escola_id)
     OR klasse_private.pedagogical_domain_restricted(NEW.escola_id) THEN
   RAISE EXCEPTION 'PEDAGOGICAL_AGENDA_USE_WRITER' USING ERRCODE='42501';
  END IF;
 END IF;
 IF TG_OP='DELETE' THEN RETURN OLD; END IF;
 RETURN NEW;
END $guard$;
REVOKE ALL ON FUNCTION klasse_private.guard_pedagogical_agenda_event() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER trg_guard_pedagogical_agenda_event BEFORE INSERT OR UPDATE OR DELETE ON public.events
 FOR EACH ROW EXECUTE FUNCTION klasse_private.guard_pedagogical_agenda_event();

CREATE FUNCTION public.klasse_pedagogical_agenda_page_v1(p_school uuid,p_year uuid,p_offset integer DEFAULT 0)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $reader$
DECLARE result jsonb; more boolean;
BEGIN
 IF NOT klasse_private.pedagogical_agenda_year_scope(p_school,p_year,false) THEN
  RAISE EXCEPTION 'PEDAGOGICAL_AGENDA_FORBIDDEN' USING ERRCODE='42501'; END IF;
 IF p_offset IS NULL OR p_offset<0 OR p_offset>100000 THEN
  RAISE EXCEPTION 'PEDAGOGICAL_AGENDA_PAGE_INVALID' USING ERRCODE='22023'; END IF;
 WITH rows AS (
  SELECT e.id,e.escola_id,e.titulo,e.descricao,e.inicio_at,e.fim_at,e.publico_alvo
  FROM public.events e JOIN public.anos_letivos y ON y.escola_id=e.escola_id AND y.id=p_year
  WHERE e.escola_id=p_school AND e.publico_alvo IN ('todos','alunos','professores','responsaveis')
   AND (e.inicio_at AT TIME ZONE 'Africa/Luanda')::date<=y.data_fim
   AND (coalesce(e.fim_at,e.inicio_at) AT TIME ZONE 'Africa/Luanda')::date>=y.data_inicio
  ORDER BY e.inicio_at,e.id LIMIT 51 OFFSET p_offset
 ), n AS(SELECT *,row_number() OVER(ORDER BY inicio_at,id) rn FROM rows)
 SELECT coalesce(jsonb_agg(to_jsonb(n)-'rn' ORDER BY rn) FILTER(WHERE rn<=50),'[]'::jsonb),count(*)>50 INTO result,more FROM n;
 RETURN jsonb_build_object('items',result,'nextOffset',CASE WHEN more THEN p_offset+50 END);
END $reader$;
REVOKE ALL ON FUNCTION public.klasse_pedagogical_agenda_page_v1(uuid,uuid,integer) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.klasse_pedagogical_agenda_page_v1(uuid,uuid,integer) TO authenticated;
NOTIFY pgrst,'reload schema';
COMMIT;
