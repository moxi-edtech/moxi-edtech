-- P0: a superseded official overlap is not a conflict in the next version.
BEGIN;
INSERT INTO auth.users(id) VALUES('a7000000-0000-4000-8000-000000000020') ON CONFLICT DO NOTHING;
INSERT INTO auth.sessions(id,user_id,not_after)
 VALUES('a7000000-0000-4000-8000-000000000098','a7000000-0000-4000-8000-000000000020',now()+interval '1 hour');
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
-- Separate discipline and room conflict, persisted only in the working timetable.
INSERT INTO public.disciplinas_catalogo
SELECT (jsonb_populate_record(NULL::public.disciplinas_catalogo,to_jsonb(d)||jsonb_build_object(
 'id','a7000000-0000-4000-8000-000000000094','nome','Filosofia fixture','nome_norm','filosofia_fixture','sigla','FILO_FIX'))).*
FROM public.disciplinas_catalogo d WHERE d.id='a7000000-0000-4000-8000-000000000013';
INSERT INTO public.curso_matriz
SELECT (jsonb_populate_record(NULL::public.curso_matriz,to_jsonb(m)||jsonb_build_object(
 'id','a7000000-0000-4000-8000-000000000095','disciplina_id','a7000000-0000-4000-8000-000000000094','ordem',50))).*
FROM public.curso_matriz m WHERE m.id='a7000000-0000-4000-8000-000000000014';
INSERT INTO public.horario_slots(id,escola_id,turno_id,dia_semana,inicio,fim,is_intervalo,ordem)
VALUES('a7000000-0000-4000-8000-000000000093','a7000000-0000-4000-8000-000000000001','matinal',2,'09:00','09:45',false,1);
-- Use new class rows, rather than changing assignments in unrelated fixture classes.
INSERT INTO public.turmas
SELECT (jsonb_populate_record(NULL::public.turmas,to_jsonb(t)||jsonb_build_object(
  'id',x.id,'nome',x.nome,'turma_codigo',x.nome,'status_validacao','ativo','status_fecho','ABERTO'))).*
FROM public.turmas t CROSS JOIN (VALUES ('a7000000-0000-4000-8000-000000000096'::uuid,'P0-A'),('a7000000-0000-4000-8000-000000000097'::uuid,'P0-B')) x(id,nome)
WHERE t.escola_id='a7000000-0000-4000-8000-000000000001' AND t.id='a7000000-0000-4000-8000-000000000005';
INSERT INTO public.escola_turma_polos(escola_id,turma_id,ano_letivo,polo_id)
SELECT p.escola_id,x.id,p.ano_letivo,p.polo_id FROM public.escola_turma_polos p
CROSS JOIN (VALUES ('a7000000-0000-4000-8000-000000000096'::uuid),('a7000000-0000-4000-8000-000000000097'::uuid)) x(id)
WHERE p.turma_id='a7000000-0000-4000-8000-000000000005' AND p.escola_id='a7000000-0000-4000-8000-000000000001' ON CONFLICT DO NOTHING;
INSERT INTO public.turma_disciplinas(escola_id,turma_id,curso_matriz_id)
SELECT escola_id,id,'a7000000-0000-4000-8000-000000000014'::uuid FROM public.turmas
WHERE id IN ('a7000000-0000-4000-8000-000000000096','a7000000-0000-4000-8000-000000000097') ON CONFLICT DO NOTHING;
SELECT set_config('request.jwt.claim.role','authenticated',true),
 set_config('request.jwt.claims','{"role":"authenticated","sub":"a7000000-0000-4000-8000-000000000020","session_id":"a7000000-0000-4000-8000-000000000098"}',true);
SELECT set_config('fixture.tenant','a7000000-0000-4000-8000-000000000001',true),set_config('fixture.live','true',true),set_config('fixture.role','diretor_pedagogico',true),set_config('fixture.actor','a7000000-0000-4000-8000-000000000020',true),set_config('request.jwt.claim.sub','a7000000-0000-4000-8000-000000000020',true);
SET LOCAL ROLE authenticated;
DO $a$
DECLARE s CONSTANT uuid:='a7000000-0000-4000-8000-000000000001'; y CONSTANT uuid:='a7000000-0000-4000-8000-000000000003'; a CONSTANT uuid:='a7000000-0000-4000-8000-000000000096'; b CONSTANT uuid:='a7000000-0000-4000-8000-000000000097'; m CONSTANT uuid:='a7000000-0000-4000-8000-000000000014'; d CONSTANT uuid:='a7000000-0000-4000-8000-000000000013'; p CONSTANT uuid:='a7000000-0000-4000-8000-000000000100'; slot CONSTANT uuid:='a7000000-0000-4000-8000-000000000030'; official uuid; working uuid; anchor uuid; old_slot CONSTANT uuid:='a7000000-0000-4000-8000-000000000031'; room CONSTANT uuid:='a7000000-0000-4000-8000-000000000032'; payload jsonb; unrelated jsonb; snap jsonb; normal jsonb; plan jsonb; res jsonb;
BEGIN
 PERFORM public.assign_professor_turma_disciplina_atomic(s,a,m,p);
 SET CONSTRAINTS ALL IMMEDIATE; SET CONSTRAINTS ALL DEFERRED;
 normal:=jsonb_build_array(jsonb_build_object('slot_id',slot,'disciplina_id',d,'professor_id',p,'sala_id',NULL,'aula_conjunta_turma_id',NULL));
 unrelated:=jsonb_build_array(jsonb_build_object(
   'slot_id','a7000000-0000-4000-8000-000000000093','disciplina_id','a7000000-0000-4000-8000-000000000094',
   'professor_id',NULL,'sala_id',room,'aula_conjunta_turma_id',NULL));
 snap:=public.pedagogical_timetable_editor_v1(s,a,y);
 res:=public.upsert_quadro_horarios_versao_atomic(s,a,y,snap->>'revision',normal||jsonb_set(normal,'{0,slot_id}',to_jsonb(old_slot))||unrelated,true);
 IF res->>'official_id' IS NULL THEN RAISE EXCEPTION 'DP_PEER_PUBLISH_FAILED'; END IF;

 anchor:=(res->>'official_id')::uuid;
 snap:=public.pedagogical_timetable_editor_v1(s,b,y);
 payload:=jsonb_build_array(jsonb_build_object('slot_id',old_slot,'disciplina_id',d,'professor_id',NULL,'sala_id',room,'aula_conjunta_turma_id',NULL));
 res:=public.upsert_quadro_horarios_versao_atomic(s,b,y,snap->>'revision',payload,true);
 official:=(res->>'official_id')::uuid;
 IF official IS NULL THEN RAISE EXCEPTION 'P0_OFFICIAL_NOT_PREPARED'; END IF;
 snap:=public.pedagogical_timetable_editor_v1(s,b,y);
 payload:=jsonb_set(normal,'{0,professor_id}','null'::jsonb);
 res:=public.upsert_quadro_horarios_versao_atomic(s,b,y,snap->>'revision',payload||unrelated,false);
 working:=(res->>'draft_id')::uuid;
 IF working IS NULL OR working=official THEN RAISE EXCEPTION 'P0_DRAFT_NOT_PREPARED'; END IF;
 plan:=public.pedagogical_joint_first_assignment_v1(s,b,m,p);
 IF jsonb_array_length(plan) IS DISTINCT FROM 1 OR plan->0->>'peer_turma_id' IS DISTINCT FROM a::text
    OR plan->0->>'publish_revision' IS DISTINCT FROM res->>'revision'
 THEN RAISE EXCEPTION 'P0_WORKING_ONLY_PLAN_DID_NOT_MATCH %',plan; END IF;
 -- A genuine room mismatch in the version being published still blocks.
 BEGIN
   PERFORM public.upsert_quadro_horarios_versao_atomic(s,b,y,res->>'revision',
     jsonb_set(payload,'{0,sala_id}',to_jsonb(room)),false);
   IF public.pedagogical_joint_first_assignment_v1(s,b,m,p) IS NOT NULL
   THEN RAISE EXCEPTION 'P0_REAL_DRAFT_CONFLICT_WAS_IGNORED'; END IF;
   RAISE SQLSTATE 'P0099' USING MESSAGE='restore positive fixture';
 EXCEPTION WHEN SQLSTATE 'P0099' THEN NULL;
 END;
 IF EXISTS(SELECT 1 FROM public.turma_disciplinas WHERE escola_id=s AND turma_id=b AND curso_matriz_id=m AND professor_id IS NOT NULL)
 THEN RAISE EXCEPTION 'P0_PREVIEW_WROTE_ASSIGNMENT'; END IF;
 BEGIN
   PERFORM public.pedagogical_joint_first_assignment_v1(s,b,m,p,jsonb_set(plan,'{0,publish_revision}',to_jsonb(repeat('0',32))));
   RAISE EXCEPTION 'P0_STALE_PLAN_ACCEPTED';
 EXCEPTION WHEN SQLSTATE 'PT409' THEN
   IF SQLERRM <> 'JOINT_ASSIGNMENT_CHANGED' THEN RAISE; END IF;
 END;
 IF (public.pedagogical_timetable_editor_v1(s,b,y)->>'official_id')::uuid IS DISTINCT FROM official
 THEN RAISE EXCEPTION 'P0_STALE_CHANGED_OFFICIAL'; END IF;
 res:=public.pedagogical_joint_first_assignment_v1(s,b,m,p,plan);
 IF res->>'mode' IS DISTINCT FROM 'created' OR res->>'horario_estado' IS DISTINCT FROM 'guardado_no_rascunho' THEN RAISE EXCEPTION 'P0_ASSIGNMENT_FAILED %',res; END IF;
 snap:=public.pedagogical_timetable_editor_v1(s,b,y);
 IF (snap->>'official_id')::uuid IS DISTINCT FROM official
    OR (snap->>'draft_id')::uuid IS DISTINCT FROM working
    OR (public.pedagogical_timetable_editor_v1(s,a,y)->>'official_id')::uuid IS DISTINCT FROM anchor
    OR NOT EXISTS(SELECT 1 FROM public.quadro_horarios q WHERE q.escola_id=s AND q.turma_id=b
      AND q.versao_id=working AND q.slot_id=slot AND q.professor_id=p AND q.aula_conjunta_turma_id=a)
    OR NOT EXISTS(SELECT 1 FROM public.quadro_horarios q WHERE q.escola_id=s AND q.turma_id=b
      AND q.versao_id=official AND q.slot_id=old_slot AND q.professor_id IS NULL AND q.aula_conjunta_turma_id IS NULL)
    OR NOT EXISTS(SELECT 1 FROM public.quadro_horarios q WHERE q.escola_id=s AND q.turma_id=b
      AND q.versao_id=working AND q.disciplina_id='a7000000-0000-4000-8000-000000000094' AND q.sala_id=room)
 THEN RAISE EXCEPTION 'P0_DRAFT_NOT_SAVED_OR_OFFICIAL_CHANGED %',snap; END IF;
 BEGIN
   PERFORM public.upsert_quadro_horarios_versao_atomic(s,b,y,snap->>'revision',snap->'items',true);
   RAISE EXCEPTION 'P0_UNRELATED_CONFLICT_STOPPED_PROTECTING_PUBLICATION';
 EXCEPTION WHEN check_violation THEN
   IF SQLERRM NOT LIKE 'HORARIO_CONFLICT:%' THEN RAISE; END IF;
 END;
END $a$;
RESET ROLE;
ROLLBACK;
SELECT 'PASS P0: valid joint lesson saved; unrelated room conflict still blocks publishing; official unchanged';
