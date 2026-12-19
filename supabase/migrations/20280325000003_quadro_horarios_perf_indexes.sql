-- Forward-only non-unique performance indexes on public.quadro_horarios.
-- Verified absent in live schema (klasse-homologacao PG17.12 only had
-- quadro_horarios_pkey and ux_quadro_horarios_turma_slot_versao).
-- Accelerates joint lesson planning/apply, revision snapshots, and teacher
-- conflict checks without changing RLS, grants, or data semantics.
SET LOCAL lock_timeout = '4s';
CREATE INDEX IF NOT EXISTS ix_quadro_horarios_escola_versao
  ON public.quadro_horarios (escola_id, versao_id);
CREATE INDEX IF NOT EXISTS ix_quadro_horarios_escola_prof_disc
  ON public.quadro_horarios (escola_id, professor_id, disciplina_id);
CREATE INDEX IF NOT EXISTS ix_quadro_horarios_escola_conjunta
  ON public.quadro_horarios (escola_id, aula_conjunta_turma_id)
  WHERE aula_conjunta_turma_id IS NOT NULL;
