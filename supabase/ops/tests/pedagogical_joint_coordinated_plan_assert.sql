-- P0: a superseded official overlap is not a conflict in the next version.
\if :{?joint_actor_role}
\else
\set joint_actor_role diretor_pedagogico
\endif
\if :{?joint_authority_installed}
\else
\set joint_authority_installed false
\endif
\if :{?compare_warp_moves}
\else
\set compare_warp_moves false
\endif
\if :{?joint_seed_only}
\else
\set joint_seed_only false
\endif
\if :{?profile_warp_rpc}
\else
\set profile_warp_rpc false
\endif
BEGIN;
\if :profile_warp_rpc
DO $profile_guard$ BEGIN
  IF current_setting('server_version_num')::int NOT BETWEEN 170000 AND 179999
     OR current_database() NOT IN ('setup_resolution_fixture','setup_resolution_warp_profile_fixture') THEN
    RAISE EXCEPTION 'Warp RPC profile requires a dedicated disposable PG17 fixture';
  END IF;
END $profile_guard$;
SET LOCAL track_functions='all';
\ir pedagogical_joint_coordinated_rpc_profile.sql
\endif
SELECT set_config('test.profile_warp_rpc', :'profile_warp_rpc', true);
SELECT set_config('test.joint_seed_only', :'joint_seed_only', true);
DO $seed_guard$
BEGIN
  IF current_setting('test.joint_seed_only')='true'
     AND current_database() <> 'setup_resolution_warp_concurrency_fixture'
  THEN RAISE EXCEPTION 'seed-only requires the dedicated disposable concurrency fixture'; END IF;
END $seed_guard$;
SELECT set_config('test.joint_authority_installed', :'joint_authority_installed', true),
 set_config('test.compare_warp_moves', :'compare_warp_moves', true);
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
-- Distinct synthetic subjects and session IDs; no director changes roles.
INSERT INTO auth.users(id) VALUES('07830000-0000-4000-8000-000000000201'),('07830000-0000-4000-8000-000000000203'),('a7000000-0000-4000-8000-000000000080') ON CONFLICT DO NOTHING;
INSERT INTO auth.sessions(id,user_id,not_after) VALUES
 ('07830000-0000-4000-8000-000000000202','07830000-0000-4000-8000-000000000201',now()+interval '1 hour'),
 ('07830000-0000-4000-8000-000000000204','07830000-0000-4000-8000-000000000203',now()+interval '1 hour'),
 ('07830000-0000-4000-8000-000000000205','a7000000-0000-4000-8000-000000000080',now()+interval '1 hour');
INSERT INTO public.profiles(user_id,role) VALUES ('07830000-0000-4000-8000-000000000201','diretor'),('07830000-0000-4000-8000-000000000203','secretaria');
INSERT INTO public.escola_users(escola_id,user_id,papel) VALUES
 ('a7000000-0000-4000-8000-000000000001','07830000-0000-4000-8000-000000000201','diretor'),
 ('a7000000-0000-4000-8000-000000000001','07830000-0000-4000-8000-000000000203','secretaria');
INSERT INTO public.escola_user_polos(escola_id,user_id,polo_id)
 SELECT escola_id,'07830000-0000-4000-8000-000000000201',polo_id FROM public.escola_user_polos
 WHERE escola_id='a7000000-0000-4000-8000-000000000001' AND user_id='a7000000-0000-4000-8000-000000000020' ON CONFLICT DO NOTHING;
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

-- Fixture only: reach the two private planners without RESET ROLE, which
-- would remove the authenticated caller identity the class authority requires.
CREATE FUNCTION pg_temp.assert_warp_move_equivalence(s uuid,y uuid,b uuid,a uuid,h uuid,p uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $test$
DECLARE baseline jsonb; candidate jsonb;
 starts_at timestamptz;
 baseline_ms double precision[]:=ARRAY[]::double precision[];
 candidate_ms double precision[]:=ARRAY[]::double precision[];
 sample double precision;
 baseline_summary double precision[];
 candidate_summary double precision[];
BEGIN
 IF current_setting('role',true) IS DISTINCT FROM 'authenticated' THEN
   RAISE EXCEPTION 'Warp comparator requires the same authenticated role as the public planner';
 END IF;
 baseline:=internal.warp_test_baseline_moves(s,y,b,a,h,p);
 IF jsonb_typeof(baseline) IS DISTINCT FROM 'array' THEN
   RAISE EXCEPTION 'Warp fixture produced no predecessor move plan';
 END IF;
 IF jsonb_array_length(baseline)<>4 THEN
   RAISE EXCEPTION 'Warp fixture expected four predecessor moves, got %',jsonb_array_length(baseline);
 END IF;
 candidate:=internal.pedagogical_joint_coordinated_moves_v1(s,y,b,a,h,p);
 IF candidate IS DISTINCT FROM baseline THEN
   RAISE EXCEPTION 'Warp move plan differs from the predecessor'
     USING DETAIL=jsonb_build_object('predecessor',baseline,'candidate',candidate)::text;
 END IF;
 -- Warm planner smoke on the same snapshot and authenticated actor. The five
 -- discarded pairs permit plan reuse; AB/BA alternation limits order bias.
 -- This is the move reader only, not an RPC/load or publication benchmark.
 FOR i IN 1..105 LOOP
   FOR j IN 1..2 LOOP
     starts_at:=clock_timestamp();
     IF (i+j)%2=0 THEN
       baseline:=internal.warp_test_baseline_moves(s,y,b,a,h,p);
       sample:=1000*extract(epoch FROM clock_timestamp()-starts_at);
       IF i>5 THEN baseline_ms:=array_append(baseline_ms,sample); END IF;
     ELSE
       candidate:=internal.pedagogical_joint_coordinated_moves_v1(s,y,b,a,h,p);
       sample:=1000*extract(epoch FROM clock_timestamp()-starts_at);
       IF i>5 THEN candidate_ms:=array_append(candidate_ms,sample); END IF;
     END IF;
   END LOOP;
   IF candidate IS DISTINCT FROM baseline THEN
     RAISE EXCEPTION 'Warp move plans differ at benchmark pair %',i;
   END IF;
 END LOOP;
 SELECT percentile_cont(ARRAY[0.0,0.5,0.95,0.99,1.0]::double precision[]) WITHIN GROUP (ORDER BY ms)
   INTO baseline_summary FROM unnest(baseline_ms) AS latency(ms);
 SELECT percentile_cont(ARRAY[0.0,0.5,0.95,0.99,1.0]::double precision[]) WITHIN GROUP (ORDER BY ms)
   INTO candidate_summary FROM unnest(candidate_ms) AS latency(ms);
 RAISE NOTICE 'WARP_PLANNER_BENCH %',jsonb_build_object(
   'actor_role',current_setting('fixture.role',true),
   'pairs',cardinality(baseline_ms),'discarded_pairs',5,
   'stat_order',jsonb_build_array('min','p50','p95','p99','max'),
   'predecessor_ms',baseline_summary,'candidate_ms',candidate_summary,
   'predecessor_samples_ms',baseline_ms,'candidate_samples_ms',candidate_ms
 );
END $test$;

-- Only session claims in the disposable fixture; the installed contract
-- still reads real membership and session rows for each synthetic identity.
CREATE FUNCTION pg_temp.set_joint_fixture_actor(p_actor uuid,p_session uuid,p_role text)
RETURNS void LANGUAGE plpgsql SET search_path='' AS $fixture_actor$
BEGIN
 PERFORM set_config('request.jwt.claims',jsonb_build_object(
   'role','authenticated','sub',p_actor,'session_id',p_session)::text,true);
 PERFORM set_config('request.jwt.claim.sub',p_actor::text,true);
 PERFORM set_config('fixture.actor',p_actor::text,true);
 PERFORM set_config('fixture.role',p_role,true);
END $fixture_actor$;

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
 plan jsonb; expected jsonb; moves jsonb; preview jsonb; alternate_preview jsonb; repaired jsonb; original_rows jsonb;
 v_actor uuid:='a7000000-0000-4000-8000-000000000020'; v_session uuid:='a7000000-0000-4000-8000-000000000098'; v_actor_role text:='diretor_pedagogico';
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
 snap:=public.pedagogical_timetable_editor_v1(s,b,y);
 official_b:=(public.upsert_quadro_horarios_versao_atomic(s,b,y,snap->>'revision',raw,true)->>'official_id')::uuid;
 -- Three History slots match the anchor; an unrelated room clash stays draft.
 SELECT jsonb_agg(jsonb_build_object('slot_id',i.slot,'disciplina_id',i.subj,'sala_id',i.room))
 INTO raw FROM (VALUES (s31,h,NULL::uuid),(s32,h,NULL::uuid),(s35,h,NULL::uuid),(s39,pt,room)) i(slot,subj,room);
 snap:=public.pedagogical_timetable_editor_v1(s,b,y);
 draft_b:=(public.upsert_quadro_horarios_versao_atomic(s,b,y,snap->>'revision',raw,false)->>'draft_id')::uuid;
 IF current_setting('test.joint_seed_only')='true' THEN RETURN; END IF;
 IF current_setting('fixture.joint_actor_role',true)='diretor' THEN
   v_actor:='07830000-0000-4000-8000-000000000201'; v_session:='07830000-0000-4000-8000-000000000202'; v_actor_role:='diretor';
   PERFORM pg_temp.set_joint_fixture_actor(v_actor,v_session,v_actor_role);
 END IF;
 IF current_setting('test.compare_warp_moves')='true' THEN
   PERFORM pg_temp.assert_warp_move_equivalence(s,y,b,a,h,p);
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
   UPDATE auth.sessions SET not_after=now()-interval '1 minute' WHERE id=v_session AND user_id=v_actor;
   SET LOCAL ROLE authenticated;
   PERFORM set_config('fixture.live','false',true);
   BEGIN
     PERFORM public.pedagogical_joint_coordinated_v1(s,b,m,p);
     RAISE EXCEPTION 'expired director session accepted';
   EXCEPTION WHEN insufficient_privilege THEN NULL;
   END;
   RESET ROLE;
   UPDATE auth.sessions SET not_after=now()+interval '1 hour' WHERE id=v_session AND user_id=v_actor;
   SET LOCAL ROLE authenticated;
   PERFORM set_config('fixture.live','true',true);
   BEGIN
     PERFORM public.pedagogical_joint_first_assignment_v1('a7000000-0000-4000-8000-000000000002',b,m,p);
     RAISE EXCEPTION 'cross-school joint preview accepted';
   EXCEPTION WHEN insufficient_privilege THEN NULL;
   END;
 END IF;
 preview:=public.pedagogical_joint_coordinated_v1(s,b,m,p);
 IF preview->>'confirmation' IS NULL OR jsonb_array_length(preview->'alteracoes')<>4
 THEN RAISE EXCEPTION 'planner did not find four coordinated moves: %',preview; END IF;
 IF public.pedagogical_joint_coordinated_v1(s,b,m,p) IS DISTINCT FROM preview
 THEN RAISE EXCEPTION 'planner unstable across identical reads'; END IF;
 BEGIN
   PERFORM public.pedagogical_joint_coordinated_v1(s,b,m,p,repeat('0',32));
   RAISE EXCEPTION 'forged digest accepted';
 EXCEPTION WHEN SQLSTATE 'PT409' THEN IF SQLERRM<>'JOINT_REPAIR_STALE' THEN RAISE; END IF;
 END;
 -- Negative authorization on the same valid plan, before any successful apply.
 BEGIN
   PERFORM public.pedagogical_joint_coordinated_v1('20000000-0000-4000-8000-000000000001',b,m,p,preview->>'confirmation');
   RAISE EXCEPTION 'cross-tenant confirmation accepted';
 EXCEPTION WHEN insufficient_privilege THEN NULL;
 END;
 BEGIN
   PERFORM public.pedagogical_joint_coordinated_v1(s,b,m,p,'invalid-token');
   RAISE EXCEPTION 'malformed confirmation accepted';
 EXCEPTION WHEN invalid_parameter_value THEN NULL;
 END;
 IF public.pedagogical_joint_coordinated_v1(s,b,m,p) IS DISTINCT FROM preview THEN
   RAISE EXCEPTION 'negative authorization changed plan';
 END IF;
 IF current_setting('test.joint_authority_installed')='true' THEN
  -- Schedule content is equal; confirmation is deliberately bound to its actor.
  IF v_actor_role='diretor' THEN
    PERFORM pg_temp.set_joint_fixture_actor('a7000000-0000-4000-8000-000000000020','a7000000-0000-4000-8000-000000000098','diretor_pedagogico');
  ELSE
    PERFORM pg_temp.set_joint_fixture_actor('07830000-0000-4000-8000-000000000201','07830000-0000-4000-8000-000000000202','diretor');
  END IF;
  alternate_preview:=public.pedagogical_joint_coordinated_v1(s,b,m,p);
  IF (alternate_preview-'confirmation') IS DISTINCT FROM (preview-'confirmation')
    OR alternate_preview->>'confirmation' IS NULL
    OR alternate_preview->>'confirmation' = preview->>'confirmation'
  THEN RAISE EXCEPTION 'director plan parity or actor-bound confirmation failed'; END IF;
  BEGIN
    PERFORM public.pedagogical_joint_coordinated_v1(s,b,m,p,preview->>'confirmation');
    RAISE EXCEPTION 'confirmation accepted for a different authorised actor';
  EXCEPTION WHEN SQLSTATE 'PT409' THEN IF SQLERRM<>'JOINT_REPAIR_STALE' THEN RAISE; END IF;
  END;
  PERFORM pg_temp.set_joint_fixture_actor('a7000000-0000-4000-8000-000000000080','07830000-0000-4000-8000-000000000205','professor');
  BEGIN
    PERFORM public.pedagogical_joint_coordinated_v1(s,b,m,p,preview->>'confirmation');
    RAISE EXCEPTION 'professor without capabilities accepted';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  PERFORM pg_temp.set_joint_fixture_actor('07830000-0000-4000-8000-000000000203','07830000-0000-4000-8000-000000000204','secretaria');
  BEGIN
    PERFORM public.pedagogical_joint_coordinated_v1(s,b,m,p,preview->>'confirmation');
    RAISE EXCEPTION 'secretaria without capabilities accepted';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  PERFORM pg_temp.set_joint_fixture_actor(v_actor,v_session,v_actor_role);
  RESET ROLE;
  UPDATE auth.sessions SET not_after=now()-interval '1 minute' WHERE id=v_session AND user_id=v_actor;
  SET LOCAL ROLE authenticated;
  BEGIN
    PERFORM public.pedagogical_joint_coordinated_v1(s,b,m,p,preview->>'confirmation');
    RAISE EXCEPTION 'expired session accepted';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  RESET ROLE;
  DELETE FROM auth.sessions WHERE id=v_session AND user_id=v_actor;
  SET LOCAL ROLE authenticated;
  BEGIN
    PERFORM public.pedagogical_joint_coordinated_v1(s,b,m,p,preview->>'confirmation');
    RAISE EXCEPTION 'revoked session accepted';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  RESET ROLE;
  INSERT INTO auth.sessions(id,user_id,not_after) VALUES(v_session,v_actor,now()+interval '1 hour');
  SET LOCAL ROLE anon;
  BEGIN
    PERFORM public.pedagogical_joint_coordinated_v1(s,b,m,p);
    RAISE EXCEPTION 'anonymous preview accepted';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  SET LOCAL ROLE authenticated;
  PERFORM set_config('fixture.live','true',true);
  IF public.pedagogical_joint_coordinated_v1(s,b,m,p) IS DISTINCT FROM preview THEN
    RAISE EXCEPTION 'role/session negative cases changed plan';
  END IF;
 END IF;
 IF current_setting('test.profile_warp_rpc')='true' THEN
   PERFORM pg_temp.warp_rpc_profile(s,b,m,p,preview);
 END IF;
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
\if :joint_seed_only
COMMIT;
\else
ROLLBACK;
SELECT 'PASS: canonical assignment and coordinated official publication preserve the working draft';
\endif
