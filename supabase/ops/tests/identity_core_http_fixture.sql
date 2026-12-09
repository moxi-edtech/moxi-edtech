-- Academic relation shape only; Auth/session/rotation are real local
-- Supabase + the incremental school staff migrations, not mock helpers.
ALTER TABLE public.professores ADD COLUMN id uuid PRIMARY KEY DEFAULT gen_random_uuid(), ADD COLUMN escola_id uuid;
CREATE TABLE public.anos_letivos(id uuid PRIMARY KEY,escola_id uuid,ativo boolean,arquivado_em timestamptz);
CREATE TABLE public.turmas(id uuid PRIMARY KEY,escola_id uuid,diretor_turma_id uuid,ano_letivo_id uuid,curso_id uuid,classe_id uuid,session_id uuid);
CREATE TABLE public.curso_curriculos(id uuid PRIMARY KEY,escola_id uuid,status text,ano_letivo_id uuid);
CREATE TABLE public.curso_matriz(id uuid PRIMARY KEY,escola_id uuid,curso_curriculo_id uuid,ativo boolean,curso_id uuid,classe_id uuid,disciplina_id uuid);
CREATE TABLE public.turma_disciplinas(id uuid PRIMARY KEY,escola_id uuid,turma_id uuid,professor_id uuid,curso_matriz_id uuid);
