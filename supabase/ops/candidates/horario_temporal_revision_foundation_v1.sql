-- CANDIDATE ONLY: do not apply in production before the reader/writer cutover.
-- This installs the additive storage boundary. It does not activate retirement.
BEGIN;
SET LOCAL lock_timeout = '5s';
ALTER TABLE public.horario_slots ADD COLUMN retired_at timestamptz;

-- Keep existing slot PK and tenant FK unchanged. The official snapshot trigger
-- remains installed. Only active templates must have unique positions/times.
DROP INDEX public.ux_horario_slots_grade_estavel;
CREATE UNIQUE INDEX ux_horario_slots_grade_estavel
 ON public.horario_slots(escola_id,turno_id,dia_semana,ordem)
 WHERE retired_at IS NULL;
ALTER TABLE public.horario_slots DROP CONSTRAINT excl_horario_slots_temporal;
ALTER TABLE public.horario_slots ADD CONSTRAINT excl_horario_slots_temporal
 EXCLUDE USING gist (escola_id WITH =,turno_id WITH =,dia_semana WITH =,
 int4range(extract(epoch FROM inicio)::integer,extract(epoch FROM fim)::integer,'[)') WITH &&)
 WHERE (retired_at IS NULL AND NOT coalesce(is_intervalo,false));

-- No caller (including existing RPC owners) can retire a row yet. The future
-- canonical revision transaction must replace this fail-closed guard with a
-- narrowly authorized, immutable retirement transition in the same cutover.
CREATE FUNCTION internal.horario_slot_retirement_not_activated()
RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $f$
BEGIN
 IF TG_OP='INSERT' THEN
   IF NEW.retired_at IS NOT NULL THEN
     RAISE EXCEPTION 'HORARIO_RETIREMENT_NOT_ACTIVATED' USING ERRCODE='23514';
   END IF;
   RETURN NEW;
 ELSIF TG_OP='DELETE' THEN
   IF OLD.retired_at IS NOT NULL THEN
     RAISE EXCEPTION 'HORARIO_SLOT_HISTORY_IMMUTABLE' USING ERRCODE='23514';
   END IF;
   RETURN OLD;
 END IF;
 IF OLD.retired_at IS NOT NULL OR NEW.retired_at IS DISTINCT FROM OLD.retired_at THEN
   RAISE EXCEPTION 'HORARIO_RETIREMENT_NOT_ACTIVATED' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $f$;
REVOKE ALL ON FUNCTION internal.horario_slot_retirement_not_activated() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER trg_horario_slot_retirement_not_activated BEFORE INSERT OR UPDATE OR DELETE ON public.horario_slots
 FOR EACH ROW EXECUTE FUNCTION internal.horario_slot_retirement_not_activated();

-- Assert that the current deployment remains fully compatible, not silently
-- activating any historical rows or removing official snapshot protection.
DO $assert$
BEGIN
 IF EXISTS (SELECT 1 FROM public.horario_slots WHERE retired_at IS NOT NULL)
 OR NOT EXISTS (SELECT 1 FROM pg_catalog.pg_trigger WHERE tgrelid='public.horario_slots'::regclass
   AND tgname='trg_horario_slot_snapshot_guard' AND tgenabled IN ('O','A'))
 THEN RAISE EXCEPTION 'HORARIO_REVISION_FOUNDATION_UNSAFE'; END IF;
END $assert$;
COMMIT;
