BEGIN;
SELECT set_config('fixture.actor','a7000000-0000-4000-8000-000000000020',true),set_config('fixture.tenant','a7000000-0000-4000-8000-000000000001',true),set_config('fixture.live','true',true),set_config('fixture.role','diretor_pedagogico',true);
-- The same aluno enrolled twice in allowed classes is counted once, while
-- an aluno from a non-allocated class is never counted. The fixture uses
-- the actual installed polo guard.
INSERT INTO public.matriculas(escola_id,ano_letivo,session_id,ativo,turma_id,aluno_id,status) VALUES
('a7000000-0000-4000-8000-000000000001',2026,'a7000000-0000-4000-8000-000000000003',true,'a7000000-0000-4000-8000-000000000004','a7000000-0000-4000-8000-000000000090','ativo'),
('a7000000-0000-4000-8000-000000000001',2026,'a7000000-0000-4000-8000-000000000003',true,'a7000000-0000-4000-8000-000000000006','a7000000-0000-4000-8000-000000000090','ativo'),
('a7000000-0000-4000-8000-000000000001',2026,'a7000000-0000-4000-8000-000000000003',true,'a7000000-0000-4000-8000-000000000005','a7000000-0000-4000-8000-000000000091','ativo');
SET LOCAL ROLE authenticated;
DO $$ DECLARE r jsonb; BEGIN
 r:=public.pedagogical_dashboard_v1('a7000000-0000-4000-8000-000000000001');
 IF r->>'year' IS DISTINCT FROM '2026' OR r->'counts'->>'turmas' IS DISTINCT FROM '3'
 OR r->'counts'->>'alunos' IS DISTINCT FROM '1' OR r->'counts'->>'professores' IS DISTINCT FROM '2'
 OR r->'counts'->>'avaliacoes' IS NOT NULL THEN RAISE EXCEPTION 'DASHBOARD_SCOPE %',r; END IF;
 BEGIN PERFORM public.pedagogical_dashboard_v1('a7000000-0000-4000-8000-000000000002'); RAISE EXCEPTION 'TENANT_READ'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
RESET ROLE;
UPDATE klasse_presence_private.institutional_staff_rollout SET pedagogical_grades_enabled=true WHERE school_id='a7000000-0000-4000-8000-000000000001';
SET LOCAL ROLE authenticated;
DO $$ BEGIN
 IF public.pedagogical_dashboard_v1('a7000000-0000-4000-8000-000000000001')->'counts'->>'avaliacoes' IS DISTINCT FROM '0' THEN RAISE EXCEPTION 'GRADE_COUNT_MISSING'; END IF;
END $$;
RESET ROLE;
UPDATE klasse_presence_private.institutional_staff_rollout SET enabled=false WHERE school_id='a7000000-0000-4000-8000-000000000001';
SET LOCAL ROLE authenticated;
DO $$ BEGIN
 IF public.klasse_institutional_membership_authority('a7000000-0000-4000-8000-000000000001') IS NOT NULL THEN RAISE EXCEPTION 'BASE_GATE_BYPASS'; END IF;
 BEGIN PERFORM public.pedagogical_dashboard_v1('a7000000-0000-4000-8000-000000000001'); RAISE EXCEPTION 'CLOSED_GATE'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
RESET ROLE;
UPDATE klasse_presence_private.institutional_staff_rollout SET enabled=true WHERE school_id='a7000000-0000-4000-8000-000000000001';
SELECT set_config('fixture.live','false',true);
SET LOCAL ROLE authenticated;
DO $$ BEGIN
 BEGIN PERFORM public.pedagogical_dashboard_v1('a7000000-0000-4000-8000-000000000001'); RAISE EXCEPTION 'REVOKED_READ'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
RESET ROLE;
ROLLBACK;
SELECT 'PASS DP dashboard: exact live role, school/polo/year projection, distinct alumnos, gate and grade capability';
