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

-- Test all three commands on all three tables, with both exact director
-- identities, even after creating a legitimate draft through the RPC.
BEGIN;
DO $acl$
BEGIN
 IF pg_has_role('authenticated','klasse_curriculum_writer','MEMBER')
 OR pg_has_role('anon','klasse_curriculum_writer','MEMBER')
 OR pg_has_role('klasse_curriculum_writer','authenticated','MEMBER')
 OR has_column_privilege('klasse_curriculum_writer','public.turma_disciplinas','professor_id','UPDATE')
 OR has_table_privilege('klasse_curriculum_writer','public.turma_disciplinas','DELETE')
 OR has_function_privilege('authenticated','internal.curriculo_publish_single(uuid,uuid,uuid,integer,boolean,uuid)','EXECUTE')
 THEN RAISE EXCEPTION 'WRITER_ACL_NOT_ISOLATED'; END IF;
END $acl$;
SET LOCAL ROLE authenticated;
DO $direct$
DECLARE actor integer; draft uuid; command text; row_id uuid; changed integer;
BEGIN
 FOREACH actor IN ARRAY ARRAY[54,55] LOOP
  PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',batch_id(actor),'escola_id',batch_id(1))::text,true);
  draft:=(public.curriculo_ensure_editable_class(batch_id(1),batch_id(301),batch_id(311),batch_id(31))->>'draftCurriculoId')::uuid;
  SELECT id INTO STRICT row_id FROM public.curso_matriz WHERE curso_curriculo_id=draft AND disciplina_id=batch_id(320);
  FOREACH command IN ARRAY ARRAY[
    format('UPDATE public.curso_curriculos SET status=%L WHERE id=%L','archived',batch_id(341)),
    format('UPDATE public.curso_curriculos SET status=%L WHERE id=%L','published',draft),
    format('DELETE FROM public.curso_curriculos WHERE id=%L',draft),
    format('INSERT INTO public.curso_curriculos(escola_id,curso_id,classe_id,ano_letivo_id,version,status) VALUES(%L,%L,%L,%L,999,%L)',batch_id(1),batch_id(301),batch_id(311),batch_id(31),'draft'),
    format('UPDATE public.curso_matriz SET carga_horaria_semanal=99 WHERE id=%L',row_id),
    format('DELETE FROM public.curso_matriz WHERE id=%L',row_id),
    format('INSERT INTO public.curso_matriz(escola_id,curso_id,classe_id,curso_curriculo_id,disciplina_id) VALUES(%L,%L,%L,%L,%L)',batch_id(1),batch_id(301),batch_id(311),draft,batch_id(321)),
    format('UPDATE public.turma_disciplinas SET carga_horaria_semanal=99 WHERE id=%L',batch_id(703)),
    format('UPDATE public.turma_disciplinas SET professor_id=NULL WHERE id=%L',batch_id(703)),
    format('DELETE FROM public.turma_disciplinas WHERE id=%L',batch_id(703)),
    format('INSERT INTO public.turma_disciplinas(escola_id,turma_id,curso_matriz_id) SELECT escola_id,turma_id,%L FROM public.turma_disciplinas WHERE id=%L',row_id,batch_id(703))
  ] LOOP
   BEGIN
    EXECUTE command;
    GET DIAGNOSTICS changed=ROW_COUNT;
    IF changed<>0 THEN RAISE EXCEPTION 'DIRECT_DML_ACCEPTED: %',command; END IF;
   EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  END LOOP;
  IF (SELECT status FROM public.curso_curriculos WHERE id=draft)<>'draft'
   OR (SELECT carga_horaria_semanal FROM public.curso_matriz WHERE id=row_id)<>3
   OR (SELECT professor_id FROM public.turma_disciplinas WHERE id=batch_id(703)) IS DISTINCT FROM batch_id(780)
  THEN RAISE EXCEPTION 'DIRECT_DML_EVIDENCE_CHANGED'; END IF;
 END LOOP;
END $direct$;
RESET ROLE;
ROLLBACK;
SELECT 'PASS: direct director INSERT/UPDATE/DELETE denied across three tables; canonical draft retained';

-- Simulate an existing owner-privileged RPC whose own role list is too broad.
-- This function exists only inside the disposable test transaction.
BEGIN;
CREATE FUNCTION public.fixture_privileged_curriculum_write(p_table text,p_id uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $fixture$
BEGIN
 CASE p_table
 WHEN 'curso_curriculos' THEN UPDATE public.curso_curriculos SET status='archived' WHERE id=p_id;
 WHEN 'curso_matriz' THEN UPDATE public.curso_matriz SET carga_horaria_semanal=99 WHERE id=p_id;
 WHEN 'turma_disciplinas' THEN UPDATE public.turma_disciplinas SET professor_id=NULL WHERE id=p_id;
 ELSE RAISE EXCEPTION 'UNKNOWN_FIXTURE_TABLE';
 END CASE;
END $fixture$;
REVOKE ALL ON FUNCTION public.fixture_privileged_curriculum_write(text,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.fixture_privileged_curriculum_write(text,uuid) TO authenticated;
SET LOCAL ROLE authenticated;
DO $bypass$
DECLARE actor integer; target record;
BEGIN
 FOREACH actor IN ARRAY ARRAY[54,55] LOOP
  PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',batch_id(actor),'escola_id',batch_id(1))::text,true);
  FOR target IN SELECT * FROM (VALUES ('curso_curriculos',341),('curso_matriz',361),('turma_disciplinas',703)) AS x(tab,fixture_id) LOOP
   BEGIN
    PERFORM public.fixture_privileged_curriculum_write(target.tab,batch_id(target.fixture_id));
    RAISE EXCEPTION 'PRIVILEGED_RPC_BYPASS_ACCEPTED: %',target.tab;
   EXCEPTION WHEN insufficient_privilege THEN
    IF SQLERRM<>'DIRECTOR_REQUIRES_CANONICAL_CURRICULUM_WRITER' THEN RAISE; END IF;
   END;
  END LOOP;
 END LOOP;
 -- Existing authorized admin path is not globally disabled by this trigger.
 PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',batch_id(51),'escola_id',batch_id(1))::text,true);
 PERFORM public.fixture_privileged_curriculum_write('turma_disciplinas',batch_id(703));
END $bypass$;
RESET ROLE;
DO $assert$ BEGIN
 IF (SELECT professor_id FROM public.turma_disciplinas WHERE id=batch_id(703)) IS NOT NULL THEN
  RAISE EXCEPTION 'LEGACY_ADMIN_PATH_REGRESSION';
 END IF;
END $assert$;
ROLLBACK;
SELECT 'PASS: owner-privileged legacy RPC cannot bypass institutional execution boundary';
