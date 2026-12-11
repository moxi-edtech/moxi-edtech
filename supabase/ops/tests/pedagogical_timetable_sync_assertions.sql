-- Existing disposable fixture; all mutations rolled back. Real capture,
-- pair, publication and deferred sync triggers installed by preceding runner.
BEGIN;
SELECT set_config('fixture.actor','a7000000-0000-4000-8000-000000000020',true),set_config('fixture.tenant','a7000000-0000-4000-8000-000000000001',true),set_config('fixture.live','true',true),set_config('fixture.role','diretor_pedagogico',true);
INSERT INTO public.profiles(user_id,role) VALUES('a7000000-0000-4000-8000-000000000040','professor');
INSERT INTO public.escola_users(escola_id,user_id,papel) VALUES('a7000000-0000-4000-8000-000000000001','a7000000-0000-4000-8000-000000000040','professor');
INSERT INTO public.teachers(id,escola_id,profile_id,nome_completo,carga_horaria_maxima,turnos_disponiveis) VALUES('a7000000-0000-4000-8000-000000000041','a7000000-0000-4000-8000-000000000001','a7000000-0000-4000-8000-000000000040','Novo docente',1,ARRAY['Manhã']);
INSERT INTO public.professores(id,escola_id,profile_id) VALUES('a7000000-0000-4000-8000-000000000042','a7000000-0000-4000-8000-000000000001','a7000000-0000-4000-8000-000000000040');
INSERT INTO public.teacher_skills(escola_id,teacher_id,disciplina_id) VALUES('a7000000-0000-4000-8000-000000000001','a7000000-0000-4000-8000-000000000041','a7000000-0000-4000-8000-000000000013');
INSERT INTO public.horario_slots(id,escola_id,turno_id,dia_semana,inicio,fim,is_intervalo,ordem) VALUES
 ('a7000000-0000-4000-8000-000000000030','a7000000-0000-4000-8000-000000000001','matinal',1,'08:00','08:45',false,1),
 ('a7000000-0000-4000-8000-000000000031','a7000000-0000-4000-8000-000000000001','matinal',1,'08:45','09:30',false,2);
INSERT INTO public.salas(id,escola_id,nome) VALUES('a7000000-0000-4000-8000-000000000032','a7000000-0000-4000-8000-000000000001','Sala A');
UPDATE klasse_presence_private.institutional_staff_rollout SET pedagogical_assignment_changes_enabled=true,pedagogical_timetables_enabled=true WHERE school_id='a7000000-0000-4000-8000-000000000001';
SET LOCAL ROLE authenticated;
DO $$
DECLARE s uuid:='a7000000-0000-4000-8000-000000000001'; t uuid:='a7000000-0000-4000-8000-000000000004'; d uuid:='a7000000-0000-4000-8000-000000000013'; m uuid:='a7000000-0000-4000-8000-000000000014'; oldp uuid:='a7000000-0000-4000-8000-000000000024'; newp uuid:='a7000000-0000-4000-8000-000000000042'; v uuid; payload jsonb;
BEGIN
 v:=public.ensure_horario_versao(s,t,NULL,'draft');
 payload:=jsonb_build_array(jsonb_build_object('disciplina_id',d,'slot_id','a7000000-0000-4000-8000-000000000030','sala_id','a7000000-0000-4000-8000-000000000032'));
 PERFORM public.upsert_quadro_horarios_versao_atomic(s,t,v,payload,true,true);
 BEGIN PERFORM public.trocar_professor_turma_disciplina_atomic(s,t,m,oldp,newp);RAISE EXCEPTION 'SYNC_GATE_BYPASS';EXCEPTION WHEN SQLSTATE 'PT409' THEN NULL;END;
END $$;
RESET ROLE;
UPDATE klasse_presence_private.institutional_staff_rollout SET pedagogical_timetable_sync_enabled=true WHERE school_id='a7000000-0000-4000-8000-000000000001';
-- Protect a real draft containing the affected subject, even when sync gate on.
INSERT INTO public.horario_versoes(id,escola_id,turma_id,status) VALUES('a7000000-0000-4000-8000-000000000033','a7000000-0000-4000-8000-000000000001','a7000000-0000-4000-8000-000000000004','draft');
INSERT INTO public.quadro_horarios(escola_id,turma_id,versao_id,disciplina_id,professor_id,slot_id) VALUES('a7000000-0000-4000-8000-000000000001','a7000000-0000-4000-8000-000000000004','a7000000-0000-4000-8000-000000000033','a7000000-0000-4000-8000-000000000013','a7000000-0000-4000-8000-000000000024','a7000000-0000-4000-8000-000000000031');
SET LOCAL ROLE authenticated;
DO $$ BEGIN
 BEGIN PERFORM public.trocar_professor_turma_disciplina_atomic('a7000000-0000-4000-8000-000000000001','a7000000-0000-4000-8000-000000000004','a7000000-0000-4000-8000-000000000014','a7000000-0000-4000-8000-000000000024','a7000000-0000-4000-8000-000000000042');RAISE EXCEPTION 'DRAFT_OVERWRITE';EXCEPTION WHEN SQLSTATE 'PT409' THEN NULL;END;
END $$;
RESET ROLE;
DELETE FROM public.quadro_horarios WHERE versao_id='a7000000-0000-4000-8000-000000000033';
-- Empty existing draft must be preserved, not reused by the sync.
INSERT INTO public.professor_disponibilidade(escola_id,professor_id,dia_semana,periodo_inicio,periodo_fim,tipo) VALUES('a7000000-0000-4000-8000-000000000001','a7000000-0000-4000-8000-000000000042',1,'08:00','08:45','indisponivel');
SET LOCAL ROLE authenticated;
DO $$
DECLARE s uuid:='a7000000-0000-4000-8000-000000000001'; t uuid:='a7000000-0000-4000-8000-000000000004'; d uuid:='a7000000-0000-4000-8000-000000000013'; m uuid:='a7000000-0000-4000-8000-000000000014'; oldp uuid:='a7000000-0000-4000-8000-000000000024'; newp uuid:='a7000000-0000-4000-8000-000000000042'; v uuid; r jsonb;
BEGIN
 SELECT id INTO STRICT v FROM public.horario_versoes WHERE escola_id=s AND turma_id=t AND status='publicada';
 BEGIN PERFORM public.ensure_horario_versao(s,t,NULL,'draft');RAISE EXCEPTION 'ARBITRARY_REPUBLISH';EXCEPTION WHEN SQLSTATE 'PT409' THEN NULL;END;
 BEGIN PERFORM klasse_private.pedagogical_sync_context(s,t,v,'ensure');RAISE EXCEPTION 'PRIVATE_CONTEXT_EXECUTE';EXCEPTION WHEN insufficient_privilege THEN NULL;END;
 BEGIN PERFORM public.trocar_professor_turma_disciplina_atomic(s,t,m,oldp,newp);SET CONSTRAINTS ALL IMMEDIATE;RAISE EXCEPTION 'UNAVAILABLE_SWAP';EXCEPTION WHEN SQLSTATE 'PT409' THEN NULL;END;
 SET CONSTRAINTS ALL DEFERRED;
 IF NOT EXISTS(SELECT 1 FROM public.turma_disciplinas WHERE escola_id=s AND turma_id=t AND professor_id=oldp)
 OR NOT EXISTS(SELECT 1 FROM public.quadro_horarios WHERE versao_id=v AND professor_id=oldp)
 OR (SELECT count(*) FROM public.horario_versoes WHERE escola_id=s AND turma_id=t)<>2 THEN RAISE EXCEPTION 'DIRTY_FAILED_SYNC';END IF;
END $$;
RESET ROLE;
DELETE FROM public.professor_disponibilidade WHERE escola_id='a7000000-0000-4000-8000-000000000001' AND professor_id='a7000000-0000-4000-8000-000000000042';
-- The competing class belongs to an unallocated polo (not visible to DP).
-- Legacy writer can publish it; the DP's global conflict guard must still see it.
SAVEPOINT other_polo;
SELECT set_config('fixture.actor','a7000000-0000-4000-8000-000000000022',true),set_config('fixture.role','admin_escola',true);
SET LOCAL ROLE authenticated;
DO $$ DECLARE s uuid:='a7000000-0000-4000-8000-000000000001'; t uuid:='a7000000-0000-4000-8000-000000000005'; v uuid;
BEGIN
 PERFORM public.assign_professor_turma_disciplina_atomic(s,t,'a7000000-0000-4000-8000-000000000014','a7000000-0000-4000-8000-000000000042',NULL,NULL);
 v:=public.ensure_horario_versao(s,t,NULL,'draft');
 PERFORM public.upsert_quadro_horarios_versao_atomic(s,t,v,jsonb_build_array(jsonb_build_object('disciplina_id','a7000000-0000-4000-8000-000000000013','slot_id','a7000000-0000-4000-8000-000000000030','professor_id','a7000000-0000-4000-8000-000000000042')),true);
END $$;
RESET ROLE;
SELECT set_config('fixture.actor','a7000000-0000-4000-8000-000000000020',true),set_config('fixture.role','diretor_pedagogico',true);
SET LOCAL ROLE authenticated;
DO $$ DECLARE s uuid:='a7000000-0000-4000-8000-000000000001'; t uuid:='a7000000-0000-4000-8000-000000000004'; oldp uuid:='a7000000-0000-4000-8000-000000000024'; newp uuid:='a7000000-0000-4000-8000-000000000042'; v uuid;
BEGIN
 SELECT id INTO STRICT v FROM public.horario_versoes WHERE escola_id=s AND turma_id=t AND status='publicada';
 IF EXISTS(SELECT 1 FROM public.horario_versoes WHERE escola_id=s AND turma_id='a7000000-0000-4000-8000-000000000005') THEN RAISE EXCEPTION 'POLO_READ_BYPASS';END IF;
 BEGIN PERFORM public.trocar_professor_turma_disciplina_atomic(s,t,'a7000000-0000-4000-8000-000000000014',oldp,newp);SET CONSTRAINTS ALL IMMEDIATE;RAISE EXCEPTION 'GLOBAL_CONFLICT_BYPASS';EXCEPTION WHEN SQLSTATE 'PT409' THEN NULL;END;
 SET CONSTRAINTS ALL DEFERRED;
 IF NOT EXISTS(SELECT 1 FROM public.turma_disciplinas WHERE escola_id=s AND turma_id=t AND professor_id=oldp) OR NOT EXISTS(SELECT 1 FROM public.horario_versoes WHERE id=v AND status='publicada') THEN RAISE EXCEPTION 'GLOBAL_CONFLICT_DIRTY';END IF;
END $$;
RESET ROLE;
ROLLBACK TO other_polo;
RELEASE other_polo;
SET LOCAL ROLE authenticated;
DO $$
DECLARE s uuid:='a7000000-0000-4000-8000-000000000001'; y uuid:='a7000000-0000-4000-8000-000000000003'; t uuid:='a7000000-0000-4000-8000-000000000004'; d uuid:='a7000000-0000-4000-8000-000000000013'; m uuid:='a7000000-0000-4000-8000-000000000014'; oldp uuid:='a7000000-0000-4000-8000-000000000024'; newp uuid:='a7000000-0000-4000-8000-000000000042'; v uuid; v2 uuid; v3 uuid; r jsonb;
BEGIN
 SELECT id INTO STRICT v FROM public.horario_versoes WHERE escola_id=s AND turma_id=t AND status='publicada';
 r:=public.school_teacher_proposals_v1(s,y,t);
 IF r->'assignedItems'->0->>'synchronizesOfficial' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'SYNC_PROPOSAL_MISSING %',r;END IF;
 PERFORM public.trocar_professor_turma_disciplina_atomic(s,t,m,oldp,newp);
 SET CONSTRAINTS ALL IMMEDIATE;
 SET CONSTRAINTS ALL DEFERRED;
 SELECT id INTO STRICT v2 FROM public.horario_versoes WHERE escola_id=s AND turma_id=t AND status='publicada';
 IF v2=v OR NOT EXISTS(SELECT 1 FROM public.horario_versoes WHERE id=v AND status='arquivada')
 OR NOT EXISTS(SELECT 1 FROM public.quadro_horarios WHERE versao_id=v AND professor_id=oldp)
 OR NOT EXISTS(SELECT 1 FROM public.quadro_horarios WHERE versao_id=v2 AND professor_id=newp AND slot_id='a7000000-0000-4000-8000-000000000030' AND sala_id='a7000000-0000-4000-8000-000000000032')
 OR NOT EXISTS(SELECT 1 FROM public.horario_versoes WHERE id='a7000000-0000-4000-8000-000000000033' AND status='draft')
 THEN RAISE EXCEPTION 'SWAP_SNAPSHOT_INVALID';END IF;
 r:=public.remove_teacher_assignment_atomic(s,t,d,newp);
 SELECT id INTO STRICT v3 FROM public.horario_versoes WHERE escola_id=s AND turma_id=t AND status='publicada';
 IF r->>'removed' IS DISTINCT FROM 'true' OR v3=v2 OR NOT EXISTS(SELECT 1 FROM public.quadro_horarios WHERE versao_id=v3 AND professor_id IS NULL)
 OR NOT EXISTS(SELECT 1 FROM public.quadro_horarios WHERE versao_id=v2 AND professor_id=newp)
 THEN RAISE EXCEPTION 'REMOVAL_SNAPSHOT_INVALID';END IF;
 r:=public.school_teacher_proposals_v1(s,y,t);
 IF r->'items'->0->>'synchronizesOfficial' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'UNASSIGNED_PUBLISHED_PROPOSAL_MISSING';END IF;
 PERFORM public.school_teacher_confirm_proposal_v1(s,y,t,m,oldp);
 SET CONSTRAINTS ALL IMMEDIATE;
 SET CONSTRAINTS ALL DEFERRED;
 IF NOT EXISTS(SELECT 1 FROM public.horario_versoes hv JOIN public.quadro_horarios q ON q.versao_id=hv.id WHERE hv.escola_id=s AND hv.turma_id=t AND hv.status='publicada' AND q.professor_id=oldp)
 THEN RAISE EXCEPTION 'INITIAL_ASSIGN_SYNC_FAILED';END IF;
END $$;
RESET ROLE;
DO $$ BEGIN
 IF EXISTS(SELECT 1 FROM internal.teacher_timetable_sync_queue) THEN RAISE EXCEPTION 'QUEUE_NOT_DRAINED';END IF;
 IF (SELECT count(*) FROM public.audit_logs WHERE acao='HORARIO_DOCENTE_SYNC' AND actor_id='a7000000-0000-4000-8000-000000000020' AND escola_id='a7000000-0000-4000-8000-000000000001')<>3 THEN RAISE EXCEPTION 'SYNC_AUDIT_MISSING';END IF;
 IF EXISTS(SELECT 1 FROM public.audit_logs WHERE acao='HORARIO_DOCENTE_SYNC_PENDING' AND actor_id='a7000000-0000-4000-8000-000000000020') THEN RAISE EXCEPTION 'DP_PENDING_COMMITTED';END IF;
END $$;
ROLLBACK;
SELECT 'PASS DP sync: gates, private context, protected drafts, availability rollback, official swap/remove/assign, immutable snapshots, atomic audit';
