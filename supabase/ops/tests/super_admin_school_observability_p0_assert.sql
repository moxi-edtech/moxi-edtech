-- Run only after super_admin_school_observability_p0_fixture.sql and the P0 observability migration.
\set ON_ERROR_STOP on
BEGIN;
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-0000000000a0', true);
SELECT set_config('request.jwt.claim.session_id', '00000000-0000-4000-8000-0000000000b0', true);

DO $$
DECLARE
  s uuid := '10000000-0000-4000-8000-000000000001';
  s2 uuid := '10000000-0000-4000-8000-000000000002';
  d0 date := (now() AT TIME ZONE 'Africa/Luanda')::date;
  p jsonb;
  tot int := 0;
  seen text[] := '{}';
  guard int := 0;
  c_at timestamptz;
  c_id text;
  it jsonb;
  m jsonb;
BEGIN
  IF has_function_privilege('anon', 'public.klasse_admin_school_observability_v1(uuid,text,integer,integer,timestamptz,text,date,date)', 'EXECUTE') THEN
    RAISE EXCEPTION 'anon can execute school observability contract';
  END IF;
  IF NOT has_function_privilege('authenticated', 'public.klasse_admin_school_observability_v1(uuid,text,integer,integer,timestamptz,text,date,date)', 'EXECUTE') THEN
    RAISE EXCEPTION 'authenticated cannot execute school observability contract';
  END IF;

  p := public.klasse_admin_school_observability_v1(s, 'users', 1, 50, NULL, NULL, d0, d0 + 1);
  IF (p->>'count')::int <> 4 THEN RAISE EXCEPTION 'users count expected 4 got %', p; END IF;
  IF p#>>'{period,mode}' <> 'explicit' OR p#>>'{period,timezone}' <> 'Africa/Luanda' THEN RAISE EXCEPTION 'period %', p->'period'; END IF;
  IF NOT EXISTS (SELECT 1 FROM jsonb_array_elements(p->'items') e WHERE e->>'actor_kind' = 'automatic' AND e->>'name' = 'Sistema'
                 AND (e->>'event_count')::int = 1 AND (e->>'operation_count')::int = 0
                 AND (e->>'record_count')::int = 2 AND (e->>'logins')::int = 0
                 AND e#>'{event_types,MATRICULA_MASSA}' = '1'::jsonb) THEN
    RAISE EXCEPTION 'automatic bucket metrics wrong %', p->'items';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM jsonb_array_elements(p->'items') e WHERE e->>'actor_kind' = 'unknown' AND e->>'name' = 'Utilizador não identificado'
                 AND (e->>'event_count')::int = 2 AND (e->>'operation_count')::int = 1
                 AND (e->>'record_count')::int = 3) THEN
    RAISE EXCEPTION 'unknown bucket metrics wrong %', p->'items';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM jsonb_array_elements(p->'items') e WHERE e->>'name' = 'Ana Professora'
                 AND (e->>'event_count')::int = 2 AND (e->>'operation_count')::int = 2
                 AND (e->>'record_count')::int = 3 AND (e->>'logins')::int = 1
                 AND e#>'{event_types,NOTA_LANCADA_BATCH}' = '1'::jsonb
                 AND e#>'{operations,NOTA_LANCADA_BATCH}' = '1'::jsonb
                 AND e#>'{operations,PAGAMENTO_REGISTRADO}' = '1'::jsonb) THEN
    RAISE EXCEPTION 'ana metrics wrong %', p->'items';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM jsonb_array_elements(p->'items') e WHERE e->>'name' = 'Bruno Secretario'
                 AND (e->>'page_views')::int = 1 AND (e->>'event_count')::int = 1
                 AND (e->>'operation_count')::int = 1 AND e->'record_count' = 'null'::jsonb) THEN
    RAISE EXCEPTION 'bruno metrics wrong %', p->'items';
  END IF;
  IF p#>>'{provenance,event_count}' NOT LIKE 'admin_activity_events%' THEN RAISE EXCEPTION 'users provenance missing'; END IF;

  p := public.klasse_admin_school_observability_v1(s, 'presence', 1, 1, NULL, NULL, d0, d0 + 1);
  IF (p->>'count')::int <> 1 OR (p->>'total_count')::int <> 3 OR p->>'has_more' <> 'true'
     OR jsonb_array_length(p->'items') <> 1 THEN
    RAISE EXCEPTION 'presence limited totals wrong %', p;
  END IF;
  p := public.klasse_admin_school_observability_v1(s, 'presence', 1, 50, NULL, NULL);
  IF (p->>'count')::int <> 3 OR (p->>'total_count')::int <> 3 OR p->>'has_more' <> 'false' THEN
    RAISE EXCEPTION 'presence full totals wrong %', p;
  END IF;
  p := public.klasse_admin_school_observability_v1(s2, 'presence', 1, 50, NULL, NULL);
  IF (p->>'count')::int <> 0 OR (p->>'total_count')::int <> 0 OR p->>'has_more' <> 'false' THEN
    RAISE EXCEPTION 'presence tenant isolation wrong %', p;
  END IF;

  LOOP
    p := public.klasse_admin_school_observability_v1(s, 'users', 1, 1, c_at, c_id, d0, d0 + 1);
    IF p->>'ok' <> 'true' THEN RAISE EXCEPTION 'users page not ok'; END IF;
    FOR it IN SELECT jsonb_array_elements(p->'items') LOOP
      seen := array_append(seen, coalesce(it->>'name', '?'));
      tot := tot + 1;
    END LOOP;
    IF p->>'has_more' <> 'true' THEN EXIT; END IF;
    c_at := (p#>>'{next_cursor,at}')::timestamptz;
    c_id := p#>>'{next_cursor,id}';
    guard := guard + 1;
    IF guard > 10 THEN RAISE EXCEPTION 'users pagination loop'; END IF;
  END LOOP;
  IF tot <> 4 OR (SELECT count(DISTINCT x) FROM unnest(seen) x) <> 4 THEN RAISE EXCEPTION 'users pagination duplicates: % %', tot, seen; END IF;

  p := public.klasse_admin_school_observability_v1(s, 'errors', 1, 50, NULL, NULL, d0, d0 + 1);
  IF (p->>'total_errors')::int <> 3 OR (p->>'count')::int <> 2 THEN RAISE EXCEPTION 'errors totals wrong %', p; END IF;
  IF (p->'items')::text LIKE '%token%' OR (p->'items')::text LIKE '%secret%' THEN RAISE EXCEPTION 'errors leaked unnormalized route'; END IF;
  IF p#>>'{coverage,status}' <> 'partial' OR jsonb_typeof(p#>'{coverage,instrumented_routes}') <> 'array'
     OR p#>>'{coverage,uncovered}' NOT LIKE '%403%'
     OR p#>>'{coverage,domains,financeiro}' <> 'not_instrumented' THEN
    RAISE EXCEPTION 'errors coverage wrong';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM jsonb_array_elements(p->'items') e WHERE e->>'route' = '/api/professor/pauta' AND (e->>'count')::int = 2 AND (e->>'status')::int = 404) THEN RAISE EXCEPTION 'pauta group wrong %', p->'items'; END IF;

  p := public.klasse_admin_school_observability_v1(s, 'errors', 1, 1, NULL, NULL, d0, d0 + 1);
  IF p->>'has_more' <> 'true' OR p#>>'{next_cursor,id}' <> '404 /api/professor/pauta' THEN RAISE EXCEPTION 'errors cursor wrong %', p; END IF;
  p := public.klasse_admin_school_observability_v1(s, 'errors', 1, 1, (p#>>'{next_cursor,at}')::timestamptz, p#>>'{next_cursor,id}', d0, d0 + 1);
  IF (p->>'count')::int <> 1 OR p#>>'{items,0,route}' <> '/api/professor/profile' OR p->>'has_more' <> 'false' THEN RAISE EXCEPTION 'errors second page wrong %', p; END IF;

  p := public.klasse_admin_school_observability_v1(s, 'errors', 30, 50, NULL, NULL, d0 - 1, d0);
  IF (p->>'total_errors')::int <> 1 THEN RAISE EXCEPTION 'errors yesterday expected 1 got %', p->>'total_errors'; END IF;

  IF public.map_admin_activity_family('FREQUENCIA_UPSERT_BATCH') <> 'academico' THEN
    RAISE EXCEPTION 'frequency action not mapped to academico';
  END IF;
  p := public.klasse_admin_school_observability_v1(s, 'modules', 1, 50, NULL, NULL, d0, d0 + 1);
  IF jsonb_array_length(p->'items') <> 7 THEN RAISE EXCEPTION 'modules length %', jsonb_array_length(p->'items'); END IF;
  SELECT value INTO m FROM jsonb_array_elements(p->'items') WHERE value->>'module' = 'notas';
  IF (m->>'events')::int <> 1 OR (m->>'operations')::int <> 1
     OR (m->>'records_created')::int <> 1 OR (m->>'records_updated')::int <> 2
     OR (m->>'unique_entities')::int <> 1 OR (m->>'actors')::int <> 1 THEN
    RAISE EXCEPTION 'notas module %', m;
  END IF;
  SELECT value INTO m FROM jsonb_array_elements(p->'items') WHERE value->>'module' = 'frequencias';
  IF (m->>'events')::int <> 1 OR (m->>'operations')::int <> 1
     OR (m->>'records_created')::int <> 2 OR (m->>'records_updated')::int <> 1
     OR (m->>'unique_entities')::int <> 1 OR (m->>'actors')::int <> 1 THEN
    RAISE EXCEPTION 'frequencias module %', m;
  END IF;
  SELECT value INTO m FROM jsonb_array_elements(p->'items') WHERE value->>'module' = 'pagamentos';
  IF (m->>'events')::int <> 1 OR (m->>'operations')::int <> 1
     OR (m->>'records_created')::int <> 1 OR m->'records_updated' <> 'null'::jsonb
     OR (m->>'unique_entities')::int <> 1 THEN
    RAISE EXCEPTION 'pagamentos module %', m;
  END IF;
  SELECT value INTO m FROM jsonb_array_elements(p->'items') WHERE value->>'module' = 'matriculas';
  IF (m->>'events')::int <> 2 OR (m->>'operations')::int <> 2
     OR (m->>'records_created')::int <> 2 OR (m->>'unique_entities')::int <> 2 THEN
    RAISE EXCEPTION 'matriculas module %', m;
  END IF;
  SELECT value INTO m FROM jsonb_array_elements(p->'items') WHERE value->>'module' = 'documentos';
  IF (m->>'events')::int <> 1 OR (m->>'operations')::int <> 1
     OR (m->>'records_created')::int <> 1 OR (m->>'unique_entities')::int <> 1 THEN
    RAISE EXCEPTION 'documentos module %', m;
  END IF;
  SELECT value INTO m FROM jsonb_array_elements(p->'items') WHERE value->>'module' = 'horarios';
  IF (m->>'events')::int <> 2 OR (m->>'operations')::int <> 2
     OR m->'records_created' <> 'null'::jsonb OR m->'records_updated' <> 'null'::jsonb
     OR (m->>'unique_entities')::int <> 2 OR (m->>'actors')::int <> 1 THEN
    RAISE EXCEPTION 'horarios module %', m;
  END IF;
  SELECT value INTO m FROM jsonb_array_elements(p->'items') WHERE value->>'module' = 'atribuicoes';
  IF NOT (m ? 'events') OR m->'events' <> 'null'::jsonb OR (m->>'operations')::int <> 1
     OR (m->>'records_created')::int <> 1 OR m->'records_updated' <> 'null'::jsonb
     OR (m->>'unique_entities')::int <> 1 THEN
    RAISE EXCEPTION 'atribuicoes module %', m;
  END IF;
  IF (p->>'unmapped_events')::int <> 0 THEN RAISE EXCEPTION 'unmapped %', p->'unmapped_events'; END IF;
  IF p#>>'{semantics,records_updated}' IS NULL THEN RAISE EXCEPTION 'modules semantics missing'; END IF;

  p := public.klasse_admin_school_observability_v1(s, 'adoption', 1, 50, NULL, NULL, d0, d0 + 1);
  IF (p#>>'{summary,eligible_members}')::int <> 4 THEN RAISE EXCEPTION 'eligible %', p->'summary'; END IF;
  IF (p#>>'{summary,active}')::int <> 2 OR (p#>>'{summary,inactive}')::int <> 1 OR (p#>>'{summary,never_observed}')::int <> 1 THEN RAISE EXCEPTION 'adoption summary %', p->'summary'; END IF;
  IF p#>>'{coverage,status}' <> 'partial' THEN RAISE EXCEPTION 'adoption coverage'; END IF;
  IF NOT EXISTS (SELECT 1 FROM jsonb_array_elements(p->'items') e WHERE e->>'nome' = 'Carla Financeiro' AND e->>'status' = 'inactive') THEN RAISE EXCEPTION 'carla inactive missing %', p->'items'; END IF;
  IF NOT EXISTS (SELECT 1 FROM jsonb_array_elements(p->'items') e WHERE e->>'nome' = 'Duarte Admin' AND e->>'status' = 'never_observed' AND e->'last_activity_at' = 'null'::jsonb) THEN RAISE EXCEPTION 'duarte never observed missing %', p->'items'; END IF;
  IF EXISTS (SELECT 1 FROM jsonb_array_elements(p->'items') e WHERE e->>'nome' = 'Eva Aluna') THEN RAISE EXCEPTION 'aluno included in staff adoption'; END IF;
  IF EXISTS (SELECT 1 FROM jsonb_array_elements(p->'items') e WHERE e->>'nome' IN ('Fábio Formando','Gabriela Encarregada')) THEN
    RAISE EXCEPTION 'non-staff role included in adoption %', p->'items';
  END IF;
  IF NOT (p#>'{eligibility,excluded_roles}' ? 'formando')
     OR NOT (p#>'{eligibility,excluded_roles}' ? 'encarregado')
     OR JSONB_array_length(p#>'{eligibility,allowed_roles}') <> 16 THEN
    RAISE EXCEPTION 'adoption eligibility metadata wrong %', p->'eligibility';
  END IF;
  IF p#>>'{semantics,operations}' NOT LIKE '%eventos curados%' THEN
    RAISE EXCEPTION 'adoption operation semantics missing';
  END IF;

  c_at := NULL;
  c_id := NULL;
  tot := 0;
  LOOP
    p := public.klasse_admin_school_observability_v1(s, 'adoption', 1, 2, c_at, c_id, d0, d0 + 1);
    tot := tot + jsonb_array_length(p->'items');
    IF p->>'has_more' <> 'true' THEN EXIT; END IF;
    c_at := (p#>>'{next_cursor,at}')::timestamptz;
    c_id := p#>>'{next_cursor,id}';
  END LOOP;
  IF tot <> 4 THEN RAISE EXCEPTION 'adoption pagination total %', tot; END IF;

  p := public.klasse_admin_school_observability_v1(s2, 'errors', 1, 50, NULL, NULL, d0, d0 + 1);
  IF (p->>'total_errors')::int <> 1 THEN RAISE EXCEPTION 'school isolation errors'; END IF;
  p := public.klasse_admin_school_observability_v1(s2, 'users', 1, 50, NULL, NULL, d0, d0 + 1);
  IF (p->>'count')::int <> 1 THEN RAISE EXCEPTION 'school isolation users %', p->'count'; END IF;

  BEGIN
    PERFORM public.klasse_admin_school_observability_v1(s, 'users', 1, 50, now(), NULL, d0, d0 + 1);
    RAISE EXCEPTION 'incomplete users cursor accepted';
  EXCEPTION WHEN invalid_parameter_value THEN NULL;
  END;
  BEGIN
    PERFORM public.klasse_admin_school_observability_v1(s, 'access', 1, 50, now(), NULL, NULL, NULL);
    RAISE EXCEPTION 'incomplete access cursor accepted';
  EXCEPTION WHEN invalid_parameter_value THEN NULL;
  END;
  BEGIN
    PERFORM public.klasse_admin_school_observability_v1(s, 'activity', 1, 50, now(), 'not-a-uuid', NULL, NULL);
    RAISE EXCEPTION 'invalid activity cursor accepted';
  EXCEPTION WHEN invalid_parameter_value THEN NULL;
  END;
  BEGIN
    PERFORM public.klasse_admin_school_observability_v1(s, 'summary', 1, 50, now(), 'any', NULL, NULL);
    RAISE EXCEPTION 'summary cursor accepted';
  EXCEPTION WHEN invalid_parameter_value THEN NULL;
  END;
  BEGIN
    PERFORM public.klasse_admin_school_observability_v1(s, 'presence', 1, 50, now(), 'any', NULL, NULL);
    RAISE EXCEPTION 'presence cursor accepted';
  EXCEPTION WHEN invalid_parameter_value THEN NULL;
  END;
  BEGIN
    PERFORM public.klasse_admin_school_observability_v1(s, 'modules', 1, 50, now(), 'any', NULL, NULL);
    RAISE EXCEPTION 'modules cursor accepted';
  EXCEPTION WHEN invalid_parameter_value THEN NULL;
  END;
  BEGIN
    PERFORM public.klasse_admin_school_observability_v1(s, 'errors', 1, 50, now(), '404 /api/desconhecido', NULL, NULL);
    RAISE EXCEPTION 'invalid errors cursor accepted';
  EXCEPTION WHEN invalid_parameter_value THEN NULL;
  END;
  BEGIN
    PERFORM public.klasse_admin_school_observability_v1(s, 'adoption', 1, 50, now(), 'not-a-uuid', NULL, NULL);
    RAISE EXCEPTION 'invalid adoption cursor accepted';
  EXCEPTION WHEN invalid_parameter_value THEN NULL;
  END;
  BEGIN
    PERFORM public.klasse_admin_school_observability_v1(s, 'users', 30, 50, NULL, NULL, d0, NULL);
    RAISE EXCEPTION 'incomplete range accepted';
  EXCEPTION WHEN invalid_parameter_value THEN NULL;
  END;
  BEGIN
    PERFORM public.klasse_admin_school_observability_v1(s, 'users', 30, 50, NULL, NULL, d0, d0);
    RAISE EXCEPTION 'empty range accepted';
  EXCEPTION WHEN invalid_parameter_value THEN NULL;
  END;
  BEGIN
    PERFORM public.klasse_admin_school_observability_v1(s, 'users', 30, 50, NULL, NULL, d0, d0 + 40);
    RAISE EXCEPTION 'oversized range accepted';
  EXCEPTION WHEN invalid_parameter_value THEN NULL;
  END;
  BEGIN
    PERFORM public.klasse_admin_school_observability_v1(s, 'users', 1, 50, NULL, NULL, d0 + 2, d0 + 3);
    RAISE EXCEPTION 'future range accepted';
  EXCEPTION WHEN invalid_parameter_value THEN NULL;
  END;
  BEGIN
    PERFORM public.klasse_admin_school_observability_v1(s, 'users', 1, 50, NULL, NULL, d0, d0 + 2);
    RAISE EXCEPTION 'range beyond tomorrow accepted';
  EXCEPTION WHEN invalid_parameter_value THEN NULL;
  END;

  PERFORM set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-0000000000a1', true);
  BEGIN
    PERFORM public.klasse_admin_school_observability_v1(s, 'users', 1, 50, NULL, NULL, d0, d0 + 1);
    RAISE EXCEPTION 'non global accepted';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  PERFORM set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-0000000000a0', true);

  UPDATE auth.sessions SET not_after = now() - interval '1 hour' WHERE id = '00000000-0000-4000-8000-0000000000b0';
  BEGIN
    PERFORM public.klasse_admin_school_observability_v1(s, 'users', 1, 50, NULL, NULL, d0, d0 + 1);
    RAISE EXCEPTION 'revoked session accepted';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
END $$;

RESET ROLE;
ROLLBACK;
