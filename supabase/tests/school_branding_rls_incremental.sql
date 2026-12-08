-- Run only in homologation after applying the incremental migration.
-- Requires an existing non-global admin_financeiro with a live session,
-- one school membership and a second school without any membership.
-- Metadata-only PostgreSQL regression; always roll back. Also test HTTP Storage.
BEGIN;
DO $test$
DECLARE
  fixture record;
  own_path text;
  foreign_path text;
  foreign_new_path text;
  own_object uuid := gen_random_uuid();
  foreign_object uuid := gen_random_uuid();
  affected integer;
BEGIN
  SELECT eu.user_id, eu.escola_id AS own_id, e.id AS foreign_id, s.id AS session_id
  INTO fixture
  FROM public.escola_users eu
  JOIN auth.sessions s ON s.user_id = eu.user_id
  JOIN auth.users u ON u.id = eu.user_id
  CROSS JOIN public.escolas e
  WHERE eu.papel = 'admin_financeiro'
    AND e.id <> eu.escola_id
    AND NOT EXISTS (SELECT 1 FROM public.escola_users other
      WHERE other.user_id = eu.user_id AND other.escola_id = e.id)
    AND NOT EXISTS (SELECT 1 FROM public.profiles p
      WHERE p.user_id = eu.user_id AND p.role IN ('super_admin','global_admin')
      AND p.deleted_at IS NULL)
    AND u.deleted_at IS NULL
    AND (u.banned_until IS NULL OR u.banned_until <= now())
    AND (s.not_after IS NULL OR s.not_after > now())
  LIMIT 1;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'BLOCKED: no suitable live admin_financeiro session';
  END IF;

  own_path := format('escolas/%s/logo/rls-%s.png', fixture.own_id, own_object);
  foreign_path := format('escolas/%s/logo/rls-%s.png', fixture.foreign_id, foreign_object);
  foreign_new_path := format('escolas/%s/logo/rls-%s.png', fixture.foreign_id, gen_random_uuid());
  INSERT INTO storage.objects(id,bucket_id,name) VALUES (foreign_object,'school-branding',foreign_path);

  PERFORM set_config('request.jwt.claims', jsonb_build_object(
    'sub',fixture.user_id,'session_id',fixture.session_id,'role','authenticated')::text,true);
  SET LOCAL ROLE authenticated;
  IF NOT public.klasse_auth_session_live() THEN
    RAISE EXCEPTION 'Fixture session is not live';
  END IF;
  INSERT INTO storage.objects(id,bucket_id,name) VALUES (own_object,'school-branding',own_path);
  IF NOT EXISTS (SELECT 1 FROM storage.objects WHERE id=own_object) THEN
    RAISE EXCEPTION 'Own logo metadata not readable';
  END IF;
  -- Test the PostgreSQL upsert RLS path, independent of Storage version indexes.
  INSERT INTO storage.objects(id,bucket_id,name,metadata)
    VALUES (own_object,'school-branding',own_path,'{"test":"replaced"}'::jsonb)
    ON CONFLICT (id) DO UPDATE SET metadata=excluded.metadata;
  IF NOT EXISTS (SELECT 1 FROM storage.objects WHERE id=own_object AND metadata->>'test'='replaced') THEN
    RAISE EXCEPTION 'Own logo replacement failed';
  END IF;
  IF EXISTS (SELECT 1 FROM storage.objects WHERE id=foreign_object) THEN
    RAISE EXCEPTION 'Foreign logo metadata visible';
  END IF;
  UPDATE storage.objects SET metadata='{"test":"forbidden"}'::jsonb WHERE id=foreign_object;
  GET DIAGNOSTICS affected = ROW_COUNT;
  IF affected <> 0 THEN RAISE EXCEPTION 'Foreign logo updated'; END IF;

  BEGIN
    INSERT INTO storage.objects(bucket_id,name) VALUES ('school-branding',foreign_new_path);
    RAISE EXCEPTION 'Foreign logo insert unexpectedly succeeded';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;

  BEGIN
    UPDATE storage.objects SET name=foreign_new_path WHERE id=own_object;
    RAISE EXCEPTION 'Cross-tenant logo move unexpectedly succeeded';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;

  PERFORM set_config('request.jwt.claims',jsonb_build_object(
    'sub',fixture.user_id,'session_id',gen_random_uuid(),'role','authenticated')::text,true);
  IF EXISTS (SELECT 1 FROM storage.objects WHERE id=own_object) THEN
    RAISE EXCEPTION 'Invalid session can read own logo metadata';
  END IF;
  BEGIN
    INSERT INTO storage.objects(bucket_id,name) VALUES
      ('school-branding',format('escolas/%s/logo/rls-%s.png',fixture.own_id,gen_random_uuid()));
    RAISE EXCEPTION 'Invalid session can upload';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  RESET ROLE;
END
$test$;
ROLLBACK;
