BEGIN;
-- Authorize the school-wide template explicitly. No DP writes for a school
-- which has polo scope: a template row cannot be isolated to one polo.
CREATE FUNCTION public.pedagogical_timetable_slots_can_manage_v1(p_school uuid)
RETURNS boolean LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=''
AS $f$
DECLARE a jsonb;
BEGIN
 IF p_school IS NULL OR auth.uid() IS NULL
   OR NOT coalesce(public.klasse_auth_session_live(),false)
   OR p_school IS DISTINCT FROM public.current_tenant_escola_id()
   OR cc_security.is_enforced(p_school)
   OR EXISTS (SELECT 1 FROM public.escola_polos p WHERE p.escola_id=p_school AND p.ativo IS TRUE)
 THEN RETURN false; END IF;
 a:=public.klasse_institutional_membership_authority(p_school);
 RETURN coalesce(a->>'membership_role'='diretor_pedagogico'
   AND a->>'user_id'=auth.uid()::text AND a->>'school_id'=p_school::text
   AND ((a->'capabilities') ? 'schedules.manage'),false);
END
$f$;
REVOKE ALL ON FUNCTION public.pedagogical_timetable_slots_can_manage_v1(uuid) FROM PUBLIC,anon,service_role;
GRANT EXECUTE ON FUNCTION public.pedagogical_timetable_slots_can_manage_v1(uuid) TO authenticated;

CREATE FUNCTION public.pedagogical_timetable_slots_save_v1(p_school uuid,p_slots jsonb,p_append boolean DEFAULT false,p_previous jsonb DEFAULT NULL)
RETURNS SETOF public.horario_slots LANGUAGE plpgsql SECURITY DEFINER SET search_path=''
AS $f$
DECLARE payload jsonb; slot_count int; affected int;
BEGIN
 IF NOT coalesce(public.pedagogical_timetable_slots_can_manage_v1(p_school),false) THEN
  RAISE EXCEPTION 'PEDAGOGICAL_SLOT_SCOPE' USING ERRCODE='42501';
 END IF;
 IF jsonb_typeof(p_slots) IS DISTINCT FROM 'array' OR jsonb_array_length(p_slots) NOT BETWEEN 1 AND 500
    OR p_append IS NULL OR (p_append AND p_previous IS NOT NULL) THEN
  RAISE EXCEPTION 'SLOT_REORDER_INVALID' USING ERRCODE='22023';
 END IF;
 slot_count:=jsonb_array_length(p_slots);
 IF EXISTS (
   SELECT 1 FROM jsonb_to_recordset(p_slots) s(id uuid,escola_id uuid,turno_id text,dia_semana int,ordem int,inicio time,fim time)
   WHERE s.escola_id IS DISTINCT FROM p_school OR s.turno_id IS NULL OR s.turno_id NOT IN ('matinal','tarde','noite')
     OR s.dia_semana IS NULL OR s.dia_semana NOT BETWEEN 1 AND 7 OR s.ordem IS NULL OR s.ordem NOT BETWEEN 1 AND 10000
     OR s.inicio IS NULL OR s.fim IS NULL OR s.inicio>=s.fim OR (p_append AND s.id IS NOT NULL)
 ) OR (SELECT count(DISTINCT (s.turno_id,s.dia_semana,s.ordem)) FROM jsonb_to_recordset(p_slots) s(turno_id text,dia_semana int,ordem int))<>slot_count THEN
  RAISE EXCEPTION 'SLOT_REORDER_INVALID' USING ERRCODE='22023';
 END IF;
 -- Serialize before checking empty days or identity; slot triggers still run.
 PERFORM public.horario_guard_row_lock(p_school);
 IF EXISTS (
   SELECT 1 FROM jsonb_to_recordset(p_slots) s(id uuid,turno_id text,dia_semana int)
   JOIN public.horario_slots old ON old.id=s.id
   WHERE old.escola_id<>p_school OR old.turno_id IS DISTINCT FROM s.turno_id OR old.dia_semana IS DISTINCT FROM s.dia_semana
 ) THEN RAISE EXCEPTION 'PEDAGOGICAL_SLOT_SCOPE' USING ERRCODE='42501'; END IF;
 IF EXISTS (
   SELECT 1 FROM jsonb_to_recordset(p_slots) s(id uuid) WHERE s.id IS NOT NULL
   GROUP BY s.id HAVING count(*)>1
 ) THEN RAISE EXCEPTION 'SLOT_REORDER_INVALID' USING ERRCODE='22023'; END IF;
 IF p_previous IS NOT NULL THEN
   RETURN QUERY SELECT * FROM public.horario_slots_save_reorder_v1(p_school,p_slots,p_previous);
   GET DIAGNOSTICS affected=ROW_COUNT;
   IF affected<>slot_count THEN RAISE EXCEPTION 'SLOT_REORDER_STALE' USING ERRCODE='40001'; END IF;
   RETURN;
 END IF;
 IF p_append THEN
  IF slot_count>224
   OR (SELECT count(DISTINCT s.turno_id) FROM jsonb_to_recordset(p_slots) s(turno_id text))<>1
   OR EXISTS (
     SELECT 1 FROM jsonb_to_recordset(p_slots) s(dia_semana int,ordem int) GROUP BY s.dia_semana HAVING min(s.ordem)<>1
   ) THEN RAISE EXCEPTION 'SLOT_REORDER_INVALID' USING ERRCODE='22023'; END IF;
  IF EXISTS (
   SELECT 1 FROM public.horario_slots old JOIN jsonb_to_recordset(p_slots) s(turno_id text,dia_semana int)
     ON s.turno_id=old.turno_id AND s.dia_semana=old.dia_semana WHERE old.escola_id=p_school
  ) THEN RAISE EXCEPTION 'SLOT_REORDER_STALE' USING ERRCODE='40001'; END IF;
 END IF;
 SELECT jsonb_agg(s||jsonb_build_object('id',coalesce((s->>'id')::uuid,gen_random_uuid())))
 INTO payload FROM jsonb_array_elements(p_slots) s;
 RETURN QUERY
 INSERT INTO public.horario_slots AS old(id,escola_id,turno_id,dia_semana,ordem,inicio,fim,is_intervalo)
 SELECT s.id,p_school,s.turno_id,s.dia_semana,s.ordem,s.inicio,s.fim,coalesce(s.is_intervalo,false)
 FROM jsonb_to_recordset(payload) s(id uuid,turno_id text,dia_semana int,ordem int,inicio time,fim time,is_intervalo bool)
 ON CONFLICT(id) DO UPDATE SET ordem=excluded.ordem,inicio=excluded.inicio,fim=excluded.fim,is_intervalo=excluded.is_intervalo
 WHERE NOT p_append AND old.escola_id=p_school AND old.turno_id=excluded.turno_id AND old.dia_semana=excluded.dia_semana
 RETURNING old.*;
 GET DIAGNOSTICS affected=ROW_COUNT;
 IF affected<>slot_count THEN RAISE EXCEPTION 'SLOT_REORDER_STALE' USING ERRCODE='40001'; END IF;
END $f$;
REVOKE ALL ON FUNCTION public.pedagogical_timetable_slots_save_v1(uuid,jsonb,boolean,jsonb) FROM PUBLIC,anon,service_role;
GRANT EXECUTE ON FUNCTION public.pedagogical_timetable_slots_save_v1(uuid,jsonb,boolean,jsonb) TO authenticated;
COMMIT;
