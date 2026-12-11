-- Synthetic fixtures are left committed only in the disposable CI DB for
-- the separate-connection concurrency test.
INSERT INTO public.escolas(id,status,tenant_type) VALUES('a7000000-0000-4000-8000-000000000001','ativa','k12'),('a7000000-0000-4000-8000-000000000002','ativa','k12');
INSERT INTO public.anos_letivos(id,escola_id,ano,ativo,data_inicio,data_fim) VALUES('a7000000-0000-4000-8000-000000000003','a7000000-0000-4000-8000-000000000001',2026,true,current_date-20,current_date+20);
INSERT INTO public.turmas(id,escola_id,ano_letivo,session_id,ano_letivo_id,curso_id,classe_id,nome,status_fecho,status_validacao,turno,tempo_lectivo_minutos) SELECT ('a7000000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid,'a7000000-0000-4000-8000-000000000001',2026,'a7000000-0000-4000-8000-000000000003','a7000000-0000-4000-8000-000000000003','a7000000-0000-4000-8000-000000000010','a7000000-0000-4000-8000-000000000011','Turma '||n,'ABERTO','ativo','M',45 FROM generate_series(4,7) n;
INSERT INTO public.curso_curriculos(id,escola_id,ano_letivo_id,curso_id,classe_id,status,version) VALUES('a7000000-0000-4000-8000-000000000012','a7000000-0000-4000-8000-000000000001','a7000000-0000-4000-8000-000000000003','a7000000-0000-4000-8000-000000000010','a7000000-0000-4000-8000-000000000011','published',1);
INSERT INTO public.disciplinas_catalogo VALUES('a7000000-0000-4000-8000-000000000013','a7000000-0000-4000-8000-000000000001','Matemática');
INSERT INTO public.curso_matriz(id,escola_id,disciplina_id,curso_curriculo_id,curso_id,classe_id,ativo,entra_no_horario,carga_horaria_semanal) VALUES('a7000000-0000-4000-8000-000000000014','a7000000-0000-4000-8000-000000000001','a7000000-0000-4000-8000-000000000013','a7000000-0000-4000-8000-000000000012','a7000000-0000-4000-8000-000000000010','a7000000-0000-4000-8000-000000000011',true,true,3);
INSERT INTO public.turma_disciplinas(escola_id,turma_id,curso_matriz_id,entra_no_horario,carga_horaria_semanal) SELECT 'a7000000-0000-4000-8000-000000000001',('a7000000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid,'a7000000-0000-4000-8000-000000000014',true,3 FROM generate_series(4,7) n;
INSERT INTO public.profiles(user_id,role) VALUES('a7000000-0000-4000-8000-000000000020','diretor_pedagogico'),('a7000000-0000-4000-8000-000000000021','professor'),('a7000000-0000-4000-8000-000000000022','admin_escola');
INSERT INTO public.escola_users(escola_id,user_id,papel) VALUES('a7000000-0000-4000-8000-000000000001','a7000000-0000-4000-8000-000000000020','diretor_pedagogico'),('a7000000-0000-4000-8000-000000000001','a7000000-0000-4000-8000-000000000021','professor'),('a7000000-0000-4000-8000-000000000001','a7000000-0000-4000-8000-000000000022','admin_escola');
INSERT INTO public.teachers(id,escola_id,profile_id,nome_completo,carga_horaria_maxima,turnos_disponiveis) VALUES('a7000000-0000-4000-8000-000000000023','a7000000-0000-4000-8000-000000000001','a7000000-0000-4000-8000-000000000021','Docente teste',1,ARRAY['Manhã']);
INSERT INTO public.professores(id,escola_id,profile_id) VALUES('a7000000-0000-4000-8000-000000000024','a7000000-0000-4000-8000-000000000001','a7000000-0000-4000-8000-000000000021');
INSERT INTO public.teacher_skills(escola_id,teacher_id,disciplina_id) VALUES('a7000000-0000-4000-8000-000000000001','a7000000-0000-4000-8000-000000000023','a7000000-0000-4000-8000-000000000013');
INSERT INTO public.escola_polos(id,escola_id,codigo,nome) VALUES('a7000000-0000-4000-8000-000000000025','a7000000-0000-4000-8000-000000000001','P1','Polo teste');
INSERT INTO public.escola_user_polos VALUES('a7000000-0000-4000-8000-000000000001','a7000000-0000-4000-8000-000000000020','a7000000-0000-4000-8000-000000000025');
INSERT INTO public.escola_turma_polos SELECT 'a7000000-0000-4000-8000-000000000001',('a7000000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid,2026,'a7000000-0000-4000-8000-000000000025' FROM unnest(ARRAY[4,6,7]) n;
INSERT INTO cc_security.enforced_schools(escola_id,enabled) VALUES('a7000000-0000-4000-8000-000000000001',true);
INSERT INTO klasse_presence_private.institutional_staff_rollout(school_id,enabled) VALUES('a7000000-0000-4000-8000-000000000001',true);
BEGIN;
SELECT set_config('fixture.actor','a7000000-0000-4000-8000-000000000020',true),set_config('fixture.tenant','a7000000-0000-4000-8000-000000000001',true),set_config('fixture.live','true',true),set_config('fixture.role','diretor_pedagogico',true);
SET LOCAL ROLE authenticated;
DO $$ BEGIN
 BEGIN PERFORM public.school_teacher_proposals_v1('a7000000-0000-4000-8000-000000000001','a7000000-0000-4000-8000-000000000003','a7000000-0000-4000-8000-000000000004'); RAISE EXCEPTION 'CLOSED_GATE';EXCEPTION WHEN insufficient_privilege THEN NULL;END;
END $$;
RESET ROLE;
UPDATE klasse_presence_private.institutional_staff_rollout SET pedagogical_assignments_enabled=true WHERE school_id='a7000000-0000-4000-8000-000000000001';
SET LOCAL ROLE authenticated;
DO $$
DECLARE s uuid:='a7000000-0000-4000-8000-000000000001'; y uuid:='a7000000-0000-4000-8000-000000000003'; t uuid:='a7000000-0000-4000-8000-000000000004'; m uuid:='a7000000-0000-4000-8000-000000000014'; p uuid:='a7000000-0000-4000-8000-000000000024'; v jsonb; n int;
BEGIN
 v:=public.school_teacher_proposals_v1(s,y,t);
 IF v->'items'->0->'candidates'->0->>'professorId' IS DISTINCT FROM p::text OR v->'items'->0->'candidates'->0->>'capacity' IS DISTINCT FROM 'above' THEN RAISE EXCEPTION 'PROPOSAL_OR_LOAD %',v; END IF;
 BEGIN PERFORM public.school_teacher_proposals_v1(s,y,'a7000000-0000-4000-8000-000000000005'); RAISE EXCEPTION 'POLO_BYPASS';EXCEPTION WHEN insufficient_privilege THEN NULL;END;
 BEGIN PERFORM public.school_teacher_confirm_proposal_v1('a7000000-0000-4000-8000-000000000002',y,t,m,p); RAISE EXCEPTION 'TENANT_BYPASS';EXCEPTION WHEN insufficient_privilege THEN NULL;END;
 BEGIN PERFORM public.assign_professor_turma_disciplina_atomic(s,t,m,p,'{}',NULL); RAISE EXCEPTION 'SCHEDULE_BYPASS';EXCEPTION WHEN insufficient_privilege THEN NULL;END;
 BEGIN PERFORM public.assign_professor_turma_disciplina_atomic(s,'a7000000-0000-4000-8000-000000000005',m,p,NULL,NULL); RAISE EXCEPTION 'DIRECT_POLO_BYPASS';EXCEPTION WHEN insufficient_privilege THEN NULL;END;
 BEGIN PERFORM public.school_teacher_confirm_proposal_v1(s,'a7000000-0000-4000-8000-000000000099',t,m,p); RAISE EXCEPTION 'YEAR_BYPASS'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN INSERT INTO public.turma_disciplinas_professores(escola_id,turma_id,disciplina_id,professor_id) VALUES(s,t,'a7000000-0000-4000-8000-000000000013',p); RAISE EXCEPTION 'RAW_PAIR_INSERT'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 UPDATE public.turma_disciplinas SET professor_id=p WHERE escola_id=s; GET DIAGNOSTICS n=ROW_COUNT; IF n<>0 THEN RAISE EXCEPTION 'DIRECT_ASSIGNMENT_WRITE';END IF;
 DELETE FROM public.teacher_skills WHERE escola_id=s; GET DIAGNOSTICS n=ROW_COUNT; IF n<>0 THEN RAISE EXCEPTION 'DIRECT_SKILL_DELETE';END IF;
 BEGIN PERFORM public.school_teacher_repair_v1(s,y,'list'); RAISE EXCEPTION 'REPAIR_BYPASS'; EXCEPTION WHEN insufficient_privilege THEN NULL;END;
 PERFORM public.school_teacher_confirm_proposal_v1(s,y,t,m,p);
 IF NOT EXISTS(SELECT 1 FROM public.turma_disciplinas WHERE escola_id=s AND turma_id=t AND professor_id=p)
 OR NOT EXISTS(SELECT 1 FROM public.turma_disciplinas_professores WHERE escola_id=s AND turma_id=t AND professor_id=p) THEN RAISE EXCEPTION 'PAIR_MISSING';END IF;
 BEGIN PERFORM public.assign_professor_turma_disciplina_atomic(s,t,m,p,NULL,NULL); RAISE EXCEPTION 'REPLAY_ACCEPTED';EXCEPTION WHEN SQLSTATE 'PT409' THEN NULL;END;
END $$;
RESET ROLE;
DO $$ BEGIN
 IF (SELECT count(*) FROM public.audit_logs WHERE escola_id='a7000000-0000-4000-8000-000000000001' AND action='TEACHER_ASSIGNMENT_CONFIRMED' AND actor_id='a7000000-0000-4000-8000-000000000020')<>1 THEN RAISE EXCEPTION 'AUDIT_MISSING';END IF;
END $$;
UPDATE public.teachers SET turnos_disponiveis=ARRAY['Noite'] WHERE id='a7000000-0000-4000-8000-000000000023';
SET LOCAL ROLE authenticated;
DO $$ BEGIN
 BEGIN PERFORM public.school_teacher_confirm_proposal_v1('a7000000-0000-4000-8000-000000000001','a7000000-0000-4000-8000-000000000003','a7000000-0000-4000-8000-000000000006','a7000000-0000-4000-8000-000000000014','a7000000-0000-4000-8000-000000000024'); RAISE EXCEPTION 'STALE_SHIFT';EXCEPTION WHEN SQLSTATE 'PT409' THEN NULL;END;
END $$;
RESET ROLE;
UPDATE public.teachers SET turnos_disponiveis=ARRAY['Manhã'] WHERE id='a7000000-0000-4000-8000-000000000023';
UPDATE public.curso_curriculos SET status='draft' WHERE id='a7000000-0000-4000-8000-000000000012';
SET LOCAL ROLE authenticated;
DO $$ BEGIN
 BEGIN PERFORM public.assign_professor_turma_disciplina_atomic('a7000000-0000-4000-8000-000000000001','a7000000-0000-4000-8000-000000000006','a7000000-0000-4000-8000-000000000014','a7000000-0000-4000-8000-000000000024',NULL,NULL); RAISE EXCEPTION 'UNPUBLISHED';EXCEPTION WHEN SQLSTATE 'PT409' THEN NULL;END;
END $$;
RESET ROLE;
UPDATE public.curso_curriculos SET status='published' WHERE id='a7000000-0000-4000-8000-000000000012';
INSERT INTO klasse_presence_private.school_staff_suspensions VALUES('a7000000-0000-4000-8000-000000000001','a7000000-0000-4000-8000-000000000021');
SET LOCAL ROLE authenticated;
DO $$ DECLARE v jsonb; BEGIN
 v:=public.school_teacher_proposals_v1('a7000000-0000-4000-8000-000000000001','a7000000-0000-4000-8000-000000000003','a7000000-0000-4000-8000-000000000007');
 IF jsonb_array_length(v->'items'->0->'candidates')<>0 THEN RAISE EXCEPTION 'SUSPENDED_TEACHER_VISIBLE';END IF;
 BEGIN PERFORM public.assign_professor_turma_disciplina_atomic('a7000000-0000-4000-8000-000000000001','a7000000-0000-4000-8000-000000000007','a7000000-0000-4000-8000-000000000014','a7000000-0000-4000-8000-000000000024',NULL,NULL); RAISE EXCEPTION 'SUSPENDED_TEACHER_ASSIGNED';EXCEPTION WHEN SQLSTATE 'PT409' THEN NULL;END;
END $$;
RESET ROLE;
DELETE FROM klasse_presence_private.school_staff_suspensions;
-- Valid direct RPC still performs all the proposal checks; rollback its
-- successful pair and audit to let the legacy path test the same class.
SET LOCAL ROLE authenticated;
DO $$ BEGIN
 BEGIN
  PERFORM public.assign_professor_turma_disciplina_atomic('a7000000-0000-4000-8000-000000000001','a7000000-0000-4000-8000-000000000007','a7000000-0000-4000-8000-000000000014','a7000000-0000-4000-8000-000000000024',NULL,NULL);
  RAISE EXCEPTION 'ROLLBACK_DP_VALID' USING ERRCODE='P0002';
 EXCEPTION WHEN no_data_found THEN IF SQLERRM<>'ROLLBACK_DP_VALID' THEN RAISE; END IF;END;
END $$;
RESET ROLE;
SELECT set_config('fixture.actor','a7000000-0000-4000-8000-000000000022',true),set_config('fixture.role','admin_escola',true);
SET LOCAL ROLE authenticated;
SELECT * FROM public.school_teacher_confirm_proposal_v1('a7000000-0000-4000-8000-000000000001','a7000000-0000-4000-8000-000000000003','a7000000-0000-4000-8000-000000000007','a7000000-0000-4000-8000-000000000014','a7000000-0000-4000-8000-000000000024');
RESET ROLE;
SELECT set_config('fixture.actor','a7000000-0000-4000-8000-000000000020',true),set_config('fixture.role','diretor_pedagogico',true),set_config('fixture.live','false',true);
SET LOCAL ROLE authenticated;
DO $$ BEGIN
 BEGIN PERFORM public.school_teacher_proposals_v1('a7000000-0000-4000-8000-000000000001','a7000000-0000-4000-8000-000000000003','a7000000-0000-4000-8000-000000000006'); RAISE EXCEPTION 'REVOKED';EXCEPTION WHEN insufficient_privilege THEN NULL;END;
END $$;
RESET ROLE;
COMMIT;
SELECT 'PASS DP assignment: independent gate, canonical pair, advisory workload, polo/tenant, raw writes, stale shift, unpublished, revoked and audit';
