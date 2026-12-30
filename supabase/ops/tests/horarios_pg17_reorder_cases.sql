SELECT set_config('request.jwt.claim.role','authenticated',true),set_config('request.jwt.claim.sub',fixture_id(100)::text,true);
SET LOCAL ROLE authenticated;
DO $test$
DECLARE s uuid:=fixture_id(1); prev jsonb; plan jsonb; rows integer;
BEGIN
 SELECT jsonb_agg(to_jsonb(q) ORDER BY q.ordem) INTO prev FROM public.horario_slots q WHERE q.escola_id=s AND q.dia_semana=6;
 SELECT jsonb_agg(CASE i->>'id'
     WHEN fixture_id(202)::text THEN i||'{"ordem":3,"inicio":"09:35","fim":"10:20"}'
     WHEN fixture_id(203)::text THEN i||'{"ordem":2,"inicio":"09:15","fim":"09:35"}'
     ELSE i END) INTO plan FROM jsonb_array_elements(prev) i;
 SELECT count(*) INTO rows FROM public.horario_slots_save_reorder_v1(s,plan,prev);
 IF rows<>4 OR (SELECT ordem FROM public.horario_slots WHERE id=fixture_id(203))<>2
    OR (SELECT inicio FROM public.horario_slots WHERE id=fixture_id(202))<>'09:35'::time THEN
   RAISE EXCEPTION 'interval did not persist under immediate constraints';
 END IF;
 BEGIN
  PERFORM public.horario_slots_save_reorder_v1(s,plan,prev);
  RAISE EXCEPTION 'stale move accepted';
 EXCEPTION WHEN serialization_failure THEN NULL; END;
 BEGIN
  PERFORM public.horario_slots_save_reorder_v1(fixture_id(2),plan,prev);
  RAISE EXCEPTION 'other school accepted';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;

 -- Reverse the movement using the canonical readback as the next expected state.
 SELECT jsonb_agg(to_jsonb(q) ORDER BY q.ordem) INTO plan FROM public.horario_slots q WHERE q.escola_id=s AND q.dia_semana=6;
 SELECT count(*) INTO rows FROM public.horario_slots_save_reorder_v1(s,prev,plan);
 IF rows<>4 OR (SELECT ordem FROM public.horario_slots WHERE id=fixture_id(203))<>3 OR
 (SELECT fim FROM public.horario_slots WHERE id=fixture_id(202))<>'10:00'::time THEN
  RAISE EXCEPTION 'reverse move changed duration or slot identity';
 END IF;
 -- A reorder touching a real historical reference must not change any row,
 -- including one already staged at a temporary ordinal before the guard fires.
 SELECT jsonb_agg(to_jsonb(q) ORDER BY q.id) INTO prev FROM public.horario_slots q WHERE q.id IN(fixture_id(76),fixture_id(205));
 SELECT jsonb_agg(CASE i->>'id'
   WHEN fixture_id(76)::text THEN i||'{"ordem":2,"inicio":"08:35","fim":"09:20"}'
   ELSE i||'{"ordem":1,"inicio":"08:15","fim":"08:35"}' END) INTO plan FROM jsonb_array_elements(prev) i;
 BEGIN
   PERFORM public.horario_slots_save_reorder_v1(s,plan,prev);
   RAISE EXCEPTION 'published slot moved';
 EXCEPTION WHEN check_violation THEN
   IF SQLERRM NOT LIKE 'HORARIO_SLOT_REFERENCED:%' THEN RAISE; END IF;
 END;
 IF prev IS DISTINCT FROM (SELECT jsonb_agg(to_jsonb(q) ORDER BY q.id) FROM public.horario_slots q WHERE q.id IN(fixture_id(76),fixture_id(205))) THEN
   RAISE EXCEPTION 'failed reorder was not atomic';
 END IF;
END $test$;
RESET ROLE;
