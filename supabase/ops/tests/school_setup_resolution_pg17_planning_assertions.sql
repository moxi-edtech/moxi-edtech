BEGIN;
DO $test$
DECLARE s uuid:=gen_random_uuid(); foreign_school uuid:=gen_random_uuid(); y uuid:=gen_random_uuid(); t uuid:=gen_random_uuid(); protected_t uuid:=gen_random_uuid(); c uuid:=gen_random_uuid(); cl uuid:=gen_random_uuid(); cv uuid:=gen_random_uuid(); mx uuid:=gen_random_uuid(); dc uuid:=gen_random_uuid(); actor uuid:=gen_random_uuid(); prof uuid:=gen_random_uuid(); teacher uuid:=gen_random_uuid(); academic uuid:=gen_random_uuid(); draft uuid:=gen_random_uuid(); slot uuid:=gen_random_uuid(); r uuid:=gen_random_uuid(); v jsonb;
BEGIN
 INSERT INTO public.escolas VALUES(s,'activa',true,false,true,'{}'),(foreign_school,'activa',true,false,true,'{}');
 INSERT INTO public.anos_letivos(id,escola_id,ano,ativo,data_inicio,data_fim) VALUES(y,s,2026,true,current_date-30,current_date+30);
 INSERT INTO public.turmas(id,escola_id,ano_letivo,session_id,ano_letivo_id,curso_id,classe_id,nome,status_fecho,status_validacao,sala,tempo_lectivo_minutos) VALUES
 (t,s,2026,y,y,c,cl,'Turma planeada','ABERTO','ativo','Sala A',45),(protected_t,s,2026,y,y,c,cl,'Turma protegida','ABERTO','ativo','Sala A',45);
 INSERT INTO public.curso_curriculos(id,escola_id,ano_letivo_id,curso_id,classe_id,status,version) VALUES(cv,s,y,c,cl,'published',1);
 INSERT INTO public.disciplinas_catalogo VALUES(dc,s,'Matemática');
 INSERT INTO public.curso_matriz(id,escola_id,disciplina_id,curso_curriculo_id,curso_id,classe_id,ativo,entra_no_horario,carga_horaria_semanal) VALUES(mx,s,dc,cv,c,cl,true,true,3);
 INSERT INTO public.profiles VALUES(actor,NULL,'admin_escola'),(prof,NULL,'professor');
 INSERT INTO public.escola_users(escola_id,user_id,papel) VALUES(s,actor,'admin_escola'),(s,prof,'professor');
 INSERT INTO public.teachers(id,escola_id,profile_id,nome_completo,carga_horaria_maxima,turnos_disponiveis) VALUES(teacher,s,prof,'Docente',24,ARRAY['Manhã']);
 INSERT INTO public.professores(id,escola_id,profile_id) VALUES(academic,s,prof);
 INSERT INTO public.teacher_skills(escola_id,teacher_id,disciplina_id) VALUES(s,teacher,dc);
 INSERT INTO public.turma_disciplinas(escola_id,turma_id,curso_matriz_id,entra_no_horario,carga_horaria_semanal,professor_id) VALUES(s,t,mx,true,3,academic),(s,protected_t,mx,true,3,academic);
 INSERT INTO public.turma_disciplinas_professores(escola_id,turma_id,disciplina_id,professor_id) VALUES(s,t,dc,academic),(s,protected_t,dc,academic);
 INSERT INTO public.horario_slots(id,escola_id,turno_id,dia_semana,ordem,inicio,fim,is_intervalo) VALUES(slot,s,'matinal',1,1,'08:00','08:45',false);
 INSERT INTO public.salas VALUES(r,s,'Sala A');
 INSERT INTO public.horario_versoes(id,escola_id,turma_id,status) VALUES(draft,s,protected_t,'draft');
 INSERT INTO public.quadro_horarios(escola_id,turma_id,versao_id,disciplina_id,professor_id,slot_id,sala_id) VALUES(s,protected_t,draft,dc,NULL,slot,NULL);
 INSERT INTO public.professor_disponibilidade(escola_id,professor_id,dia_semana,periodo_inicio,periodo_fim,tipo) VALUES(s,academic,1,'09:00','10:00','indisponivel');
 PERFORM set_config('fixture.actor',actor::text,true);
 PERFORM set_config('fixture.tenant',s::text,true);
 PERFORM set_config('fixture.role','admin_escola',true);
 PERFORM set_config('fixture.live','true',true);
 SET LOCAL ROLE authenticated;
 v:=public.school_timetable_planning_snapshot_v1(s,y);
 IF jsonb_array_length(v->'needs')<>1 OR v->'needs'->0->>'professor_id'<>academic::text
 OR jsonb_array_length(v->'occupied')<>1 OR v->'occupied'->0->>'turma_id'<>protected_t::text
 OR v->'occupied'->0->>'professor_id'<>academic::text OR v->'occupied'->0->>'sala_id'<>r::text
 OR (v->>'unknownTeacherLessons')::int<>0 OR (v->>'unknownRoomLessons')::int<>0
 OR jsonb_array_length(v->'availability')<>1 OR (v->'faculty'->0->>'tempos')::int<>6 OR (v->'faculty'->0->>'minutos')::int<>270
 THEN RAISE EXCEPTION 'INVALID_SNAPSHOT %',v; END IF;
 BEGIN PERFORM public.school_timetable_planning_snapshot_v1(foreign_school,y);RAISE EXCEPTION 'FOREIGN_ACCEPTED';EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 PERFORM set_config('fixture.live','false',true);
 BEGIN PERFORM public.school_timetable_planning_snapshot_v1(s,y);RAISE EXCEPTION 'REVOKED_ACCEPTED';EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 RESET ROLE;
 PERFORM set_config('fixture.live','true',true);
 UPDATE public.escola_users SET papel='secretaria_financeiro' WHERE user_id=actor AND escola_id=s;
 SET LOCAL ROLE authenticated;
 BEGIN PERFORM public.school_timetable_planning_snapshot_v1(s,y);RAISE EXCEPTION 'NARROW_ROLE_ACCEPTED';EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 RESET ROLE;
 IF (SELECT count(*) FROM public.horario_versoes WHERE escola_id=s)<>1 OR (SELECT count(*) FROM public.quadro_horarios WHERE escola_id=s)<>1
 OR has_function_privilege('anon','public.school_timetable_planning_snapshot_v1(uuid,uuid)','EXECUTE')
 THEN RAISE EXCEPTION 'PLANNING_MUTATION_OR_PUBLIC_GRANT'; END IF;
END $test$;
ROLLBACK;
SELECT 'PASS: planning snapshot, exact teacher workload, reserved drafts, signed-scope doubles and read-only';
