SELECT set_config('test.actor','10000000-0000-4000-8000-000000000001',false);
SELECT set_config('test.school','00000000-0000-4000-8000-000000000001',false);
SET ROLE authenticated;
DO $test$
DECLARE s uuid:=public.current_tenant_escola_id(); j jsonb; t jsonb;
BEGIN
 j:=public.klasse_pedagogical_backend_contract_v1(s);
 IF j->>'privacy'<>'true' OR j->>'students'<>'true' OR j->>'teachers'<>'true' THEN RAISE EXCEPTION 'private readers not ready'; END IF;
 j:=public.klasse_pedagogical_students_page_v1(s,NULL,'{"limit":1}');
 IF jsonb_array_length(j->'items')<>1 OR j->'page'->>'hasMore'<>'true' OR j->'items'->0 ?| ARRAY['numero_bi','responsavel_financeiro_nif'] THEN RAISE EXCEPTION 'student projection or pagination'; END IF;
 t:=public.klasse_pedagogical_students_page_v1(s,NULL,jsonb_build_object('limit',1,'cursorCreatedAt',j->'page'->'nextCursor'->>'created_at','cursorId',j->'page'->'nextCursor'->>'id'));
 IF jsonb_array_length(t->'items')<>1 OR j->'items'->0->>'id'=t->'items'->0->>'id' OR t->'page'->>'hasMore'<>'false' THEN RAISE EXCEPTION 'student cursor or polo'; END IF;
 j:=public.klasse_pedagogical_teachers_page_v1(s,'',1,1);
 t:=public.klasse_pedagogical_teachers_page_v1(s,'',2,1);
 IF j->'items'->0->>'nome'<>'Docente 2' OR t->'items'->0->>'nome'<>'Docente 3' OR t->'page'->>'hasMore'<>'false' OR j->'items'->0 ?| ARRAY['numero_bi','carga_contratual_minutos','telefone_principal','email'] THEN RAISE EXCEPTION 'teacher scope before pagination or privacy'; END IF;
 IF EXISTS(SELECT 1 FROM public.alunos) OR EXISTS(SELECT 1 FROM public.teachers) OR EXISTS(SELECT 1 FROM public.matriculas) THEN RAISE EXCEPTION 'direct personal reads escaped'; END IF;
 BEGIN PERFORM public.klasse_pedagogical_students_page_v1('00000000-0000-4000-8000-000000000002',NULL,'{}'); RAISE EXCEPTION 'foreign school accepted'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 PERFORM set_config('test.cap','false',true);
 BEGIN PERFORM public.klasse_pedagogical_students_page_v1(s,NULL,'{}'); RAISE EXCEPTION 'missing student competence accepted'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN PERFORM public.klasse_pedagogical_teachers_page_v1(s,'',1,20); RAISE EXCEPTION 'missing teacher competence accepted'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 PERFORM set_config('test.cap','true',true);
 PERFORM set_config('test.live','false',true);
 BEGIN PERFORM public.klasse_pedagogical_backend_contract_v1(s); RAISE EXCEPTION 'revoked session accepted'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN PERFORM public.klasse_pedagogical_teachers_page_v1(s,'',1,20); RAISE EXCEPTION 'revoked teacher session accepted'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $test$;
RESET ROLE;
DO $test$
DECLARE p record;
BEGIN
 IF has_function_privilege('anon','public.klasse_pedagogical_students_page_v1(uuid,uuid,jsonb)','EXECUTE')
 OR has_function_privilege('service_role','public.klasse_pedagogical_teachers_page_v1(uuid,text,integer,integer)','EXECUTE')
 OR has_function_privilege('authenticated','klasse_private.pedagogical_read_boundary_ready()','EXECUTE') THEN RAISE EXCEPTION 'private ACL widened'; END IF;
 FOR p IN SELECT polname,polrelid::regclass AS rel FROM pg_policy WHERE polname IN ('pedagogical_private_raw_read_fence','pedagogical_official_artifact_fence') LOOP
  BEGIN
   EXECUTE format('DROP POLICY %I ON %s',p.polname,p.rel);
   IF klasse_private.pedagogical_read_boundary_ready() IS DISTINCT FROM false THEN RAISE EXCEPTION 'missing policy accepted'; END IF;
   RAISE EXCEPTION 'rollback_policy_probe' USING ERRCODE='P0002';
  EXCEPTION WHEN no_data_found THEN NULL; END;
 END LOOP;
 INSERT INTO storage.buckets VALUES('pautas_zip',true);
 IF klasse_private.pedagogical_read_boundary_ready() IS DISTINCT FROM false THEN RAISE EXCEPTION 'public official bucket accepted'; END IF;
 DELETE FROM storage.buckets WHERE id='pautas_zip';
END $test$;
SELECT set_config('test.actor','10000000-0000-4000-8000-000000000002',false);
SET ROLE authenticated;
DO $test$
BEGIN
 IF NOT EXISTS(SELECT 1 FROM public.alunos) OR NOT EXISTS(SELECT 1 FROM public.teachers) THEN RAISE EXCEPTION 'legacy administrative reads regressed'; END IF;
END $test$;
RESET ROLE;
SELECT 'PASS private reader activation: exact fences, projections, cursor, scoped pagination, competence, revocation, tenant and legacy reads';
