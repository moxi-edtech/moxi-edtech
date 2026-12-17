BEGIN;
DO $test$
DECLARE s uuid:=gen_random_uuid(); y uuid:=gen_random_uuid(); c uuid:=gen_random_uuid(); cl uuid:=gen_random_uuid(); t uuid:=gen_random_uuid(); p uuid:=gen_random_uuid(); stale uuid:=gen_random_uuid(); d uuid:=gen_random_uuid(); mx uuid:=gen_random_uuid(); actor uuid:=gen_random_uuid(); v uuid:=gen_random_uuid(); v2 uuid:=gen_random_uuid(); published uuid:=gen_random_uuid(); other uuid:=gen_random_uuid(); slot uuid:=gen_random_uuid(); result jsonb; items jsonb; snapshot jsonb;
BEGIN
 INSERT INTO public.escolas VALUES(s,'activa',true,false,true,'{}');
 INSERT INTO public.anos_letivos(id,escola_id,ano,ativo,data_inicio,data_fim) VALUES(y,s,2025,true,current_date-30,current_date+30);
 INSERT INTO public.turmas(id,escola_id,ano_letivo,session_id,ano_letivo_id,curso_id,classe_id,nome,turno,status_fecho) VALUES
 (t,s,2025,y,y,c,cl,'Noite','N','ABERTO'),(p,s,2025,y,y,c,cl,'Publicada','M','ABERTO'),
 (stale,s,2025,gen_random_uuid(),y,c,cl,'Outra sessão','N','ABERTO');
 INSERT INTO public.curso_matriz(id,escola_id,disciplina_id,entra_no_horario,carga_horaria_semanal) VALUES(mx,s,d,true,3);
 INSERT INTO public.turma_disciplinas(escola_id,turma_id,curso_matriz_id,entra_no_horario,carga_horaria_semanal)
 VALUES(s,t,mx,true,3),(s,p,mx,true,3),(s,stale,mx,true,3);
 INSERT INTO public.horario_slots(escola_id,turno_id,dia_semana,inicio,fim,is_intervalo) VALUES(s,'matinal',1,'08:00','09:00',false),(s,'noite',1,'20:00','20:20',true);
 INSERT INTO public.horario_versoes(id,escola_id,turma_id,status) VALUES(v,s,t,'draft'),(v2,s,p,'draft'),(published,s,p,'publicada');
 INSERT INTO public.quadro_horarios(escola_id,turma_id,versao_id,disciplina_id,slot_id) VALUES(s,p,published,d,slot);
 snapshot:=klasse_private.school_operational_readiness_core(s,2025,true);
 IF (snapshot->'metrics'->>'horario_required_turmas')::int<>2 OR (snapshot->'metrics'->>'turmas_publicadas')::int<>1
 OR (snapshot->'badges'->>'slots_ok')::boolean IS DISTINCT FROM false
 OR jsonb_array_length(snapshot->'resolution'->'timetables')<>1
 OR snapshot->'resolution'->'timetables'->0->>'id'<>t::text
 THEN RAISE EXCEPTION 'TIMETABLE_SCOPE_MISMATCH %',snapshot; END IF;
 INSERT INTO public.horario_slots(escola_id,turno_id,dia_semana,inicio,fim,is_intervalo) VALUES(s,'noite',1,'18:00','19:00',false);
 INSERT INTO public.profiles VALUES(actor,NULL,'admin_escola');
 INSERT INTO public.escola_users(escola_id,user_id,papel) VALUES(s,actor,'admin_escola');
 PERFORM set_config('fixture.actor',actor::text,true);
 PERFORM set_config('fixture.tenant',s::text,true);
 PERFORM set_config('fixture.role','admin_escola',true);
 PERFORM set_config('fixture.live','true',true);
 items:=jsonb_build_array(jsonb_build_object('disciplina_id',d,'slot_id',slot));
 SET LOCAL ROLE authenticated;
 BEGIN PERFORM public.upsert_quadro_horarios_versao_atomic(s,p,v2,items,true,true); RAISE EXCEPTION 'EXISTING_PUBLICATION_CHANGED'; EXCEPTION WHEN serialization_failure THEN NULL; END;
 BEGIN PERFORM public.upsert_quadro_horarios_versao_atomic(other,t,v,items,true,true); RAISE EXCEPTION 'CROSS_TENANT_WRITE'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 result:=public.upsert_quadro_horarios_versao_atomic(s,t,v,items,false,true);
 IF result->>'inserted'<>'1' THEN RAISE EXCEPTION 'DRAFT_SAVE_FAILED'; END IF;
 result:=public.upsert_quadro_horarios_versao_atomic(s,t,v,items,true,true);
 IF result->>'published_id'<>v::text THEN RAISE EXCEPTION 'PUBLISH_FAILED'; END IF;
 BEGIN PERFORM public.upsert_quadro_horarios_versao_atomic(s,t,v,items,true,true); RAISE EXCEPTION 'DUPLICATE_PUBLISH'; EXCEPTION WHEN serialization_failure THEN NULL; END;
 RESET ROLE;
 IF NOT EXISTS(SELECT 1 FROM public.horario_versoes WHERE id=published AND status='publicada')
 OR NOT EXISTS(SELECT 1 FROM public.quadro_horarios WHERE versao_id=published AND slot_id=slot)
 THEN RAISE EXCEPTION 'PUBLISHED_GRID_MUTATED'; END IF;
END $test$;
ROLLBACK;
SELECT 'PASS: exact session, per-shift slots, first publication, protected published grid, tenant scope';
