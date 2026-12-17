-- HOMOLOGATION ONLY. Run after candidate in the same transaction (replace NOTIFY/COMMIT).
-- Explicit transaction also protects an isolated invocation; never commit this fixture.
BEGIN;
DO $fixture$ BEGIN
 IF to_regprocedure('public.klasse_pedagogical_teacher_profile_v1(uuid,uuid,text,uuid[])') IS NULL OR NOT EXISTS(SELECT 1 FROM public.escolas WHERE id='4089c237-b2f8-4317-b2d5-8a9db07284af' AND slug='klasse-homologacao-alfa') THEN RAISE EXCEPTION 'HOMOLOGATION_FIXTURE_REQUIRED'; END IF;
END $fixture$;

-- Homologation-only fixture; all changes rolled back.
UPDATE public.escola_users SET papel='diretor_pedagogico' WHERE escola_id='4089c237-b2f8-4317-b2d5-8a9db07284af' AND user_id='9de986e9-b0e1-4ac6-b9f0-a10d84086dfc';
INSERT INTO public.teachers(escola_id,profile_id,nome_completo,genero,habilitacoes,vinculo_contratual,carga_horaria_maxima,turnos_disponiveis,is_diretor_turma) VALUES('4089c237-b2f8-4317-b2d5-8a9db07284af','d95db246-d4d5-4452-bb68-d92d66b3d7de','Docente QA inicial','M','Licenciatura','Efetivo',20,ARRAY['Manhã'],false);
INSERT INTO auth.sessions(id,user_id,created_at,updated_at) VALUES('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','9de986e9-b0e1-4ac6-b9f0-a10d84086dfc',clock_timestamp(),clock_timestamp());
DO $acl$ BEGIN
 IF has_function_privilege('anon','public.klasse_pedagogical_teacher_profile_v1(uuid,uuid,text,uuid[])','EXECUTE') OR has_function_privilege('authenticated','public.klasse_pedagogical_teacher_profile_actor_v1(uuid,uuid)','EXECUTE') THEN RAISE EXCEPTION 'ACL_TEST_FAILED'; END IF;
END $acl$;
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims','{"sub":"9de986e9-b0e1-4ac6-b9f0-a10d84086dfc","role":"authenticated","session_id":"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa","escola_id":"4089c237-b2f8-4317-b2d5-8a9db07284af"}',true);
DO $test$
DECLARE s uuid:='4089c237-b2f8-4317-b2d5-8a9db07284af'; t uuid:='d95db246-d4d5-4452-bb68-d92d66b3d7de'; r jsonb; d jsonb; updated jsonb;
BEGIN
 r:=public.klasse_pedagogical_teacher_profile_v1(s,t);
 IF r->>'status' IS DISTINCT FROM 'OK' THEN RAISE EXCEPTION 'DP_READ_FAILED: %',r->>'status'; END IF;
 IF public.klasse_pedagogical_teacher_profile_v1('bc4c3a28-d60d-43e7-b8f7-24604fe3dfce',t)->>'status' IS DISTINCT FROM 'FORBIDDEN' THEN RAISE EXCEPTION 'WRONG_SCHOOL_NOT_DENIED'; END IF;
 IF public.klasse_pedagogical_teacher_profile_v1(s,'e8e816b2-f329-4a4c-a207-a7936a70708a')->>'status' IS DISTINCT FROM 'NOT_FOUND' THEN RAISE EXCEPTION 'STUDENT_NOT_DENIED'; END IF;
 d:=jsonb_build_object('nome_completo','Docente QA actualizado','genero','M','data_nascimento',null,'numero_bi',null,'telefone_principal',null,'habilitacoes','Licenciatura','area_formacao','QA','vinculo_contratual','Efetivo','carga_horaria_maxima',20,'turnos_disponiveis',jsonb_build_array('Manhã'),'is_diretor_turma',false,'profile_revision',r->'teacher'->>'profile_revision');
 PERFORM public.update_teacher_details_atomic(s,t,d,ARRAY[]::uuid[]);
 updated:=public.klasse_pedagogical_teacher_profile_v1(s,t);
 IF updated->'teacher'->>'nome' IS DISTINCT FROM 'Docente QA actualizado' THEN RAISE EXCEPTION 'PERSISTENCE_FAILED'; END IF;
 BEGIN
   PERFORM public.update_teacher_details_atomic(s,t,d,ARRAY[]::uuid[]);
   RAISE EXCEPTION 'STALE_NOT_REJECTED';
 EXCEPTION WHEN OTHERS THEN IF SQLERRM NOT LIKE '%UPDATE_TEACHER_STALE%' THEN RAISE; END IF; END;
 BEGIN
   PERFORM public.update_teacher_details_atomic(s,'e8e816b2-f329-4a4c-a207-a7936a70708a',d,ARRAY[]::uuid[]);
   RAISE EXCEPTION 'NON_TEACHER_WRITE_NOT_REJECTED';
 EXCEPTION WHEN OTHERS THEN IF SQLERRM NOT LIKE '%UPDATE_TEACHER_FORBIDDEN%' THEN RAISE; END IF; END;
END $test$;
RESET ROLE;
DO $authority$
BEGIN
 IF public.klasse_pedagogical_teacher_profile_actor_v1('4089c237-b2f8-4317-b2d5-8a9db07284af','9de986e9-b0e1-4ac6-b9f0-a10d84086dfc') IS DISTINCT FROM true THEN RAISE EXCEPTION 'SERVICE_ACTOR_DENIED'; END IF;
 IF public.klasse_pedagogical_teacher_profile_actor_v1('bc4c3a28-d60d-43e7-b8f7-24604fe3dfce','9de986e9-b0e1-4ac6-b9f0-a10d84086dfc') IS DISTINCT FROM false THEN RAISE EXCEPTION 'SERVICE_ACTOR_FOREIGN_ALLOWED'; END IF;
END $authority$;
UPDATE klasse_presence_private.institutional_staff_rollout SET enabled=false WHERE school_id='4089c237-b2f8-4317-b2d5-8a9db07284af';
SET LOCAL ROLE authenticated;
DO $disabled$ BEGIN
 IF public.klasse_pedagogical_teacher_profile_v1('4089c237-b2f8-4317-b2d5-8a9db07284af')->>'status' IS DISTINCT FROM 'FORBIDDEN' THEN RAISE EXCEPTION 'ROLLOUT_GATE_NOT_ENFORCED'; END IF;
END $disabled$;
RESET ROLE;
UPDATE klasse_presence_private.institutional_staff_rollout SET enabled=true WHERE school_id='4089c237-b2f8-4317-b2d5-8a9db07284af';
DELETE FROM auth.sessions WHERE id='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
SET LOCAL ROLE authenticated;
DO $revoked$ BEGIN
 IF public.klasse_pedagogical_teacher_profile_v1('4089c237-b2f8-4317-b2d5-8a9db07284af')->>'status' IS DISTINCT FROM 'FORBIDDEN' THEN RAISE EXCEPTION 'REVOKED_SESSION_ALLOWED'; END IF;
END $revoked$;
RESET ROLE;
SELECT 'DP_EDIT_READ_WRITE_STALE_CROSS_TENANT_ROLLOUT_REVOKED_SESSION_OK' AS verdict;
ROLLBACK;TEST
export PATH=/usr/local/bin:$PATH; cd apps/web; node --test --import tsx tests/unit/teacher-access-delivery.spec.ts tests/unit/pedagogical-modules-parity.spec.tsx tests/unit/pedagogical-registration-operational.spec.mjs tests/unit/school-user-autonomy.spec.ts tests/unit/pedagogical-portal.spec.ts tests/unit/pedagogical-profile-management.spec.mjs
