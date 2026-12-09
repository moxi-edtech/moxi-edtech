\set ON_ERROR_STOP on
-- Disposable PG17; installed canonical bodies and boundary, synthetic data.
BEGIN;
INSERT INTO public.classes(id,escola_id,curso_id,nome,ano_letivo_id)
VALUES(batch_id(890),batch_id(1),batch_id(301),'Classe teste atómica',batch_id(31));
INSERT INTO public.curso_curriculos(id,escola_id,curso_id,classe_id,ano_letivo_id,version,status)
VALUES(batch_id(891),batch_id(1),batch_id(301),batch_id(890),batch_id(31),1,'published');
INSERT INTO public.curso_matriz(id,escola_id,curso_id,classe_id,disciplina_id,curso_curriculo_id,carga_horaria,carga_horaria_semanal,obrigatoria,ativo,classificacao,periodos_ativos,entra_no_horario,avaliacao_mode,status_completude,conta_para_media_med)
VALUES(batch_id(892),batch_id(1),batch_id(301),batch_id(890),batch_id(320),batch_id(891),3,3,true,true,'core',ARRAY[1,2,3],true,'inherit_school','completo',true);
SELECT set_config('request.jwt.claims',jsonb_build_object('sub',batch_id(55),'escola_id',batch_id(1))::text,true);
SET LOCAL ROLE authenticated;
DO $test$
DECLARE r jsonb; v_new uuid;
BEGIN
 r:=public.curriculo_atomic_edit_v1(batch_id(1),batch_id(31),batch_id(301),batch_id(890),batch_id(892),batch_id(891),3,ARRAY[1,2,3],true,true,'core');
 IF r->>'unchanged'<>'true' THEN RAISE EXCEPTION 'NO_OP_CREATED_VERSION'; END IF;
 BEGIN
  PERFORM public.curriculo_atomic_edit_v1(batch_id(2),batch_id(31),batch_id(301),batch_id(890),batch_id(892),batch_id(891),4,ARRAY[1,2,3],true,true,'core');
  RAISE EXCEPTION 'CROSS_TENANT_ACCEPTED';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN
  PERFORM public.curriculo_atomic_edit_v1(batch_id(1),batch_id(31),batch_id(301),batch_id(890),batch_id(892),batch_id(891),4,ARRAY[1,1],true,true,'core');
  RAISE EXCEPTION 'DUPLICATE_PERIOD_ACCEPTED';
 EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
 -- Existing evidence fixture: changing the official load is incompatible.
 BEGIN
  PERFORM public.curriculo_atomic_edit_v1(batch_id(1),batch_id(31),batch_id(301),batch_id(311),batch_id(361),batch_id(341),4,ARRAY[1,2,3],true,true,'core');
  RAISE EXCEPTION 'INCOMPATIBLE_EDIT_ACCEPTED';
 EXCEPTION WHEN check_violation THEN NULL; END;
 IF EXISTS(SELECT 1 FROM public.curso_curriculos WHERE classe_id=batch_id(311) AND status='draft')
 OR (SELECT status FROM public.curso_curriculos WHERE id=batch_id(341))<>'published'
 OR (SELECT carga_horaria_semanal FROM public.curso_matriz WHERE id=batch_id(361))<>3
 THEN RAISE EXCEPTION 'ROLLBACK_FAILED'; END IF;
 r:=public.curriculo_atomic_edit_v1(batch_id(1),batch_id(31),batch_id(301),batch_id(890),batch_id(892),batch_id(891),4,ARRAY[1,2,3],true,true,'core');
 v_new:=(r->>'publishedId')::uuid;
 IF r->>'ok'<>'true' OR (SELECT status FROM public.curso_curriculos WHERE id=batch_id(891))<>'archived'
 OR (SELECT carga_horaria_semanal FROM public.curso_matriz WHERE curso_curriculo_id=v_new AND disciplina_id=batch_id(320))<>4
 OR EXISTS(SELECT 1 FROM public.curso_curriculos WHERE classe_id=batch_id(890) AND status='draft')
 OR (SELECT carga_horaria_semanal FROM public.curso_matriz WHERE id=batch_id(892))<>3
 THEN RAISE EXCEPTION 'ATOMIC_EDIT_FAILED %',r; END IF;
 BEGIN
  PERFORM public.curriculo_atomic_edit_v1(batch_id(1),batch_id(31),batch_id(301),batch_id(890),batch_id(892),batch_id(891),5,ARRAY[1,2,3],true,true,'core');
  RAISE EXCEPTION 'STALE_SOURCE_ACCEPTED';
 EXCEPTION WHEN SQLSTATE 'PT409' THEN NULL; END;
END $test$;
RESET ROLE;
ROLLBACK;
SELECT 'PASS: atomic edit scope, no-op, stale source, rollback, publication';
