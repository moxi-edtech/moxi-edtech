-- Synthetic data only. Roll back all test grants and data.
BEGIN;
INSERT INTO auth.users(id) VALUES(public.test_id(8101)),(public.test_id(8102)),(public.test_id(8103));
INSERT INTO auth.sessions(id,user_id) VALUES(public.test_id(8111),public.test_id(8101)),(public.test_id(8112),public.test_id(8102)),(public.test_id(8113),public.test_id(8103));
INSERT INTO public.profiles(user_id) VALUES(public.test_id(8101)),(public.test_id(8102)),(public.test_id(8103));
INSERT INTO public.escolas(id) VALUES(public.test_id(8200)),(public.test_id(8300));
INSERT INTO public.escola_users(id,escola_id,user_id) VALUES
 (public.test_id(8201),public.test_id(8200),public.test_id(8101)),
 (public.test_id(8202),public.test_id(8200),public.test_id(8102)),
 (public.test_id(8203),public.test_id(8200),public.test_id(8103));
INSERT INTO klasse_identity.membership_state(membership_id,state) VALUES
 (public.test_id(8201),'active'),(public.test_id(8202),'active'),(public.test_id(8203),'active');
INSERT INTO klasse_identity.domain_transition VALUES
 (public.test_id(8200),'academic','shadow'),(public.test_id(8200),'enrollment','shadow'),(public.test_id(8200),'finance','shadow');
INSERT INTO public.escola_polos(id,escola_id,codigo,nome) VALUES
 (public.test_id(8210),public.test_id(8200),'AA','Polo A'),
 (public.test_id(8220),public.test_id(8200),'BB','Polo B'),
 (public.test_id(8310),public.test_id(8300),'CC','Polo C');
INSERT INTO public.escola_user_polos VALUES
 (public.test_id(8200),public.test_id(8102),public.test_id(8210)),
 (public.test_id(8200),public.test_id(8102),public.test_id(8220)),
 (public.test_id(8200),public.test_id(8103),public.test_id(8210));
INSERT INTO klasse_identity.assignments(membership_id,role_code,scope_kind,created_by,operation_id,school_id,geographic_scope,polo_id) VALUES
 (public.test_id(8201),'director_general','school',public.test_id(8101),public.test_id(8401),public.test_id(8200),'organization',NULL),
 (public.test_id(8202),'secretary','school',public.test_id(8101),public.test_id(8402),public.test_id(8200),'polo',public.test_id(8210)),
 (public.test_id(8202),'finance','school',public.test_id(8101),public.test_id(8403),public.test_id(8200),'polo',public.test_id(8220)),
 (public.test_id(8203),'teacher','teaching',public.test_id(8101),public.test_id(8404),public.test_id(8200),'polo',public.test_id(8210));
INSERT INTO klasse_identity.assignments(membership_id,role_code,scope_kind,created_by,operation_id) VALUES
 (public.test_id(8203),'secretary','school',public.test_id(8101),public.test_id(8405));
INSERT INTO public.professores VALUES(public.test_id(8500),public.test_id(8200),public.test_id(8103));
INSERT INTO public.anos_letivos VALUES(public.test_id(8501),public.test_id(8200),true,NULL);
INSERT INTO public.turmas(id,escola_id,diretor_turma_id,ano_letivo_id,curso_id,classe_id,session_id,ano_letivo) VALUES
 (public.test_id(8502),public.test_id(8200),public.test_id(8500),public.test_id(8501),public.test_id(8503),public.test_id(8504),public.test_id(8501),2026),
 (public.test_id(8505),public.test_id(8200),NULL,public.test_id(8501),public.test_id(8503),public.test_id(8504),public.test_id(8501),2026);
INSERT INTO public.escola_turma_polos VALUES
 (public.test_id(8200),public.test_id(8502),2026,public.test_id(8210)),
 (public.test_id(8200),public.test_id(8505),2026,public.test_id(8220));
INSERT INTO public.curso_curriculos VALUES(public.test_id(8506),public.test_id(8200),'published',public.test_id(8501));
INSERT INTO public.curso_matriz VALUES(public.test_id(8507),public.test_id(8200),public.test_id(8506),true,public.test_id(8503),public.test_id(8504),public.test_id(8508));
INSERT INTO public.turma_disciplinas VALUES(public.test_id(8509),public.test_id(8200),public.test_id(8502),public.test_id(8500),public.test_id(8507));

-- Exact envelope, no cross-context union, no unclassified fallback.
SELECT set_config('test.uid',public.test_id(8101)::text,false),set_config('test.sid',public.test_id(8111)::text,false),set_config('test.rotation','false',false);
SET ROLE authenticated;
SELECT public.test_assert(public.minhas_areas(public.test_id(8200),NULL)=jsonb_build_object(
 'version',1,'subject_id',public.test_id(8101),'school_id',public.test_id(8200),'polo_id',NULL,
 'areas',jsonb_build_array('direccao'),'mode','shadow','authoritative',false),'exact envelope');
SELECT public.test_assert(public.minhas_areas(public.test_id(8200),public.test_id(8210))->'areas'='["direccao"]'::jsonb,'director A');
SELECT public.test_assert(public.minhas_areas(public.test_id(8200),public.test_id(8220))->'areas'='["direccao"]'::jsonb,'director B');
SELECT public.test_assert(public.minhas_areas(public.test_id(8200),public.test_id(8310))->'areas'='[]'::jsonb,'director denied foreign polo');
SELECT public.test_assert(public.minhas_areas(public.test_id(8300),NULL) IS NULL,'foreign school no envelope');
SELECT public.test_assert(public.minhas_areas(NULL,NULL) IS NULL,'missing school denied');
SELECT public.test_assert(NOT has_function_privilege('anon','public.minhas_areas(uuid,uuid)','EXECUTE'),'no anon');
SELECT public.test_assert(NOT has_function_privilege('authenticated','klasse_identity.my_areas(uuid,uuid)','EXECUTE'),'private reader denied');
SELECT public.test_assert(NOT has_function_privilege('authenticated','klasse_identity.active_roles_context(uuid,uuid,uuid,uuid,uuid,boolean)','EXECUTE'),'private role helper denied');
SELECT public.test_assert(NOT has_table_privilege('authenticated','klasse_identity.roles','SELECT'),'private catalog denied');
RESET ROLE;
-- A delegated power to administer a role is not an assigned workspace.
INSERT INTO klasse_identity.delegations(membership_id,role_code,valid_until,school_id,geographic_scope) VALUES
 (public.test_id(8201),'finance',now()+interval '1 hour',public.test_id(8200),'organization');
SET ROLE authenticated;
SELECT public.test_assert(public.minhas_areas(public.test_id(8200),public.test_id(8210))->'areas'='["direccao"]'::jsonb,'delegation is not workspace grant');
RESET ROLE;
INSERT INTO klasse_identity.assignments(membership_id,role_code,scope_kind,created_by,operation_id,school_id,geographic_scope,polo_id) VALUES
 (public.test_id(8201),'director_pedagogical','school',public.test_id(8101),public.test_id(8426),public.test_id(8200),'organization',NULL);
SET ROLE authenticated;
SELECT public.test_assert(public.minhas_areas(public.test_id(8200),NULL)->'areas'='["direccao","pedagogico"]'::jsonb,'both exact director areas');
RESET ROLE;
SELECT set_config('test.uid',public.test_id(8102)::text,false),set_config('test.sid',public.test_id(8112)::text,false);
SET ROLE authenticated;
SELECT public.test_assert(public.minhas_areas(public.test_id(8200),public.test_id(8210))->'areas'='["secretaria"]'::jsonb,'secretary A only');
SELECT public.test_assert(public.minhas_areas(public.test_id(8200),public.test_id(8220))->'areas'='["financeiro"]'::jsonb,'finance B only');
SELECT public.test_assert(public.minhas_areas(public.test_id(8200),NULL)->'areas'='[]'::jsonb,'null never expands polos');
SELECT public.test_assert(public.minhas_areas(public.test_id(8200),public.test_id(8310))->'areas'='[]'::jsonb,'foreign polo no areas');
SELECT public.test_assert((public.klasse_identity_preview_polo_batch(public.test_id(8200),public.test_id(8210),ARRAY['enrollments.create'])->0->>'candidate_allowed')::boolean,'existing evaluator parity');
RESET ROLE;
-- Add a second role in the same polo and a future/expired role; only current
-- assignments contribute. Distinct teacher/class director share docencia.
INSERT INTO klasse_identity.assignments(membership_id,role_code,scope_kind,created_by,operation_id,school_id,geographic_scope,polo_id) VALUES
 (public.test_id(8202),'teacher','teaching',public.test_id(8101),public.test_id(8421),public.test_id(8200),'polo',public.test_id(8210)),
 (public.test_id(8202),'class_director','class_direction',public.test_id(8101),public.test_id(8422),public.test_id(8200),'polo',public.test_id(8210));
INSERT INTO klasse_identity.assignments(membership_id,role_code,scope_kind,created_by,operation_id,school_id,geographic_scope,polo_id,valid_from,valid_until) VALUES
 (public.test_id(8202),'finance','school',public.test_id(8101),public.test_id(8423),public.test_id(8200),'polo',public.test_id(8210),now()+interval '1 day',now()+interval '2 days'),
 (public.test_id(8202),'secretary','school',public.test_id(8101),public.test_id(8424),public.test_id(8200),'polo',public.test_id(8220),now()-interval '2 days',now()-interval '1 day');
SET ROLE authenticated;
SELECT public.test_assert(public.minhas_areas(public.test_id(8200),public.test_id(8210))->'areas'='["docencia","secretaria"]'::jsonb,'two areas dedup, future excluded');
SELECT public.test_assert(public.minhas_areas(public.test_id(8200),public.test_id(8220))->'areas'='["financeiro"]'::jsonb,'expired excluded');
SELECT public.test_assert(NOT (public.klasse_identity_preview_polo_batch(public.test_id(8200),public.test_id(8210),ARRAY['grades.read'])->0->>'candidate_allowed')::boolean,'area never grants a resource');
RESET ROLE;
-- Revocation with the actual canonical writer and unchanged subject session.
INSERT INTO klasse_identity.delegations(membership_id,role_code,valid_until,school_id,geographic_scope) VALUES
 (public.test_id(8201),'secretary',clock_timestamp()+interval '1 hour',public.test_id(8200),'organization');
SELECT set_config('test.assignment',(SELECT id::text FROM klasse_identity.assignments WHERE operation_id=public.test_id(8402)),false);
SELECT set_config('test.uid',public.test_id(8101)::text,false),set_config('test.sid',public.test_id(8111)::text,false);
SET ROLE authenticated;
SELECT public.klasse_identity_change_scoped(public.test_id(8200),public.test_id(8102),'revoke','secretary',current_setting('test.assignment')::uuid,public.test_id(8425),'revoke secretary A',NULL,'polo',public.test_id(8210));
RESET ROLE;
SELECT set_config('test.uid',public.test_id(8102)::text,false),set_config('test.sid',public.test_id(8112)::text,false);
SET ROLE authenticated;
SELECT public.test_assert(public.minhas_areas(public.test_id(8200),public.test_id(8210))->'areas'='["docencia"]'::jsonb,'revoke visible next call same session');
RESET ROLE;
UPDATE klasse_identity.domain_transition SET mode='legacy' WHERE school_id=public.test_id(8200) AND domain='academic';
SET ROLE authenticated;
SELECT public.test_assert(public.minhas_areas(public.test_id(8200),public.test_id(8210))->'areas'='[]'::jsonb,'legacy domain does not appear');
RESET ROLE;
UPDATE klasse_identity.domain_transition SET mode='shadow' WHERE school_id=public.test_id(8200) AND domain='academic';
UPDATE public.escola_polos SET ativo=false WHERE id=public.test_id(8220);
SET ROLE authenticated;
SELECT public.test_assert(public.minhas_areas(public.test_id(8200),public.test_id(8220))->'areas'='[]'::jsonb,'inactive polo');
RESET ROLE;
DELETE FROM public.escola_user_polos WHERE user_id=public.test_id(8102) AND polo_id=public.test_id(8210);
SET ROLE authenticated;
SELECT public.test_assert(public.minhas_areas(public.test_id(8200),public.test_id(8210))->'areas'='[]'::jsonb,'removed link');
RESET ROLE;
SELECT set_config('test.uid',public.test_id(8103)::text,false),set_config('test.sid',public.test_id(8113)::text,false);
SET ROLE authenticated;
SELECT public.test_assert(public.minhas_areas(public.test_id(8200),public.test_id(8210))->'areas'='["docencia"]'::jsonb,'legacy secretary does not appear');
SELECT set_config('test.rotation','true',false);
SELECT public.test_assert(public.minhas_areas(public.test_id(8200),public.test_id(8210)) IS NULL,'password rotation denied');
SELECT set_config('test.rotation','false',false);
RESET ROLE;
UPDATE klasse_identity.membership_state SET state='suspended' WHERE membership_id=public.test_id(8203);
SET ROLE authenticated;
SELECT public.test_assert(public.minhas_areas(public.test_id(8200),public.test_id(8210)) IS NULL,'suspended membership denied');
RESET ROLE;
UPDATE klasse_identity.membership_state SET state='active' WHERE membership_id=public.test_id(8203);
DELETE FROM auth.sessions WHERE id=public.test_id(8113);
SET ROLE authenticated;
SELECT public.test_assert(public.minhas_areas(public.test_id(8200),public.test_id(8210)) IS NULL,'revoked session denied');
RESET ROLE;
ROLLBACK;
SELECT 'PASS minhas_areas: exact context, live membership, shadow only, dedup, revocation, ACL' AS result;
