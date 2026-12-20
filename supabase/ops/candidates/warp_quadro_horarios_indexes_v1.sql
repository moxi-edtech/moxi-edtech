-- Optional, forward-only candidate. Do not install without an index-only benchmark.
-- Run with psql -X -v ON_ERROR_STOP=1, outside a transaction. Check the catalogue
-- before and after each build; a namesake (including INVALID) is not success.
SET lock_timeout = '4s';
SET statement_timeout = '60s';
CREATE INDEX CONCURRENTLY ix_quadro_horarios_escola_versao
  ON public.quadro_horarios (escola_id, versao_id);
CREATE INDEX CONCURRENTLY ix_quadro_horarios_escola_prof_disc
  ON public.quadro_horarios (escola_id, professor_id, disciplina_id);
CREATE INDEX CONCURRENTLY ix_quadro_horarios_escola_conjunta
  ON public.quadro_horarios (escola_id, aula_conjunta_turma_id)
  WHERE aula_conjunta_turma_id IS NOT NULL;
