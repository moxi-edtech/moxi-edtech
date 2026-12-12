-- Reduced writer dependencies. Original six writers and workload internal body are used.
ALTER TABLE public.escola_users ADD COLUMN role text;
ALTER TABLE public.turmas ADD COLUMN regime_docencia text DEFAULT 'pluridocencia', ADD COLUMN professor_titular_id uuid, ADD COLUMN classe_id uuid;
ALTER TABLE public.turma_disciplinas ADD COLUMN curso_matriz_id uuid, ADD COLUMN carga_horaria_semanal integer DEFAULT 2;
ALTER TABLE public.matriculas ADD COLUMN aluno_id uuid, ADD COLUMN status text DEFAULT 'ativo';
CREATE TABLE public.teachers(id uuid DEFAULT gen_random_uuid(),escola_id uuid,profile_id uuid,carga_horaria_maxima integer,carga_lectiva_limite_minutos integer,carga_contratual_minutos integer);
ALTER TABLE public.teachers ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.teachers FROM authenticated;
CREATE TABLE public.curso_matriz(id uuid,escola_id uuid,curso_id uuid,classe_id uuid,disciplina_id uuid,ativo boolean,curso_curriculo_id uuid,carga_horaria_semanal integer);
CREATE TABLE public.curso_curriculos(id uuid,escola_id uuid,ano_letivo_id uuid,status text);
CREATE TABLE public.turma_disciplinas_professores(escola_id uuid,turma_id uuid,disciplina_id uuid,professor_id uuid);
CREATE TABLE public.alunos(id uuid,escola_id uuid,numero_processo text,nome_completo text);
CREATE TABLE public.fixture_grades(matricula_id uuid,disciplina_id uuid,disciplina_sigla text,disciplina_nome text,trimestre integer,nota_final numeric,conta_para_media_med boolean);
CREATE VIEW public.vw_boletim_por_matricula AS SELECT * FROM public.fixture_grades;
-- These two pure doubles do not certify production duration or promotion rules.
CREATE FUNCTION public.teacher_period_minutes(uuid,uuid) RETURNS integer LANGUAGE sql STABLE AS $$SELECT 45$$;
CREATE FUNCTION public.calcular_status_pedagogico(integer,numeric,uuid) RETURNS text LANGUAGE sql STABLE AS $$SELECT 'fixture'::text$$;
INSERT INTO public.teachers(escola_id,profile_id,carga_horaria_maxima,carga_contratual_minutos)
 VALUES('00000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000003',20,2400);
UPDATE public.turmas SET curso_id='93000000-0000-4000-8000-000000000001',classe_id='94000000-0000-4000-8000-000000000001';
INSERT INTO public.curso_curriculos VALUES('95000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000001','a0000000-0000-4000-8000-000000000001','published');
INSERT INTO public.curso_matriz VALUES('96000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000001','93000000-0000-4000-8000-000000000001','94000000-0000-4000-8000-000000000001','97000000-0000-4000-8000-000000000001',true,'95000000-0000-4000-8000-000000000001',2);
UPDATE public.turma_disciplinas SET curso_matriz_id='96000000-0000-4000-8000-000000000001';
-- Initial cross-polo ownership intentionally prevents changing the shared workload.
UPDATE public.matriculas SET aluno_id=('98000000-0000-4000-8000-'||right(id::text,12))::uuid;
INSERT INTO public.alunos SELECT aluno_id,escola_id,'001','Aluno de teste' FROM public.matriculas;
INSERT INTO public.fixture_grades SELECT id,'97000000-0000-4000-8000-000000000001','MAT','Matemática',1,15,true FROM public.matriculas;
CREATE TABLE public.fixture_writer_policies AS SELECT schemaname,tablename,policyname,permissive,roles,cmd,qual,with_check FROM pg_policies;
