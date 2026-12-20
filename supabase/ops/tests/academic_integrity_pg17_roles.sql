\set ON_ERROR_STOP on
-- Synthetic users, real production role resolver and write-role predicate.
BEGIN;
DO $roles$
DECLARE r record; n integer; allowed boolean; returned_ok boolean;
BEGIN
 FOR r IN SELECT * FROM (VALUES
   (1000,'admin',true),(1001,'admin_escola',true),(1002,'admin_financeiro',true),
   (1003,'secretaria',false),(1004,'financeiro',false),(1005,'professor',false),
   (1006,'aluno',false),(1007,'formacao_admin',false),(1008,'formacao_secretaria',false),
   (1009,'formador',false),(1010,'admin_secretaria',true),(1011,'diretor',true),(1012,'staff_admin',true)
 ) AS x(uid,papel,expected) LOOP
   PERFORM set_config('app.school',aid(1)::text,true);
   PERFORM set_config('app.uid',aid(r.uid)::text,true);
   EXECUTE 'SET LOCAL ROLE authenticated';
   SELECT public.user_has_role_in_school(aid(1),ARRAY['admin_escola','admin','admin_financeiro','admin_secretaria','diretor','super_admin','global_admin']) INTO allowed;
   IF allowed IS DISTINCT FROM r.expected THEN RAISE EXCEPTION 'ROLE_RESOLVER_MISMATCH %',r.papel; END IF;
   UPDATE public.curso_matriz SET ordem=ordem+1 WHERE id=aid(69);
   GET DIAGNOSTICS n=ROW_COUNT;
   IF (n=1) IS DISTINCT FROM r.expected THEN RAISE EXCEPTION 'DIRECT_DRAFT_WRITE_MISMATCH %',r.papel; END IF;
   UPDATE public.curso_matriz SET ordem=ordem+1 WHERE id=aid(68);
   GET DIAGNOSTICS n=ROW_COUNT;
   IF n<>0 THEN RAISE EXCEPTION 'CROSS_TENANT_WRITE %',r.papel; END IF;
   BEGIN
     -- Idempotent publication exercises the real v2 gate and policies.
     SELECT p.ok INTO returned_ok FROM public.curriculo_publish_atomic_v2(aid(1),aid(30),aid(10),2,false,aid(31)) p;
     IF NOT r.expected OR returned_ok IS DISTINCT FROM true THEN RAISE EXCEPTION 'RPC_ROLE_MISMATCH %',r.papel; END IF;
   EXCEPTION WHEN insufficient_privilege THEN
     IF r.expected THEN RAISE; END IF;
   END;
   BEGIN
     PERFORM public.curriculo_publish_atomic_v2(aid(2),aid(30),aid(12),1,false,aid(31));
     RAISE EXCEPTION 'CROSS_TENANT_RPC %',r.papel;
   EXCEPTION WHEN insufficient_privilege THEN NULL;
   END;
   EXECUTE 'RESET ROLE';
 END LOOP;
END $roles$;

-- Super Admin is global but not implicitly bound to an arbitrary tenant.
SELECT set_config('app.uid',aid(1013)::text,true),set_config('app.school','',true);
SET LOCAL ROLE authenticated;
DO $test$
BEGIN
 BEGIN
  PERFORM public.curriculo_publish_atomic_v2(aid(1),aid(30),aid(10),2,false,aid(31));
  RAISE EXCEPTION 'SUPER_ADMIN_MISSING_TENANT_ACCEPTED';
 EXCEPTION WHEN insufficient_privilege THEN NULL;
 END;
END $test$;
RESET ROLE;
SELECT set_config('app.uid',aid(1000)::text,true),set_config('app.school',aid(1)::text,true);
SET LOCAL ROLE authenticated;
DO $test$
BEGIN
 BEGIN
   UPDATE public.curso_matriz SET carga_horaria_semanal=99 WHERE id=aid(61);
   RAISE EXCEPTION 'PUBLISHED_SEMANTICS_EDIT_ACCEPTED';
 EXCEPTION WHEN check_violation THEN IF SQLERRM<>'CURRICULUM_MATRIX_IMMUTABLE' THEN RAISE; END IF; END;
 BEGIN
   DELETE FROM public.curso_matriz WHERE id=aid(71);
   RAISE EXCEPTION 'ARCHIVED_DELETE_ACCEPTED';
 EXCEPTION WHEN check_violation THEN IF SQLERRM<>'CURRICULUM_MATRIX_IMMUTABLE' THEN RAISE; END IF; END;
 BEGIN
   UPDATE public.curso_matriz SET curso_curriculo_id=aid(55) WHERE id=aid(61);
   RAISE EXCEPTION 'CROSS_YEAR_MATRIX_MOVE_ACCEPTED';
 EXCEPTION WHEN check_violation THEN IF SQLERRM<>'CURRICULUM_MATRIX_IMMUTABLE' THEN RAISE; END IF; END;
 BEGIN
   INSERT INTO public.curso_matriz(id,escola_id,curso_id,classe_id,disciplina_id,curso_curriculo_id)
    VALUES(aid(999),aid(1),aid(30),aid(31),aid(999),aid(51));
   SET CONSTRAINTS ALL IMMEDIATE;
   RAISE EXCEPTION 'UNMATERIALIZED_DIRECT_INSERT_ACCEPTED';
 EXCEPTION WHEN check_violation THEN IF SQLERRM<>'CURRICULUM_PUBLICATION_NOT_MATERIALIZED' THEN RAISE; END IF; END;
END $test$;
RESET ROLE;
DO $test$ BEGIN
 IF has_table_privilege('authenticated','public.curso_matriz','TRUNCATE')
 OR has_table_privilege('anon','public.curso_curriculos','TRUNCATE')
 OR has_table_privilege('authenticated','public.avaliacoes','TRIGGER')
 OR has_table_privilege('authenticated','public.turma_disciplinas','REFERENCES')
 THEN RAISE EXCEPTION 'EXCESSIVE_TABLE_GRANTS'; END IF;
END $test$;
ROLLBACK;
SELECT 'academic_integrity_roles_matrix OK' result;
