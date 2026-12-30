-- Real writer with synthetic fixture, no production records.
BEGIN;
SELECT set_config('fixture.actor','a7000000-0000-4000-8000-000000000022',true),set_config('fixture.tenant','a7000000-0000-4000-8000-000000000001',true),set_config('fixture.live','true',true),set_config('fixture.role','admin_escola',true),set_config('request.jwt.claim.sub','a7000000-0000-4000-8000-000000000022',true);
UPDATE klasse_presence_private.institutional_staff_rollout SET enabled=true,pedagogical_assignments_enabled=true,pedagogical_assignment_changes_enabled=true,pedagogical_timetables_enabled=true,pedagogical_timetable_sync_enabled=true,pedagogical_timetable_editor_enabled=true WHERE school_id='a7000000-0000-4000-8000-000000000001';
-- Earlier shared-concurrency scenarios re-role this synthetic actor to admin_financeiro; restore the declared admin_escola baseline for this rolled-back scenario.
UPDATE public.escola_users SET papel='admin_escola' WHERE escola_id='a7000000-0000-4000-8000-000000000001' AND user_id='a7000000-0000-4000-8000-000000000022';
-- Give the fixture actor explicit scope over both classes; this rolls back below.
INSERT INTO public.escola_user_polos SELECT escola_id,'a7000000-0000-4000-8000-000000000022'::uuid,polo_id FROM public.escola_turma_polos WHERE escola_id='a7000000-0000-4000-8000-000000000001' AND turma_id IN ('a7000000-0000-4000-8000-000000000005','a7000000-0000-4000-8000-000000000006') ON CONFLICT DO NOTHING;
-- Both fixture classes must be eligible for the production editor (active, open and same session).
UPDATE public.turmas SET ano_letivo_id='a7000000-0000-4000-8000-000000000003',session_id='a7000000-0000-4000-8000-000000000003',ano_letivo=(SELECT ano FROM public.anos_letivos WHERE id='a7000000-0000-4000-8000-000000000003'),status_validacao='ativo',status_fecho='ABERTO'
WHERE escola_id='a7000000-0000-4000-8000-000000000001' AND id IN ('a7000000-0000-4000-8000-000000000005','a7000000-0000-4000-8000-000000000006');
INSERT INTO public.profiles(user_id,role) VALUES('a7000000-0000-4000-8000-000000000080','professor');
INSERT INTO public.escola_users(escola_id,user_id,papel) VALUES('a7000000-0000-4000-8000-000000000001','a7000000-0000-4000-8000-000000000080','professor');
INSERT INTO public.teachers(id,escola_id,profile_id,nome_completo,carga_horaria_maxima,turnos_disponiveis) VALUES('a7000000-0000-4000-8000-000000000090','a7000000-0000-4000-8000-000000000001','a7000000-0000-4000-8000-000000000080','Joint fixture',20,ARRAY['Manhã']);
INSERT INTO public.professores(id,escola_id,profile_id) VALUES('a7000000-0000-4000-8000-000000000100','a7000000-0000-4000-8000-000000000001','a7000000-0000-4000-8000-000000000080');

-- The shared fixture intentionally leaves the peer (Turma 5) unscoped.
-- For this positive case only, bind it to the same polo as the target.
-- The separate joint-lesson fixture still verifies no peer leaks across scope.
INSERT INTO public.escola_turma_polos(escola_id,turma_id,ano_letivo,polo_id)
SELECT escola_id,'a7000000-0000-4000-8000-000000000005'::uuid,ano_letivo,polo_id
FROM public.escola_turma_polos
WHERE escola_id='a7000000-0000-4000-8000-000000000001' AND turma_id='a7000000-0000-4000-8000-000000000006';

SET LOCAL ROLE authenticated;
DO $test$
DECLARE s CONSTANT uuid:='a7000000-0000-4000-8000-000000000001'; y CONSTANT uuid:='a7000000-0000-4000-8000-000000000003'; a CONSTANT uuid:='a7000000-0000-4000-8000-000000000005'; b CONSTANT uuid:='a7000000-0000-4000-8000-000000000006'; m CONSTANT uuid:='a7000000-0000-4000-8000-000000000014'; d CONSTANT uuid:='a7000000-0000-4000-8000-000000000013'; p CONSTANT uuid:='a7000000-0000-4000-8000-000000000100'; old uuid; snap jsonb; normal jsonb; res jsonb; plan jsonb;
BEGIN
 SELECT professor_id INTO old FROM public.turma_disciplinas WHERE escola_id=s AND turma_id=b AND curso_matriz_id=m;
 IF old IS NOT NULL THEN PERFORM public.remove_teacher_assignment_atomic(s,b,d,old); SET CONSTRAINTS ALL IMMEDIATE; SET CONSTRAINTS ALL DEFERRED; END IF;
 PERFORM public.assign_professor_turma_disciplina_atomic(s,a,m,p);
 SET CONSTRAINTS ALL IMMEDIATE; SET CONSTRAINTS ALL DEFERRED;
 normal:=jsonb_build_array(jsonb_build_object('slot_id','a7000000-0000-4000-8000-000000000030','disciplina_id',d,'professor_id',p,'sala_id',NULL,'aula_conjunta_turma_id',NULL));
 snap:=public.pedagogical_timetable_editor_v1(s,a,y);
 res:=public.upsert_quadro_horarios_versao_atomic(s,a,y,snap->>'revision',normal,true);
 IF res->>'official_id' IS NULL THEN RAISE EXCEPTION 'FIRST_PUBLISH_FAILED'; END IF;
 snap:=public.pedagogical_timetable_editor_v1(s,b,y);
 res:=public.upsert_quadro_horarios_versao_atomic(s,b,y,snap->>'revision',jsonb_set(normal,'{0,professor_id}','null'),false);
 IF res->>'draft_id' IS NULL THEN RAISE EXCEPTION 'DRAFT_MISSING'; END IF;

 PERFORM set_config('fixture.actor','a7000000-0000-4000-8000-000000000020',true);
 PERFORM set_config('fixture.role','diretor_pedagogico',true);
 PERFORM set_config('request.jwt.claim.sub','a7000000-0000-4000-8000-000000000020',true);
 BEGIN
  PERFORM public.pedagogical_joint_first_assignment_v1('b0000000-0000-4000-8000-000000000001',b,m,p);
  RAISE EXCEPTION 'OTHER_TENANT_ACCEPTED';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;

 plan:=public.pedagogical_joint_first_assignment_v1(s,b,m,p);
 IF jsonb_array_length(plan) IS DISTINCT FROM 1 OR plan->0->>'peer_turma_id' IS DISTINCT FROM a::text THEN RAISE EXCEPTION 'JOINT_PREVIEW_MISSING %',plan; END IF;
 BEGIN
  PERFORM public.pedagogical_joint_first_assignment_v1(s,b,m,p,jsonb_set(plan,'{0,peer_turma_id}',to_jsonb(b)));
  RAISE EXCEPTION 'STALE_OR_TAMPERED_CONFIRMATION_ACCEPTED';
 EXCEPTION WHEN SQLSTATE 'PT409' THEN NULL; END;
 snap:=public.pedagogical_timetable_editor_v1(s,b,y);
 IF snap->'items'->0->>'professor_id' IS NOT NULL THEN RAISE EXCEPTION 'PREVIEW_OR_FAILED_CONFIRM_MUTATED_DRAFT'; END IF;
 res:=public.pedagogical_joint_first_assignment_v1(s,b,m,p,plan);
 IF res->>'mode' IS DISTINCT FROM 'created' THEN RAISE EXCEPTION 'JOINT_ASSIGNMENT_NOT_CREATED %',res; END IF;
 snap:=public.pedagogical_timetable_editor_v1(s,b,y);
 IF snap->'items'->0->>'professor_id' IS DISTINCT FROM p::text OR snap->'items'->0->>'aula_conjunta_turma_id' IS DISTINCT FROM a::text
   OR snap->>'official_id' IS NOT NULL THEN RAISE EXCEPTION 'JOINT_DRAFT_READBACK_FAILED %',snap; END IF;
 BEGIN
  PERFORM public.pedagogical_joint_first_assignment_v1(s,b,m,p,plan);
  RAISE EXCEPTION 'STALE_CONFIRMATION_REPLAYED';
 EXCEPTION WHEN SQLSTATE 'PT409' THEN NULL; END;
END $test$;
RESET ROLE;
ROLLBACK;
SELECT 'PASS first assignment with joint lesson: scope, explicit confirmation, canonical writer and draft readback';
