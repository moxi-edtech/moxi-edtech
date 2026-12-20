\set ON_ERROR_STOP on
BEGIN;

DO $$
DECLARE
  fn oid := 'public.klasse_admin_school_observability_v1(uuid,text,integer,integer,timestamptz,text,date,date)'::regprocedure;
BEGIN
  IF has_function_privilege('anon', fn, 'EXECUTE') THEN
    RAISE EXCEPTION 'anon can execute school observability contract';
  END IF;
  IF NOT has_function_privilege('authenticated', fn, 'EXECUTE') THEN
    RAISE EXCEPTION 'authenticated cannot execute school observability contract';
  END IF;
  IF NOT has_function_privilege('authenticated', 'klasse_super_admin_private.school_observability_v1(uuid,text,integer,integer,timestamptz,text,date,date)', 'EXECUTE')
     OR has_function_privilege('anon', 'klasse_super_admin_private.school_observability_v1(uuid,text,integer,integer,timestamptz,text,date,date)', 'EXECUTE') THEN
    RAISE EXCEPTION 'private reader delegation ACL mismatch';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_proc p
    WHERE p.oid = fn AND p.prosecdef = false
  ) THEN
    RAISE EXCEPTION 'public wrapper must remain security invoker';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_proc p
    WHERE p.oid = 'klasse_super_admin_private.school_observability_v1(uuid,text,integer,integer,timestamptz,text,date,date)'::regprocedure
      AND p.prosecdef = true
  ) THEN
    RAISE EXCEPTION 'private reader must be security definer';
  END IF;
END $$;

CREATE TEMP TABLE _obs_live_fixture (
  user_id uuid,
  session_id uuid,
  school_id uuid
) ON COMMIT DROP;

INSERT INTO _obs_live_fixture(user_id,session_id,school_id)
SELECT p.user_id,s.id,e.id
FROM public.profiles p
JOIN auth.sessions s ON s.user_id=p.user_id
CROSS JOIN LATERAL (SELECT id FROM public.escolas WHERE status='ativa' ORDER BY created_at LIMIT 1) e
WHERE p.deleted_at IS NULL
  AND lower(trim(p.role::text)) IN ('super_admin','global_admin','superadmin')
  AND (s.not_after IS NULL OR s.not_after>now())
LIMIT 1;
GRANT SELECT ON _obs_live_fixture TO authenticated;

SET LOCAL ROLE authenticated;
SELECT set_config(
  'request.jwt.claims',
  jsonb_build_object(
    'sub','00000000-0000-4000-8000-000000000000',
    'role','authenticated',
    'session_id','00000000-0000-4000-8000-000000000000'
  )::text,
  true
);

DO $$
BEGIN
  BEGIN
    PERFORM public.klasse_admin_school_observability_v1(
      '00000000-0000-4000-8000-000000000001','summary',1,50,NULL,NULL,NULL,NULL
    );
    RAISE EXCEPTION 'untrusted identity was accepted';
  EXCEPTION WHEN insufficient_privilege THEN
    NULL;
  END;
END $$;

DO $$
DECLARE
  v_uid uuid;
  v_session uuid;
  v_school uuid;
  v_payload jsonb;
  v_section text;
BEGIN
  SELECT user_id,session_id,school_id INTO v_uid,v_session,v_school FROM _obs_live_fixture LIMIT 1;

  IF v_uid IS NULL THEN
    RAISE NOTICE '04-A live global fixture unavailable; authorization ACL checks still executed';
    RETURN;
  END IF;

  PERFORM set_config(
    'request.jwt.claims',
    jsonb_build_object('sub',v_uid,'role','authenticated','session_id',v_session)::text,
    true
  );

  v_payload := public.klasse_admin_school_observability_v1(v_school,'summary',1,50,NULL,NULL,NULL,NULL);
  IF v_payload->>'ok' IS DISTINCT FROM 'true'
     OR v_payload->'school'->>'id' IS DISTINCT FROM v_school::text
     OR v_payload->'school' ? 'settings' THEN
    RAISE EXCEPTION 'global summary contract leaked or is incomplete: %',v_payload;
  END IF;

  FOREACH v_section IN ARRAY ARRAY['presence','access','activity','users','errors','adoption'] LOOP
    v_payload := public.klasse_admin_school_observability_v1(v_school,v_section,1,1,NULL,NULL,NULL,NULL);
    IF v_payload->>'ok' IS DISTINCT FROM 'true'
       OR v_payload->>'section' IS DISTINCT FROM v_section
       OR jsonb_typeof(v_payload->'items') IS DISTINCT FROM 'array'
       OR jsonb_array_length(v_payload->'items') > 1 THEN
      RAISE EXCEPTION 'invalid section payload or limit: %',v_section;
    END IF;
  END LOOP;

  v_payload := public.klasse_admin_school_observability_v1(v_school,'modules',1,50,NULL,NULL,NULL,NULL);
  IF v_payload->>'ok' IS DISTINCT FROM 'true'
     OR jsonb_typeof(v_payload->'items') IS DISTINCT FROM 'array'
     OR jsonb_array_length(v_payload->'items') <> 6 THEN
    RAISE EXCEPTION 'invalid modules payload: %',v_payload;
  END IF;

  v_payload := public.klasse_admin_school_observability_v1(
    v_school,'users',30,50,NULL,NULL,(now() AT TIME ZONE 'Africa/Luanda')::date,((now() AT TIME ZONE 'Africa/Luanda')::date + 1)
  );
  IF v_payload#>>'{period,mode}' IS DISTINCT FROM 'explicit'
     OR v_payload#>>'{period,timezone}' IS DISTINCT FROM 'Africa/Luanda'
     OR v_payload->>'as_of' IS NULL THEN
    RAISE EXCEPTION 'explicit range contract mismatch: %',v_payload;
  END IF;

  BEGIN
    PERFORM public.klasse_admin_school_observability_v1(v_school,'users',30,50,NULL,NULL,(now() AT TIME ZONE 'Africa/Luanda')::date,NULL);
    RAISE EXCEPTION 'incomplete range accepted';
  EXCEPTION WHEN invalid_parameter_value THEN
    NULL;
  END;

  BEGIN
    PERFORM public.klasse_admin_school_observability_v1(v_school,'users',30,50,NULL,NULL,(now() AT TIME ZONE 'Africa/Luanda')::date,(now() AT TIME ZONE 'Africa/Luanda')::date);
    RAISE EXCEPTION 'empty range accepted';
  EXCEPTION WHEN invalid_parameter_value THEN
    NULL;
  END;

  BEGIN
    PERFORM public.klasse_admin_school_observability_v1(v_school,'users',30,50,NULL,NULL,(now() AT TIME ZONE 'Africa/Luanda')::date,((now() AT TIME ZONE 'Africa/Luanda')::date + 40));
    RAISE EXCEPTION 'oversized range accepted';
  EXCEPTION WHEN invalid_parameter_value THEN
    NULL;
  END;

  BEGIN
    PERFORM public.klasse_admin_school_observability_v1(v_school,'errors',1,50,now(),'404 /api/desconhecido',NULL,NULL);
    RAISE EXCEPTION 'invalid errors cursor accepted';
  EXCEPTION WHEN invalid_parameter_value THEN
    NULL;
  END;

  BEGIN
    PERFORM public.klasse_admin_school_observability_v1(v_school,'adoption',1,50,now(),'not-a-uuid',NULL,NULL);
    RAISE EXCEPTION 'invalid adoption cursor accepted';
  EXCEPTION WHEN invalid_parameter_value THEN
    NULL;
  END;

  BEGIN
    PERFORM public.klasse_admin_school_observability_v1(v_school,'activity',2,50,NULL,NULL,NULL,NULL);
    RAISE EXCEPTION 'invalid period accepted';
  EXCEPTION WHEN invalid_parameter_value THEN
    NULL;
  END;

  BEGIN
    PERFORM public.klasse_admin_school_observability_v1(v_school,'unknown',1,50,NULL,NULL,NULL,NULL);
    RAISE EXCEPTION 'invalid section accepted';
  EXCEPTION WHEN invalid_parameter_value THEN
    NULL;
  END;
END $$;

RESET ROLE;
ROLLBACK;
