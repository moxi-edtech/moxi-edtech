\set ON_ERROR_STOP on
SET ROLE authenticated;
SET test.actor='10000000-0000-4000-8000-000000000001';
SET test.school='00000000-0000-4000-8000-000000000001';
SET test.live='yes';
SET test.dp='yes';
SET test.grades='yes';
DO $$
DECLARE r jsonb; v_filters jsonb:='{"turma":"80000000-0000-4000-8000-000000000001","matricula":"72000000-0000-4000-8000-000000000001"}';
BEGIN
 r:=public.klasse_pedagogical_grade_read_v1(public.current_tenant_escola_id(),'student',v_filters);
 IF jsonb_array_length(r->'items')<>1 OR r->'items'->0->>'valor'<>'0' OR r->'items'->0->>'disciplina_id'<>'50000000-0000-4000-8000-000000000001' THEN RAISE EXCEPTION 'STUDENT_SCOPE_OR_ZERO_FAILED'; END IF;
 r:=public.klasse_pedagogical_grade_read_v1(public.current_tenant_escola_id(),'overview','{"turma":"80000000-0000-4000-8000-000000000001"}');
 IF jsonb_array_length(r->'items')<>2 OR (r->'items'->0) ? 'disciplina_id' THEN RAISE EXCEPTION 'LEGACY_CONTRACT_CHANGED'; END IF;
 BEGIN PERFORM public.klasse_pedagogical_grade_read_v1(public.current_tenant_escola_id(),'student',v_filters-'matricula'); RAISE EXCEPTION 'MISSING_ENROLLMENT_ALLOWED'; EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
 BEGIN PERFORM public.klasse_pedagogical_grade_read_v1(public.current_tenant_escola_id(),'student',jsonb_set(v_filters,'{matricula}','"72000000-0000-4000-8000-000000000003"')); RAISE EXCEPTION 'OTHER_POLO_ALLOWED'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN PERFORM public.klasse_pedagogical_grade_read_v1('00000000-0000-4000-8000-000000000002','student',v_filters); RAISE EXCEPTION 'OTHER_TENANT_ALLOWED'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 IF (SELECT count(*) FROM public.historico_anos)<>2 OR (SELECT count(*) FROM public.exame_resultados)<>2 THEN RAISE EXCEPTION 'HISTORY_OR_EXAM_SCOPE_FAILED'; END IF;
END $$;
SET test.grades='no';
DO $$ BEGIN
 IF EXISTS(SELECT 1 FROM public.historico_anos) OR EXISTS(SELECT 1 FROM public.exame_resultados) THEN RAISE EXCEPTION 'REVOKED_CAPABILITY_LEAK'; END IF;
END $$;
SET test.dp='no';
DO $$ BEGIN
 IF (SELECT count(*) FROM public.historico_anos)<>3 OR (SELECT count(*) FROM public.exame_resultados)<>3 THEN RAISE EXCEPTION 'LEGACY_READ_CHANGED'; END IF;
END $$;
RESET ROLE;
SELECT 'PASS student exact reader, zero, legacy response, tenant/polo and history/exam RLS' AS evidence;
