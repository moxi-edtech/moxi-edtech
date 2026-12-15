\set ON_ERROR_STOP on
-- Disposable CI schema only. Run after the self-service fixture and before
-- installing director RLS (its policies depend on this column).
-- The previous fixture used text and could not reproduce SQLSTATE 42883.
CREATE TYPE public.curriculo_status AS ENUM ('draft','published','archived');
DROP INDEX public.one_published;
ALTER TABLE public.curso_curriculos ALTER COLUMN status TYPE public.curriculo_status
 USING status::public.curriculo_status;
CREATE UNIQUE INDEX one_published ON public.curso_curriculos(escola_id,curso_id,classe_id,ano_letivo_id)
 WHERE status='published';
DO $enum$
BEGIN
 IF NOT EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid='public.curso_curriculos'::regclass
 AND attname='status' AND atttypid='public.curriculo_status'::regtype AND NOT attisdropped)
 THEN RAISE EXCEPTION 'FIXTURE_CURRICULUM_STATUS_NOT_ENUM'; END IF;
END $enum$;
