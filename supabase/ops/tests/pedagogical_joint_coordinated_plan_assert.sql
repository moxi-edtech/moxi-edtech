-- P0: a superseded official overlap is not a conflict in the next version.
\if :{?joint_actor_role}
\else
\set joint_actor_role diretor_pedagogico
\endif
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
-- Use new class rows, rather than changing assignments in unrelated fixture classes.
INSERT INTO public.turmas
SELECT (jsonb_populate_record(NULL::public.turmas,to_jsonb(t)||jsonb_build_object(
  'id',x.id,'nome',x.nome,'turma_codigo',x.nome,'status_validacao','ativo','status_fecho','ABERTO'))).*
FROM public.turmas t CROSS JOIN (VALUES ('a7000000-0000-4000-8000-000000000096'::uuid,'P0-A'),('a7000000-0000-4000-8000-000000000097'::uuid,'P0-B'),('07830000-0000-4000-8000-000000000001'::uuid,'P0-C')) x(id,nome)
WHERE t.escola_id='a7000000-0000-4000-8000-000000000001' AND t.id='a7000000-0000-4000-8000-000000000005';
INSERT INTO public.escola_turma_polos(escola_id,turma_id,ano_letivo,polo_id)
SELECT p.escola_id,x.id,p.ano_letivo,p.polo_id FROM public.escola_turma_polos p
CROSS JOIN (VALUES ('a7000000-0000-4000-8000-000000000096'::uuid),('a7000000-0000-4000-8000-000000000097'::uuid),('07830000-0000-4000-8000-000000000001'::uuid)) x(id)
WHERE p.turma_id='a7000000-0000-4000-8000-000000000005' AND p.escola_id='a7000000-0000-4000-8000-000000000001' ON CONFLICT DO NOTHING;
INSERT INTO public.turma_disciplinas(escola_id,turma_id,curso_matriz_id)
SELECT escola_id,id,'a7000000-0000-4000-8000-000000000014'::uuid FROM public.turmas
WHERE id IN ('a7000000-0000-4000-8000-000000000096','a7000000-0000-4000-8000-000000000097','07830000-0000-4000-8000-000000000001') ON CONFLICT DO NOTHING;
INSERT INTO public.profiles(user_id,role) VALUES('07830000-0000-4000-8000-000000000081','professor');
INSERT INTO public.escola_users(escola_id,user_id,papel) VALUES('a7000000-0000-4000-8000-000000000001','07830000-0000-4000-8000-000000000081','professor');
INSERT INTO public.teachers(id,escola_id,profile_id,nome_completo,carga_horaria_maxima,turnos_disponiveis) VALUES('07830000-0000-4000-8000-000000000091','a7000000-0000-4000-8000-000000000001','07830000-0000-4000-8000-000000000081','Fixture EF teacher',20,ARRAY['Manhã']);
INSERT INTO public.professores(id,escola_id,profile_id) VALUES('07830000-0000-4000-8000-000000000101','a7000000-0000-4000-8000-000000000001','07830000-0000-4000-8000-000000000081');
-- Distinct synthetic offerings and weekly slots; mirror the incident structure,
-- never copy the real school's staff IDs or write its timetable.
INSERT INTO public.disciplinas_catalogo(id,escola_id,nome) VALUES
 ('07830000-0000-4000-8000-000000000011','a7000000-0000-4000-8000-000000000001','Fixture Portuguese'),
 ('07830000-0000-4000-8000-000000000012','a7000000-0000-4000-8000-000000000001','Fixture Mathematics'),
 ('07830000-0000-4000-8000-000000000013','a7000000-0000-4000-8000-000000000001','Fixture Physical Education');
INSERT INTO public.curso_matriz(id,escola_id,curso_id,classe_id,curso_curriculo_id,disciplina_id,carga_horaria_semanal,ativo,entra_no_horario)
SELECT x.id,m.escola_id,m.curso_id,m.classe_id,m.curso_curriculo_id,x.disciplina,3,true,true
FROM public.curso_matriz m CROSS JOIN (VALUES
 ('07830000-0000-4000-8000-000000000021'::uuid,'07830000-0000-4000-8000-000000000011'::uuid),
 ('07830000-0000-4000-8000-000000000022'::uuid,'07830000-0000-4000-8000-000000000012'::uuid),
 ('07830000-0000-4000-8000-000000000023'::uuid,'07830000-0000-4000-8000-000000000013'::uuid)
) x(id,disciplina) WHERE m.id='a7000000-0000-4000-8000-000000000014';
INSERT INTO public.turma_disciplinas(escola_id,turma_id,curso_matriz_id)
SELECT m.escola_id,t.id,m.id FROM public.curso_matriz m CROSS JOIN public.turmas t
WHERE m.id IN ('07830000-0000-4000-8000-000000000021','07830000-0000-4000-8000-000000000022','07830000-0000-4000-8000-000000000023')
 AND t.id IN ('a7000000-0000-4000-8000-000000000096','a7000000-0000-4000-8000-000000000097','07830000-0000-4000-8000-000000000001');
INSERT INTO public.horario_slots(id,escola_id,turno_id,dia_semana,ordem,inicio,fim,is_intervalo)
SELECT ('07830000-0000-4000-8000-'||lpad(i::text,12,'0'))::uuid,'a7000000-0000-4000-8000-000000000001','matinal',d,n,h::time,h::time+interval '45 minutes',false
FROM (VALUES (31,4,1,'07:30'),(32,4,2,'08:20'),(33,4,3,'09:10'),(34,4,4,'10:00'),
             (35,5,1,'07:30'),(36,5,2,'08:20'),(37,5,3,'09:10'),(38,5,4,'10:00'),(39,5,5,'10:50')) x(i,d,n,h);
-- Owner-only test wrapper exposes no persistent privileges. It models a
-- trusted future planner calling the private apply contract in the same txn.
CREATE FUNCTION pg_temp.call_repair(s uuid,y uuid,b uuid,m uuid,p uuid,a uuid,expected jsonb,moves jsonb)
RETURNS jsonb LANGUAGE sql SECURITY DEFINER SET search_path='' AS $test$
 SELECT internal.pedagogical_joint_coordinated_apply_v1(s,y,b,m,p,a,expected,moves)
$test$;

SELECT set_config('request.jwt.claim.role','authenticated',true),
 set_config('request.jwt.claims','{"role":"authenticated","sub":"a7000000-0000-4000-8000-000000000020","session_id":"a7000000-0000-4000-8000-000000000098"}',true);
SELECT set_config('fixture.tenant','a7000000-0000-4000-8000-000000000001',true),set_config('fixture.live','true',true),set_config('fixture.role','diretor_pedagogico',true),set_config('fixture.joint_actor_role',:'joint_actor_role',true),set_config('fixture.actor','a7000000-0000-4000-8000-000000000020',true),set_config('request.jwt.claim.sub','a7000000-0000-4000-8000-000000000020',true);


DO $acl$ BEGIN
 IF has_function_privilege('authenticated','internal.pedagogical_joint_coordinated_apply_v1(uuid,uuid,uuid,uuid,uuid,uuid,jsonb,jsonb)','EXECUTE')
 THEN RAISE EXCEPTION 'private repair callable directly'; END IF;
END $acl$;
SET LOCAL ROLE authenticated;
DO $fixture$
DECLARE s CONSTANT uuid:='a7000000-0000-4000-8000-000000000001'; y CONSTANT uuid:='a7000000-0000-4000-8000-000000000003';
 a CONSTANT uuid:='a7000000-0000-4000-8000-000000000096'; b CONSTANT uuid:='a7000000-0000-4000-8000-000000000097';
 c CONSTANT uuid:='07830000-0000-4000-8000-000000000001'; m CONSTANT uuid:='a7000000-0000-4000-8000-000000000014';
 h CONSTANT uuid:='a7000000-0000-4000-8000-000000000013'; p CONSTANT uuid:='a7000000-0000-4000-8000-000000000100';
 ep CONSTANT uuid:='07830000-0000-4000-8000-000000000101'; pm CONSTANT uuid:='07830000-0000-4000-8000-000000000023'; pt CONSTANT uuid:='07830000-0000-4000-8000-000000000011';
 ma CONSTANT uuid:='07830000-0000-4000-8000-000000000012'; ef CONSTANT uuid:='07830000-0000-4000-8000-000000000013';
 room CONSTANT uuid:='a7000000-0000-4000-8000-000000000032';
 s31 CONSTANT uuid:='07830000-0000-4000-8000-000000000031'; s32 CONSTANT uuid:='07830000-0000-4000-8000-000000000032';
 s33 CONSTANT uuid:='07830000-0000-4000-8000-000000000033'; s34 CONSTANT uuid:='07830000-0000-4000-8000-000000000034';
 s35 CONSTANT uuid:='07830000-0000-4000-8000-000000000035'; s36 CONSTANT uuid:='07830000-0000-4000-8000-000000000036';
 s37 CONSTANT uuid:='07830000-0000-4000-8000-000000000037'; s38 CONSTANT uuid:='07830000-0000-4000-8000-000000000038';
 s39 CONSTANT uuid:='07830000-0000-4000-8000-000000000039';
 snap jsonb; raw jsonb; official_a uuid; official_b uuid; official_c uuid; draft_b uuid;
 plan jsonb; expected jsonb; moves jsonb; preview jsonb; repaired jsonb; original_rows jsonb;
 self_service CONSTANT boolean:=EXISTS (SELECT 1 FROM pg_catalog.pg_proc f JOIN pg_catalog.pg_namespace n ON n.oid=f.pronamespace
   WHERE n.nspname='internal' AND f.proname='pick_joint_repair_moves_v1' AND f.pronargs=2);
BEGIN
 PERFORM public.assign_professor_turma_disciplina_atomic(s,a,m,p);
 PERFORM public.assign_professor_turma_disciplina_atomic(s,b,pm,ep);
 PERFORM public.assign_professor_turma_disciplina_atomic(s,c,pm,ep);
 SET CONSTRAINTS ALL IMMEDIATE; SET CONSTRAINTS ALL DEFERRED;
 -- Source of the three History periods and unrelated room reservation.
 SELECT jsonb_agg(jsonb_build_object('slot_id',i.slot,'disciplina_id',i.subj,'professor_id',i.teacher,'sala_id',i.room))
 INTO raw FROM (VALUES (s31,h,p,NULL::uuid),(s32,h,p,NULL::uuid),(s35,h,p,NULL::uuid),(s39,ma,NULL::uuid,room)) i(slot,subj,teacher,room);
 snap:=public.pedagogical_timetable_editor_v1(s,a,y);
 official_a:=(public.upsert_quadro_horarios_versao_atomic(s,a,y,snap->>'revision',raw,true)->>'official_id')::uuid;
 snap:=public.pedagogical_timetable_editor_v1(s,c,y);
 raw:=jsonb_build_array(jsonb_build_object('slot_id',s35,'disciplina_id',ef,'professor_id',ep));
 official_c:=(public.upsert_quadro_horarios_versao_atomic(s,c,y,snap->>'revision',raw,true)->>'official_id')::uuid;
 -- The target official contains courses that the unrelated draft omits.
 SELECT jsonb_agg(jsonb_build_object('slot_id',i.slot,'disciplina_id',i.subj,'professor_id',i.teacher,'aula_conjunta_turma_id',i.peer))
 INTO raw FROM (VALUES (s33,h,NULL::uuid,NULL::uuid),(s34,h,NULL::uuid,NULL::uuid),(s31,pt,NULL::uuid,NULL::uuid),
     (s32,ma,NULL::uuid,NULL::uuid),(s35,ef,ep,c)) i(slot,subj,teacher,peer);
 IF self_service THEN
   raw:=raw||jsonb_build_array(jsonb_build_object('slot_id',s39,'disciplina_id',ma));
 END IF;
 snap:=public.pedagogical_timetable_editor_v1(s,b,y);
 official_b:=(public.upsert_quadro_horarios_versao_atomic(s,b,y,snap->>'revision',raw,true)->>'official_id')::uuid;
 -- Three History slots match the anchor; an unrelated room clash stays draft.
 SELECT jsonb_agg(jsonb_build_object('slot_id',i.slot,'disciplina_id',i.subj,'sala_id',i.room))
 INTO raw FROM (VALUES (s31,h,NULL::uuid),(s32,h,NULL::uuid),(s35,h,NULL::uuid),(s39,pt,room)) i(slot,subj,room);
 snap:=public.pedagogical_timetable_editor_v1(s,b,y);
 draft_b:=(public.upsert_quadro_horarios_versao_atomic(s,b,y,snap->>'revision',raw,false)->>'draft_id')::uuid;
 IF current_setting('fixture.joint_actor_role',true)='diretor' THEN
   RESET ROLE;
   UPDATE public.escola_users SET papel='diretor' WHERE escola_id=s AND user_id=auth.uid();
   SET LOCAL ROLE authenticated;
   PERFORM set_config('fixture.role','diretor',true);
 END IF;
 plan:=public.pedagogical_joint_first_assignment_v1(s,b,m,p);
 IF plan IS NULL OR jsonb_array_length(plan)<>3 THEN RAISE EXCEPTION 'fixture missing three matches: %',plan; END IF;
 BEGIN
  PERFORM public.pedagogical_joint_first_assignment_v1(s,b,m,p,plan);
  RAISE EXCEPTION 'legacy unexpectedly passed';
 EXCEPTION WHEN check_violation THEN IF SQLERRM NOT LIKE 'HORARIO_CONFLICT%' THEN RAISE; END IF;
 END;
 SELECT jsonb_object_agg(id::text,public.pedagogical_timetable_editor_v1(s,id,y)->>'revision')
 INTO expected FROM unnest(ARRAY[a,b,c]) id;
 SELECT jsonb_agg(jsonb_build_object('turma_id',q.turma_id,'item_id',q.id,'destination',i.new_slot) ORDER BY q.id)
 INTO moves FROM (VALUES (b,s31,s33),(b,s32,s34),(b,s35,s37),(c,s35,s37)) i(turma,old_slot,new_slot)
 JOIN public.quadro_horarios q ON q.escola_id=s AND q.turma_id=i.turma AND q.slot_id=i.old_slot
  AND q.versao_id=CASE WHEN i.turma=b THEN official_b ELSE official_c END;
 SELECT jsonb_agg(to_jsonb(q) ORDER BY q.id) INTO original_rows FROM public.quadro_horarios q WHERE q.versao_id IN(official_b,official_c);
 BEGIN
   PERFORM pg_temp.call_repair(s,y,b,m,p,a,expected - b::text,moves);
   RAISE EXCEPTION 'stale repair accepted';
 EXCEPTION WHEN SQLSTATE 'PT409' THEN IF SQLERRM<>'JOINT_REPAIR_STALE' THEN RAISE; END IF;
 END;
 BEGIN
   PERFORM pg_temp.call_repair(s,y,b,m,p,a,expected-c::text,
     (SELECT jsonb_agg(x) FROM jsonb_array_elements(moves) x WHERE x->>'turma_id'<>c::text));
   RAISE EXCEPTION 'split shared lesson accepted';
 EXCEPTION WHEN SQLSTATE 'PT409' THEN IF SQLERRM <> 'JOINT_REPAIR_SHARED_PEER_CHANGED' THEN RAISE; END IF;
 END;
 -- None of these denied reads may look like an empty proposal.
 IF current_setting('fixture.role',true)='diretor' THEN
   RESET ROLE;
   UPDATE auth.sessions SET not_after=now()-interval '1 minute' WHERE id='a7000000-0000-4000-8000-000000000098';
   SET LOCAL ROLE authenticated;
   PERFORM set_config('fixture.live','false',true);
   BEGIN
     PERFORM public.pedagogical_joint_coordinated_v1(s,b,m,p);
     RAISE EXCEPTION 'expired director session accepted';
   EXCEPTION WHEN insufficient_privilege THEN NULL;
   END;
   RESET ROLE;
   UPDATE auth.sessions SET not_after=now()+interval '1 hour' WHERE id='a7000000-0000-4000-8000-000000000098';
   SET LOCAL ROLE authenticated;
   PERFORM set_config('fixture.live','true',true);
   BEGIN
     PERFORM public.pedagogical_joint_first_assignment_v1('a7000000-0000-4000-8000-000000000002',b,m,p);
     RAISE EXCEPTION 'cross-school joint preview accepted';
   EXCEPTION WHEN insufficient_privilege THEN NULL;
   END;
 END IF;
 IF self_service THEN
   -- Disposable fixture only. Model a legacy timetable whose official
   -- Mathematics cell is blank but whose two ownership records already agree.
   -- A different class teaches that period with the same teacher.
   RESET ROLE;
   SET LOCAL session_replication_role=replica;
   UPDATE public.turma_disciplinas SET professor_id=ep
   WHERE escola_id=s AND turma_id=b AND curso_matriz_id='07830000-0000-4000-8000-000000000022';
   INSERT INTO public.turma_disciplinas_professores(escola_id,turma_id,disciplina_id,professor_id)
   VALUES(s,b,ma,ep);
   UPDATE public.quadro_horarios SET professor_id=ep
   WHERE escola_id=s AND versao_id=official_a AND slot_id=s39 AND disciplina_id=ma;
   SET LOCAL session_replication_role=origin;
   SET LOCAL ROLE authenticated;
 END IF;
 IF self_service THEN
   -- Scale only the read-path fixture: 26 classes, 25 active 45-minute
   -- cells each for the 23 background classes, no staff or room conflicts.
   -- None of these synthetic rows is carried into the writer proof below.
   DECLARE
     bench_start timestamptz;
     bench_preview jsonb;
     bench_rows bigint;
   BEGIN
     RESET ROLE;
     SET LOCAL session_replication_role=replica;
     INSERT INTO public.turmas
       SELECT (jsonb_populate_record(NULL::public.turmas,to_jsonb(t)||jsonb_build_object(
         'id',md5('qa840-bench-turma-'||i)::uuid,'nome','QA840-'||i,'turma_codigo','QA840-'||i))).*
       FROM public.turmas t CROSS JOIN generate_series(1,23) i
       WHERE t.id=a AND t.escola_id=s;
     INSERT INTO public.turma_disciplinas(escola_id,turma_id,curso_matriz_id)
       SELECT s,md5('qa840-bench-turma-'||i)::uuid,m FROM generate_series(1,23) i;
     -- Add free 45-minute normal times; never overwrite the fixture's
     -- established grid or insert an overlapping slot in the same shift.
     INSERT INTO public.horario_slots(id,escola_id,turno_id,dia_semana,ordem,inicio,fim,is_intervalo)
       SELECT md5('qa840-bench-slot-'||day||'-'||i)::uuid,s,'matinal',day,100+i,starts,starts+interval '45 minutes',false
       FROM (SELECT day,i,(time '07:00'+(i-1)*interval '50 minutes') starts
         FROM generate_series(1,6) day CROSS JOIN generate_series(1,6) i) x
       WHERE NOT EXISTS(SELECT 1 FROM public.horario_slots old
         WHERE old.escola_id=s AND old.turno_id='matinal' AND old.dia_semana=day AND old.retired_at IS NULL
          AND old.inicio<starts+interval '45 minutes' AND starts<old.fim);
     INSERT INTO public.horario_versoes(id,escola_id,turma_id,status)
       SELECT md5('qa840-bench-version-'||i)::uuid,s,md5('qa840-bench-turma-'||i)::uuid,'publicada'
       FROM generate_series(1,23) i;
     INSERT INTO public.quadro_horarios(escola_id,turma_id,versao_id,slot_id,disciplina_id)
       SELECT s,md5('qa840-bench-turma-'||i)::uuid,md5('qa840-bench-version-'||i)::uuid,slot.id,h
       FROM generate_series(1,23) i CROSS JOIN LATERAL (
         SELECT hs.id FROM public.horario_slots hs WHERE hs.escola_id=s AND hs.turno_id='matinal'
           AND hs.retired_at IS NULL AND NOT coalesce(hs.is_intervalo,false)
           AND hs.fim-hs.inicio=interval '45 minutes'
         ORDER BY hs.dia_semana,hs.inicio,hs.id LIMIT 25) slot;
     GET DIAGNOSTICS bench_rows=ROW_COUNT;
     IF bench_rows<>575 THEN RAISE EXCEPTION 'benchmark expected 575 background lessons, received %',bench_rows; END IF;
     SET LOCAL session_replication_role=origin;
     SET LOCAL ROLE authenticated;
     bench_start:=clock_timestamp();
     bench_preview:=public.pedagogical_joint_coordinated_v1(s,b,m,p);
     IF bench_preview->>'confirmation' IS NULL OR jsonb_array_length(bench_preview->'alteracoes')<>5
     THEN RAISE EXCEPTION 'representative read failed to plan all five moves'; END IF;
     RAISE NOTICE 'QA840 BENCHMARK role=% background_classes=23 background_lessons=% planner_ms=%',
       current_setting('fixture.role',true),bench_rows,round(extract(epoch from clock_timestamp()-bench_start)*1000,2);
     RAISE EXCEPTION USING ERRCODE='PZ840',MESSAGE='rollback synthetic benchmark rows';
   EXCEPTION WHEN SQLSTATE 'PZ840' THEN NULL;
   END;
 END IF;
 preview:=public.pedagogical_joint_coordinated_v1(s,b,m,p);
 IF preview->>'confirmation' IS NULL OR jsonb_array_length(preview->'alteracoes') IS DISTINCT FROM (CASE WHEN self_service THEN 5 ELSE 4 END)
 THEN RAISE EXCEPTION 'planner did not find all coordinated moves: %',preview; END IF;
 IF self_service AND (
    NOT EXISTS(SELECT 1 FROM jsonb_array_elements(preview->'alteracoes') x
      WHERE x->>'disciplina'='Fixture Mathematics' AND x->>'dia_antes'='5' AND (x->>'inicio_antes')::time='10:50'::time)
    OR NOT EXISTS(SELECT 1 FROM public.quadro_horarios
      WHERE escola_id=s AND versao_id=official_b AND slot_id=s39 AND disciplina_id=ma AND professor_id IS NULL)
 ) THEN RAISE EXCEPTION 'preview must expose the inferred Mathematics conflict without writing'; END IF;
 IF self_service THEN
   DECLARE
     blocked_day integer;
     blocked_start time;
     blocked_end time;
     restricted_preview jsonb;
   BEGIN
     SELECT (x->>'dia_depois')::int,(x->>'inicio_depois')::time,(x->>'fim_depois')::time
       INTO STRICT blocked_day,blocked_start,blocked_end
     FROM jsonb_array_elements(preview->'alteracoes') x
     WHERE x->>'disciplina'='Fixture Physical Education' LIMIT 1;
     RESET ROLE;
     INSERT INTO public.professor_disponibilidade(escola_id,professor_id,dia_semana,periodo_inicio,periodo_fim,tipo)
     VALUES(s,ep,blocked_day,blocked_start,blocked_end,'indisponivel');
     SET LOCAL ROLE authenticated;
     restricted_preview:=public.pedagogical_joint_coordinated_v1(s,b,m,p);
     IF restricted_preview->>'confirmation' IS NOT NULL AND EXISTS(
       SELECT 1 FROM jsonb_array_elements(restricted_preview->'alteracoes') x
       WHERE x->>'disciplina' IN ('Fixture Physical Education','Fixture Mathematics')
         AND (x->>'dia_depois')::int=blocked_day
         AND (x->>'inicio_depois')::time<blocked_end AND (x->>'fim_depois')::time>blocked_start
     ) THEN RAISE EXCEPTION 'planner offered a destination rejected by teacher availability'; END IF;
     RAISE NOTICE 'QA840 unavailable destination excluded; alternative or safe refusal';
     RAISE EXCEPTION USING ERRCODE='PZ840',MESSAGE='rollback synthetic availability restriction';
   EXCEPTION WHEN SQLSTATE 'PZ840' THEN NULL;
   END;
 END IF;
 IF public.pedagogical_joint_coordinated_v1(s,b,m,p) IS DISTINCT FROM preview
 THEN RAISE EXCEPTION 'planner unstable across identical reads'; END IF;
 BEGIN
   PERFORM public.pedagogical_joint_coordinated_v1(s,b,m,p,repeat('0',32));
   RAISE EXCEPTION 'forged digest accepted';
 EXCEPTION WHEN SQLSTATE 'PT409' THEN IF SQLERRM<>'JOINT_REPAIR_STALE' THEN RAISE; END IF;
 END;
 repaired:=public.pedagogical_joint_coordinated_v1(s,b,m,p,preview->>'confirmation');
 IF (repaired->>'joint_slots')::int<>3 THEN RAISE EXCEPTION 'repair did not publish three periods %',repaired; END IF;
 SELECT public.pedagogical_timetable_editor_v1(s,b,y) INTO snap;
 IF snap->>'official_id' IS DISTINCT FROM repaired->'published'->>b::text
  OR snap->>'draft_id' IS DISTINCT FROM draft_b::text THEN RAISE EXCEPTION 'repair published the wrong version %',snap; END IF;
 IF (SELECT jsonb_agg(to_jsonb(q) ORDER BY q.id) FROM public.quadro_horarios q WHERE q.versao_id IN(official_b,official_c))
     IS DISTINCT FROM original_rows THEN RAISE EXCEPTION 'archived lessons rewritten'; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.quadro_horarios WHERE escola_id=s AND versao_id=draft_b AND slot_id=s39 AND disciplina_id=pt AND sala_id=room)
 THEN RAISE EXCEPTION 'unrelated draft changes lost'; END IF;
 IF current_setting('fixture.role',true)='diretor' AND (
   SELECT count(*) FROM public.quadro_horarios q WHERE q.escola_id=s AND q.versao_id=draft_b
      AND q.professor_id=p AND q.disciplina_id=h AND q.aula_conjunta_turma_id=a
 )<>3 THEN RAISE EXCEPTION 'director write did not synchronise the preserved draft'; END IF;
 IF EXISTS(SELECT 1 FROM public.quadro_horarios WHERE escola_id=s AND versao_id=(repaired->'published'->>b::text)::uuid AND slot_id=s39)
 THEN RAISE EXCEPTION 'unrelated draft edits leaked to official'; END IF;
 IF (SELECT count(*) FROM public.quadro_horarios q WHERE q.escola_id=s AND q.versao_id=(repaired->'published'->>b::text)::uuid
    AND q.professor_id=p AND q.disciplina_id=h AND q.aula_conjunta_turma_id=a AND q.slot_id IN (s31,s32,s35))<>3
 THEN RAISE EXCEPTION 'the published History link is incomplete'; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.quadro_horarios q JOIN public.quadro_horarios peer
    ON peer.escola_id=q.escola_id AND peer.turma_id=q.aula_conjunta_turma_id AND peer.disciplina_id=q.disciplina_id
     AND peer.professor_id=q.professor_id AND peer.slot_id=q.slot_id
    WHERE q.escola_id=s AND q.versao_id=(repaired->'published'->>b::text)::uuid
      AND peer.versao_id=(repaired->'published'->>c::text)::uuid AND q.slot_id<>s35 AND q.disciplina_id=ef)
 THEN RAISE EXCEPTION 'physical education no longer shared'; END IF;
 IF (SELECT count(*) FROM public.horario_versoes WHERE escola_id=s AND id IN(official_b,official_c) AND status='arquivada')<>2
 THEN RAISE EXCEPTION 'history versions were not archived'; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.turma_disciplinas WHERE escola_id=s AND turma_id=b AND curso_matriz_id=m AND professor_id=p)
 OR NOT EXISTS(SELECT 1 FROM public.turma_disciplinas_professores WHERE escola_id=s AND turma_id=b AND disciplina_id=h AND professor_id=p)
 THEN RAISE EXCEPTION 'teacher authority not synchronized'; END IF;
END $fixture$;
RESET ROLE;
ROLLBACK;
SELECT 'PASS: canonical assignment and coordinated official publication preserve the working draft';
