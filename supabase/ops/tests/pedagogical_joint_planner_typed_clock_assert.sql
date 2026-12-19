-- Exact overlap equivalence over adjacent, partial, fractional, midnight
-- and distinct-day slots. The canonical planner fixture checks chosen plans.
DO $assert$
BEGIN
 IF EXISTS (
   WITH periods(d,s,e) AS (VALUES
    (1,time '07:00',time '07:45'),(1,time '07:45',time '08:30'),
    (1,time '07:44:59.999999',time '08:12:20.000001'),
    (1,time '23:15',time '24:00'),(2,time '00:00',time '00:45'),
    (2,time '07:00',time '07:45'),(7,time '07:00',time '07:45')
   )
   SELECT 1 FROM periods a CROSS JOIN periods b
   WHERE (a.d=b.d AND a.s<b.e AND b.s<a.e) IS DISTINCT FROM
    (tsrange(date '2000-01-01'+a.d+a.s,date '2000-01-01'+a.d+a.e,'[)') &&
     tsrange(date '2000-01-01'+b.d+b.s,date '2000-01-01'+b.d+b.e,'[)'))
 ) THEN RAISE EXCEPTION 'typed search changed overlap semantics'; END IF;
END $assert$;

-- Copy the before function only in the disposable database. Actual candidate
-- installs in place, with unchanged private execution and public RPC.
DO $copy$
BEGIN
 IF current_database()<>'setup_resolution_fixture' THEN RAISE EXCEPTION 'disposable fixture only'; END IF;
 EXECUTE replace(pg_get_functiondef('internal.pedagogical_joint_coordinated_moves_v1(uuid,uuid,uuid,uuid,uuid,uuid)'::regprocedure),
  'FUNCTION internal.pedagogical_joint_coordinated_moves_v1(', 'FUNCTION internal.fixture_joint_clock_previous(');
END $copy$;
REVOKE ALL ON FUNCTION internal.fixture_joint_clock_previous(uuid,uuid,uuid,uuid,uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;
