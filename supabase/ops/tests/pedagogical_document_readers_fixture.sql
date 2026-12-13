-- Document reader dependencies, reduced schema only.
ALTER TABLE public.turmas ADD COLUMN turma_codigo text,ADD COLUMN turma_code text;
CREATE TABLE public.vw_professor_pendencias(escola_id uuid,turma_id uuid,turma_disciplina_id uuid,disciplina_id uuid,disciplina_nome text,tipo text,trimestre integer,avaliacao_id uuid,total_alunos integer,notas_lancadas integer,pendentes bigint);
