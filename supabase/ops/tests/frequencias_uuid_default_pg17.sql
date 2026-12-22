\set ON_ERROR_STOP on

CREATE TABLE public.frequencias (
  id uuid NOT NULL,
  escola_id uuid NOT NULL,
  matricula_id uuid NOT NULL,
  data date NOT NULL,
  aula_id uuid NOT NULL,
  status text NOT NULL,
  periodo_letivo_id uuid,
  UNIQUE (escola_id, matricula_id, data, aula_id)
) PARTITION BY RANGE (data);
CREATE TABLE public.frequencias_current PARTITION OF public.frequencias
  FOR VALUES FROM ('2026-12-01') TO ('2027-01-01');
CREATE TABLE public.frequencias_default PARTITION OF public.frequencias DEFAULT;
ALTER TABLE ONLY public.frequencias_default ALTER COLUMN id SET DEFAULT pg_catalog.gen_random_uuid();

INSERT INTO public.frequencias VALUES (
  'aaaaaaaa-0000-4000-8000-000000000001', 'aaaaaaaa-0000-4000-8000-000000000002',
  'aaaaaaaa-0000-4000-8000-000000000003', '2026-12-07',
  'aaaaaaaa-0000-4000-8000-000000000004', 'presente', NULL
);

-- The parent fails even though the DEFAULT child has its own default.
DO $baseline$
DECLARE failed_on_id text;
BEGIN
  BEGIN
    INSERT INTO public.frequencias (escola_id, matricula_id, data, aula_id, status)
      SELECT escola_id, matricula_id, '2026-12-08', aula_id, status FROM public.frequencias;
  EXCEPTION WHEN not_null_violation THEN
    GET STACKED DIAGNOSTICS failed_on_id = COLUMN_NAME;
  END;
  IF failed_on_id IS DISTINCT FROM 'id' THEN
    RAISE EXCEPTION 'Fixture did not reproduce the missing parent UUID default';
  END IF;
END
$baseline$;

\ir ../patches/frequencias_uuid_default_contract.sql
\ir ../patches/frequencias_uuid_default_contract.sql

CREATE TABLE public.frequencias_future PARTITION OF public.frequencias
  FOR VALUES FROM ('2027-01-01') TO ('2027-02-01');

-- Same shape as the canonical attendance writer: omitted id and composite-key upsert.
INSERT INTO public.frequencias (escola_id, matricula_id, data, aula_id, status, periodo_letivo_id)
SELECT f.escola_id, f.matricula_id, d.day, f.aula_id, 'presente', f.periodo_letivo_id
FROM public.frequencias f, (VALUES (DATE '2026-12-08'), (DATE '2027-01-08'), (DATE '2027-02-08')) d(day)
ON CONFLICT (escola_id, matricula_id, data, aula_id) DO UPDATE SET status = excluded.status;

CREATE TEMP TABLE before_upsert AS SELECT id, data, tableoid AS partition FROM public.frequencias;
INSERT INTO public.frequencias (escola_id, matricula_id, data, aula_id, status, periodo_letivo_id)
SELECT escola_id, matricula_id, data, aula_id, 'falta', periodo_letivo_id
FROM public.frequencias WHERE data = '2026-12-08'
ON CONFLICT (escola_id, matricula_id, data, aula_id) DO UPDATE SET status = excluded.status;

DO $verify$
BEGIN
  IF (SELECT count(*) = 4 AND count(DISTINCT id) = 4 FROM public.frequencias) IS NOT TRUE
    OR NOT EXISTS (SELECT 1 FROM public.frequencias WHERE data = '2026-12-07' AND id = 'aaaaaaaa-0000-4000-8000-000000000001')
    OR NOT EXISTS (SELECT 1 FROM before_upsert b JOIN public.frequencias f USING (id, data) WHERE f.data = '2026-12-08' AND f.status = 'falta')
    OR NOT EXISTS (SELECT 1 FROM before_upsert WHERE data = '2026-12-08' AND partition = 'public.frequencias_current'::regclass)
    OR NOT EXISTS (SELECT 1 FROM before_upsert WHERE data = '2027-01-08' AND partition = 'public.frequencias_future'::regclass)
    OR NOT EXISTS (SELECT 1 FROM before_upsert WHERE data = '2027-02-08' AND partition = 'public.frequencias_default'::regclass)
    OR EXISTS (SELECT 1 FROM pg_attrdef d JOIN pg_attribute a ON (a.attrelid,a.attnum) = (d.adrelid,d.adnum) WHERE d.adrelid = 'public.frequencias_current'::regclass AND a.attname = 'id')
  THEN
    RAISE EXCEPTION 'Attendance default contract failed';
  END IF;
END
$verify$;
