-- Calendar settings: extend the canonical deadline writer without changing its signature.
-- No RLS, table grants, official dates, financial writes or rollout activation.
BEGIN;
SET LOCAL lock_timeout='5s';
DO $preflight$
BEGIN
 IF (SELECT md5(btrim(prosrc)) FROM pg_proc WHERE oid=to_regprocedure('public.upsert_bulk_periodos_letivos(uuid,jsonb)')) IS DISTINCT FROM '8c01690d0ba07da217fc2c6d39cf2748'
 OR to_regprocedure('klasse_private.has_academic_capability(uuid,text)') IS NULL
 OR to_regprocedure('klasse_private.pedagogical_calendar_settings_scope(uuid)') IS NOT NULL
 THEN RAISE EXCEPTION 'PEDAGOGICAL_CALENDAR_SETTINGS_BASELINE_CHANGED'; END IF;
END $preflight$;

-- School-wide deadlines affect every polo, including poles without classes.
-- The exact institutional authority owns session, rotation, actor, tenant and rollout.
CREATE FUNCTION klasse_private.pedagogical_calendar_settings_scope(p_school uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $scope$
 SELECT coalesce(klasse_private.has_academic_capability(p_school,'calendar.manage')
 AND klasse_private.has_academic_capability(p_school,'calendar.read')
 AND (NOT cc_security.is_enforced(p_school) OR (
   EXISTS(SELECT 1 FROM public.escola_polos p WHERE p.escola_id=p_school AND p.ativo)
   AND NOT EXISTS(
     SELECT 1 FROM public.escola_polos p WHERE p.escola_id=p_school AND p.ativo
       AND NOT EXISTS(SELECT 1 FROM public.escola_user_polos u
         WHERE u.escola_id=p_school AND u.polo_id=p.id AND u.user_id=auth.uid()))
   AND NOT EXISTS(SELECT 1 FROM public.turmas t JOIN public.anos_letivos y
     ON y.escola_id=t.escola_id AND y.id=t.session_id AND y.ativo AND y.arquivado_em IS NULL
     WHERE t.escola_id=p_school AND NOT coalesce(cc_security.allowed_turma(t.escola_id,t.id,t.ano_letivo),false))
 )),false)
$scope$;
REVOKE ALL ON FUNCTION klasse_private.pedagogical_calendar_settings_scope(uuid) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION klasse_private.pedagogical_calendar_settings_scope(uuid) TO authenticated;

DO $writer$
DECLARE original text; changed text; guard text;
BEGIN
 SELECT pg_get_functiondef('public.upsert_bulk_periodos_letivos(uuid,jsonb)'::regprocedure) INTO original;
 guard:='OR public.user_has_role_in_school(p_escola_id,ARRAY[''admin'',''admin_escola'',''diretor'']) IS DISTINCT FROM TRUE';
 IF (length(original)-length(replace(original,guard,'')))/length(guard)<>1 THEN
   RAISE EXCEPTION 'PEDAGOGICAL_CALENDAR_SETTINGS_GUARD_CHANGED'; END IF;
 changed:=replace(original,guard,
   'OR (public.user_has_role_in_school(p_escola_id,ARRAY[''admin'',''admin_escola'',''diretor'']) IS DISTINCT FROM TRUE
     AND NOT klasse_private.pedagogical_calendar_settings_scope(p_escola_id))');
 -- Revalidate after waiting for the canonical school/period locks.
 guard:='v_seen := array_append(v_seen,v_old.id);';
 IF (length(changed)-length(replace(changed,guard,'')))/length(guard)<>1 THEN
   RAISE EXCEPTION 'PEDAGOGICAL_CALENDAR_SETTINGS_LOCK_CHANGED'; END IF;
 changed:=replace(changed,guard,
   'IF public.klasse_auth_session_live() IS DISTINCT FROM true
     OR (public.user_has_role_in_school(p_escola_id,ARRAY[''admin'',''admin_escola'',''diretor'']) IS DISTINCT FROM true
       AND NOT klasse_private.pedagogical_calendar_settings_scope(p_escola_id)) THEN
       RAISE EXCEPTION ''ACADEMIC_PERIOD_FORBIDDEN'' USING ERRCODE=''42501'';
     END IF;
     v_seen := array_append(v_seen,v_old.id);');
 EXECUTE changed;
END $writer$;

-- A presentation readiness probe; mutation writers repeat the authority checks.
CREATE FUNCTION public.klasse_pedagogical_calendar_settings_allowed_v1(p_school uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $allowed$
 SELECT klasse_private.pedagogical_calendar_settings_scope(p_school)
$allowed$;
REVOKE ALL ON FUNCTION public.klasse_pedagogical_calendar_settings_allowed_v1(uuid) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.klasse_pedagogical_calendar_settings_allowed_v1(uuid) TO authenticated;

-- Shared event writer. Official MED dates continue to belong to the lifecycle.
-- The client-generated ID makes an uncertain INSERT safely repeatable.
CREATE FUNCTION public.klasse_save_school_calendar_event_v1(p_school uuid,p_year uuid,p_action text,p_event jsonb,p_motivo text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $event$
DECLARE y public.anos_letivos%ROWTYPE; old public.calendario_eventos%ROWTYPE;
 written public.calendario_eventos%ROWTYPE; actor uuid:=auth.uid(); pedagogical boolean;
 event_id uuid; starts date; ends date;
BEGIN
 IF actor IS NULL OR public.current_tenant_escola_id() IS DISTINCT FROM p_school
 OR public.klasse_auth_session_live() IS DISTINCT FROM true
 THEN RAISE EXCEPTION 'ACADEMIC_CALENDAR_FORBIDDEN' USING ERRCODE='42501'; END IF;
 pedagogical:=klasse_private.is_pedagogical_principal();
 IF (CASE WHEN pedagogical THEN NOT klasse_private.pedagogical_calendar_settings_scope(p_school)
 ELSE public.user_has_role_in_school(p_school,ARRAY['admin','admin_escola','diretor']) IS DISTINCT FROM true END)
 THEN RAISE EXCEPTION 'ACADEMIC_CALENDAR_FORBIDDEN' USING ERRCODE='42501'; END IF;
 IF p_action IS NULL OR p_action NOT IN ('create','delete') OR jsonb_typeof(p_event) IS DISTINCT FROM 'object'
 OR length(btrim(coalesce(p_motivo,''))) NOT BETWEEN 5 AND 1000
 THEN RAISE EXCEPTION 'ACADEMIC_CALENDAR_INVALID' USING ERRCODE='22023'; END IF;
 -- Same school lock/order as the canonical deadline writer.
 PERFORM 1 FROM public.escolas WHERE id=p_school FOR UPDATE;
 SELECT * INTO y FROM public.anos_letivos WHERE id=p_year AND escola_id=p_school AND ativo AND arquivado_em IS NULL FOR SHARE;
 IF NOT FOUND OR (CASE WHEN pedagogical THEN NOT klasse_private.pedagogical_calendar_settings_scope(p_school)
 ELSE public.user_has_role_in_school(p_school,ARRAY['admin','admin_escola','diretor']) IS DISTINCT FROM true END)
 OR public.klasse_auth_session_live() IS DISTINCT FROM true
 THEN RAISE EXCEPTION 'ACADEMIC_CALENDAR_FORBIDDEN' USING ERRCODE='42501'; END IF;
 event_id:=(p_event->>'id')::uuid;
 starts:=(p_event->>'data_inicio')::date; ends:=(p_event->>'data_fim')::date;
 IF event_id IS NULL OR starts IS NULL OR ends IS NULL OR ends<starts
 OR starts<y.data_inicio OR ends>y.data_fim
 OR length(btrim(coalesce(p_event->>'nome',''))) NOT BETWEEN 1 AND 200
 OR p_event->>'tipo' IS NULL OR p_event->>'tipo' NOT IN ('FERIADO','EVENTO_ESCOLA')
 OR EXISTS(SELECT 1 FROM jsonb_object_keys(p_event) k WHERE k NOT IN ('id','nome','tipo','data_inicio','data_fim'))
 THEN RAISE EXCEPTION 'ACADEMIC_CALENDAR_INVALID' USING ERRCODE='22023'; END IF;
 SELECT * INTO old FROM public.calendario_eventos WHERE id=event_id FOR UPDATE;
 IF FOUND THEN
  IF old.escola_id IS DISTINCT FROM p_school OR old.ano_letivo_id IS DISTINCT FROM p_year
  OR old.source_template_id IS NOT NULL OR old.source_item_id IS NOT NULL OR old.source_version IS NOT NULL
  OR old.offering_id IS NOT NULL
  THEN RAISE EXCEPTION 'ACADEMIC_CALENDAR_FORBIDDEN' USING ERRCODE='42501'; END IF;
  IF old.nome IS DISTINCT FROM btrim(p_event->>'nome') OR old.tipo::text IS DISTINCT FROM p_event->>'tipo'
   OR old.data_inicio IS DISTINCT FROM starts OR old.data_fim IS DISTINCT FROM ends
  THEN RAISE EXCEPTION 'ACADEMIC_CALENDAR_CONFLICT' USING ERRCODE='40001'; END IF;
  IF p_action='create' THEN RETURN to_jsonb(old); END IF;
 ELSIF p_action='delete' THEN
  RAISE EXCEPTION 'ACADEMIC_CALENDAR_CONFLICT' USING ERRCODE='40001';
 END IF;
 IF public.klasse_auth_session_live() IS DISTINCT FROM true
 OR (CASE WHEN pedagogical THEN NOT klasse_private.pedagogical_calendar_settings_scope(p_school)
 ELSE public.user_has_role_in_school(p_school,ARRAY['admin','admin_escola','diretor']) IS DISTINCT FROM true END)
 THEN RAISE EXCEPTION 'ACADEMIC_CALENDAR_FORBIDDEN' USING ERRCODE='42501'; END IF;
 IF p_action='delete' THEN
  DELETE FROM public.calendario_eventos WHERE id=old.id AND escola_id=p_school AND ano_letivo_id=p_year;
 ELSE
  INSERT INTO public.calendario_eventos(id,escola_id,ano_letivo_id,nome,tipo,data_inicio,data_fim,updated_by)
   VALUES(event_id,p_school,p_year,btrim(p_event->>'nome'),(p_event->>'tipo')::public.tipo_evento_calendario,starts,ends,actor)
   RETURNING * INTO written;
 END IF;
 INSERT INTO public.audit_logs(escola_id,actor_id,action,entity,entity_id,before,after,portal,details)
 VALUES(p_school,actor,CASE WHEN p_action='delete' THEN 'CALENDAR_EVENT_REMOVED' ELSE 'CALENDAR_EVENT_CREATED' END,
 'calendario_eventos',event_id::text,CASE WHEN p_action='delete' THEN to_jsonb(old) END,
 CASE WHEN p_action='create' THEN to_jsonb(written) END,'direccao',
 jsonb_build_object('ano_letivo_id',p_year,'motivo',btrim(p_motivo)));
 RETURN CASE WHEN p_action='delete' THEN jsonb_build_object('id',event_id,'deleted',true) ELSE to_jsonb(written) END;
END $event$;
REVOKE ALL ON FUNCTION public.klasse_save_school_calendar_event_v1(uuid,uuid,text,jsonb,text) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.klasse_save_school_calendar_event_v1(uuid,uuid,text,jsonb,text) TO authenticated;

NOTIFY pgrst,'reload schema';
COMMIT;
