-- Real scoped publisher and immutable historical lessons; disposable PG17.
BEGIN;
INSERT INTO auth.users(id) VALUES('a7000000-0000-4000-8000-000000000022') ON CONFLICT DO NOTHING;
INSERT INTO auth.sessions(id,user_id,not_after) VALUES('a7000000-0000-4000-8000-000000000099','a7000000-0000-4000-8000-000000000022',now()+interval '1 hour');
SELECT set_config('request.jwt.claim.role','authenticated',true),
 set_config('request.jwt.claims','{"role":"authenticated","sub":"a7000000-0000-4000-8000-000000000022","session_id":"a7000000-0000-4000-8000-000000000099"}',true);
SELECT set_config('fixture.actor','a7000000-0000-4000-8000-000000000022',true),set_config('fixture.tenant','a7000000-0000-4000-8000-000000000001',true),set_config('fixture.live','true',true),set_config('fixture.role','admin_escola',true),set_config('request.jwt.claim.sub','a7000000-0000-4000-8000-000000000022',true);
UPDATE klasse_presence_private.institutional_staff_rollout SET pedagogical_assignments_enabled=true,pedagogical_assignment_changes_enabled=true,pedagogical_timetables_enabled=true,pedagogical_timetable_sync_enabled=true,pedagogical_timetable_editor_enabled=true WHERE school_id='a7000000-0000-4000-8000-000000000001';
UPDATE cc_security.enforced_schools SET enabled=false WHERE escola_id='a7000000-0000-4000-8000-000000000001';
UPDATE public.escola_users SET papel='admin_escola' WHERE escola_id='a7000000-0000-4000-8000-000000000001' AND user_id='a7000000-0000-4000-8000-000000000022';
INSERT INTO public.escola_user_polos SELECT escola_id,'a7000000-0000-4000-8000-000000000022'::uuid,polo_id FROM public.escola_turma_polos WHERE escola_id='a7000000-0000-4000-8000-000000000001' AND turma_id IN ('a7000000-0000-4000-8000-000000000005','a7000000-0000-4000-8000-000000000096') ON CONFLICT DO NOTHING;
UPDATE public.turmas SET ano_letivo_id='a7000000-0000-4000-8000-000000000003',session_id='a7000000-0000-4000-8000-000000000003',ano_letivo=(SELECT ano FROM public.anos_letivos WHERE id='a7000000-0000-4000-8000-000000000003'),status_validacao='ativo',status_fecho='ABERTO'
WHERE escola_id='a7000000-0000-4000-8000-000000000001' AND id IN ('a7000000-0000-4000-8000-000000000005','a7000000-0000-4000-8000-000000000096');
INSERT INTO public.profiles(user_id,role) VALUES('a7000000-0000-4000-8000-000000000080','professor');
INSERT INTO public.escola_users(escola_id,user_id,papel) VALUES('a7000000-0000-4000-8000-000000000001','a7000000-0000-4000-8000-000000000080','professor');
INSERT INTO public.teachers(id,escola_id,profile_id,nome_completo,carga_horaria_maxima,turnos_disponiveis) VALUES('a7000000-0000-4000-8000-000000000090','a7000000-0000-4000-8000-000000000001','a7000000-0000-4000-8000-000000000080','Shared fixture',20,ARRAY['Manhã']);
INSERT INTO public.professores(id,escola_id,profile_id) VALUES('a7000000-0000-4000-8000-000000000100','a7000000-0000-4000-8000-000000000001','a7000000-0000-4000-8000-000000000080');
INSERT INTO public.salas(id,escola_id,nome,tipo,capacidade)
 VALUES('a7000000-0000-4000-8000-000000000091','a7000000-0000-4000-8000-000000000001','Shared room','normal',80);
INSERT INTO public.horario_slots(id,escola_id,turno_id,dia_semana,inicio,fim,is_intervalo,ordem)
 VALUES('a7000000-0000-4000-8000-000000000092','a7000000-0000-4000-8000-000000000001','matinal',4,'08:00','08:45',false,1);
-- Independent published offering in a second synthetic course; the subject is still canonical.
DO $cross$
DECLARE
 s uuid:='a7000000-0000-4000-8000-000000000001'; b uuid:='a7000000-0000-4000-8000-000000000096';
 original_matrix uuid:='a7000000-0000-4000-8000-000000000014';
 alt_course uuid:='a7000000-0000-4000-8000-000000000093'; alt_curriculum uuid:='a7000000-0000-4000-8000-000000000094';
 alt_matrix uuid:='a7000000-0000-4000-8000-000000000095';
 src public.curso_matriz%ROWTYPE;
BEGIN
 SELECT * INTO STRICT src FROM public.curso_matriz WHERE id=original_matrix AND escola_id=s;
 INSERT INTO public.cursos SELECT (jsonb_populate_record(NULL::public.cursos,to_jsonb(c)||jsonb_build_object('id',alt_course,'nome','Synthetic Humanities','codigo','SYNH','course_code','SYNH'))).* FROM public.cursos c WHERE c.id=src.curso_id AND c.escola_id=s;
 INSERT INTO public.curso_curriculos SELECT (jsonb_populate_record(NULL::public.curso_curriculos,to_jsonb(c)||jsonb_build_object('id',alt_curriculum,'curso_id',alt_course))).*
 FROM public.curso_curriculos c WHERE c.id=src.curso_curriculo_id AND c.escola_id=s;
 INSERT INTO public.curso_matriz SELECT (jsonb_populate_record(NULL::public.curso_matriz,to_jsonb(src)||jsonb_build_object('id',alt_matrix,'curso_id',alt_course,'curso_curriculo_id',alt_curriculum))).*;
 INSERT INTO public.turmas SELECT (jsonb_populate_record(NULL::public.turmas,to_jsonb(t)||jsonb_build_object('id',b,'curso_id',alt_course,'nome','Synthetic Humanities A','turma_codigo','SYNH-A'))).* FROM public.turmas t WHERE t.escola_id=s AND t.id='a7000000-0000-4000-8000-000000000005';
END $cross$;
SET LOCAL ROLE authenticated;
DO $assert$
DECLARE
 s uuid:='a7000000-0000-4000-8000-000000000001'; y uuid:='a7000000-0000-4000-8000-000000000003';
 a uuid:='a7000000-0000-4000-8000-000000000005'; b uuid:='a7000000-0000-4000-8000-000000000096';
 m uuid:='a7000000-0000-4000-8000-000000000014'; d uuid:='a7000000-0000-4000-8000-000000000013';
 alt_matrix uuid:='a7000000-0000-4000-8000-000000000095'; p uuid:='a7000000-0000-4000-8000-000000000100'; room uuid:='a7000000-0000-4000-8000-000000000091';
 anchor_slot uuid:='a7000000-0000-4000-8000-000000000030'; separate_slot uuid:='a7000000-0000-4000-8000-000000000092';
 old uuid; a_snapshot jsonb; b_snapshot jsonb; original_secondary uuid; alternative jsonb; plan jsonb; joined jsonb; separated jsonb;
BEGIN
 SELECT professor_id INTO old FROM public.turma_disciplinas WHERE escola_id=s AND turma_id=b AND curso_matriz_id=alt_matrix;
 IF old IS NOT NULL THEN PERFORM public.remove_teacher_assignment_atomic(s,b,d,old); SET CONSTRAINTS ALL IMMEDIATE; SET CONSTRAINTS ALL DEFERRED; END IF;
 PERFORM public.assign_professor_turma_disciplina_atomic(s,a,m,p,NULL,NULL);
 PERFORM public.assign_professor_turma_disciplina_atomic(s,b,alt_matrix,p,NULL,NULL);
 SET CONSTRAINTS ALL IMMEDIATE; SET CONSTRAINTS ALL DEFERRED;
 a_snapshot:=public.pedagogical_timetable_editor_v1(s,a,y);
 b_snapshot:=public.pedagogical_timetable_editor_v1(s,b,y);
 a_snapshot:=public.upsert_quadro_horarios_versao_atomic(s,a,y,a_snapshot->>'revision',jsonb_build_array(jsonb_build_object('slot_id',anchor_slot,'disciplina_id',d,'professor_id',p,'sala_id',room,'aula_conjunta_turma_id',NULL)),true);
 alternative:=jsonb_build_array(jsonb_build_object('slot_id',separate_slot,'disciplina_id',d,'professor_id',p,'sala_id',room,'aula_conjunta_turma_id',NULL));
 b_snapshot:=public.upsert_quadro_horarios_versao_atomic(s,b,y,b_snapshot->>'revision',alternative,true);
 original_secondary:=(b_snapshot->>'official_id')::uuid;
 plan:=jsonb_build_array(jsonb_build_object('primary_slot_id',anchor_slot,'secondary_slot_id',anchor_slot,'secondary_from_slot_id',separate_slot));
 BEGIN
   PERFORM public.pedagogical_shared_lesson_write_v1(s,y,a,b,repeat('0',32),b_snapshot->>'revision',d,plan,'join');
   RAISE EXCEPTION 'STALE_EDITOR_ACCEPTED';
 EXCEPTION WHEN serialization_failure THEN IF SQLERRM<>'SHARED_LESSON_STALE' THEN RAISE; END IF; END;
 BEGIN
   PERFORM public.pedagogical_shared_lesson_write_v1(s,y,a,b,a_snapshot->>'revision',b_snapshot->>'revision',d,plan||plan,'join');
   RAISE EXCEPTION 'DUPLICATE_PAIRS_ACCEPTED';
 EXCEPTION WHEN invalid_parameter_value THEN IF SQLERRM<>'SHARED_LESSON_INVALID_SLOTS' THEN RAISE; END IF; END;
 BEGIN
   PERFORM public.pedagogical_shared_lesson_write_v1('a7000000-0000-4000-8000-000000000002',y,a,b,a_snapshot->>'revision',b_snapshot->>'revision',d,plan,'join');
   RAISE EXCEPTION 'WRONG_SCHOOL_ACCEPTED';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 joined:=public.pedagogical_shared_lesson_write_v1(s,y,a,b,a_snapshot->>'revision',b_snapshot->>'revision',d,plan,'join');
 SET CONSTRAINTS ALL IMMEDIATE; SET CONSTRAINTS ALL DEFERRED;
 IF joined->>'group_id' IS NULL OR joined->>'valid_from' IS NULL OR joined->>'valid_until' IS NOT NULL
 OR joined->>'primary_official_id' IS DISTINCT FROM a_snapshot->>'official_id'
 OR joined->>'secondary_official_id'=original_secondary::text
 OR NOT EXISTS(SELECT 1 FROM public.quadro_horarios q WHERE q.escola_id=s AND q.turma_id=b AND q.versao_id=(joined->>'secondary_official_id')::uuid AND q.slot_id=anchor_slot AND q.aula_conjunta_turma_id=a)
 OR NOT EXISTS(SELECT 1 FROM public.quadro_horarios q WHERE q.escola_id=s AND q.turma_id=b AND q.versao_id=original_secondary AND q.slot_id=separate_slot AND q.aula_conjunta_turma_id IS NULL)
 THEN RAISE EXCEPTION 'SHARED_LESSON_JOIN_NOT_PERSISTED %',joined; END IF;
 BEGIN
   PERFORM public.upsert_quadro_horarios_versao_atomic(s,b,y,joined->>'secondary_revision',alternative,true);
   SET CONSTRAINTS ALL IMMEDIATE;
   RAISE EXCEPTION 'DIRECT_REPUBLISH_DETACHED_GROUP';
 EXCEPTION WHEN SQLSTATE 'PT409' THEN IF SQLERRM<>'SHARED_LESSON_OFFICIAL_DETACHED' THEN RAISE; END IF; END;
 -- An actual historic slot cannot be re-used while the primary is at that time.
 BEGIN
   PERFORM public.pedagogical_shared_lesson_write_v1(s,y,a,b,joined->>'primary_revision',joined->>'secondary_revision',d,
     jsonb_build_array(jsonb_build_object('primary_slot_id',anchor_slot,'secondary_slot_id',anchor_slot)),'separate',(joined->>'group_id')::uuid);
   RAISE EXCEPTION 'OVERLAPPING_SEPARATION_ACCEPTED';
 EXCEPTION WHEN SQLSTATE 'PT409' THEN NULL; END;
 separated:=public.pedagogical_shared_lesson_write_v1(s,y,a,b,joined->>'primary_revision',joined->>'secondary_revision',d,
     jsonb_build_array(jsonb_build_object('primary_slot_id',anchor_slot,'secondary_slot_id',separate_slot)),'separate',(joined->>'group_id')::uuid);
 SET CONSTRAINTS ALL IMMEDIATE; SET CONSTRAINTS ALL DEFERRED;
 IF separated->>'group_id' IS DISTINCT FROM joined->>'group_id' OR separated->>'valid_until' IS NULL
 OR separated->>'primary_official_id' IS DISTINCT FROM joined->>'primary_official_id'
 OR NOT EXISTS(SELECT 1 FROM public.quadro_horarios q WHERE q.escola_id=s AND q.turma_id=b AND q.versao_id=(separated->>'secondary_official_id')::uuid AND q.slot_id=separate_slot AND q.aula_conjunta_turma_id IS NULL)
 OR NOT EXISTS(SELECT 1 FROM public.quadro_horarios q WHERE q.escola_id=s AND q.turma_id=b AND q.versao_id=(joined->>'secondary_official_id')::uuid AND q.slot_id=anchor_slot AND q.aula_conjunta_turma_id=a)
 THEN RAISE EXCEPTION 'SHARED_LESSON_SEPARATION_NOT_PERSISTED %',separated; END IF;
END $assert$;
RESET ROLE;
DO $$ BEGIN
 IF (SELECT count(*) FROM internal.shared_lesson_groups WHERE valid_until IS NOT NULL)<>1 OR
 (SELECT count(*) FROM internal.shared_lesson_group_slots)<>1
 OR has_table_privilege('authenticated','internal.shared_lesson_groups','select')
 OR has_function_privilege('anon','public.pedagogical_shared_lesson_write_v1(uuid,uuid,uuid,uuid,text,text,uuid,jsonb,text,uuid)','execute')
 THEN RAISE EXCEPTION 'SHARED_LESSON_HISTORY_OR_AUTHORITY'; END IF;
END $$;
ROLLBACK;
SELECT 'PASS anchored share: authentic cross-course RPC publication, historical separation, stale/duplicate/tenant/independent republish rejected';

