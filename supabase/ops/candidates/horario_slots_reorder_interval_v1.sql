-- Incremental only. Same RLS and slot triggers as POST /horarios/slots.
-- Stable UUIDs; never rewrite a slot used by an official or archived lesson.
BEGIN;
CREATE FUNCTION public.horario_slots_save_reorder_v1(p_school uuid,p_slots jsonb,p_previous jsonb)
RETURNS SETOF public.horario_slots
LANGUAGE plpgsql SECURITY INVOKER SET search_path=''
AS $body$
DECLARE
  candidate record; v_old public.horario_slots%ROWTYPE;
  v_payload jsonb; v_pending uuid[]; v_candidate uuid; v_max integer; v_staged integer:=0;
BEGIN
 IF auth.uid() IS NULL OR p_school IS NULL OR p_school IS DISTINCT FROM public.current_tenant_escola_id() THEN
   RAISE EXCEPTION 'SLOT_REORDER_FORBIDDEN' USING ERRCODE='42501';
 END IF;
 IF current_setting('transaction_isolation') <> 'read committed'
   OR NOT pg_try_advisory_xact_lock(hashtextextended('horarios:'||p_school::text,0)) THEN
   RAISE EXCEPTION 'HORARIO_RETRY' USING ERRCODE='40001';
 END IF;
 IF jsonb_typeof(p_slots) IS DISTINCT FROM 'array' OR jsonb_typeof(p_previous) IS DISTINCT FROM 'array'
    OR jsonb_array_length(p_slots) NOT BETWEEN 2 AND 224 OR jsonb_array_length(p_previous) NOT BETWEEN 2 AND 224 THEN
   RAISE EXCEPTION 'SLOT_REORDER_INVALID' USING ERRCODE='22023';
 END IF;
 SELECT jsonb_agg(value||jsonb_build_object('id',coalesce(nullif(value->>'id','')::uuid,gen_random_uuid()))) INTO v_payload
 FROM jsonb_array_elements(p_slots);
 IF (SELECT count(DISTINCT value->>'id') FROM jsonb_array_elements(v_payload))<>jsonb_array_length(v_payload)
 OR (SELECT count(DISTINCT value->>'id') FROM jsonb_array_elements(p_previous))<>jsonb_array_length(p_previous)
 OR EXISTS(SELECT 1 FROM jsonb_to_recordset(v_payload) AS t(ordem integer,inicio time,fim time,turno_id text,dia_semana int) WHERE t.ordem NOT BETWEEN 1 AND 10000 OR t.inicio>=t.fim OR t.turno_id NOT IN ('matinal','tarde','noite') OR t.dia_semana NOT BETWEEN 1 AND 6) THEN
   RAISE EXCEPTION 'SLOT_REORDER_INVALID' USING ERRCODE='22023';
 END IF;
 -- Lock in stable order; stale previews never overwrite concurrent saves.
 FOR candidate IN SELECT * FROM jsonb_to_recordset(p_previous) AS p(id uuid,turno_id text,dia_semana integer,ordem integer,inicio time,fim time,is_intervalo boolean) ORDER BY id LOOP
   SELECT * INTO v_old FROM public.horario_slots s WHERE s.id=candidate.id AND s.escola_id=p_school FOR UPDATE NOWAIT;
   IF NOT FOUND OR (v_old.turno_id,v_old.dia_semana,v_old.ordem,v_old.inicio,v_old.fim,coalesce(v_old.is_intervalo,false)) IS DISTINCT FROM
       (candidate.turno_id,candidate.dia_semana,candidate.ordem,candidate.inicio,candidate.fim,coalesce(candidate.is_intervalo,false))
      OR NOT EXISTS(SELECT 1 FROM jsonb_array_elements(v_payload) i WHERE (i->>'id')::uuid=candidate.id AND i->>'turno_id'=candidate.turno_id AND (i->>'dia_semana')::int=candidate.dia_semana) THEN
     RAISE EXCEPTION 'SLOT_REORDER_STALE' USING ERRCODE='40001';
   END IF;
 END LOOP;
 IF EXISTS(SELECT 1 FROM jsonb_array_elements(v_payload) i JOIN public.horario_slots s ON s.id=(i->>'id')::uuid
   WHERE s.escola_id=p_school AND NOT EXISTS(SELECT 1 FROM jsonb_array_elements(p_previous) p WHERE p->>'id'=i->>'id')) THEN
   RAISE EXCEPTION 'SLOT_REORDER_STALE' USING ERRCODE='40001';
 END IF;

 SELECT greatest(coalesce(max(ordem),0),10000) INTO v_max FROM public.horario_slots WHERE escola_id=p_school;
 IF v_max>2147483000 THEN RAISE EXCEPTION 'SLOT_REORDER_INVALID' USING ERRCODE='22023'; END IF;

 -- Free only the ordinals actually moving. IDs and initial times remain attached
 -- to their records. These intermediate positions are never committed.
 FOR candidate IN SELECT s.id FROM public.horario_slots s
   JOIN jsonb_to_recordset(v_payload) AS t(id uuid,ordem integer) ON t.id=s.id
   WHERE s.escola_id=p_school AND s.ordem<>t.ordem ORDER BY s.id
 LOOP
   v_staged:=v_staged+1;
   UPDATE public.horario_slots SET ordem=v_max+v_staged WHERE id=candidate.id AND escola_id=p_school;
   IF NOT FOUND THEN RAISE EXCEPTION 'SLOT_REORDER_FORBIDDEN' USING ERRCODE='42501'; END IF;
 END LOOP;
 IF v_staged=0 THEN RAISE EXCEPTION 'SLOT_REORDER_STALE' USING ERRCODE='40001'; END IF;

 SELECT array_agg((p->>'id')::uuid) INTO v_pending FROM jsonb_array_elements(p_previous) p;
 WHILE cardinality(v_pending)>0 LOOP
   -- An interval does not occupy a teaching slot. For a lesson, choose a
   -- free destination first, keeping the immediate exclusion constraint in force.
   SELECT t.id INTO v_candidate
   FROM jsonb_to_recordset(v_payload) AS t(id uuid,turno_id text,dia_semana integer,ordem integer,inicio time,fim time,is_intervalo boolean)
   WHERE t.id=ANY(v_pending)
     AND (coalesce(t.is_intervalo,false) OR NOT EXISTS (
       SELECT 1 FROM public.horario_slots s WHERE s.escola_id=p_school AND s.turno_id=t.turno_id AND s.dia_semana=t.dia_semana
       AND s.id<>t.id AND NOT coalesce(s.is_intervalo,false) AND s.inicio<t.fim AND t.inicio<s.fim
     ))
   ORDER BY t.id LIMIT 1;
   IF NOT FOUND THEN RAISE EXCEPTION 'SLOT_TEMPORAL_CONFLICT' USING ERRCODE='23P01'; END IF;
   UPDATE public.horario_slots s SET ordem=t.ordem,inicio=t.inicio,fim=t.fim,is_intervalo=coalesce(t.is_intervalo,false)
   FROM jsonb_to_recordset(v_payload) AS t(id uuid,ordem integer,inicio time,fim time,is_intervalo boolean)
   WHERE s.id=v_candidate AND t.id=s.id AND s.escola_id=p_school;
   IF NOT FOUND THEN RAISE EXCEPTION 'SLOT_REORDER_FORBIDDEN' USING ERRCODE='42501'; END IF;
   v_pending:=array_remove(v_pending,v_candidate);
 END LOOP;
 INSERT INTO public.horario_slots (id,escola_id,turno_id,dia_semana,ordem,inicio,fim,is_intervalo)
 SELECT t.id,p_school,t.turno_id,t.dia_semana,t.ordem,t.inicio,t.fim,coalesce(t.is_intervalo,false)
 FROM jsonb_to_recordset(v_payload) AS t(id uuid,turno_id text,dia_semana integer,ordem integer,inicio time,fim time,is_intervalo boolean)
 WHERE NOT EXISTS(SELECT 1 FROM jsonb_array_elements(p_previous) p WHERE (p->>'id')::uuid=t.id);
 RETURN QUERY SELECT s.* FROM public.horario_slots s JOIN jsonb_to_recordset(v_payload) AS t(id uuid) ON t.id=s.id WHERE s.escola_id=p_school;
END $body$;
REVOKE ALL ON FUNCTION public.horario_slots_save_reorder_v1(uuid,jsonb,jsonb) FROM PUBLIC,anon,service_role;
GRANT EXECUTE ON FUNCTION public.horario_slots_save_reorder_v1(uuid,jsonb,jsonb) TO authenticated;
COMMIT;
