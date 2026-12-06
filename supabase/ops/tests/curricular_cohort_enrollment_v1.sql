\set ON_ERROR_STOP on
-- Reuse the existing individual selection, authorization, transfer and evidence fixture.
\ir matricula_curricular_selection_v1.sql
ALTER TABLE public.curso_curriculos ADD COLUMN curso_id uuid, ADD COLUMN classe_id uuid;
ALTER TABLE public.anos_letivos ADD COLUMN ano integer DEFAULT 2026;
ALTER TABLE public.turmas ADD COLUMN ano_letivo integer DEFAULT 2026;
ALTER TABLE public.matriculas ADD COLUMN aluno_id uuid, ADD COLUMN ano_letivo integer;
CREATE TABLE public.classes(id uuid PRIMARY KEY,escola_id uuid,curso_id uuid);
CREATE TABLE public.alunos(id uuid PRIMARY KEY,escola_id uuid);
\ir ../../migration_candidates/curricular_cohort_resolution_v1.sql
\ir ../../migration_candidates/curricular_cohort_enrollment_v1.sql

BEGIN;
INSERT INTO public.classes VALUES(fid(202),fid(10),fid(201));
INSERT INTO public.alunos VALUES(fid(230),fid(10));
INSERT INTO public.curso_curriculos(id,escola_id,ano_letivo_id,status,curso_id,classe_id)
VALUES(fid(200),fid(10),fid(30),'published',fid(201),fid(202));
INSERT INTO public.disciplinas_catalogo VALUES(fid(210),fid(10),'Inglês exclusivo'),(fid(211),fid(10),'Francês exclusivo'),(fid(212),fid(10),'Optativa independente');
INSERT INTO public.curso_matriz(id,escola_id,curso_curriculo_id,disciplina_id,classe_id,curso_id,obrigatoria,ativo,grupo_opcao_turma)
SELECT fid(220+i),fid(10),fid(200),fid(210+i),fid(202),fid(201),false,true,CASE WHEN i<2 THEN 'lingua_estrangeira' END
FROM generate_series(0,2) i;
INSERT INTO public.turmas(id,escola_id,session_id,ano_letivo_id,classe_id,curso_id,status_validacao,status_fecho,opcoes_curriculares_turma)
VALUES(fid(240),fid(10),fid(30),fid(30),fid(202),fid(201),'ativo','ABERTO',jsonb_build_object('lingua_estrangeira',fid(210))),
(fid(241),fid(10),fid(30),fid(30),fid(202),fid(201),'ativo','ABERTO',jsonb_build_object('lingua_estrangeira',fid(211))),
(fid(242),fid(10),fid(30),fid(30),fid(202),fid(201),'ativo','ABERTO','{}');
INSERT INTO public.turma_disciplinas VALUES(fid(250),fid(10),fid(240),fid(220)),(fid(252),fid(10),fid(240),fid(222)),
(fid(253),fid(10),fid(241),fid(220)); -- intentionally incompatible legacy offer
CREATE TRIGGER trg_klasse_guard_matricula_turma_context BEFORE INSERT OR UPDATE OF turma_id,session_id,ano_letivo,escola_id,aluno_id,status
 ON public.matriculas FOR EACH ROW EXECUTE FUNCTION public.klasse_guard_matricula_turma_context_v1();
INSERT INTO public.matriculas(id,escola_id,turma_id,session_id,ativo,status,aluno_id)
VALUES(fid(260),fid(10),fid(240),fid(30),true,'ativo',fid(230));

SELECT set_config('request.test.actor',fid(1)::text,true);
DO $$ BEGIN
 BEGIN
  INSERT INTO public.matriculas(id,escola_id,turma_id,session_id,ativo,status,aluno_id)
  VALUES(fid(261),fid(10),fid(241),fid(30),true,'ativo',fid(230));
  RAISE EXCEPTION 'WRONG_COHORT_OFFER_ACCEPTED';
 EXCEPTION WHEN check_violation THEN
  IF SQLERRM<>'ENROLLMENT_CURRICULAR_COHORT_OFFER_INCOMPLETE' THEN RAISE; END IF;
 END;
 BEGIN
  INSERT INTO public.matriculas(id,escola_id,turma_id,session_id,ativo,status,aluno_id)
  VALUES(fid(262),fid(10),fid(242),fid(30),true,'ativo',fid(230));
  RAISE EXCEPTION 'MISSING_COHORT_CHOICE_ACCEPTED';
 EXCEPTION WHEN check_violation THEN
  IF SQLERRM<>'CURRICULAR_COHORT_CHOICE_REQUIRED_OR_INVALID' THEN RAISE; END IF;
 END;
END $$;
SET LOCAL ROLE authenticated;
DO $$ DECLARE r jsonb; BEGIN
 r:=public.matricula_curricular_get_v1(fid(10),fid(260));
 IF NOT EXISTS(SELECT 1 FROM jsonb_array_elements(r->'items') j WHERE j->>'offering_id'=fid(250)::text
   AND (j->>'obrigatoria')::boolean AND (j->>'selected')::boolean)
 THEN RAISE EXCEPTION 'COHORT_NOT_INHERITED'; END IF;
 BEGIN
  PERFORM public.matricula_curricular_set_v1(fid(10),fid(260),NULL,ARRAY[fid(250)]);
  RAISE EXCEPTION 'COHORT_INDIVIDUAL_SELECTION_ACCEPTED';
 EXCEPTION WHEN check_violation THEN
  IF SQLERRM<>'INVALID_CURRICULAR_OFFER' THEN RAISE; END IF;
 END;
 r:=public.matricula_curricular_set_v1(fid(10),fid(260),NULL,'{}'::uuid[]);
 IF NOT EXISTS(SELECT 1 FROM jsonb_array_elements(r->'items') j WHERE j->>'offering_id'=fid(250)::text
   AND (j->>'obrigatoria')::boolean AND (j->>'selected')::boolean)
 OR NOT EXISTS(SELECT 1 FROM jsonb_array_elements(r->'items') j WHERE j->>'offering_id'=fid(252)::text
   AND NOT (j->>'obrigatoria')::boolean AND NOT (j->>'selected')::boolean)
 THEN RAISE EXCEPTION 'COHORT_OR_INDEPENDENT_OPTION_WRONG'; END IF;
END $$;
RESET ROLE;
DO $$ BEGIN
 IF (SELECT count(*) FROM internal.matricula_curricular_opcoes WHERE matricula_id=fid(260))<>1
 OR EXISTS(SELECT 1 FROM internal.matricula_curricular_opcoes WHERE matricula_id=fid(260) AND turma_disciplina_id=fid(250))
 OR NOT internal.matricula_curricular_eligible_v1(fid(10),fid(260),fid(250))
 OR internal.matricula_curricular_eligible_v1(fid(10),fid(260),fid(252))
 THEN RAISE EXCEPTION 'COHORT_SELECTION_DUPLICATED_OR_ELIGIBILITY_WRONG'; END IF;
END $$;
ROLLBACK;
SELECT 'CURRICULAR_COHORT_ENROLLMENT_FIXTURE_PASSED' AS marker;
