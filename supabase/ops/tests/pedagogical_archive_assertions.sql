BEGIN;
SELECT set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000009',true),
 set_config('test.sid','10000000-0000-4000-8000-000000000099',true),
 set_config('test.school','00000000-0000-4000-8000-000000000001',true);
SET LOCAL ROLE authenticated;
DO $test$
DECLARE school uuid:='00000000-0000-4000-8000-000000000001'; year uuid:='f8670000-0000-4000-8000-000000000010';
 turma uuid:='f8670000-0000-4000-8000-000000000101'; p jsonb; n integer; kind text; expected text;
BEGIN
 IF NOT public.klasse_pedagogical_archive_allowed_v1(school) THEN RAISE EXCEPTION 'archive not ready'; END IF;
 p:=public.klasse_pedagogical_archive_turmas_v1(school,year,1,'');
 IF p->>'total'<>'26' OR jsonb_array_length(p->'items')<>25 THEN RAISE EXCEPTION 'historical page 1: %',p; END IF;
 p:=public.klasse_pedagogical_archive_turmas_v1(school,year,2,'');
 IF jsonb_array_length(p->'items')<>1 THEN RAISE EXCEPTION 'historical page 2'; END IF;
 p:=public.klasse_pedagogical_archive_turmas_v1(school,year,1,'turma 01');
 IF p->>'total'<>'1' THEN RAISE EXCEPTION 'literal search not applied before pagination'; END IF;
 p:=public.klasse_pedagogical_archive_turmas_v1(school,year,1,'%');
 IF p->>'total'<>'0' THEN RAISE EXCEPTION 'wildcard input widened query'; END IF;
 FOR kind IN SELECT unnest(ARRAY['pautas','horarios','frequencia','curriculo']) LOOP
  p:=public.klasse_pedagogical_archive_records_v1(school,year,turma,kind);
  IF p->'context'->>'ano_letivo_id'<>year::text OR p->'context'->>'turma_id'<>turma::text
   OR p->'context'->>'tipo'<>kind OR p::text LIKE '%SECRET_F867_NIF%' THEN RAISE EXCEPTION 'projection context/private data: %',kind; END IF;
  IF kind='pautas' AND (p->'items'->0->>'tem_pdf')::boolean IS DISTINCT FROM true THEN RAISE EXCEPTION 'historical pauta not available'; END IF;
  IF kind='horarios' AND (jsonb_array_length(p->'itens')<>1 OR p->'itens'->0->>'disciplina'<>'Disciplina histórica') THEN RAISE EXCEPTION 'timetable missing'; END IF;
  IF kind='frequencia' AND p->'items'->0->>'presencas'<>'8' THEN RAISE EXCEPTION 'historical attendance incorrect'; END IF;
  IF kind='curriculo' AND p->'versoes'->0->'disciplinas'->0->>'carga_horaria_semanal'<>'4' THEN RAISE EXCEPTION 'historical curriculum missing'; END IF;
 END LOOP;
 p:=public.klasse_pedagogical_archive_comparison_v1(school,year,'20000000-0000-4000-8000-000000000001',1);
 IF p->'atual'->>'matriculas_vinculadas'<>'1' OR p->'atual'->>'historicos_documentados'<>'1' OR p->'atual'->'periodo'->>'pautas_publicadas'<>'1'
 THEN RAISE EXCEPTION 'historical comparison incomplete: %',p; END IF;
 p:=public.klasse_pedagogical_archive_pauta_v1(school,year,turma,'f8670000-0000-4000-8000-000000000030');
 expected:=school::text||'/'||turma::text||'/f8670000-0000-4000-8000-000000000021/historica.pdf';
 IF p->>'path'<>expected THEN RAISE EXCEPTION 'wrong historical artifact'; END IF;
 PERFORM set_config('test.storage_operation','object.get_authenticated',true);
 IF (SELECT count(*) FROM storage.objects WHERE name=expected)<>1 THEN RAISE EXCEPTION 'historical download denied'; END IF;
 IF EXISTS(SELECT 1 FROM storage.objects WHERE name LIKE '%unregistered%') THEN RAISE EXCEPTION 'unregistered file allowed'; END IF;
 PERFORM set_config('test.storage_operation','object.sign',true);
 IF EXISTS(SELECT 1 FROM storage.objects WHERE name=expected) THEN RAISE EXCEPTION 'historical URL signing allowed'; END IF;
 PERFORM set_config('test.storage_operation','object.list',true);
 IF EXISTS(SELECT 1 FROM storage.objects) THEN RAISE EXCEPTION 'storage listing allowed'; END IF;
 PERFORM set_config('test.storage_operation','object.get_authenticated',true);
 BEGIN INSERT INTO storage.objects(bucket_id,name) VALUES('pautas_oficiais_fechadas',expected||'.forged');
  RAISE EXCEPTION 'historical upload allowed'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 UPDATE storage.objects SET name=expected||'.changed' WHERE name=expected;
 GET DIAGNOSTICS n=ROW_COUNT; IF n<>0 THEN RAISE EXCEPTION 'historical overwrite allowed'; END IF;
 DELETE FROM storage.objects WHERE name=expected;
 GET DIAGNOSTICS n=ROW_COUNT; IF n<>0 THEN RAISE EXCEPTION 'historical deletion allowed'; END IF;
 IF EXISTS(SELECT 1 FROM public.alunos) OR EXISTS(SELECT 1 FROM public.matriculas) THEN RAISE EXCEPTION 'raw PII opened'; END IF;
 BEGIN PERFORM public.klasse_pedagogical_archive_turmas_v1('00000000-0000-4000-8000-000000000002',year,1,'');
 RAISE EXCEPTION 'foreign school allowed'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN PERFORM public.klasse_pedagogical_archive_turmas_v1(school,'20000000-0000-4000-8000-000000000001',1,'');
 RAISE EXCEPTION 'active year treated as archive'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN PERFORM public.klasse_pedagogical_archive_records_v1(school,year,'80000000-0000-4000-8000-000000000001','pautas');
 RAISE EXCEPTION 'foreign-year class allowed'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $test$;
RESET ROLE;
-- Direct reader RPCs must fail closed if privacy attestation drifts.
SAVEPOINT archive_privacy_drift;
ALTER POLICY pedagogical_artifact_scoped_read ON storage.objects USING(false);
SET LOCAL ROLE authenticated;
DO $$ BEGIN
 IF public.klasse_pedagogical_archive_allowed_v1('00000000-0000-4000-8000-000000000001') THEN RAISE EXCEPTION 'drift ready'; END IF;
 BEGIN PERFORM public.klasse_pedagogical_archive_turmas_v1('00000000-0000-4000-8000-000000000001','f8670000-0000-4000-8000-000000000010',1,''); RAISE EXCEPTION 'drift reads'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN PERFORM public.klasse_pedagogical_archive_comparison_v1('00000000-0000-4000-8000-000000000001','f8670000-0000-4000-8000-000000000010','20000000-0000-4000-8000-000000000001',NULL); RAISE EXCEPTION 'drift comparison'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
RESET ROLE;
ROLLBACK TO SAVEPOINT archive_privacy_drift;
DELETE FROM public.escola_user_polos WHERE escola_id='00000000-0000-4000-8000-000000000001' AND user_id='10000000-0000-4000-8000-000000000009' AND polo_id='f8670000-0000-4000-8000-000000000080';
SET LOCAL ROLE authenticated;
DO $$ BEGIN
 IF EXISTS(SELECT 1 FROM storage.objects) THEN RAISE EXCEPTION 'revoked polo still downloads'; END IF;
 BEGIN PERFORM public.klasse_pedagogical_archive_records_v1('00000000-0000-4000-8000-000000000001','f8670000-0000-4000-8000-000000000010','f8670000-0000-4000-8000-000000000101','pautas');
 RAISE EXCEPTION 'revoked polo still reads'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
RESET ROLE;
ROLLBACK;
SELECT 'PASS approved f867 archive: historical projections, page/search/year/tenant, authenticated file read, signing/list/upload/overwrite/delete denied, PII fences and polo revocation';
