-- Run only in an isolated PG17/homologation transaction with both candidates loaded (strip their BEGIN/COMMIT wrappers). Always ROLLBACK.
DO $test$
DECLARE s uuid:=gen_random_uuid(); p jsonb;
BEGIN
 p:=internal.horario_slot_revision_plan_v1(s,'matinal',1,'[]'::jsonb,'[{"ordem":1,"inicio":"07:00","fim":"07:45"}]'::jsonb);
 IF jsonb_array_length(p)<>1 OR p->0->>'action'<>'insert' THEN RAISE EXCEPTION 'plan failed'; END IF;
 BEGIN
  PERFORM internal.horario_slot_revision_plan_v1(s,'matinal',1,'[]'::jsonb,'[{"ordem":1,"inicio":"07:00","fim":"07:45"},{"ordem":2,"inicio":"07:30","fim":"08:00"}]'::jsonb);
  RAISE EXCEPTION 'overlap accepted';
 EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
 IF has_function_privilege('authenticated','internal.horario_slot_revision_plan_v1(uuid,text,integer,jsonb,jsonb)','EXECUTE') THEN RAISE EXCEPTION 'public planner'; END IF;
END $test$;
DO $test$
DECLARE s uuid; slot uuid:=gen_random_uuid(); prev jsonb; plan jsonb;
BEGIN
 SELECT id INTO s FROM public.escolas e WHERE NOT EXISTS(SELECT 1 FROM public.horario_slots h WHERE h.escola_id=e.id) ORDER BY id LIMIT 1;
 IF s IS NULL THEN RAISE EXCEPTION 'fixture school missing'; END IF;
 INSERT INTO public.horario_slots(id,escola_id,turno_id,dia_semana,ordem,inicio,fim,is_intervalo)
 VALUES(slot,s,'matinal',1,1,'07:00','07:45',false);
 SELECT jsonb_build_array(to_jsonb(h)) INTO prev FROM public.horario_slots h WHERE h.id=slot;
 plan:=internal.horario_slot_revision_plan_v1(s,'matinal',1,prev,jsonb_build_array(jsonb_build_object('id',slot,'ordem',1,'inicio','07:00','fim','07:50')));
 IF jsonb_array_length(plan)<>1 OR plan->0->>'action'<>'replace' OR plan->0->>'old_id'<>slot::text THEN RAISE EXCEPTION 'replacement mapping incorrect'; END IF;
 BEGIN
  PERFORM internal.horario_slot_revision_plan_v1(s,'matinal',1,'[]','[]');
  RAISE EXCEPTION 'stale accepted';
 EXCEPTION WHEN serialization_failure THEN NULL; END;
 BEGIN
  UPDATE public.horario_slots SET retired_at=now() WHERE id=slot;
  RAISE EXCEPTION 'retirement before activation accepted';
 EXCEPTION WHEN check_violation THEN
  IF SQLERRM<>'HORARIO_RETIREMENT_NOT_ACTIVATED' THEN RAISE; END IF;
 END;
 IF EXISTS(SELECT 1 FROM public.horario_slots WHERE id=slot AND retired_at IS NOT NULL) THEN RAISE EXCEPTION 'unexpected retirement'; END IF;
END $test$;
