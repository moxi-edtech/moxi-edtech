-- Pedagogical profile (diretor_pedagogico) end-to-end scenarios for first joint assignment.
-- This exercises the real SQL writer/candidate under the DP capability and polo scope.

-- A) Full DP flow: first assignment on peer A, official publication, draft target B,
-- preview + explicit confirmation, then official publication of the joint lesson.
BEGIN;
SELECT set_config('fixture.tenant','a7000000-0000-4000-8000-000000000001',true),set_config('fixture.live','true',true),set_config('fixture.role','diretor_pedagogico',true),set_config('fixture.actor','a7000000-0000-4000-8000-000000000020',true),set_config('request.jwt.claim.sub','a7000000-0000-4000-8000-000000000020',true);
UPDATE klasse_presence_private.institutional_staff_rollout SET enabled=true,pedagogical_assignments_enabled=true,pedagogical_assignment_changes_enabled=true,pedagogical_timetables_enabled=true,pedagogical_timetable_sync_enabled=true,pedagogical_timetable_editor_enabled=true WHERE school_id='a7000000-0000-4000-8000-000000000001';
UPDATE public.escola_users SET papel='diretor_pedagogico' WHERE escola_id='a7000000-0000-4000-8000-000000000001' AND user_id='a7000000-0000-4000-8000-000000000020';
INSERT INTO public.escola_turma_polos(escola_id,turma_id,ano_letivo,polo_id)
SELECT escola_id,'a7000000-0000-4000-8000-000000000005'::uuid,ano_letivo,polo_id FROM public.escola_turma_polos
WHERE escola_id='a7000000-0000-4000-8000-000000000001' AND turma_id='a7000000-0000-4000-8000-000000000006' ON CONFLICT DO NOTHING;
INSERT INTO public.escola_user_polos(escola_id,user_id,polo_id)
SELECT 'a7000000-0000-4000-8000-000000000001','a7000000-0000-4000-8000-000000000020',polo_id FROM public.escola_turma_polos
WHERE escola_id='a7000000-0000-4000-8000-000000000001' AND turma_id='a7000000-0000-4000-8000-000000000005' ON CONFLICT DO NOTHING;
INSERT INTO public.profiles(user_id,role) VALUES('a7000000-0000-4000-8000-000000000080','professor');
INSERT INTO public.escola_users(escola_id,user_id,papel) VALUES('a7000000-0000-4000-8000-000000000001','a7000000-0000-4000-8000-000000000080','professor');
INSERT INTO public.teachers(id,escola_id,profile_id,nome_completo,carga_horaria_maxima,turnos_disponiveis) VALUES('a7000000-0000-4000-8000-000000000090','a7000000-0000-4000-8000-000000000001','a7000000-0000-4000-8000-000000000080','DP joint fixture',20,ARRAY['Manhã']);
INSERT INTO public.professores(id,escola_id,profile_id) VALUES('a7000000-0000-4000-8000-000000000100','a7000000-0000-4000-8000-000000000001','a7000000-0000-4000-8000-000000000080');
SET LOCAL ROLE authenticated;
DO $a$
DECLARE s CONSTANT uuid:='a7000000-0000-4000-8000-000000000001'; y CONSTANT uuid:='a7000000-0000-4000-8000-000000000003'; a CONSTANT uuid:='a7000000-0000-4000-8000-000000000005'; b CONSTANT uuid:='a7000000-0000-4000-8000-000000000006'; m CONSTANT uuid:='a7000000-0000-4000-8000-000000000014'; d CONSTANT uuid:='a7000000-0000-4000-8000-000000000013'; p CONSTANT uuid:='a7000000-0000-4000-8000-000000000100'; slot CONSTANT uuid:='a7000000-0000-4000-8000-000000000030'; old uuid; snap jsonb; normal jsonb; plan jsonb; res jsonb;
BEGIN
 -- DP clears any existing assignment and performs the first assignments itself.
 FOR old IN SELECT professor_id FROM public.turma_disciplinas WHERE escola_id=s AND turma_id IN (a,b) AND professor_id IS NOT NULL LOOP
   PERFORM public.remove_teacher_assignment_atomic(s,(SELECT turma_id FROM public.turma_disciplinas WHERE escola_id=s AND professor_id=old AND turma_id IN (a,b) LIMIT 1),d,old);
   SET CONSTRAINTS ALL IMMEDIATE; SET CONSTRAINTS ALL DEFERRED;
 END LOOP;
 SELECT professor_id INTO old FROM public.turma_disciplinas WHERE escola_id=s AND turma_id=b AND curso_matriz_id=m;
 IF old IS NOT NULL THEN PERFORM public.remove_teacher_assignment_atomic(s,b,d,old); SET CONSTRAINTS ALL IMMEDIATE; SET CONSTRAINTS ALL DEFERRED; END IF;
 SELECT professor_id INTO old FROM public.turma_disciplinas WHERE escola_id=s AND turma_id=a AND curso_matriz_id=m;
 IF old IS NOT NULL THEN PERFORM public.remove_teacher_assignment_atomic(s,a,d,old); SET CONSTRAINTS ALL IMMEDIATE; SET CONSTRAINTS ALL DEFERRED; END IF;
 PERFORM public.assign_professor_turma_disciplina_atomic(s,a,m,p);
 SET CONSTRAINTS ALL IMMEDIATE; SET CONSTRAINTS ALL DEFERRED;
 normal:=jsonb_build_array(jsonb_build_object('slot_id',slot,'disciplina_id',d,'professor_id',p,'sala_id',NULL,'aula_conjunta_turma_id',NULL));
 snap:=public.pedagogical_timetable_editor_v1(s,a,y);
 res:=public.upsert_quadro_horarios_versao_atomic(s,a,y,snap->>'revision',normal,true);
 IF res->>'official_id' IS NULL THEN RAISE EXCEPTION 'DP_PEER_PUBLISH_FAILED'; END IF;
 snap:=public.pedagogical_timetable_editor_v1(s,b,y);
 IF snap->>'official_id' IS NOT NULL OR snap->>'draft_id' IS NOT NULL THEN
   -- A new DP transaction should start without versions; if fixture carried one, publish a fresh draft through CAS.
   res:=public.upsert_quadro_horarios_versao_atomic(s,b,y,snap->>'revision',jsonb_build_array(jsonb_build_object('slot_id',slot,'disciplina_id',d,'professor_id',NULL,'sala_id',NULL,'aula_conjunta_turma_id',NULL)),false);
 ELSE
   res:=public.upsert_quadro_horarios_versao_atomic(s,b,y,snap->>'revision',jsonb_build_array(jsonb_build_object('slot_id',slot,'disciplina_id',d,'professor_id',NULL,'sala_id',NULL,'aula_conjunta_turma_id',NULL)),false);
 END IF;
 IF res->>'draft_id' IS NULL THEN RAISE EXCEPTION 'DP_TARGET_DRAFT_FAILED %',res; END IF;
 plan:=public.pedagogical_joint_first_assignment_v1(s,b,m,p);
 IF jsonb_array_length(plan) IS DISTINCT FROM 1 OR plan->0->>'peer_turma_id' IS DISTINCT FROM a::text THEN RAISE EXCEPTION 'DP_PLAN_MISSING %',plan; END IF;
 res:=public.pedagogical_joint_first_assignment_v1(s,b,m,p,plan);
 IF res->>'mode' IS DISTINCT FROM 'created' THEN RAISE EXCEPTION 'DP_CONFIRM_FAILED %',res; END IF;
 snap:=public.pedagogical_timetable_editor_v1(s,b,y);
 IF snap->'items'->0->>'professor_id' IS DISTINCT FROM p::text OR snap->'items'->0->>'aula_conjunta_turma_id' IS DISTINCT FROM a::text THEN RAISE EXCEPTION 'DP_DRAFT_READBACK_FAILED %',snap; END IF;
 -- Publish the DP target too: the joint link survives publication and the guard accepts both published rows.
 res:=public.upsert_quadro_horarios_versao_atomic(s,b,y,snap->>'revision',snap->'items',true);
 IF res->>'official_id' IS NULL OR NOT EXISTS(
   SELECT 1 FROM public.quadro_horarios q JOIN public.horario_versoes v ON v.id=q.versao_id AND v.escola_id=q.escola_id AND v.turma_id=q.turma_id
   WHERE q.escola_id=s AND q.turma_id=b AND v.status='publicada' AND q.slot_id=slot AND q.professor_id=p AND q.disciplina_id=d AND q.aula_conjunta_turma_id=a
 ) THEN RAISE EXCEPTION 'DP_OFFICIAL_JOINT_FAILED %',res; END IF;
END $a$;
RESET ROLE;
ROLLBACK;

-- B) Incompatible conflict (overlap without exact peer): no joint option, no mutation.
BEGIN;
SELECT set_config('fixture.tenant','a7000000-0000-4000-8000-000000000001',true),set_config('fixture.live','true',true),set_config('fixture.role','diretor_pedagogico',true),set_config('fixture.actor','a7000000-0000-4000-8000-000000000020',true),set_config('request.jwt.claim.sub','a7000000-0000-4000-8000-000000000020',true);
UPDATE klasse_presence_private.institutional_staff_rollout SET enabled=true,pedagogical_assignments_enabled=true,pedagogical_assignment_changes_enabled=true,pedagogical_timetables_enabled=true,pedagogical_timetable_sync_enabled=true,pedagogical_timetable_editor_enabled=true WHERE school_id='a7000000-0000-4000-8000-000000000001';
UPDATE public.escola_users SET papel='diretor_pedagogico' WHERE escola_id='a7000000-0000-4000-8000-000000000001' AND user_id='a7000000-0000-4000-8000-000000000020';
INSERT INTO public.escola_turma_polos(escola_id,turma_id,ano_letivo,polo_id)
SELECT escola_id,'a7000000-0000-4000-8000-000000000005'::uuid,ano_letivo,polo_id FROM public.escola_turma_polos
WHERE escola_id='a7000000-0000-4000-8000-000000000001' AND turma_id='a7000000-0000-4000-8000-000000000006' ON CONFLICT DO NOTHING;
INSERT INTO public.escola_user_polos(escola_id,user_id,polo_id)
SELECT 'a7000000-0000-4000-8000-000000000001','a7000000-0000-4000-8000-000000000020',polo_id FROM public.escola_turma_polos
WHERE escola_id='a7000000-0000-4000-8000-000000000001' AND turma_id='a7000000-0000-4000-8000-000000000005' ON CONFLICT DO NOTHING;
INSERT INTO public.profiles(user_id,role) VALUES('a7000000-0000-4000-8000-000000000080','professor');
INSERT INTO public.escola_users(escola_id,user_id,papel) VALUES('a7000000-0000-4000-8000-000000000001','a7000000-0000-4000-8000-000000000080','professor');
INSERT INTO public.teachers(id,escola_id,profile_id,nome_completo,carga_horaria_maxima,turnos_disponiveis) VALUES('a7000000-0000-4000-8000-000000000090','a7000000-0000-4000-8000-000000000001','a7000000-0000-4000-8000-000000000080','DP joint fixture',20,ARRAY['Manhã']);
INSERT INTO public.professores(id,escola_id,profile_id) VALUES('a7000000-0000-4000-8000-000000000100','a7000000-0000-4000-8000-000000000001','a7000000-0000-4000-8000-000000000080');
INSERT INTO public.horario_slots(id,escola_id,turno_id,dia_semana,inicio,fim,is_intervalo,ordem) VALUES('a7000000-0000-4000-8000-000000000044','a7000000-0000-4000-8000-000000000001','matinal',1,'08:15','09:00',false,7);
SELECT set_config('fixture.conflict_subject_name',nome,true) FROM public.disciplinas_catalogo WHERE id='a7000000-0000-4000-8000-000000000013';
SET LOCAL ROLE authenticated;
DO $b$
DECLARE s CONSTANT uuid:='a7000000-0000-4000-8000-000000000001'; y CONSTANT uuid:='a7000000-0000-4000-8000-000000000003'; a CONSTANT uuid:='a7000000-0000-4000-8000-000000000005'; b CONSTANT uuid:='a7000000-0000-4000-8000-000000000006'; m CONSTANT uuid:='a7000000-0000-4000-8000-000000000014'; d CONSTANT uuid:='a7000000-0000-4000-8000-000000000013'; p CONSTANT uuid:='a7000000-0000-4000-8000-000000000100'; old uuid; snap jsonb; res jsonb; plan jsonb; proposals jsonb;
BEGIN
 FOR old IN SELECT professor_id FROM public.turma_disciplinas WHERE escola_id=s AND turma_id IN (a,b) AND professor_id IS NOT NULL LOOP
   PERFORM public.remove_teacher_assignment_atomic(s,(SELECT turma_id FROM public.turma_disciplinas WHERE escola_id=s AND professor_id=old AND turma_id IN (a,b) LIMIT 1),d,old);
   SET CONSTRAINTS ALL IMMEDIATE; SET CONSTRAINTS ALL DEFERRED;
 END LOOP;
 PERFORM public.assign_professor_turma_disciplina_atomic(s,a,m,p);
 SET CONSTRAINTS ALL IMMEDIATE; SET CONSTRAINTS ALL DEFERRED;
 snap:=public.pedagogical_timetable_editor_v1(s,a,y);
 res:=public.upsert_quadro_horarios_versao_atomic(s,a,y,snap->>'revision',jsonb_build_array(jsonb_build_object('slot_id','a7000000-0000-4000-8000-000000000044','disciplina_id',d,'professor_id',p,'sala_id',NULL,'aula_conjunta_turma_id',NULL)),true);
 IF res->>'official_id' IS NULL THEN RAISE EXCEPTION 'INCOMPATIBLE_PEER_PUBLISH_FAILED'; END IF;
 snap:=public.pedagogical_timetable_editor_v1(s,b,y);
 res:=public.upsert_quadro_horarios_versao_atomic(s,b,y,snap->>'revision',jsonb_build_array(jsonb_build_object('slot_id','a7000000-0000-4000-8000-000000000030','disciplina_id',d,'professor_id',NULL,'sala_id',NULL,'aula_conjunta_turma_id',NULL)),true);
 IF res->>'official_id' IS NULL THEN RAISE EXCEPTION 'DP_BOARD_OFFICIAL_MISSING'; END IF;
 snap:=public.pedagogical_timetable_editor_v1(s,b,y);
 res:=public.upsert_quadro_horarios_versao_atomic(s,b,y,snap->>'revision',jsonb_build_array(jsonb_build_object('slot_id','a7000000-0000-4000-8000-000000000030','disciplina_id',d,'professor_id',NULL,'sala_id',NULL,'aula_conjunta_turma_id',NULL)),false);
 IF res->>'draft_id' IS NULL OR res->>'official_id' IS NULL THEN RAISE EXCEPTION 'DP_BOARD_BOTH_VERSIONS_MISSING'; END IF;
 proposals:=public.school_teacher_proposals_v1(s,y,b);
 IF NOT EXISTS (SELECT 1 FROM jsonb_array_elements(proposals->'items') item
   CROSS JOIN LATERAL jsonb_array_elements(item->'candidates') c
   WHERE item->>'matrixId'=m::text AND c->>'professorId'=p::text) THEN
   RAISE EXCEPTION 'DP_BOARD_FIRST_ASSIGNMENT_HIDDEN %',proposals;
 END IF;
 -- The workflow runs this fixture before and after installing the new reader.
 IF strpos(pg_get_functiondef('public.school_teacher_proposals_v1(uuid,uuid,uuid)'::regprocedure),'timetable_conflict_detail')>0 AND NOT EXISTS (
   SELECT 1 FROM jsonb_array_elements(proposals->'items') item
   CROSS JOIN LATERAL jsonb_array_elements(item->'candidates') c
   WHERE item->>'matrixId'=m::text AND c->>'professorId'=p::text AND (c->>'timetableConflict')::boolean
     AND c->'timetableConflictDetail'->>'turma'=(SELECT nome FROM public.turmas WHERE id=a AND escola_id=s)
     AND (c->'timetableConflictDetail'->>'inicio')::time=(SELECT inicio FROM public.horario_slots WHERE id='a7000000-0000-4000-8000-000000000044' AND escola_id=s)
 ) THEN RAISE EXCEPTION 'DP_CONFLICT_DETAIL_MISSING %',proposals; END IF;
 IF strpos(pg_get_functiondef('public.school_teacher_proposals_v1(uuid,uuid,uuid)'::regprocedure),'visible_subject_id')>0 AND NOT EXISTS (
   SELECT 1 FROM jsonb_array_elements(proposals->'items') item
   CROSS JOIN LATERAL jsonb_array_elements(item->'candidates') c
   WHERE item->>'matrixId'=m::text AND c->>'professorId'=p::text
     AND c->'timetableConflictDetail'->>'disciplina'=current_setting('fixture.conflict_subject_name')
 ) THEN RAISE EXCEPTION 'DP_CONFLICT_SUBJECT_MISSING'; END IF;
 plan:=public.pedagogical_joint_first_assignment_v1(s,b,m,p);
 IF plan IS NOT NULL THEN RAISE EXCEPTION 'INCOMPATIBLE_JOINT_OFFERED %',plan; END IF;
 BEGIN
   PERFORM public.pedagogical_joint_first_assignment_v1(s,b,m,p,jsonb_build_array(jsonb_build_object('peer_turma_id',a,'slot_id','a7000000-0000-4000-8000-000000000030')));
   RAISE EXCEPTION 'INCOMPATIBLE_CONFIRM_ACCEPTED';
 EXCEPTION WHEN SQLSTATE 'PT409' THEN NULL; END;
 IF EXISTS(SELECT 1 FROM public.turma_disciplinas WHERE escola_id=s AND turma_id=b AND professor_id IS NOT NULL) THEN RAISE EXCEPTION 'INCOMPATIBLE_ASSIGNED'; END IF;
END $b$;
RESET ROLE;
ROLLBACK;

-- C) Concurrent change between preview and confirmation: stale plan rejected, no assignment/draft mutation.
BEGIN;
SELECT set_config('fixture.tenant','a7000000-0000-4000-8000-000000000001',true),set_config('fixture.live','true',true),set_config('fixture.role','diretor_pedagogico',true),set_config('fixture.actor','a7000000-0000-4000-8000-000000000020',true),set_config('request.jwt.claim.sub','a7000000-0000-4000-8000-000000000020',true);
UPDATE klasse_presence_private.institutional_staff_rollout SET enabled=true,pedagogical_assignments_enabled=true,pedagogical_assignment_changes_enabled=true,pedagogical_timetables_enabled=true,pedagogical_timetable_sync_enabled=true,pedagogical_timetable_editor_enabled=true WHERE school_id='a7000000-0000-4000-8000-000000000001';
UPDATE public.escola_users SET papel='diretor_pedagogico' WHERE escola_id='a7000000-0000-4000-8000-000000000001' AND user_id='a7000000-0000-4000-8000-000000000020';
INSERT INTO public.escola_turma_polos(escola_id,turma_id,ano_letivo,polo_id)
SELECT escola_id,'a7000000-0000-4000-8000-000000000005'::uuid,ano_letivo,polo_id FROM public.escola_turma_polos
WHERE escola_id='a7000000-0000-4000-8000-000000000001' AND turma_id='a7000000-0000-4000-8000-000000000006' ON CONFLICT DO NOTHING;
INSERT INTO public.escola_user_polos(escola_id,user_id,polo_id)
SELECT 'a7000000-0000-4000-8000-000000000001','a7000000-0000-4000-8000-000000000020',polo_id FROM public.escola_turma_polos
WHERE escola_id='a7000000-0000-4000-8000-000000000001' AND turma_id='a7000000-0000-4000-8000-000000000005' ON CONFLICT DO NOTHING;
INSERT INTO public.profiles(user_id,role) VALUES('a7000000-0000-4000-8000-000000000080','professor');
INSERT INTO public.escola_users(escola_id,user_id,papel) VALUES('a7000000-0000-4000-8000-000000000001','a7000000-0000-4000-8000-000000000080','professor');
INSERT INTO public.teachers(id,escola_id,profile_id,nome_completo,carga_horaria_maxima,turnos_disponiveis) VALUES('a7000000-0000-4000-8000-000000000090','a7000000-0000-4000-8000-000000000001','a7000000-0000-4000-8000-000000000080','DP joint fixture',20,ARRAY['Manhã']);
INSERT INTO public.professores(id,escola_id,profile_id) VALUES('a7000000-0000-4000-8000-000000000100','a7000000-0000-4000-8000-000000000001','a7000000-0000-4000-8000-000000000080');
SET LOCAL ROLE authenticated;
DO $c$
DECLARE s CONSTANT uuid:='a7000000-0000-4000-8000-000000000001'; y CONSTANT uuid:='a7000000-0000-4000-8000-000000000003'; a CONSTANT uuid:='a7000000-0000-4000-8000-000000000005'; b CONSTANT uuid:='a7000000-0000-4000-8000-000000000006'; m CONSTANT uuid:='a7000000-0000-4000-8000-000000000014'; d CONSTANT uuid:='a7000000-0000-4000-8000-000000000013'; p CONSTANT uuid:='a7000000-0000-4000-8000-000000000100'; old uuid; snap jsonb; res jsonb; plan jsonb;
BEGIN
 FOR old IN SELECT professor_id FROM public.turma_disciplinas WHERE escola_id=s AND turma_id IN (a,b) AND professor_id IS NOT NULL LOOP
   PERFORM public.remove_teacher_assignment_atomic(s,(SELECT turma_id FROM public.turma_disciplinas WHERE escola_id=s AND professor_id=old AND turma_id IN (a,b) LIMIT 1),d,old);
   SET CONSTRAINTS ALL IMMEDIATE; SET CONSTRAINTS ALL DEFERRED;
 END LOOP;
 PERFORM public.assign_professor_turma_disciplina_atomic(s,a,m,p);
 SET CONSTRAINTS ALL IMMEDIATE; SET CONSTRAINTS ALL DEFERRED;
 snap:=public.pedagogical_timetable_editor_v1(s,a,y);
 res:=public.upsert_quadro_horarios_versao_atomic(s,a,y,snap->>'revision',jsonb_build_array(jsonb_build_object('slot_id','a7000000-0000-4000-8000-000000000030','disciplina_id',d,'professor_id',p,'sala_id',NULL,'aula_conjunta_turma_id',NULL)),true);
 IF res->>'official_id' IS NULL THEN RAISE EXCEPTION 'STALE_PEER_PUBLISH_FAILED'; END IF;
 snap:=public.pedagogical_timetable_editor_v1(s,b,y);
 res:=public.upsert_quadro_horarios_versao_atomic(s,b,y,snap->>'revision',jsonb_build_array(jsonb_build_object('slot_id','a7000000-0000-4000-8000-000000000030','disciplina_id',d,'professor_id',NULL,'sala_id',NULL,'aula_conjunta_turma_id',NULL)),false);
 IF res->>'draft_id' IS NULL THEN RAISE EXCEPTION 'STALE_TARGET_DRAFT_FAILED'; END IF;
 plan:=public.pedagogical_joint_first_assignment_v1(s,b,m,p);
 IF jsonb_array_length(plan) IS DISTINCT FROM 1 THEN RAISE EXCEPTION 'STALE_PLAN_MISSING %',plan; END IF;
 -- Another writer moves the target draft slot before confirmation.
 snap:=public.pedagogical_timetable_editor_v1(s,b,y);
 res:=public.upsert_quadro_horarios_versao_atomic(s,b,y,snap->>'revision',jsonb_build_array(jsonb_build_object('slot_id','a7000000-0000-4000-8000-000000000031','disciplina_id',d,'professor_id',NULL,'sala_id',NULL,'aula_conjunta_turma_id',NULL)),false);
 IF res->>'draft_id' IS NULL THEN RAISE EXCEPTION 'STALE_CONCURRENT_DRAFT_FAILED %',res; END IF;
 BEGIN
   PERFORM public.pedagogical_joint_first_assignment_v1(s,b,m,p,plan);
   RAISE EXCEPTION 'STALE_CONFIRMATION_REPLAYED';
 EXCEPTION WHEN SQLSTATE 'PT409' THEN NULL; END;
 IF EXISTS(SELECT 1 FROM public.turma_disciplinas WHERE escola_id=s AND turma_id=b AND professor_id IS NOT NULL) THEN RAISE EXCEPTION 'STALE_ASSIGNED'; END IF;
 snap:=public.pedagogical_timetable_editor_v1(s,b,y);
 IF snap->'items'->0->>'professor_id' IS NOT NULL OR snap->'items'->0->>'aula_conjunta_turma_id' IS NOT NULL THEN RAISE EXCEPTION 'STALE_DRAFT_MUTATED %',snap; END IF;
END $c$;
RESET ROLE;
ROLLBACK;

-- D) Isolation: DP without polo scope cannot preview or confirm.
BEGIN;
SELECT set_config('fixture.tenant','a7000000-0000-4000-8000-000000000001',true),set_config('fixture.live','true',true),set_config('fixture.role','diretor_pedagogico',true),set_config('fixture.actor','a7000000-0000-4000-8000-000000000034',true),set_config('request.jwt.claim.sub','a7000000-0000-4000-8000-000000000034',true);
INSERT INTO public.profiles(user_id,role) VALUES('a7000000-0000-4000-8000-000000000034','diretor_pedagogico');
INSERT INTO public.escola_users(escola_id,user_id,papel) VALUES('a7000000-0000-4000-8000-000000000001','a7000000-0000-4000-8000-000000000034','diretor_pedagogico');
UPDATE klasse_presence_private.institutional_staff_rollout SET enabled=true,pedagogical_assignments_enabled=true,pedagogical_assignment_changes_enabled=true,pedagogical_timetables_enabled=true,pedagogical_timetable_sync_enabled=true,pedagogical_timetable_editor_enabled=true WHERE school_id='a7000000-0000-4000-8000-000000000001';
INSERT INTO public.profiles(user_id,role) VALUES('a7000000-0000-4000-8000-000000000080','professor');
INSERT INTO public.escola_users(escola_id,user_id,papel) VALUES('a7000000-0000-4000-8000-000000000001','a7000000-0000-4000-8000-000000000080','professor');
SET LOCAL ROLE authenticated;
DO $d$
DECLARE s CONSTANT uuid:='a7000000-0000-4000-8000-000000000001'; b CONSTANT uuid:='a7000000-0000-4000-8000-000000000006'; m CONSTANT uuid:='a7000000-0000-4000-8000-000000000014'; p CONSTANT uuid:='a7000000-0000-4000-8000-000000000100'; plan jsonb;
BEGIN
 plan:=public.pedagogical_joint_first_assignment_v1(s,b,m,p);
 IF plan IS NOT NULL THEN RAISE EXCEPTION 'UNSCOPED_DP_PLAN_LEAK %',plan; END IF;
 BEGIN
   PERFORM public.pedagogical_joint_first_assignment_v1(s,b,m,p,jsonb_build_array(jsonb_build_object('peer_turma_id','a7000000-0000-4000-8000-000000000005')));
   RAISE EXCEPTION 'UNSCOPED_DP_CONFIRM_ACCEPTED';
 EXCEPTION WHEN SQLSTATE 'PT409' THEN NULL; END;
 IF EXISTS(SELECT 1 FROM public.turma_disciplinas WHERE escola_id=s AND turma_id=b AND professor_id=p) THEN RAISE EXCEPTION 'UNSCOPED_DP_ASSIGNED'; END IF;
END $d$;
RESET ROLE;
ROLLBACK;
SELECT 'PASS joint first assignment under Pedagogico: full DP flow draft+official, incompatible conflict, stale concurrent plan and polo isolation';
