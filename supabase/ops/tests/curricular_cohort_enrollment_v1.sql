\set ON_ERROR_STOP on
-- Reuse the existing individual selection, authorization, transfer and evidence fixture.
\ir matricula_curricular_selection_v1.sql
ALTER TABLE public.curso_curriculos ADD COLUMN curso_id uuid, ADD COLUMN classe_id uuid;
ALTER TABLE public.anos_letivos ADD COLUMN ano integer DEFAULT 2026;
ALTER TABLE public.turmas ADD COLUMN ano_letivo integer DEFAULT 2026;
ALTER TABLE public.matriculas ADD COLUMN aluno_id uuid, ADD COLUMN ano_letivo integer;
CREATE TABLE public.classes(id uuid PRIMARY KEY,escola_id uuid,curso_id uuid);
CREATE TABLE public.alunos(id uuid PRIMARY KEY,escola_id uuid);
CREATE FUNCTION public.current_tenant_escola_id() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT public.fid(10) $$;
\ir ../../migration_candidates/curricular_cohort_resolution_v1.sql
\ir ../../migration_candidates/curricular_turma_personalizada_v1.sql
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
INSERT INTO public.turma_disciplinas(id,escola_id,turma_id,curso_matriz_id) VALUES(fid(250),fid(10),fid(240),fid(220)),(fid(252),fid(10),fid(240),fid(222)),
(fid(253),fid(10),fid(241),fid(220)); -- intentionally incompatible legacy offer
CREATE TRIGGER trg_klasse_guard_matricula_turma_context BEFORE INSERT OR UPDATE OF turma_id,session_id,ano_letivo,escola_id,aluno_id,status
 ON public.matriculas FOR EACH ROW EXECUTE FUNCTION public.klasse_guard_matricula_turma_context_v1();
INSERT INTO public.matriculas(id,escola_id,turma_id,session_id,ativo,status,aluno_id)
VALUES(fid(260),fid(10),fid(240),fid(30),true,'ativo',fid(230));

SELECT set_config('request.test.actor',fid(1)::text,true);
-- An explicitly marked standalone subject from the same school/course/year is
-- readable; a rejected group member remains invalid even if similarly marked.
DO $$ DECLARE r jsonb; BEGIN
 BEGIN
  INSERT INTO public.curso_curriculos(id,escola_id,ano_letivo_id,status,curso_id,classe_id)
    VALUES(fid(270),fid(10),fid(30),'archived',fid(201),fid(202));
  INSERT INTO public.disciplinas_catalogo VALUES(fid(271),fid(10),'Oficina personalizada');
  INSERT INTO public.curso_matriz(id,escola_id,curso_curriculo_id,disciplina_id,classe_id,curso_id,obrigatoria,ativo,grupo_opcao_turma)
    VALUES(fid(272),fid(10),fid(270),fid(271),fid(202),fid(201),false,true,NULL);
  INSERT INTO public.turma_disciplinas(id,escola_id,turma_id,curso_matriz_id,personalizada_turma)
    VALUES(fid(273),fid(10),fid(240),fid(272),true),
          (fid(274),fid(10),fid(240),fid(221),true);
  IF NOT internal.curricular_oferta_personalizada_valida_v1(fid(10),fid(240),fid(273))
     OR internal.curricular_oferta_personalizada_valida_v1(fid(10),fid(240),fid(274))
     OR internal.curricular_oferta_personalizada_valida_v1(fid(11),fid(240),fid(273))
  THEN RAISE EXCEPTION 'CUSTOM_OFFER_VALIDATION_WRONG'; END IF;
  BEGIN
   INSERT INTO public.curso_curriculos(id,escola_id,ano_letivo_id,status,curso_id,classe_id)
     VALUES(fid(275),fid(10),fid(30),'archived',fid(201),fid(202));
   INSERT INTO public.curso_matriz(id,escola_id,curso_curriculo_id,disciplina_id,classe_id,curso_id,obrigatoria,ativo,grupo_opcao_turma)
     VALUES(fid(276),fid(10),fid(275),fid(271),fid(202),fid(201),false,true,NULL);
   INSERT INTO public.turma_disciplinas(id,escola_id,turma_id,curso_matriz_id)
     VALUES(fid(277),fid(10),fid(240),fid(276));
   IF internal.curricular_oferta_personalizada_valida_v1(fid(10),fid(240),fid(273))
   THEN RAISE EXCEPTION 'CUSTOM_DUPLICATE_SUBJECT_ACCEPTED'; END IF;
   RAISE EXCEPTION 'CUSTOM_DUPLICATE_FIXTURE_ROLLBACK' USING ERRCODE='P0C10';
  EXCEPTION WHEN SQLSTATE 'P0C10' THEN NULL;
  END;
  IF NOT EXISTS(SELECT 1 FROM internal.matricula_curricular_offers_v1(fid(10),fid(260)) WHERE offering_id=fid(273))
     OR EXISTS(SELECT 1 FROM internal.matricula_curricular_offers_v1(fid(10),fid(260)) WHERE offering_id=fid(274))
  THEN RAISE EXCEPTION 'CUSTOM_ENROLLMENT_READER_WRONG'; END IF;
  DELETE FROM public.turma_disciplinas WHERE id=fid(274);
  r:=public.matricula_curricular_set_v1(fid(10),fid(260),NULL,ARRAY[fid(273)]);
  IF NOT EXISTS(SELECT 1 FROM jsonb_array_elements(r->'items') j
    WHERE j->>'offering_id'=fid(273)::text AND (j->>'selected')::boolean)
  THEN RAISE EXCEPTION 'CUSTOM_ENROLLMENT_SELECTION_WRONG'; END IF;
  RAISE EXCEPTION 'CUSTOM_FIXTURE_ROLLBACK' USING ERRCODE='P0C07';
 EXCEPTION WHEN SQLSTATE 'P0C07' THEN NULL;
 END;
END $$;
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
