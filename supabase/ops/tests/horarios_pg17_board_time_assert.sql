-- Uses the production snapshot guard and reorder writer already installed by the disposable suite.
\ir ../candidates/board_time_cascade_v1.sql
BEGIN;
SELECT set_config('request.jwt.claim.sub',fixture_id(100)::text,true),
       set_config('request.jwt.claim.role','authenticated',true);
INSERT INTO public.horario_slots(id,escola_id,turno_id,dia_semana,inicio,fim,is_intervalo,ordem) VALUES
 (fixture_id(221),fixture_id(1),'matinal',6,'08:00','08:45',false,1),
 (fixture_id(222),fixture_id(1),'matinal',6,'08:45','09:00',true,2),
 (fixture_id(223),fixture_id(1),'matinal',6,'09:00','09:45',false,3);
GRANT SELECT ON public.profiles TO authenticated;
SET LOCAL ROLE authenticated;
DO $test$
DECLARE previous jsonb; proposed jsonb; rowcount int;
BEGIN
 SELECT jsonb_agg(to_jsonb(s) ORDER BY ordem) INTO previous FROM public.horario_slots s
 WHERE s.id IN (fixture_id(221),fixture_id(222),fixture_id(223));
 SELECT jsonb_agg(v||jsonb_build_object('inicio',(v->>'inicio')::time+interval '10 minutes','fim',(v->>'fim')::time+interval '10 minutes'))
 INTO proposed FROM jsonb_array_elements(previous) v;
 SELECT count(*) INTO rowcount FROM public.horario_slots_save_reorder_v1(fixture_id(1),proposed,previous);
 IF rowcount<>3 OR (SELECT inicio FROM public.horario_slots WHERE id=fixture_id(221))<>'08:10'::time
 OR (SELECT inicio FROM public.horario_slots WHERE id=fixture_id(223))<>'09:10'::time
 THEN RAISE EXCEPTION 'time-only CAS did not preserve order and shift the whole day'; END IF;
 BEGIN
   PERFORM public.horario_slots_save_reorder_v1(fixture_id(1),proposed,previous);
   RAISE EXCEPTION 'stale plan accepted';
 EXCEPTION WHEN serialization_failure THEN NULL; END;
 previous:=proposed;
 SELECT jsonb_agg(to_jsonb(s)) INTO previous FROM public.horario_slots s WHERE s.id=fixture_id(70);
 IF previous IS NULL THEN RAISE EXCEPTION 'official slot fixture lost'; END IF;
 BEGIN
   PERFORM public.horario_slots_save_reorder_v1(fixture_id(1),
     jsonb_build_array(previous->0||jsonb_build_object('inicio','08:01')),previous);
   RAISE EXCEPTION 'published slot accepted';
 EXCEPTION WHEN check_violation THEN
   IF SQLERRM NOT LIKE '%HORARIO_SLOT_REFERENCED%' THEN RAISE; END IF;
 END;
END $test$;
RESET ROLE;
ROLLBACK;
SELECT 'PASS inline time cascade: stable IDs, stale preview, official scope protected';
