-- Forward-only candidate; no historical replay.
-- The partitioned parent lost its UUID default while the DEFAULT partition kept it.
-- Set the contract on the parent so inserts routed to every monthly partition receive an id.
BEGIN;
SET LOCAL lock_timeout = '5s';

DO $guard$
DECLARE
  v_default text;
BEGIN
  SELECT pg_get_expr(ad.adbin, ad.adrelid)
    INTO v_default
  FROM pg_attribute a
  LEFT JOIN pg_attrdef ad ON ad.adrelid=a.attrelid AND ad.adnum=a.attnum
  WHERE a.attrelid='public.frequencias'::regclass
    AND a.attname='id' AND NOT a.attisdropped;

  IF v_default IS NOT NULL AND v_default <> 'gen_random_uuid()' THEN
    RAISE EXCEPTION 'frequencias.id default drift: %', v_default;
  END IF;
END
$guard$;

ALTER TABLE public.frequencias
  ALTER COLUMN id SET DEFAULT gen_random_uuid();

DO $verify$
DECLARE
  v_default text;
BEGIN
  SELECT pg_get_expr(ad.adbin, ad.adrelid)
    INTO v_default
  FROM pg_attribute a
  JOIN pg_attrdef ad ON ad.adrelid=a.attrelid AND ad.adnum=a.attnum
  WHERE a.attrelid='public.frequencias'::regclass
    AND a.attname='id' AND NOT a.attisdropped;

  IF v_default IS DISTINCT FROM 'gen_random_uuid()' THEN
    RAISE EXCEPTION 'frequencias.id UUID default not installed';
  END IF;
END
$verify$;

COMMIT;
