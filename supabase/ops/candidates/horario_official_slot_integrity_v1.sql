-- P0-3: an official timetable must never reference a retired slot.
-- 18/12/2026 22:38 (Luanda): a slot revision retired Monday slots while published
-- versions of 8 classes still referenced them (46 rows). Writers re-reading those
-- boards later copied the stale references and the guard rejected them.
--
-- Invariant, checked at COMMIT (deferred), so a writer may retire slots and
-- republish the affected classes in the same transaction:
--   no quadro_horarios row of a 'publicada' version references a retired slot.
-- Two entry points can break it, both covered:
--   1. a slot becomes retired while a published version still uses it;
--   2. a version becomes 'publicada' while it uses a retired slot.
-- Archived versions are history and are never rewritten or checked here.
-- Drafts are not covered: the existing row guard already rejects new
-- references to retired slots.
--
-- Error: PT409 (HTTP 409, never retried by PostgREST), message
-- HORARIO_OFFICIAL_RETIRED_SLOT. No data change, no replay, no grants.
BEGIN;
SET LOCAL lock_timeout = '4s';

-- Keep the precheck and trigger installation in one write-free window.
-- These are metadata locks; readers continue, and a busy school aborts
-- this rollout immediately rather than queuing operational writers.
LOCK TABLE public.horario_slots, public.horario_versoes, public.quadro_horarios
  IN SHARE ROW EXCLUSIVE MODE NOWAIT;

DO $pre$
BEGIN
  IF to_regclass('public.horario_slots') IS NULL OR to_regclass('public.horario_versoes') IS NULL
     OR to_regclass('public.quadro_horarios') IS NULL THEN
    RAISE EXCEPTION 'P0-3: timetable tables missing; reconcile first.';
  END IF;
  IF to_regprocedure('internal.horario_official_slot_integrity_check()') IS NOT NULL THEN
    RAISE EXCEPTION 'P0-3: already installed.';
  END IF;
  -- The invariant must hold before it is enforced; never repair data here.
  IF EXISTS (
    SELECT 1 FROM public.quadro_horarios q
    JOIN public.horario_versoes v ON v.id = q.versao_id AND v.escola_id = q.escola_id
    JOIN public.horario_slots s ON s.id = q.slot_id AND s.escola_id = q.escola_id
    WHERE v.status = 'publicada' AND s.retired_at IS NOT NULL
  ) THEN
    RAISE EXCEPTION 'P0-3: published versions already reference retired slots; reconcile first.';
  END IF;
END
$pre$;

-- SECURITY DEFINER so RLS of the acting session cannot hide a violating row.
CREATE FUNCTION internal.horario_official_slot_integrity_check()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $fn$
DECLARE
  v_turma uuid; v_slot uuid;
BEGIN
  IF TG_TABLE_NAME = 'horario_slots' THEN
    SELECT q.turma_id, q.slot_id INTO v_turma, v_slot
    FROM public.quadro_horarios q
    JOIN public.horario_versoes v ON v.id = q.versao_id AND v.escola_id = q.escola_id
    JOIN public.horario_slots s ON s.id = q.slot_id AND s.escola_id = q.escola_id
    WHERE q.escola_id = NEW.escola_id AND q.slot_id = NEW.id
      AND v.status = 'publicada' AND s.retired_at IS NOT NULL
    LIMIT 1;
  ELSE
    SELECT q.turma_id, q.slot_id INTO v_turma, v_slot
    FROM public.quadro_horarios q
    JOIN public.horario_versoes v ON v.id = q.versao_id AND v.escola_id = q.escola_id
    JOIN public.horario_slots s ON s.id = q.slot_id AND s.escola_id = q.escola_id
    WHERE q.escola_id = NEW.escola_id AND q.versao_id = NEW.id
      AND v.status = 'publicada' AND s.retired_at IS NOT NULL
    LIMIT 1;
  END IF;
  IF v_slot IS NOT NULL THEN
    RAISE EXCEPTION 'HORARIO_OFFICIAL_RETIRED_SLOT'
      USING ERRCODE = 'PT409',
            DETAIL = format('turma=%s slot=%s', v_turma, v_slot),
            HINT = 'Republique as turmas afectadas com os tempos activos na mesma operação.';
  END IF;
  RETURN NULL;
END
$fn$;
REVOKE ALL ON FUNCTION internal.horario_official_slot_integrity_check() FROM PUBLIC, anon, authenticated, service_role;

CREATE CONSTRAINT TRIGGER trg_horario_official_slot_retired
  AFTER UPDATE OF retired_at ON public.horario_slots
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW WHEN (OLD.retired_at IS NULL AND NEW.retired_at IS NOT NULL)
  EXECUTE FUNCTION internal.horario_official_slot_integrity_check();

CREATE CONSTRAINT TRIGGER trg_horario_official_version_published
  AFTER INSERT OR UPDATE OF status ON public.horario_versoes
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW WHEN (NEW.status = 'publicada')
  EXECUTE FUNCTION internal.horario_official_slot_integrity_check();

COMMIT;
