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
DECLARE s CONSTANT uuid:='a7000000-0000-4000-8000-000000000001'; y CONSTANT uuid:='a7000000-0000-4000-8000-000000000003'; a CONSTANT uuid:='a7000000-0000-4000-8000-000000000096'; b CONSTANT uuid:='a7000000-0000-4000-8000-000000000097'; m CONSTANT uuid:='a7000000-0000-4000-8000-000000000014'; d CONSTANT uuid:='a7000000-0000-4000-8000-000000000013'; p CONSTANT uuid:='a7000000-0000-4000-8000-000000000100'; slot CONSTANT uuid:='a7000000-0000-4000-8000-000000000030'; official uuid; working uuid; anchor uuid; old_slot CONSTANT uuid:='a7000000-0000-4000-8000-000000000031'; room CONSTANT uuid:='a7000000-0000-4000-8000-000000000032'; payload jsonb; snap jsonb; normal jsonb; plan jsonb; res jsonb;
BEGIN
 PERFORM public.assign_professor_turma_disciplina_atomic(s,a,m,p);
 SET CONSTRAINTS ALL IMMEDIATE; SET CONSTRAINTS ALL DEFERRED;
 normal:=jsonb_build_array(jsonb_build_object('slot_id',slot,'disciplina_id',d,'professor_id',p,'sala_id',NULL,'aula_conjunta_turma_id',NULL));
 snap:=public.pedagogical_timetable_editor_v1(s,a,y);
 res:=public.upsert_quadro_horarios_versao_atomic(s,a,y,snap->>'revision',normal||jsonb_set(normal,'{0,slot_id}',to_jsonb(old_slot)),true);
 IF res->>'official_id' IS NULL THEN RAISE EXCEPTION 'DP_PEER_PUBLISH_FAILED'; END IF;

 anchor:=(res->>'official_id')::uuid;
 snap:=public.pedagogical_timetable_editor_v1(s,b,y);
 payload:=jsonb_build_array(jsonb_build_object('slot_id',old_slot,'disciplina_id',d,'professor_id',NULL,'sala_id',room,'aula_conjunta_turma_id',NULL));
 res:=public.upsert_quadro_horarios_versao_atomic(s,b,y,snap->>'revision',payload,true);
 official:=(res->>'official_id')::uuid;
 IF official IS NULL THEN RAISE EXCEPTION 'P0_OFFICIAL_NOT_PREPARED'; END IF;
 snap:=public.pedagogical_timetable_editor_v1(s,b,y);
 payload:=jsonb_set(normal,'{0,professor_id}','null'::jsonb);
 res:=public.upsert_quadro_horarios_versao_atomic(s,b,y,snap->>'revision',payload,false);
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
 IF res->>'mode' IS DISTINCT FROM 'created' THEN RAISE EXCEPTION 'P0_ASSIGNMENT_FAILED %',res; END IF;
 snap:=public.pedagogical_timetable_editor_v1(s,b,y);
 IF (snap->>'official_id')::uuid IS DISTINCT FROM working OR snap->>'draft_id' IS NOT NULL
    OR snap->'items'->0->>'professor_id' IS DISTINCT FROM p::text
    OR snap->'items'->0->>'aula_conjunta_turma_id' IS DISTINCT FROM a::text
    OR (public.pedagogical_timetable_editor_v1(s,a,y)->>'official_id')::uuid IS DISTINCT FROM anchor
 THEN RAISE EXCEPTION 'P0_PUBLISHED_WRONG_VERSION %',snap; END IF;
 IF NOT EXISTS(
   SELECT 1 FROM public.quadro_horarios q JOIN public.horario_versoes v ON v.id=q.versao_id
   WHERE q.escola_id=s AND q.turma_id=b AND q.versao_id=official AND v.status='arquivada'
     AND q.slot_id=old_slot AND q.sala_id=room AND q.professor_id IS NULL AND q.aula_conjunta_turma_id IS NULL
 ) THEN RAISE EXCEPTION 'P0_OLDER_OFFICIAL_REWRITTEN'; END IF;
END $a$;
RESET ROLE;
-- Use a different fixture session with school-wide template authority.
INSERT INTO auth.users(id) VALUES('a7000000-0000-4000-8000-000000000022') ON CONFLICT DO NOTHING;
INSERT INTO auth.sessions(id,user_id,not_after) VALUES('a7000000-0000-4000-8000-000000000099','a7000000-0000-4000-8000-000000000022',now()+interval '1 hour');
UPDATE cc_security.enforced_schools SET enabled=false WHERE escola_id='a7000000-0000-4000-8000-000000000001';
UPDATE public.escola_users SET papel='admin_escola'
WHERE escola_id='a7000000-0000-4000-8000-000000000001' AND user_id='a7000000-0000-4000-8000-000000000022';
SELECT set_config('fixture.role','admin_escola',true),set_config('fixture.actor','a7000000-0000-4000-8000-000000000022',true),
 set_config('request.jwt.claim.sub','a7000000-0000-4000-8000-000000000022',true),
 set_config('request.jwt.claims','{"role":"authenticated","sub":"a7000000-0000-4000-8000-000000000022","session_id":"a7000000-0000-4000-8000-000000000099"}',true);
UPDATE public.turmas t SET status_fecho='ABERTO',status_validacao='ativo',session_id=t.ano_letivo_id,
 ano_letivo=(SELECT ano FROM public.anos_letivos WHERE id=t.ano_letivo_id) WHERE t.id IN
 ('a7000000-0000-4000-8000-000000000096','a7000000-0000-4000-8000-000000000097');
SET LOCAL ROLE authenticated;
DO $test$
DECLARE s CONSTANT uuid:='a7000000-0000-4000-8000-000000000001'; a CONSTANT uuid:='a7000000-0000-4000-8000-000000000096';
 b CONSTANT uuid:='a7000000-0000-4000-8000-000000000097'; slot CONSTANT uuid:='a7000000-0000-4000-8000-000000000030';
 prior jsonb; patch jsonb; r record; old_a uuid; old_b uuid; next_time time;
BEGIN
 SELECT id INTO old_a FROM public.horario_versoes WHERE escola_id=s AND turma_id=a AND status='publicada';
 SELECT id INTO old_b FROM public.horario_versoes WHERE escola_id=s AND turma_id=b AND status='publicada';
 SELECT * INTO STRICT r FROM public.horario_slots WHERE escola_id=s AND id=slot;
 next_time:=r.inicio+interval '5 minutes';
 prior:=jsonb_build_array(to_jsonb(r));
 patch:=jsonb_build_array(to_jsonb(r)||jsonb_build_object('inicio',next_time));
 PERFORM public.horario_slots_save_revision_v1(s,patch,prior,false,false);
 IF NOT EXISTS(SELECT 1 FROM public.quadro_horarios pq
    JOIN public.horario_versoes pv ON (pv.id,pv.escola_id,pv.turma_id)=(pq.versao_id,pq.escola_id,pq.turma_id)
    JOIN public.quadro_horarios q ON q.escola_id=pq.escola_id AND q.aula_conjunta_turma_id=pq.turma_id
       AND q.slot_id=pq.slot_id AND q.disciplina_id=pq.disciplina_id AND q.professor_id=pq.professor_id
    JOIN public.horario_versoes v ON (v.id,v.escola_id,v.turma_id)=(q.versao_id,q.escola_id,q.turma_id)
    JOIN public.horario_slots h ON h.id=q.slot_id AND h.escola_id=q.escola_id
    WHERE q.escola_id=s AND pq.turma_id=a AND q.turma_id=b AND v.status='publicada' AND pv.status='publicada'
      AND h.inicio=next_time AND h.retired_at IS NULL)
 THEN RAISE EXCEPTION 'CASCATA_SHARED_LINK_LOST'; END IF;
 IF (SELECT count(*) FROM public.horario_versoes WHERE escola_id=s AND id IN (old_a,old_b) AND status='arquivada')<>2
 THEN RAISE EXCEPTION 'CASCATA_SHARED_HISTORY_LOST'; END IF;
END $test$;
RESET ROLE;
ROLLBACK;
SELECT 'PASS: the coordinated publication preserves the shared lesson and both archived versions';
