-- Same setup fixture after the earlier assignment and first-publication suites.
-- All test mutations are rolled back; actual deferred trigger definitions are installed.
BEGIN;
SELECT set_config('fixture.actor','a7000000-0000-4000-8000-000000000020',true),set_config('fixture.tenant','a7000000-0000-4000-8000-000000000001',true),set_config('fixture.live','true',true),set_config('fixture.role','diretor_pedagogico',true);
INSERT INTO public.profiles(user_id,role) VALUES('a7000000-0000-4000-8000-000000000040','professor');
INSERT INTO public.escola_users(escola_id,user_id,papel) VALUES('a7000000-0000-4000-8000-000000000001','a7000000-0000-4000-8000-000000000040','professor');
INSERT INTO public.teachers(id,escola_id,profile_id,nome_completo,carga_horaria_maxima,turnos_disponiveis) VALUES('a7000000-0000-4000-8000-000000000041','a7000000-0000-4000-8000-000000000001','a7000000-0000-4000-8000-000000000040','Novo docente',1,ARRAY['Manhã']);
INSERT INTO public.professores(id,escola_id,profile_id) VALUES('a7000000-0000-4000-8000-000000000042','a7000000-0000-4000-8000-000000000001','a7000000-0000-4000-8000-000000000040');
INSERT INTO public.teacher_skills(escola_id,teacher_id,disciplina_id) VALUES('a7000000-0000-4000-8000-000000000001','a7000000-0000-4000-8000-000000000041','a7000000-0000-4000-8000-000000000013');
SET LOCAL ROLE authenticated;
DO $$ DECLARE s uuid:='a7000000-0000-4000-8000-000000000001'; t uuid:='a7000000-0000-4000-8000-000000000004'; m uuid:='a7000000-0000-4000-8000-000000000014'; oldp uuid:='a7000000-0000-4000-8000-000000000024'; newp uuid:='a7000000-0000-4000-8000-000000000042';
BEGIN
 BEGIN PERFORM public.trocar_professor_turma_disciplina_atomic(s,t,m,oldp,newp); RAISE EXCEPTION 'CLOSED_SWAP_GATE'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN PERFORM public.remove_teacher_assignment_atomic(s,t,'a7000000-0000-4000-8000-000000000013',oldp); RAISE EXCEPTION 'CLOSED_REMOVE_GATE'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
RESET ROLE;
UPDATE klasse_presence_private.institutional_staff_rollout SET pedagogical_assignment_changes_enabled=true,pedagogical_timetables_enabled=true WHERE school_id='a7000000-0000-4000-8000-000000000001';
SET LOCAL ROLE authenticated;
DO $$
DECLARE s uuid:='a7000000-0000-4000-8000-000000000001'; y uuid:='a7000000-0000-4000-8000-000000000003'; t uuid:='a7000000-0000-4000-8000-000000000004'; m uuid:='a7000000-0000-4000-8000-000000000014'; d uuid:='a7000000-0000-4000-8000-000000000013'; oldp uuid:='a7000000-0000-4000-8000-000000000024'; newp uuid:='a7000000-0000-4000-8000-000000000042'; p jsonb; r jsonb;
BEGIN
 p:=public.school_teacher_proposals_v1(s,y,t);
 IF jsonb_array_length(p->'items')<>0 OR p->'assignedItems'->0->>'currentProfessorId' IS DISTINCT FROM oldp::text OR p->'assignedItems'->0->'candidates'->0->>'professorId' IS DISTINCT FROM newp::text THEN RAISE EXCEPTION 'ASSIGNED_PROJECTION_INVALID %',p;END IF;
 BEGIN PERFORM public.school_teacher_confirm_proposal_v1(s,y,t,m,newp);RAISE EXCEPTION 'INITIAL_CONFIRM_CAN_REPLACE';EXCEPTION WHEN SQLSTATE 'PT409' THEN NULL; END;
 BEGIN PERFORM public.trocar_professor_turma_disciplina_atomic(s,'a7000000-0000-4000-8000-000000000005',m,oldp,newp);RAISE EXCEPTION 'POLO_REPLACE';EXCEPTION WHEN insufficient_privilege THEN NULL;END;
 BEGIN PERFORM public.remove_teacher_assignment_atomic(s,t,d,oldp,'titular',ARRAY[m]);RAISE EXCEPTION 'TITULAR_BYPASS';EXCEPTION WHEN insufficient_privilege THEN NULL;END;
 BEGIN PERFORM public.trocar_professor_turma_disciplina_atomic(s,t,m,newp,oldp);RAISE EXCEPTION 'STALE_OWNER';EXCEPTION WHEN SQLSTATE 'PT409' THEN NULL;END;
 RESET ROLE;
 INSERT INTO klasse_presence_private.school_staff_suspensions VALUES(s,'a7000000-0000-4000-8000-000000000040');
 SET LOCAL ROLE authenticated;
 BEGIN PERFORM public.trocar_professor_turma_disciplina_atomic(s,t,m,oldp,newp);RAISE EXCEPTION 'SUSPENDED_SWAP';EXCEPTION WHEN SQLSTATE 'PT409' THEN NULL;END;
 RESET ROLE;
 DELETE FROM klasse_presence_private.school_staff_suspensions WHERE school_id=s AND user_id='a7000000-0000-4000-8000-000000000040';
 UPDATE public.teachers SET turnos_disponiveis=ARRAY['Noite'] WHERE id='a7000000-0000-4000-8000-000000000041';
 SET LOCAL ROLE authenticated;
 BEGIN PERFORM public.trocar_professor_turma_disciplina_atomic(s,t,m,oldp,newp);RAISE EXCEPTION 'SHIFT_SWAP';EXCEPTION WHEN SQLSTATE 'PT409' THEN NULL;END;
 RESET ROLE;
 UPDATE public.teachers SET turnos_disponiveis=ARRAY['Manhã'] WHERE id='a7000000-0000-4000-8000-000000000041';
 SET LOCAL ROLE authenticated;
 PERFORM public.trocar_professor_turma_disciplina_atomic(s,t,m,oldp,newp);
 IF NOT EXISTS(SELECT 1 FROM public.turma_disciplinas WHERE escola_id=s AND turma_id=t AND curso_matriz_id=m AND professor_id=newp)
 OR NOT EXISTS(SELECT 1 FROM public.turma_disciplinas_professores WHERE escola_id=s AND turma_id=t AND disciplina_id=d AND professor_id=newp) THEN RAISE EXCEPTION 'SWAP_PAIR_INVALID';END IF;
 r:=public.remove_teacher_assignment_atomic(s,t,d,newp);
 IF r->>'removed' IS DISTINCT FROM 'true' OR NOT EXISTS(SELECT 1 FROM public.turma_disciplinas WHERE escola_id=s AND turma_id=t AND curso_matriz_id=m AND professor_id IS NULL)
 OR EXISTS(SELECT 1 FROM public.turma_disciplinas_professores WHERE escola_id=s AND turma_id=t AND disciplina_id=d) THEN RAISE EXCEPTION 'REMOVE_PAIR_INVALID';END IF;
 -- Regression: first assignment must work with the actual capture trigger.
 PERFORM public.school_teacher_confirm_proposal_v1(s,y,t,m,newp);
END $$;
RESET ROLE;
SET CONSTRAINTS ALL IMMEDIATE;
SET CONSTRAINTS ALL DEFERRED;
DO $$ BEGIN
 IF (SELECT count(*) FROM public.audit_logs WHERE escola_id='a7000000-0000-4000-8000-000000000001' AND actor_id='a7000000-0000-4000-8000-000000000020' AND acao IN ('PROFESSOR_ATRIBUICAO_TROCA','TEACHER_ASSIGNMENT_REMOVED'))<>2 THEN RAISE EXCEPTION 'AUDIT_MISSING';END IF;
END $$;
-- Verify the real publication trigger derives the teacher and rechecks
-- availability AFTER filling a null professor in the caller's payload.
INSERT INTO public.horario_slots(id,escola_id,turno_id,dia_semana,inicio,fim,is_intervalo,ordem) VALUES
 ('a7000000-0000-4000-8000-000000000030','a7000000-0000-4000-8000-000000000001','matinal',1,'08:00','08:45',false,1);
INSERT INTO public.professor_disponibilidade(escola_id,professor_id,dia_semana,periodo_inicio,periodo_fim,tipo) VALUES('a7000000-0000-4000-8000-000000000001','a7000000-0000-4000-8000-000000000042',1,'08:00','08:45','indisponivel');
SET LOCAL ROLE authenticated;
DO $$
DECLARE s uuid:='a7000000-0000-4000-8000-000000000001'; t uuid:='a7000000-0000-4000-8000-000000000004'; d uuid:='a7000000-0000-4000-8000-000000000013'; p uuid:='a7000000-0000-4000-8000-000000000042'; v uuid; payload jsonb;
BEGIN
 v:=public.ensure_horario_versao(s,t,NULL,'draft');
 payload:=jsonb_build_array(jsonb_build_object('disciplina_id',d,'slot_id','a7000000-0000-4000-8000-000000000030'));
 BEGIN PERFORM public.upsert_quadro_horarios_versao_atomic(s,t,v,payload,true,true);RAISE EXCEPTION 'NULL_TEACHER_AVAILABILITY_BYPASS';EXCEPTION WHEN check_violation THEN NULL;END;
 IF EXISTS(SELECT 1 FROM public.quadro_horarios WHERE escola_id=s AND versao_id=v) THEN RAISE EXCEPTION 'FAILED_PUBLISH_DIRTY';END IF;
END $$;
RESET ROLE;
DELETE FROM public.professor_disponibilidade WHERE escola_id='a7000000-0000-4000-8000-000000000001' AND professor_id='a7000000-0000-4000-8000-000000000042';
SET LOCAL ROLE authenticated;
DO $$
DECLARE s uuid:='a7000000-0000-4000-8000-000000000001'; t uuid:='a7000000-0000-4000-8000-000000000004'; d uuid:='a7000000-0000-4000-8000-000000000013'; m uuid:='a7000000-0000-4000-8000-000000000014'; p uuid:='a7000000-0000-4000-8000-000000000042'; v uuid; payload jsonb;
BEGIN
 v:=public.ensure_horario_versao(s,t,NULL,'draft');
 payload:=jsonb_build_array(jsonb_build_object('disciplina_id',d,'slot_id','a7000000-0000-4000-8000-000000000030'));
 PERFORM public.upsert_quadro_horarios_versao_atomic(s,t,v,payload,true,true);
 IF NOT EXISTS(SELECT 1 FROM public.quadro_horarios WHERE escola_id=s AND versao_id=v AND professor_id=p) THEN RAISE EXCEPTION 'CANONICAL_TEACHER_MISSING';END IF;
 BEGIN PERFORM public.remove_teacher_assignment_atomic(s,t,d,p);RAISE EXCEPTION 'PUBLISHED_REMOVE_BYPASS';EXCEPTION WHEN SQLSTATE 'PT409' THEN NULL;END;
 BEGIN PERFORM public.trocar_professor_turma_disciplina_atomic(s,t,m,p,'a7000000-0000-4000-8000-000000000024');RAISE EXCEPTION 'PUBLISHED_SWAP_BYPASS';EXCEPTION WHEN SQLSTATE 'PT409' THEN NULL;END;
END $$;
RESET ROLE;
SET CONSTRAINTS ALL IMMEDIATE;
ROLLBACK;
SELECT 'PASS installed capture/pair/publication triggers: assignment, swap/remove, exact role/gate, stale owner, availability, atomic audit, published protection';
