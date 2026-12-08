\set ON_ERROR_STOP on
ALTER TABLE public.anos_letivos ADD COLUMN arquivado_em timestamptz;
CREATE FUNCTION public.klasse_auth_session_live() RETURNS boolean LANGUAGE sql AS $$ SELECT coalesce(current_setting('fixture.live',true)='true',false) $$;
INSERT INTO public.classes(id,escola_id,curso_id,nome,ano_letivo_id,numero,ordem) VALUES
('00000000-0000-4000-8000-000000000023','00000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000011','12ª Classe','00000000-0000-4000-8000-000000000031',12,12),
('00000000-0000-4000-8000-000000000024','00000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000011','13ª Classe','00000000-0000-4000-8000-000000000031',13,13);
INSERT INTO public.curriculum_preset_subjects VALUES
('00000000-0000-4000-8000-000000000061','esg_puniv_cej','12ª Classe','Português',4,true,true),
('00000000-0000-4000-8000-000000000062','esg_puniv_cej','12ª Classe','Matemática',5,true,true),
('00000000-0000-4000-8000-000000000063','esg_puniv_cej','11ª Classe','Português',3,true,true),
('00000000-0000-4000-8000-000000000064','esg_puniv_cej','13ª Classe','Matemática',-1,true,true);
UPDATE public.curso_curriculos SET status='published' WHERE classe_id='00000000-0000-4000-8000-000000000021';
INSERT INTO public.turmas(escola_id,curso_id,classe_id,ano_letivo_id,ano_letivo)
SELECT escola_id,curso_id,id,'00000000-0000-4000-8000-000000000031',2026 FROM public.classes;
CREATE TABLE public.matriculas(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),escola_id uuid,turma_id uuid);
INSERT INTO public.matriculas(escola_id,turma_id) SELECT escola_id,id FROM public.turmas;
INSERT INTO public.turma_disciplinas(escola_id,turma_id) SELECT escola_id,id FROM public.turmas;
CREATE TABLE public.fixture_before AS SELECT
  (SELECT jsonb_agg(to_jsonb(x) ORDER BY x.id) FROM public.cursos x) AS courses,
  (SELECT jsonb_agg(to_jsonb(x) ORDER BY x.id) FROM public.classes x) AS classes,
  (SELECT jsonb_agg(to_jsonb(x) ORDER BY x.id) FROM public.turmas x) AS turmas,
  (SELECT jsonb_agg(to_jsonb(x) ORDER BY x.id) FROM public.matriculas x) AS enrolments,
  (SELECT jsonb_agg(to_jsonb(x) ORDER BY x.id) FROM public.turma_disciplinas x) AS assignments,
  (SELECT jsonb_agg(to_jsonb(x) ORDER BY x.id) FROM public.curso_curriculos x) AS curricula,
  (SELECT jsonb_agg(to_jsonb(x) ORDER BY x.id) FROM public.curso_matriz x) AS matrices;
