-- Included only by the opt-in disposable fixture. No production DDL/ACL.
CREATE FUNCTION pg_temp.warp_rpc_function_snapshot()
RETURNS jsonb LANGUAGE sql VOLATILE SET search_path='' AS $$
  SELECT coalesce(jsonb_object_agg(x.funcid::text, jsonb_build_object(
    'fn', x.schemaname || '.' || x.funcname,
    'calls', x.calls, 'inclusive_ms', x.total_time, 'self_ms', x.self_time)), '{}'::jsonb)
  FROM pg_stat_xact_user_functions x
  WHERE x.funcname IN ('pedagogical_joint_coordinated_v1','pedagogical_joint_first_assignment_v1',
    'pedagogical_joint_coordinated_moves_v1','pedagogical_timetable_editor_v1',
    'pedagogical_timetable_editor_projection_v1',
    'pedagogical_joint_coordinated_apply_v1','publish_horario_versao',
    'upsert_quadro_horarios_versao_atomic','horario_guard_row_lock',
    'joint_assignment_class_allowed_v1','apply_joint_teacher_assignment_v1');
$$;

CREATE FUNCTION pg_temp.warp_rpc_profile(s uuid,b uuid,m uuid,p uuid, preview jsonb)
RETURNS void LANGUAGE plpgsql SET search_path='' AS $$
DECLARE
  phase text; i int; started timestamptz; elapsed_ms double precision; reply jsonb;
  before_stats jsonb; samples double precision[]; summary double precision[]; functions jsonb;
BEGIN
  IF current_database() NOT IN ('setup_resolution_fixture','setup_resolution_warp_profile_fixture')
     OR current_setting('track_functions') <> 'all'
     OR coalesce(preview->>'confirmation','')='' THEN
    RAISE EXCEPTION 'RPC profile requires the disposable PG17 fixture and a real confirmation';
  END IF;
  -- Flush fixture setup checks before measuring; only the measured apply's
  -- deferred checks belong in its timing. Each sample rolls back below.
  SET CONSTRAINTS ALL IMMEDIATE;
  SET CONSTRAINTS ALL DEFERRED;
  FOREACH phase IN ARRAY ARRAY['preview','apply'] LOOP
    samples:=ARRAY[]::double precision[];
    FOR i IN 1..35 LOOP
      IF i=6 THEN before_stats:=pg_temp.warp_rpc_function_snapshot(); END IF;
      IF phase='preview' THEN
        started:=clock_timestamp();
        reply:=public.pedagogical_joint_coordinated_v1(s,b,m,p);
        elapsed_ms:=extract(epoch FROM clock_timestamp()-started)*1000;
        IF reply IS DISTINCT FROM preview THEN
          RAISE EXCEPTION 'RPC preview changed in sample %',i;
        END IF;
      ELSE
        BEGIN
          started:=clock_timestamp();
          reply:=public.pedagogical_joint_coordinated_v1(s,b,m,p,preview->>'confirmation');
          SET CONSTRAINTS ALL IMMEDIATE;
          elapsed_ms:=extract(epoch FROM clock_timestamp()-started)*1000;
          IF (reply->>'joint_slots')::int IS DISTINCT FROM 3
             OR jsonb_typeof(reply->'published') IS DISTINCT FROM 'object' THEN
            RAISE EXCEPTION 'RPC write was not a successful publication in sample %',i;
          END IF;
          RAISE EXCEPTION 'rollback completed profile sample' USING ERRCODE='P7997';
        EXCEPTION WHEN SQLSTATE 'P7997' THEN
          IF SQLERRM <> 'rollback completed profile sample' THEN RAISE; END IF;
        END;
      END IF;
      IF i>5 THEN samples:=array_append(samples,elapsed_ms); END IF;
    END LOOP;
    SELECT percentile_cont(ARRAY[0,0.5,0.95,0.99,1]::double precision[])
      WITHIN GROUP (ORDER BY ms) INTO summary FROM unnest(samples) ms;
    SELECT coalesce(jsonb_agg(jsonb_build_object('fn',a.v->>'fn',
       'calls',(a.v->>'calls')::bigint-coalesce((before_stats->a.k->>'calls')::bigint,0),
       'inclusive_ms',(a.v->>'inclusive_ms')::float8-coalesce((before_stats->a.k->>'inclusive_ms')::float8,0),
       'self_ms',(a.v->>'self_ms')::float8-coalesce((before_stats->a.k->>'self_ms')::float8,0))
       ORDER BY a.v->>'fn',a.k), '[]'::jsonb) INTO functions
      FROM jsonb_each(pg_temp.warp_rpc_function_snapshot()) a(k,v)
      WHERE (a.v->>'calls')::bigint>coalesce((before_stats->a.k->>'calls')::bigint,0);
    IF NOT EXISTS (SELECT 1 FROM jsonb_array_elements(functions) f
      WHERE f->>'fn'='public.pedagogical_joint_coordinated_v1' AND (f->>'calls')::int=30) THEN
      RAISE EXCEPTION 'RPC profile did not observe all top-level calls for %',phase;
    END IF;
    RAISE NOTICE 'WARP_RPC_PROFILE %',jsonb_build_object(
      'actor_role',current_setting('fixture.role'),'phase',phase,'discarded_warmup',5,
      'sample_count',cardinality(samples),'statistics_order',ARRAY['min','p50','p95','p99','max'],
      'statistics_ms',summary,'samples_ms',samples,'tracked_functions',functions);
  END LOOP;
  -- An extra, untimed call proves transaction rollback did not consume the plan.
  IF public.pedagogical_joint_coordinated_v1(s,b,m,p) IS DISTINCT FROM preview THEN
    RAISE EXCEPTION 'RPC profiling changed the authoritative preview';
  END IF;
END;
$$;
