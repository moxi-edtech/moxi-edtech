-- Incremental repair for attendance inserts through the partitioned parent.
-- The parent supplies omitted values before routing to a monthly/default partition.
-- Keep existing leaf defaults untouched; direct inserts are not this writer's contract.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL search_path = pg_catalog;

-- Lock the parent before checking its default, so concurrent DDL cannot invalidate the guard.
LOCK TABLE ONLY public.frequencias IN ACCESS EXCLUSIVE MODE;

DO $repair$
DECLARE
  v_default pg_catalog.text;
BEGIN
  SELECT pg_catalog.pg_get_expr(d.adbin, d.adrelid)
    INTO v_default
  FROM pg_catalog.pg_class c
  JOIN pg_catalog.pg_attribute a ON a.attrelid = c.oid
  LEFT JOIN pg_catalog.pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
  WHERE c.oid = 'public.frequencias'::pg_catalog.regclass
    AND c.relkind = 'p'
    AND a.attname = 'id'
    AND a.attnum > 0 AND NOT a.attisdropped
    AND a.atttypid = 'pg_catalog.uuid'::pg_catalog.regtype
    AND a.attnotnull AND a.attidentity = '' AND a.attgenerated = '';

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Expected partitioned public.frequencias with ordinary NOT NULL uuid id';
  END IF;

  IF v_default IS NULL THEN
    ALTER TABLE ONLY public.frequencias
      ALTER COLUMN id SET DEFAULT pg_catalog.gen_random_uuid();
  ELSIF v_default <> 'gen_random_uuid()' AND v_default <> 'pg_catalog.gen_random_uuid()' THEN
    RAISE EXCEPTION 'frequencias.id default drift: %', v_default;
  END IF;
END
$repair$;

COMMIT;
