-- Incremental planner-only optimization. The public RPC, confirmation token,
-- both school locks, per-board revisions/CAS, and the publisher are unchanged.
BEGIN;
SET LOCAL lock_timeout='4s';
DO $guard$
DECLARE
  planner regprocedure := 'internal.pedagogical_joint_coordinated_moves_v1(uuid,uuid,uuid,uuid,uuid,uuid)'::regprocedure;
  old_def text;
  old_acl aclitem[];
  old_search constant text := $old$ ), search(group_index,times,moves,cost) AS (
  SELECT 0,'[]'::jsonb,'[]'::jsonb,0::bigint
  UNION ALL
  SELECT b.group_index,s.times||jsonb_build_array(jsonb_build_object('day',b.dia_semana,'starts',b.inicio,'ends',b.fim)),
    s.moves||b.moves,s.cost+b.cost
  FROM search s JOIN bounded b ON b.group_index=s.group_index+1 AND b.option_index<=24
  WHERE NOT EXISTS(SELECT 1 FROM jsonb_to_recordset(s.times) old(day int,starts time,ends time)
      WHERE old.day=b.dia_semana AND old.starts<b.fim AND b.inicio<old.ends)$old$;
  new_search constant text := $new$ ), clock_options AS MATERIALIZED (
  -- The calendar date encodes weekday only; no timezone conversions. The
  -- native half-open ranges compare exact time values, including fractions.
  SELECT b.*,tsrange(date '2000-01-01'+b.dia_semana+b.inicio,
                    date '2000-01-01'+b.dia_semana+b.fim,'[)') AS clock
  FROM bounded b WHERE b.option_index<=24
 ), search(group_index,times,moves,cost,occupied) AS (
  SELECT 0,'[]'::jsonb,'[]'::jsonb,0::bigint,'{}'::tsmultirange
  UNION ALL
  SELECT b.group_index,s.times||jsonb_build_array(jsonb_build_object('day',b.dia_semana,'starts',b.inicio,'ends',b.fim)),
    s.moves||b.moves,s.cost+b.cost,s.occupied+tsmultirange(b.clock)
  FROM search s JOIN clock_options b ON b.group_index=s.group_index+1
  WHERE NOT (s.occupied && b.clock)$new$;
BEGIN
  SELECT pg_get_functiondef(oid),proacl INTO STRICT old_def,old_acl FROM pg_proc WHERE oid=planner;
  IF md5(old_def) IS DISTINCT FROM '7dba063a5e270e16f33352870c3540dd'
     OR (length(old_def)-length(replace(old_def,old_search,''))) <> length(old_search)
  THEN RAISE EXCEPTION 'JOINT_PLANNER_TYPED_CLOCK_PREDECESSOR_CHANGED'; END IF;
  EXECUTE replace(old_def,old_search,new_search);
  IF (SELECT proacl FROM pg_proc WHERE oid=planner) IS DISTINCT FROM old_acl
  THEN RAISE EXCEPTION 'JOINT_PLANNER_TYPED_CLOCK_ACL_CHANGED'; END IF;
END $guard$;
COMMIT;
