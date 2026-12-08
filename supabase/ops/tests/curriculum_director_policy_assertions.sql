\set ON_ERROR_STOP on
BEGIN;
SELECT set_config('request.jwt.claims',jsonb_build_object('sub',batch_id(55),'escola_id',batch_id(1))::text,true);
SET LOCAL ROLE authenticated;
DO $test$
DECLARE result jsonb; changed integer;
BEGIN
 IF NOT public.curriculo_self_service_allowed_v1(batch_id(1))
 OR public.curriculo_self_service_allowed_v1(batch_id(2))
 THEN RAISE EXCEPTION 'DIRECTOR_AUTHORITY_SCOPE'; END IF;
 PERFORM set_config('fixture.polo_enforced','true',true);
 IF public.curriculo_self_service_allowed_v1(batch_id(1)) THEN RAISE EXCEPTION 'POLO_VISIBILITY_BYPASSED'; END IF;
 PERFORM set_config('fixture.polo_enforced','false',true);
 PERFORM set_config('fixture.deny_institutional','true',true);
 IF public.curriculo_self_service_allowed_v1(batch_id(1)) THEN RAISE EXCEPTION 'CAPABILITY_BYPASSED'; END IF;
 PERFORM set_config('fixture.deny_institutional','false',true);
 PERFORM 1 FROM public.cursos WHERE id=batch_id(301) FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'COURSE_LOCK_UNAVAILABLE'; END IF;
 PERFORM 1 FROM public.turmas WHERE escola_id=batch_id(1) FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'TURMA_LOCK_UNAVAILABLE'; END IF;
 BEGIN
  UPDATE public.cursos SET nome='wrong' WHERE id=batch_id(301);
  IF FOUND THEN RAISE EXCEPTION 'DIRECTOR_STRUCTURE_WRITE_ALLOWED'; END IF;
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN
  UPDATE public.disciplinas_catalogo SET nome='wrong' WHERE id=batch_id(320);
  IF FOUND THEN RAISE EXCEPTION 'DIRECTOR_CATALOGUE_WRITE_ALLOWED'; END IF;
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 DELETE FROM public.disciplinas_catalogo WHERE id=batch_id(320);
 IF FOUND THEN RAISE EXCEPTION 'DIRECTOR_CATALOGUE_DELETE_ALLOWED'; END IF;
 UPDATE public.notas SET valor=0 WHERE id=batch_id(701);
 IF FOUND THEN RAISE EXCEPTION 'DIRECTOR_GRADE_WRITE_ALLOWED'; END IF;
 DELETE FROM public.frequencias WHERE id=batch_id(702);
 IF FOUND THEN RAISE EXCEPTION 'DIRECTOR_ATTENDANCE_DELETE_ALLOWED'; END IF;
 -- Real effective draft writer, not a mock. The whole transaction is reverted.
 result:=public.curriculo_ensure_editable_class(batch_id(1),batch_id(301),batch_id(311),batch_id(31));
 IF result->>'createdDraft' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'DIRECTOR_DRAFT_FAILED: %',result; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.curso_matriz WHERE curso_curriculo_id=(result->>'draftCurriculoId')::uuid AND disciplina_id=batch_id(320))
 THEN RAISE EXCEPTION 'DIRECTOR_DRAFT_MATRIX_MISSING'; END IF;
END $test$;
RESET ROLE;
ROLLBACK;
-- Run the actual five writers and batch transaction for each exact role.
BEGIN;
SELECT set_config('request.jwt.claims',jsonb_build_object('sub',batch_id(55),'escola_id',batch_id(1))::text,true);
SET LOCAL ROLE authenticated;
DO $batch$
DECLARE scopes jsonb:=jsonb_build_array(jsonb_build_object('cursoId',batch_id(301),'classeId',batch_id(311)),jsonb_build_object('cursoId',batch_id(302),'classeId',batch_id(312)));
 subjects jsonb:='[{"nome":"Ingles","carga":3,"classificacao":"core"},{"nome":"Frances","carga":2,"classificacao":"optativa"}]';
 preview jsonb; applied jsonb;
BEGIN
 preview:=public.curriculo_self_service_batch_v1(batch_id(1),batch_id(31),scopes,batch_id(320),subjects);
 applied:=public.curriculo_self_service_batch_v1(batch_id(1),batch_id(31),scopes,batch_id(320),subjects,preview->>'revision');
 IF (applied->>'classes')::int<>2 THEN RAISE EXCEPTION 'DIRECTOR_BATCH_NOT_PUBLISHED: %',applied; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.turma_disciplinas WHERE id=batch_id(703) AND curso_matriz_id=batch_id(361) AND professor_id=batch_id(780))
 OR NOT EXISTS(SELECT 1 FROM public.avaliacoes WHERE id=batch_id(704) AND turma_disciplina_id=batch_id(703))
 OR NOT EXISTS(SELECT 1 FROM public.notas WHERE id=batch_id(701) AND avaliacao_id=batch_id(704) AND valor=15)
 OR NOT EXISTS(SELECT 1 FROM public.frequencias WHERE id=batch_id(702) AND aula_id=batch_id(705) AND status='presente' AND observacao='registo anterior')
 OR (SELECT count(*) FROM public.avaliacoes WHERE escola_id=batch_id(1))<>13
 THEN RAISE EXCEPTION 'DIRECTOR_BATCH_EVIDENCE_LOST'; END IF;
END $batch$;
RESET ROLE;
DO $$ BEGIN IF NOT EXISTS(SELECT 1 FROM public.aulas a JOIN public.turma_disciplinas td ON td.id=a.turma_disciplina_id WHERE a.id=batch_id(705) AND td.id=batch_id(703)) THEN RAISE EXCEPTION 'DIRECTOR_BATCH_ORPHAN_AULA'; END IF; END $$;
ROLLBACK;
-- Run the actual five writers and batch transaction for each exact role.
BEGIN;
SELECT set_config('request.jwt.claims',jsonb_build_object('sub',batch_id(54),'escola_id',batch_id(1))::text,true);
SET LOCAL ROLE authenticated;
DO $batch$
DECLARE scopes jsonb:=jsonb_build_array(jsonb_build_object('cursoId',batch_id(301),'classeId',batch_id(311)),jsonb_build_object('cursoId',batch_id(302),'classeId',batch_id(312)));
 subjects jsonb:='[{"nome":"Ingles","carga":3,"classificacao":"core"},{"nome":"Frances","carga":2,"classificacao":"optativa"}]';
 preview jsonb; applied jsonb;
BEGIN
 preview:=public.curriculo_self_service_batch_v1(batch_id(1),batch_id(31),scopes,batch_id(320),subjects);
 applied:=public.curriculo_self_service_batch_v1(batch_id(1),batch_id(31),scopes,batch_id(320),subjects,preview->>'revision');
 IF (applied->>'classes')::int<>2 THEN RAISE EXCEPTION 'DIRECTOR_BATCH_NOT_PUBLISHED: %',applied; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.turma_disciplinas WHERE id=batch_id(703) AND curso_matriz_id=batch_id(361) AND professor_id=batch_id(780))
 OR NOT EXISTS(SELECT 1 FROM public.avaliacoes WHERE id=batch_id(704) AND turma_disciplina_id=batch_id(703))
 OR NOT EXISTS(SELECT 1 FROM public.notas WHERE id=batch_id(701) AND avaliacao_id=batch_id(704) AND valor=15)
 OR NOT EXISTS(SELECT 1 FROM public.frequencias WHERE id=batch_id(702) AND aula_id=batch_id(705) AND status='presente' AND observacao='registo anterior')
 OR (SELECT count(*) FROM public.avaliacoes WHERE escola_id=batch_id(1))<>13
 THEN RAISE EXCEPTION 'DIRECTOR_BATCH_EVIDENCE_LOST'; END IF;
END $batch$;
RESET ROLE;
DO $$ BEGIN IF NOT EXISTS(SELECT 1 FROM public.aulas a JOIN public.turma_disciplinas td ON td.id=a.turma_disciplina_id WHERE a.id=batch_id(705) AND td.id=batch_id(703)) THEN RAISE EXCEPTION 'DIRECTOR_BATCH_ORPHAN_AULA'; END IF; END $$;
ROLLBACK;
-- Exercise tenant-wide catalogue restrictions for the ordinary administrator,
-- teacher and both institutional directors, even with permissive legacy RLS.
BEGIN;
SET LOCAL ROLE authenticated;
DO $catalogue$
DECLARE actor integer;
BEGIN
 FOREACH actor IN ARRAY ARRAY[51,52,54,55] LOOP
  PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',batch_id(actor),'escola_id',batch_id(1))::text,true);
  IF NOT EXISTS(SELECT 1 FROM public.disciplinas_catalogo WHERE id=batch_id(320))
  THEN RAISE EXCEPTION 'CATALOGUE_READ_REGRESSION: %',actor; END IF;
  BEGIN
   UPDATE public.disciplinas_catalogo SET nome='wrong' WHERE id=batch_id(320);
   IF FOUND THEN RAISE EXCEPTION 'CATALOGUE_UPDATE_BYPASS: %',actor; END IF;
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  DELETE FROM public.disciplinas_catalogo WHERE id=batch_id(320);
  IF FOUND THEN RAISE EXCEPTION 'CATALOGUE_DELETE_BYPASS: %',actor; END IF;
  IF actor=52 THEN
   BEGIN
    INSERT INTO public.disciplinas_catalogo(escola_id,nome) VALUES(batch_id(1),'Unauthorized');
    RAISE EXCEPTION 'CATALOGUE_INSERT_BYPASS';
   EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  ELSE
   INSERT INTO public.disciplinas_catalogo(escola_id,nome) VALUES(batch_id(1),'Authorized '||actor);
  END IF;
 END LOOP;
END $catalogue$;
RESET ROLE;
ROLLBACK;
SELECT 'PASS: both directors, five real writers, scope, lock-only RLS, catalogue boundary and academic evidence (partial fixture)';
