-- Requires the standard school-setup fixture plus the self-service candidate.
-- The permanent writer is not mocked or granted here.
BEGIN;
DO $test$
DECLARE options jsonb; packet jsonb; plan jsonb; idx integer;
BEGIN
  -- 8 displaced groups: extra candidates must not exhaust the database.
  -- Every group initially prefers the same interval; a plan must assign
  -- eight distinct times, never let the messages imply partial success.
  SELECT jsonb_agg(jsonb_build_object('idx',a.i,'day',b.j,'starts','08:00','ends','08:45',
    'cost',abs(a.i-b.j),'moves',jsonb_build_array(jsonb_build_object('id',a.i,'day',b.j))))
    INTO options FROM generate_series(1,8) a(i) CROSS JOIN generate_series(1,7) b(j) WHERE a.i<>8 AND b.j<>7;
  IF internal.pick_joint_repair_moves_v1(8,options) IS NOT NULL THEN
    RAISE EXCEPTION 'missing eighth group must fail closed';
  END IF;
  SELECT jsonb_agg(jsonb_build_object('idx',a.i,'day',b.j,'starts',t.inicio,'ends',t.inicio+interval '45 minutes',
    'cost',abs(a.i-(b.j+(t.ordem-1)*7)),'moves',jsonb_build_array(jsonb_build_object('id',a.i,'day',b.j,'starts',t.inicio))))
    INTO packet
  FROM generate_series(1,8) a(i) CROSS JOIN generate_series(1,7) b(j)
  CROSS JOIN (VALUES(1,time '08:00'),(2,time '08:45')) t(ordem,inicio);
  plan:=internal.pick_joint_repair_moves_v1(8,packet);
  IF jsonb_array_length(plan) IS DISTINCT FROM 8
     OR (SELECT count(DISTINCT (m.day,m.starts)) FROM jsonb_to_recordset(plan) m(day int,starts time))<>8
     OR (SELECT count(*) FROM jsonb_to_recordset(plan) m(id int) WHERE m.id BETWEEN 1 AND 8)<>8
  THEN RAISE EXCEPTION 'bounded 8-root proposal must contain 8 non-overlapping moves'; END IF;
  IF plan IS DISTINCT FROM internal.pick_joint_repair_moves_v1(8,packet) THEN
    RAISE EXCEPTION 'same revision must yield the same confirmed plan'; END IF;
  IF internal.pick_joint_repair_moves_v1(0,'[]') IS DISTINCT FROM '[]'::jsonb
     OR internal.pick_joint_repair_moves_v1(9,packet) IS NOT NULL
     OR internal.pick_joint_repair_moves_v1(8,'{}') IS NOT NULL
  THEN RAISE EXCEPTION 'zero-displacement or plan limits changed'; END IF;
  IF has_function_privilege('authenticated','internal.pick_joint_repair_moves_v1(integer,jsonb)','EXECUTE') THEN
    RAISE EXCEPTION 'private solver is reachable by authenticated users'; END IF;
END
$test$;
ROLLBACK;
