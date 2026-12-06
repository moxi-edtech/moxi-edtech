-- Candidate only. Apply only with the coordinated consumer changes.
BEGIN;
ALTER TABLE public.turma_disciplinas
  ADD COLUMN personalizada_turma boolean NOT NULL DEFAULT false;
COMMIT;
