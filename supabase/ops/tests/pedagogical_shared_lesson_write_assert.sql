-- N-member shared lessons: join a third turma, edit room/time/teacher for
-- every member, scheduled separation of one member applied lazily, anchor
-- separation dissolving the group, immutable history. Disposable PG17.
-- True two-session concurrency is not exercised here (the workflow's python
-- harness covers the timetable revision contract, not this writer); this
-- assert covers the CAS/advisory-lock contract surface: stale revisions are
-- rejected and a contended writer gets SHARED_LESSON_RETRY/40001 to retry
-- with fresh revisions.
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
INSERT INTO public.profiles(user_id,role) VALUES('a7000000-0000-4000-8000-000000000080','professor'),('a7000000-0000-4000-8000-000000000116','professor');
INSERT INTO public.escola_users(escola_id,user_id,papel) VALUES('a7000000-0000-4000-8000-000000000001','a7000000-0000-4000-8000-000000000080','professor'),('a7000000-0000-4000-8000-000000000001','a7000000-0000-4000-8000-000000000116','professor');
INSERT INTO public.teachers(id,escola_id,profile_id,nome_completo,carga_horaria_maxima,turnos_disponiveis) VALUES('a7000000-0000-4000-8000-000000000090','a7000000-0000-4000-8000-000000000001','a7000000-0000-4000-8000-000000000080','Shared fixture',20,ARRAY['Manhã']),('a7000000-0000-4000-8000-000000000117','a7000000-0000-4000-8000-000000000001','a7000000-0000-4000-8000-000000000116','Shared fixture 2',20,ARRAY['Manhã']);
INSERT INTO public.professores(id,escola_id,profile_id) VALUES('a7000000-0000-4000-8000-000000000100','a7000000-0000-4000-8000-000000000001','a7000000-0000-4000-8000-000000000080'),('a7000000-0000-4000-8000-000000000118','a7000000-0000-4000-8000-000000000001','a7000000-0000-4000-8000-000000000116');
INSERT INTO public.salas(id,escola_id,nome,tipo,capacidade)
 VALUES('a7000000-0000-4000-8000-000000000091','a7000000-0000-4000-8000-000000000001','Shared room','normal',80),
       ('a7000000-0000-4000-8000-000000000114','a7000000-0000-4000-8000-000000000001','Shared room 2','normal',80);
INSERT INTO public.horario_slots(id,escola_id,turno_id,dia_semana,inicio,fim,is_intervalo,ordem)
 VALUES('a7000000-0000-4000-8000-000000000092','a7000000-0000-4000-8000-000000000001','matinal',4,'08:00','08:45',false,1);
-- Move/busy destinations: same shift and clock time as the anchor slot on
-- two other weekdays, reusing the template slot when one already exists.
DO $slots$
DECLARE
 s uuid:='a7000000-0000-4000-8000-000000000001';
 anchor public.horario_slots%ROWTYPE; chosen uuid; spec record;
BEGIN
 SELECT * INTO STRICT anchor FROM public.horario_slots
  WHERE id='a7000000-0000-4000-8000-000000000030' AND escola_id=s;
 FOR spec IN SELECT * FROM (VALUES
   ('fixture.move_slot','a7000000-0000-4000-8000-000000000115'::uuid,1+(anchor.dia_semana%5),98),
   ('fixture.busy_slot','a7000000-0000-4000-8000-000000000119'::uuid,1+((anchor.dia_semana+1)%5),99)
 ) AS t(setting,new_id,dia,ordem)
 LOOP
   SELECT id INTO chosen FROM public.horario_slots
    WHERE escola_id=s AND turno_id=anchor.turno_id AND dia_semana=spec.dia
      AND inicio=anchor.inicio AND fim=anchor.fim
      AND retired_at IS NULL AND NOT coalesce(is_intervalo,false)
    ORDER BY id LIMIT 1;
   IF chosen IS NULL THEN
     INSERT INTO public.horario_slots(id,escola_id,turno_id,dia_semana,inicio,fim,is_intervalo,ordem)
     VALUES(spec.new_id,s,anchor.turno_id,spec.dia,anchor.inicio,anchor.fim,false,spec.ordem);
     chosen:=spec.new_id;
   END IF;
   PERFORM set_config(spec.setting,chosen::text,true);
 END LOOP;
END $slots$;
-- Independent published offerings in second and third synthetic courses;
-- the subject is still canonical.
DO $cross$
DECLARE
 s uuid:='a7000000-0000-4000-8000-000000000001';
 original_matrix uuid:='a7000000-0000-4000-8000-000000000014';
 src public.curso_matriz%ROWTYPE; spec record; new_class uuid;
BEGIN
 SELECT * INTO STRICT src FROM public.curso_matriz WHERE id=original_matrix AND escola_id=s;
 FOR spec IN SELECT * FROM (VALUES
   ('a7000000-0000-4000-8000-000000000093'::uuid,'a7000000-0000-4000-8000-000000000094'::uuid,
    'a7000000-0000-4000-8000-000000000095'::uuid,'a7000000-0000-4000-8000-000000000096'::uuid,
    'Synthetic Humanities','SYNH','Synthetic Humanities A','SYNH-A'),
   ('a7000000-0000-4000-8000-000000000110'::uuid,'a7000000-0000-4000-8000-000000000111'::uuid,
    'a7000000-0000-4000-8000-000000000112'::uuid,'a7000000-0000-4000-8000-000000000113'::uuid,
    'Synthetic Sciences','SYNS','Synthetic Sciences A','SYNS-A')
 ) AS t(course,curriculum,matrix,turma,nome,codigo,turma_nome,turma_codigo)
 LOOP
   INSERT INTO public.cursos SELECT (jsonb_populate_record(NULL::public.cursos,to_jsonb(c)||jsonb_build_object('id',spec.course,'nome',spec.nome,'codigo',spec.codigo,'course_code',spec.codigo))).* FROM public.cursos c WHERE c.id=src.curso_id AND c.escola_id=s;
   new_class:=gen_random_uuid();
   INSERT INTO public.classes SELECT (jsonb_populate_record(NULL::public.classes,to_jsonb(cl)||jsonb_build_object('id',new_class,'curso_id',spec.course))).*
   FROM public.classes cl WHERE cl.id=src.classe_id AND cl.escola_id=s;
   INSERT INTO public.curso_curriculos SELECT (jsonb_populate_record(NULL::public.curso_curriculos,to_jsonb(c)||jsonb_build_object('id',spec.curriculum,'curso_id',spec.course,'classe_id',new_class))).*
   FROM public.curso_curriculos c WHERE c.id=src.curso_curriculo_id AND c.escola_id=s;
   INSERT INTO public.curso_matriz SELECT (jsonb_populate_record(NULL::public.curso_matriz,to_jsonb(src)||jsonb_build_object('id',spec.matrix,'curso_id',spec.course,'classe_id',new_class,'curso_curriculo_id',spec.curriculum))).*;
   INSERT INTO public.turmas SELECT (jsonb_populate_record(NULL::public.turmas,to_jsonb(t)||jsonb_build_object('id',spec.turma,'curso_id',spec.course,'classe_id',new_class,'nome',spec.turma_nome,'turma_codigo',spec.turma_codigo))).* FROM public.turmas t WHERE t.escola_id=s AND t.id='a7000000-0000-4000-8000-000000000005';
 END LOOP;
END $cross$;
INSERT INTO public.escola_user_polos SELECT escola_id,'a7000000-0000-4000-8000-000000000022'::uuid,polo_id FROM public.escola_turma_polos WHERE escola_id='a7000000-0000-4000-8000-000000000001' AND turma_id='a7000000-0000-4000-8000-000000000005' ON CONFLICT DO NOTHING;
-- The reduced school-setup fixture omits the historical curricular eligibility
-- function. Install a transaction-scoped stand-in that excludes one optional
-- registration; the candidate must still call the actual function name.
DO $eligibility_fixture$
BEGIN
 IF to_regprocedure('internal.matricula_curricular_eligible_v1(uuid,uuid,uuid)') IS NULL THEN
   EXECUTE $create$CREATE FUNCTION internal.matricula_curricular_eligible_v1(uuid,uuid,uuid)
     RETURNS boolean LANGUAGE sql STABLE AS $f$
       SELECT $1='a7000000-0000-4000-8000-000000000001'::uuid
         AND $2<>'a7000000-0000-4000-8000-000000000138'::uuid AND $3 IS NOT NULL
     $f$$create$;
   PERFORM set_config('fixture.shared_roster_eligibility_shim','true',true);
 END IF;
END $eligibility_fixture$;
INSERT INTO public.matriculas(id,escola_id,session_id,turma_id,ano_letivo,ativo,status)
SELECT
 ('a7000000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid,
 CASE WHEN n=137 THEN 'a7000000-0000-4000-8000-000000000002'::uuid ELSE 'a7000000-0000-4000-8000-000000000001'::uuid END,
 CASE WHEN n=136 THEN 'a7000000-0000-4000-8000-000000000004'::uuid ELSE 'a7000000-0000-4000-8000-000000000003'::uuid END,
 CASE WHEN n IN (131,136,137) THEN 'a7000000-0000-4000-8000-000000000005'::uuid
      WHEN n IN (132,133,134,135,138) THEN 'a7000000-0000-4000-8000-000000000096'::uuid
      ELSE 'a7000000-0000-4000-8000-000000000113'::uuid END,
 (SELECT ano FROM public.anos_letivos WHERE id='a7000000-0000-4000-8000-000000000003'),
 n<>134,
 CASE n WHEN 132 THEN 'ativa' WHEN 133 THEN 'active'
        WHEN 135 THEN 'pendente' WHEN 139 THEN 'cancelada' ELSE 'ativo' END
FROM generate_series(131,139) n;
SET LOCAL ROLE authenticated;
DO $assert$
<<preview_fixture>>
DECLARE
 s uuid:='a7000000-0000-4000-8000-000000000001'; y uuid:='a7000000-0000-4000-8000-000000000003';
 a uuid:='a7000000-0000-4000-8000-000000000005'; b uuid:='a7000000-0000-4000-8000-000000000096';
 c uuid:='a7000000-0000-4000-8000-000000000113';
 m uuid:='a7000000-0000-4000-8000-000000000014'; d uuid:='a7000000-0000-4000-8000-000000000013';
 alt_matrix uuid:='a7000000-0000-4000-8000-000000000095';
 alt2_matrix uuid:='a7000000-0000-4000-8000-000000000112';
 p uuid:='a7000000-0000-4000-8000-000000000100'; p2 uuid:='a7000000-0000-4000-8000-000000000118';
 room uuid:='a7000000-0000-4000-8000-000000000091'; room2 uuid:='a7000000-0000-4000-8000-000000000114';
 anchor_slot uuid:='a7000000-0000-4000-8000-000000000030';
 separate_slot uuid:='a7000000-0000-4000-8000-000000000092';
 move_slot uuid:=current_setting('fixture.move_slot')::uuid;
 busy_slot uuid:=current_setting('fixture.busy_slot')::uuid;
 old uuid; snapshot jsonb; original_secondary uuid; plan jsonb; receipt jsonb; readback jsonb;
 preview jsonb; preview_after jsonb; preview_pairs jsonb;
 preview_started timestamptz; preview_ms numeric[]:='{}'::numeric[];
 group_id uuid; ra text; rb text; rc text; oa uuid; ob uuid; oc uuid;
 carga_anterior integer;
BEGIN
 SELECT professor_id INTO old FROM public.turma_disciplinas WHERE escola_id=s AND turma_id=b AND curso_matriz_id=alt_matrix;
 IF old IS NOT NULL THEN PERFORM public.remove_teacher_assignment_atomic(s,b,d,old); SET CONSTRAINTS ALL IMMEDIATE; SET CONSTRAINTS ALL DEFERRED; END IF;
 SELECT professor_id INTO old FROM public.turma_disciplinas WHERE escola_id=s AND turma_id=c AND curso_matriz_id=alt2_matrix;
 IF old IS NOT NULL THEN PERFORM public.remove_teacher_assignment_atomic(s,c,d,old); SET CONSTRAINTS ALL IMMEDIATE; SET CONSTRAINTS ALL DEFERRED; END IF;
 PERFORM public.assign_professor_turma_disciplina_atomic(s,a,m,p,NULL,NULL);
 PERFORM public.assign_professor_turma_disciplina_atomic(s,b,alt_matrix,p,NULL,NULL);
 PERFORM public.assign_professor_turma_disciplina_atomic(s,c,alt2_matrix,p,NULL,NULL);
 SET CONSTRAINTS ALL IMMEDIATE; SET CONSTRAINTS ALL DEFERRED;
 snapshot:=public.pedagogical_timetable_editor_v1(s,a,y);
 snapshot:=public.upsert_quadro_horarios_versao_atomic(s,a,y,snapshot->>'revision',jsonb_build_array(jsonb_build_object('slot_id',anchor_slot,'disciplina_id',d,'professor_id',p,'sala_id',room,'aula_conjunta_turma_id',NULL)),true);
 ra:=snapshot->>'revision'; oa:=(snapshot->>'official_id')::uuid;
 snapshot:=public.pedagogical_timetable_editor_v1(s,b,y);
 snapshot:=public.upsert_quadro_horarios_versao_atomic(s,b,y,snapshot->>'revision',jsonb_build_array(jsonb_build_object('slot_id',separate_slot,'disciplina_id',d,'professor_id',p,'sala_id',room,'aula_conjunta_turma_id',NULL)),true);
 rb:=snapshot->>'revision'; original_secondary:=(snapshot->>'official_id')::uuid;
 -- Legacy adoption is a distinct, metadata-only transition. Exercise the
 -- exact room-free official board through its canonical publisher and roll
 -- back only this nested scenario before continuing normal join tests.
 DECLARE legacy_plan jsonb; legacy_receipt jsonb; old_a uuid; old_b uuid; token text;
 BEGIN
   IF public.pedagogical_shared_lesson_adopt_v1(s,y,a,b,d)->>'status' <> 'none'
   THEN RAISE EXCEPTION 'SIMILAR_SCHEDULE_INFERRED_AS_GROUP'; END IF;
   snapshot:=public.pedagogical_timetable_editor_v1(s,a,y);
   snapshot:=public.upsert_quadro_horarios_versao_atomic(s,a,y,snapshot->>'revision',
     jsonb_build_array(jsonb_build_object('slot_id',anchor_slot,'disciplina_id',d,'professor_id',p,'sala_id',NULL,'aula_conjunta_turma_id',NULL)),true);
   old_a:=(snapshot->>'official_id')::uuid;
   snapshot:=public.pedagogical_timetable_editor_v1(s,b,y);
   snapshot:=public.upsert_quadro_horarios_versao_atomic(s,b,y,snapshot->>'revision',
     jsonb_build_array(jsonb_build_object('slot_id',anchor_slot,'disciplina_id',d,'professor_id',p,'sala_id',NULL,'aula_conjunta_turma_id',a)),true);
   old_b:=(snapshot->>'official_id')::uuid;
   SET CONSTRAINTS ALL IMMEDIATE; SET CONSTRAINTS ALL DEFERRED;
   legacy_plan:=public.pedagogical_shared_lesson_adopt_v1(s,y,a,b,d);
   IF legacy_plan->>'status' IS DISTINCT FROM 'ready' OR legacy_plan->>'room_id' IS NOT NULL
   OR legacy_plan->>'occurrence_count' IS DISTINCT FROM '1'
   OR jsonb_array_length(legacy_plan->'members')<>2 OR jsonb_array_length(legacy_plan->'slots')<>2
   OR public.pedagogical_shared_lesson_read_v1(s,y,a,b,d)->'group' <> 'null'::jsonb
   THEN RAISE EXCEPTION 'LEGACY_PREVIEW_BAD %',legacy_plan; END IF;
   BEGIN
     PERFORM public.pedagogical_shared_lesson_adopt_v1(s,y,a,b,d,repeat('0',32));
     RAISE EXCEPTION 'LEGACY_STALE_TOKEN_ACCEPTED';
   EXCEPTION WHEN SQLSTATE 'PT409' THEN NULL; END;
   BEGIN
     PERFORM public.pedagogical_shared_lesson_adopt_v1('a7000000-0000-4000-8000-000000000002',y,a,b,d);
     RAISE EXCEPTION 'LEGACY_CROSS_TENANT_ACCEPTED';
   EXCEPTION WHEN insufficient_privilege THEN NULL; END;
   token:=legacy_plan->>'confirmation';
   legacy_receipt:=public.pedagogical_shared_lesson_adopt_v1(s,y,a,b,d,token);
   readback:=public.pedagogical_shared_lesson_read_v1(s,y,a,b,d);
   IF legacy_receipt->>'status' IS DISTINCT FROM 'adopted'
   OR readback->'group'->>'room_id' IS NOT NULL
   OR readback->'group'->>'primary_official_id' IS DISTINCT FROM old_a::text
   OR readback->'group'->>'secondary_official_id' IS DISTINCT FROM old_b::text
   OR (readback->'group'->>'valid_from')::timestamptz<statement_timestamp()
   OR public.pedagogical_shared_lesson_adopt_v1(s,y,a,b,d,token)->>'status'='adopted'
   THEN RAISE EXCEPTION 'LEGACY_ADOPT_BAD % %',legacy_receipt,readback; END IF;
   -- An outsider claiming an existing canonical group cannot publish
   -- by bypassing group registration. The same exact confirmed join,
   -- registered in the same transaction, retains the group's identity.
   BEGIN
     snapshot:=public.pedagogical_timetable_editor_v1(s,c,y);
     PERFORM public.upsert_quadro_horarios_versao_atomic(s,c,y,snapshot->>'revision',
       jsonb_build_array(jsonb_build_object('slot_id',anchor_slot,'disciplina_id',d,'professor_id',p,'sala_id',NULL,'aula_conjunta_turma_id',a)),true);
     SET CONSTRAINTS ALL IMMEDIATE;
     RAISE EXCEPTION 'UNREGISTERED_OUTSIDER_ACCEPTED';
   EXCEPTION WHEN SQLSTATE 'PT409' THEN
     IF SQLERRM<>'SHARED_LESSON_OFFICIAL_DETACHED' THEN RAISE; END IF;
   END;
   SET CONSTRAINTS ALL DEFERRED;
   snapshot:=public.pedagogical_timetable_editor_v1(s,c,y);
   snapshot:=public.upsert_quadro_horarios_versao_atomic(s,c,y,snapshot->>'revision',
     jsonb_build_array(jsonb_build_object('slot_id',anchor_slot,'disciplina_id',d,'professor_id',p,'sala_id',NULL,'aula_conjunta_turma_id',a)),true);
   legacy_plan:=public.pedagogical_shared_lesson_adopt_v1(s,y,c,a,d);
   IF legacy_plan->>'status' IS DISTINCT FROM 'ready' OR jsonb_array_length(legacy_plan->'members')<>3
     OR jsonb_array_length(legacy_plan->'slots')<>3 THEN RAISE EXCEPTION 'ROOM_FREE_THIRD_PREVIEW_BAD %',legacy_plan; END IF;
   IF public.pedagogical_shared_lesson_adopt_v1(s,y,c,a,d,legacy_plan->>'confirmation')->>'group_id'
      IS DISTINCT FROM legacy_receipt->>'group_id' THEN RAISE EXCEPTION 'ROOM_FREE_THIRD_GROUP_REPLACED'; END IF;
   SET CONSTRAINTS ALL IMMEDIATE; SET CONSTRAINTS ALL DEFERRED;
   readback:=public.pedagogical_shared_lesson_read_v1(s,y,a,c,d);
   IF jsonb_array_length(readback->'group'->'members')<>3
    OR readback->'group'->>'room_id' IS NOT NULL
    OR (SELECT count(*) FROM jsonb_array_elements(readback->'group'->'members') AS member_row(payload)
      WHERE (member_row.payload->>'turma_id'=a::text AND member_row.payload->>'official_id'=old_a::text)
         OR (member_row.payload->>'turma_id'=b::text AND member_row.payload->>'official_id'=old_b::text)
         OR (member_row.payload->>'turma_id'=c::text AND member_row.payload->>'official_id'=snapshot->>'official_id'))<>3
   THEN RAISE EXCEPTION 'ROOM_FREE_THIRD_CHANGED_HISTORY %',readback; END IF;
   -- Re-publish the same official board without changing grouped slots.
   snapshot:=public.pedagogical_timetable_editor_v1(s,b,y);
   PERFORM public.upsert_quadro_horarios_versao_atomic(s,b,y,snapshot->>'revision',
     jsonb_build_array(jsonb_build_object('slot_id',anchor_slot,'disciplina_id',d,'professor_id',p,'sala_id',NULL,'aula_conjunta_turma_id',a)),true);
   SET CONSTRAINTS ALL IMMEDIATE; SET CONSTRAINTS ALL DEFERRED;
   RAISE EXCEPTION 'rollback-legacy-adoption-fixture';
 EXCEPTION WHEN raise_exception THEN
   IF SQLERRM<>'rollback-legacy-adoption-fixture' THEN RAISE; END IF;
 END;
 SET CONSTRAINTS ALL DEFERRED;
 -- Distinct class UUIDs from different courses are valid at the same
 -- canonical class level. A different numeric grade must fail closed.
 BEGIN
   RESET ROLE;
   UPDATE public.classes SET numero=numero+1 WHERE id=(SELECT classe_id FROM public.turmas WHERE id=b);
   SET LOCAL ROLE authenticated;
   PERFORM public.pedagogical_shared_lesson_write_v1(s,y,a,b,ra,rb,d,
     jsonb_build_array(jsonb_build_object('primary_slot_id',anchor_slot,'secondary_slot_id',anchor_slot,'secondary_from_slot_id',separate_slot)),'join');
   RAISE EXCEPTION 'CROSS_GRADE_JOIN_ACCEPTED';
 EXCEPTION WHEN SQLSTATE 'PT409' THEN IF SQLERRM<>'SHARED_LESSON_CLASS_MISMATCH' THEN RAISE; END IF; END;
 SET LOCAL ROLE authenticated;
 plan:=jsonb_build_array(jsonb_build_object('primary_slot_id',anchor_slot,'secondary_slot_id',anchor_slot,'secondary_from_slot_id',separate_slot));
 BEGIN
   PERFORM public.pedagogical_shared_lesson_write_v1(s,y,a,b,repeat('0',32),rb,d,plan,'join');
   RAISE EXCEPTION 'STALE_EDITOR_ACCEPTED';
 EXCEPTION WHEN serialization_failure THEN IF SQLERRM<>'SHARED_LESSON_STALE' THEN RAISE; END IF; END;
 BEGIN
   PERFORM public.pedagogical_shared_lesson_write_v1(s,y,a,b,ra,rb,d,plan||plan,'join');
   RAISE EXCEPTION 'DUPLICATE_PAIRS_ACCEPTED';
 EXCEPTION WHEN invalid_parameter_value THEN IF SQLERRM<>'SHARED_LESSON_INVALID_SLOTS' THEN RAISE; END IF; END;
 BEGIN
   PERFORM public.pedagogical_shared_lesson_write_v1('a7000000-0000-4000-8000-000000000002',y,a,b,ra,rb,d,plan,'join');
   RAISE EXCEPTION 'WRONG_SCHOOL_ACCEPTED';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 receipt:=public.pedagogical_shared_lesson_write_v1(s,y,a,b,ra,rb,d,plan,'join');
 SET CONSTRAINTS ALL IMMEDIATE; SET CONSTRAINTS ALL DEFERRED;
 group_id:=(receipt->>'group_id')::uuid; ra:=receipt->>'primary_revision'; rb:=receipt->>'secondary_revision';
 ob:=(receipt->>'secondary_official_id')::uuid;
 IF group_id IS NULL OR receipt->>'valid_from' IS NULL OR receipt->>'valid_until' IS NOT NULL
 OR jsonb_array_length(receipt->'members')<>2
 OR receipt->>'primary_official_id' IS DISTINCT FROM oa::text OR ob=original_secondary
 OR NOT EXISTS(SELECT 1 FROM public.quadro_horarios q WHERE q.escola_id=s AND q.turma_id=b AND q.versao_id=ob AND q.slot_id=anchor_slot AND q.aula_conjunta_turma_id=a)
 OR NOT EXISTS(SELECT 1 FROM public.quadro_horarios q WHERE q.escola_id=s AND q.turma_id=b AND q.versao_id=original_secondary AND q.slot_id=separate_slot AND q.aula_conjunta_turma_id IS NULL)
 THEN RAISE EXCEPTION 'SHARED_LESSON_JOIN_NOT_PERSISTED %',receipt; END IF;
 -- Direct republish detaching a member is blocked by the deferred guard.
 BEGIN
   PERFORM public.upsert_quadro_horarios_versao_atomic(s,b,y,rb,jsonb_build_array(jsonb_build_object('slot_id',separate_slot,'disciplina_id',d,'professor_id',p,'sala_id',room,'aula_conjunta_turma_id',NULL)),true);
   SET CONSTRAINTS ALL IMMEDIATE;
   RAISE EXCEPTION 'DIRECT_REPUBLISH_DETACHED_GROUP';
 EXCEPTION WHEN SQLSTATE 'PT409' THEN IF SQLERRM<>'SHARED_LESSON_OFFICIAL_DETACHED' THEN RAISE; END IF; END;
 SET CONSTRAINTS ALL DEFERRED;
 -- Third turma joins the existing group.
 -- Compare the same three assignments before and after the third slot is shared.
 snapshot:=public.pedagogical_timetable_editor_v1(s,c,y);
 snapshot:=public.upsert_quadro_horarios_versao_atomic(s,c,y,snapshot->>'revision',jsonb_build_array(jsonb_build_object('slot_id',separate_slot,'disciplina_id',d,'professor_id',p,'sala_id',room,'aula_conjunta_turma_id',NULL)),true);
 rc:=snapshot->>'revision';
 SELECT tempos INTO carga_anterior FROM public.teacher_weekly_load_internal(s,y,p);
 receipt:=public.pedagogical_shared_lesson_write_v1(s,y,a,c,ra,rc,d,plan,'join',group_id);
 IF (SELECT tempos FROM public.teacher_weekly_load_internal(s,y,p)) IS DISTINCT FROM (carga_anterior-1)
 THEN RAISE EXCEPTION 'SHARED_LESSON_THIRD_SLOT_COUNTED_TWICE'; END IF;
 SET CONSTRAINTS ALL IMMEDIATE; SET CONSTRAINTS ALL DEFERRED;
 ra:=receipt->>'primary_revision'; rc:=receipt->>'secondary_revision'; oc:=(receipt->>'secondary_official_id')::uuid;
 IF jsonb_array_length(receipt->'members')<>3
 OR NOT EXISTS(SELECT 1 FROM public.quadro_horarios q WHERE q.escola_id=s AND q.turma_id=c AND q.versao_id=oc AND q.slot_id=anchor_slot AND q.aula_conjunta_turma_id=a)
 THEN RAISE EXCEPTION 'SHARED_LESSON_THIRD_JOIN_NOT_PERSISTED %',receipt; END IF;
 readback:=public.pedagogical_shared_lesson_read_v1(s,y,a,c,d);
 IF jsonb_array_length(readback->'group'->'members')<>3 OR jsonb_array_length(readback->'group'->'slots')<>3
 OR readback->'group'->>'primary_turma_id' IS DISTINCT FROM a::text
 THEN RAISE EXCEPTION 'SHARED_LESSON_READ_NOT_N_MEMBERS %',readback; END IF;
 BEGIN
   PERFORM public.pedagogical_shared_lesson_write_v1(s,y,a,c,ra,rc,d,plan,'join',group_id);
   RAISE EXCEPTION 'REJOIN_ACCEPTED';
 EXCEPTION WHEN SQLSTATE 'PT409' THEN IF SQLERRM<>'SHARED_LESSON_GROUP_EXISTS' THEN RAISE; END IF; END;
 -- Edit room for every member in one transaction.
 receipt:=public.pedagogical_shared_lesson_write_v1(s,y,a,b,ra,rb,d,'[]'::jsonb,'edit',group_id,NULL,NULL,room2,
   jsonb_build_object(a::text,ra,b::text,rb,c::text,rc));
 SET CONSTRAINTS ALL IMMEDIATE; SET CONSTRAINTS ALL DEFERRED;
 SELECT e->>'revision',(e->>'official_id')::uuid INTO ra,oa FROM jsonb_array_elements(receipt->'members') e WHERE e->>'turma_id'=a::text;
 SELECT e->>'revision',(e->>'official_id')::uuid INTO rb,ob FROM jsonb_array_elements(receipt->'members') e WHERE e->>'turma_id'=b::text;
 SELECT e->>'revision',(e->>'official_id')::uuid INTO rc,oc FROM jsonb_array_elements(receipt->'members') e WHERE e->>'turma_id'=c::text;
 IF (SELECT count(*) FROM public.quadro_horarios q WHERE q.escola_id=s AND q.slot_id=anchor_slot
       AND q.disciplina_id=d AND q.sala_id=room2 AND q.professor_id=p
       AND ((q.turma_id=a AND q.versao_id=oa AND q.aula_conjunta_turma_id IS NULL)
         OR (q.turma_id=b AND q.versao_id=ob AND q.aula_conjunta_turma_id=a)
         OR (q.turma_id=c AND q.versao_id=oc AND q.aula_conjunta_turma_id=a)))<>3
 THEN RAISE EXCEPTION 'SHARED_LESSON_EDIT_ROOM_NOT_PROPAGATED %',receipt; END IF;
 -- Edit time: move the occurrence to another weekday for every member.
 receipt:=public.pedagogical_shared_lesson_write_v1(s,y,a,b,ra,rb,d,
   jsonb_build_array(jsonb_build_object('primary_slot_id',anchor_slot,'secondary_slot_id',move_slot)),
   'edit',group_id,NULL,NULL,NULL,jsonb_build_object(a::text,ra,b::text,rb,c::text,rc));
 SET CONSTRAINTS ALL IMMEDIATE; SET CONSTRAINTS ALL DEFERRED;
 SELECT e->>'revision',(e->>'official_id')::uuid INTO ra,oa FROM jsonb_array_elements(receipt->'members') e WHERE e->>'turma_id'=a::text;
 SELECT e->>'revision',(e->>'official_id')::uuid INTO rb,ob FROM jsonb_array_elements(receipt->'members') e WHERE e->>'turma_id'=b::text;
 SELECT e->>'revision',(e->>'official_id')::uuid INTO rc,oc FROM jsonb_array_elements(receipt->'members') e WHERE e->>'turma_id'=c::text;
 IF (SELECT count(*) FROM public.quadro_horarios q WHERE q.escola_id=s AND q.slot_id=move_slot
       AND q.disciplina_id=d AND q.sala_id=room2
       AND ((q.turma_id=a AND q.versao_id=oa AND q.aula_conjunta_turma_id IS NULL)
         OR (q.turma_id=b AND q.versao_id=ob AND q.aula_conjunta_turma_id=a)
         OR (q.turma_id=c AND q.versao_id=oc AND q.aula_conjunta_turma_id=a)))<>3
 THEN RAISE EXCEPTION 'SHARED_LESSON_EDIT_TIME_NOT_PROPAGATED %',receipt; END IF;
 -- An extra own lesson on the anchor board is not a joint claim; it makes
 -- busy_slot an occupied destination for the rollback check below.
 snapshot:=public.upsert_quadro_horarios_versao_atomic(s,a,y,ra,jsonb_build_array(
   jsonb_build_object('slot_id',move_slot,'disciplina_id',d,'professor_id',p,'sala_id',room2,'aula_conjunta_turma_id',NULL),
   jsonb_build_object('slot_id',busy_slot,'disciplina_id',d,'professor_id',p,'sala_id',room2,'aula_conjunta_turma_id',NULL)),true);
 SET CONSTRAINTS ALL IMMEDIATE; SET CONSTRAINTS ALL DEFERRED;
 ra:=snapshot->>'revision'; oa:=(snapshot->>'official_id')::uuid;
 BEGIN
   PERFORM public.pedagogical_shared_lesson_write_v1(s,y,a,b,ra,rb,d,
     jsonb_build_array(jsonb_build_object('primary_slot_id',move_slot,'secondary_slot_id',busy_slot)),
     'edit',group_id,NULL,NULL,room,jsonb_build_object(a::text,ra,b::text,rb,c::text,rc));
   RAISE EXCEPTION 'BUSY_DESTINATION_ACCEPTED';
 EXCEPTION WHEN SQLSTATE 'PT409' THEN IF SQLERRM<>'SHARED_LESSON_DESTINATION_BUSY' THEN RAISE; END IF; END;
 readback:=public.pedagogical_shared_lesson_read_v1(s,y,a,b,d);
 IF readback->'group'->>'room_id' IS DISTINCT FROM room2::text
 OR (SELECT e->>'official_id' FROM jsonb_array_elements(readback->'group'->'members') e WHERE e->>'turma_id'=a::text) IS DISTINCT FROM oa::text
 OR (SELECT e->>'official_id' FROM jsonb_array_elements(readback->'group'->'members') e WHERE e->>'turma_id'=b::text) IS DISTINCT FROM ob::text
 OR (SELECT e->>'official_id' FROM jsonb_array_elements(readback->'group'->'members') e WHERE e->>'turma_id'=c::text) IS DISTINCT FROM oc::text
 THEN RAISE EXCEPTION 'SHARED_LESSON_FAILED_EDIT_NOT_ROLLED_BACK %',readback; END IF;
 -- Edit teacher: canonical assignment plus every board, all-or-nothing.
 receipt:=public.pedagogical_shared_lesson_write_v1(s,y,a,b,ra,rb,d,'[]'::jsonb,'edit',group_id,NULL,p2,NULL,
   jsonb_build_object(a::text,ra,b::text,rb,c::text,rc));
 SET CONSTRAINTS ALL IMMEDIATE; SET CONSTRAINTS ALL DEFERRED;
 SELECT e->>'revision',(e->>'official_id')::uuid INTO ra,oa FROM jsonb_array_elements(receipt->'members') e WHERE e->>'turma_id'=a::text;
 SELECT e->>'revision',(e->>'official_id')::uuid INTO rb,ob FROM jsonb_array_elements(receipt->'members') e WHERE e->>'turma_id'=b::text;
 SELECT e->>'revision',(e->>'official_id')::uuid INTO rc,oc FROM jsonb_array_elements(receipt->'members') e WHERE e->>'turma_id'=c::text;
 IF receipt->>'professor_id' IS DISTINCT FROM p2::text
 OR (SELECT count(*) FROM public.turma_disciplinas td WHERE td.escola_id=s AND td.professor_id=p2
       AND ((td.turma_id=a AND td.curso_matriz_id=m) OR (td.turma_id=b AND td.curso_matriz_id=alt_matrix)
         OR (td.turma_id=c AND td.curso_matriz_id=alt2_matrix)))<>3
 OR (SELECT count(*) FROM public.quadro_horarios q WHERE q.escola_id=s AND q.slot_id=move_slot
       AND q.disciplina_id=d AND q.professor_id=p2 AND q.sala_id=room2
       AND ((q.turma_id=a AND q.versao_id=oa) OR (q.turma_id=b AND q.versao_id=ob)
         OR (q.turma_id=c AND q.versao_id=oc)))<>3
 THEN RAISE EXCEPTION 'SHARED_LESSON_EDIT_TEACHER_NOT_PROPAGATED %',receipt; END IF;
 BEGIN
   PERFORM public.pedagogical_shared_lesson_write_v1(s,y,a,b,ra,rb,d,'[]'::jsonb,'separate',group_id,
     clock_timestamp()-interval '1 day');
   RAISE EXCEPTION 'PAST_SEPARATION_ACCEPTED';
 EXCEPTION WHEN SQLSTATE 'PT409' THEN IF SQLERRM<>'SHARED_LESSON_EFFECTIVE_IN_PAST' THEN RAISE; END IF; END;
 -- Preview then separate one member from a future instant:
 -- boards unchanged and the proposed destinations stored exactly.
 IF has_function_privilege('anon','public.pedagogical_shared_lesson_separation_preview_v1(uuid,uuid,uuid,uuid,timestamptz)','execute')
 OR has_function_privilege('service_role','public.pedagogical_shared_lesson_separation_preview_v1(uuid,uuid,uuid,uuid,timestamptz)','execute')
 OR NOT has_function_privilege('authenticated','public.pedagogical_shared_lesson_separation_preview_v1(uuid,uuid,uuid,uuid,timestamptz)','execute')
 THEN RAISE EXCEPTION 'SEPARATION_PREVIEW_WRONG_ACL'; END IF;
 BEGIN
   PERFORM public.pedagogical_shared_lesson_separation_preview_v1(s,y,group_id,b,now()-interval '1 day');
   RAISE EXCEPTION 'SEPARATION_PREVIEW_PAST_ACCEPTED';
 EXCEPTION WHEN SQLSTATE 'PT409' THEN
   IF SQLERRM<>'SHARED_LESSON_EFFECTIVE_IN_PAST' THEN RAISE; END IF;
 END;
 -- The authorised preview is repeatable and has no write side effects.
 BEGIN
   RESET ROLE;
   UPDATE public.horario_slots h SET retired_at=clock_timestamp()
   WHERE h.escola_id=s AND h.retired_at IS NULL AND NOT EXISTS (
     SELECT 1 FROM internal.shared_lesson_group_slots gs WHERE gs.group_id=preview_fixture.group_id AND gs.slot_id=h.id
   );
   SET LOCAL ROLE authenticated;
   PERFORM public.pedagogical_shared_lesson_separation_preview_v1(s,y,group_id,b,now()+interval '2 days');
   RAISE EXCEPTION 'SEPARATION_PREVIEW_NO_FREE_SLOT_ACCEPTED';
 EXCEPTION WHEN SQLSTATE 'PT409' THEN
   IF SQLERRM<>'SHARED_LESSON_NO_FREE_SLOT' THEN RAISE; END IF;
 END;
 preview:=public.pedagogical_shared_lesson_separation_preview_v1(s,y,group_id,b,now()+interval '2 days');
 preview_after:=public.pedagogical_shared_lesson_separation_preview_v1(s,y,group_id,b,now()+interval '2 days');
 IF preview IS DISTINCT FROM preview_after
 OR preview->>'primary_turma_id' IS DISTINCT FROM a::text
 OR preview->'revisions'->>c::text IS DISTINCT FROM rc
 OR jsonb_array_length(preview->'tempos')<>1
 OR (preview->'tempos'->0->'destination'->>'first_at')::timestamptz<(preview->>'effective_from')::timestamptz
 THEN RAISE EXCEPTION 'SEPARATION_PREVIEW_INVALID %',preview; END IF;
 IF preview->'remaining_turma_ids' IS DISTINCT FROM jsonb_build_array(a,c)
 OR preview->>'dissolves_group' IS DISTINCT FROM 'false'
 OR preview->>'new_anchor_turma_id' IS NOT NULL
 OR preview->'counts_by_turma'->>a::text IS DISTINCT FROM '1'
 OR preview->'counts_by_turma'->>b::text IS DISTINCT FROM
   (CASE WHEN current_setting('fixture.shared_roster_eligibility_shim',true)='true' THEN '2' ELSE '3' END)
 OR preview->'counts_by_turma'->>c::text IS DISTINCT FROM '0'
 THEN RAISE EXCEPTION 'SEPARATION_PREVIEW_COUNTS_OR_IMPACT %',preview; END IF;
 preview_after:=public.pedagogical_shared_lesson_separation_preview_v1(s,y,group_id,a,now()+interval '2 days');
 IF preview_after->>'primary_turma_id' IS DISTINCT FROM b::text
 OR preview_after->'remaining_turma_ids' IS DISTINCT FROM jsonb_build_array(b,c)
 OR preview_after->>'new_anchor_turma_id' IS DISTINCT FROM b::text
 THEN RAISE EXCEPTION 'SEPARATION_PREVIEW_WRONG_ANCHOR %',preview_after; END IF;
 FOR iteration IN 1..12 LOOP
   preview_started:=clock_timestamp();
   PERFORM public.pedagogical_shared_lesson_separation_preview_v1(s,y,group_id,b,now()+interval '2 days');
   preview_ms:=array_append(preview_ms,1000*extract(epoch FROM clock_timestamp()-preview_started));
 END LOOP;
 RAISE NOTICE 'separation read timings ms (3 turmas, 9 seeded registrations): %',preview_ms;
 readback:=public.pedagogical_shared_lesson_read_v1(s,y,a,b,d);
 IF EXISTS (SELECT 1 FROM jsonb_array_elements(readback->'group'->'members') e
   WHERE e->>'separation_pending'='true' OR e->>'separation_destinations' IS NOT NULL)
 THEN RAISE EXCEPTION 'PREVIEW_RESERVED_A_DESTINATION'; END IF;
 SELECT jsonb_agg(jsonb_build_object('primary_slot_id',x->'primary_slot_id','secondary_slot_id',x->'secondary_slot_id'))
   INTO preview_pairs FROM jsonb_array_elements(preview->'tempos') x;
 BEGIN
   PERFORM public.pedagogical_shared_lesson_write_v1(s,y,a,b,ra,rb,d,preview_pairs,'separate',group_id,
     (preview->>'effective_from')::timestamptz,NULL,NULL,(preview->'revisions')-c::text);
   RAISE EXCEPTION 'SEPARATION_PREVIEW_INCOMPLETE_CAS_ACCEPTED';
 EXCEPTION WHEN serialization_failure THEN
   IF SQLERRM <> 'SHARED_LESSON_STALE' THEN RAISE; END IF;
 END;
 BEGIN
   PERFORM public.pedagogical_shared_lesson_write_v1(s,y,a,b,ra,rb,d,preview_pairs,'separate',group_id,
     (preview->>'effective_from')::timestamptz,NULL,NULL,(preview->'revisions')||jsonb_build_object(c,repeat('0',32)));
   RAISE EXCEPTION 'SEPARATION_PREVIEW_THIRD_MEMBER_STALE_ACCEPTED';
 EXCEPTION WHEN serialization_failure THEN
   IF SQLERRM <> 'SHARED_LESSON_STALE' THEN RAISE; END IF;
 END;
 BEGIN
   PERFORM public.pedagogical_shared_lesson_separation_preview_v1(
     'a7000000-0000-4000-8000-000000000002',y,group_id,b,now()+interval '2 days');
   RAISE EXCEPTION 'SEPARATION_PREVIEW_CROSS_TENANT_ACCEPTED';
 EXCEPTION WHEN insufficient_privilege THEN NULL;
 END;
 BEGIN
   PERFORM set_config('request.jwt.claims',
     (current_setting('request.jwt.claims')::jsonb||jsonb_build_object('session_id','a7000000-0000-4000-8000-000000000140'))::text,true);
   PERFORM public.pedagogical_shared_lesson_separation_preview_v1(s,y,group_id,b,now()+interval '2 days');
   RAISE EXCEPTION 'SEPARATION_PREVIEW_EXPIRED_SESSION_ACCEPTED';
 EXCEPTION WHEN insufficient_privilege THEN NULL;
 END;
 receipt:=public.pedagogical_shared_lesson_write_v1(s,y,a,b,ra,rb,d,preview_pairs,'separate',group_id,
   (preview->>'effective_from')::timestamptz,NULL,NULL,preview->'revisions');
 SET CONSTRAINTS ALL IMMEDIATE; SET CONSTRAINTS ALL DEFERRED;
 IF receipt->>'separation_pending' IS DISTINCT FROM 'true' OR receipt->>'valid_until' IS NOT NULL
 OR receipt->>'effective_from' IS NULL OR receipt->>'secondary_official_id' IS DISTINCT FROM ob::text
 OR NOT EXISTS(SELECT 1 FROM public.quadro_horarios q WHERE q.escola_id=s AND q.turma_id=b AND q.versao_id=ob AND q.slot_id=move_slot AND q.aula_conjunta_turma_id=a)
 THEN RAISE EXCEPTION 'SHARED_LESSON_FUTURE_SEPARATION_NOT_PENDING %',receipt; END IF;
 readback:=public.pedagogical_shared_lesson_read_v1(s,y,a,b,d);
 IF (SELECT e->>'separation_pending' FROM jsonb_array_elements(readback->'group'->'members') e WHERE e->>'turma_id'=b::text) IS DISTINCT FROM 'true'
 OR (SELECT jsonb_agg(jsonb_build_object('primary_slot_id',x->'primary_slot_id','secondary_slot_id',x->'secondary_slot_id'))
      FROM jsonb_array_elements(readback->'group'->'members') e
      CROSS JOIN LATERAL jsonb_array_elements(e->'separation_destinations') x WHERE e->>'turma_id'=b::text)
    IS DISTINCT FROM preview_pairs
 THEN RAISE EXCEPTION 'SHARED_LESSON_PENDING_NOT_READABLE %',readback; END IF;
 PERFORM set_config('fixture.group_id',group_id::text,true),
         set_config('fixture.ra',ra,true),set_config('fixture.rb',rb,true),
         set_config('fixture.rc',rc,true),set_config('fixture.oa',oa::text,true),
         set_config('fixture.ob',ob::text,true),set_config('fixture.oc',oc::text,true);
END $assert$;
RESET ROLE;
-- Force the scheduled separation due; read remains non-mutating while an
-- explicit authenticated apply replaces the cron in this disposable fixture.
UPDATE internal.shared_lesson_members SET left_at=clock_timestamp()-interval '1 minute'
 WHERE group_id=current_setting('fixture.group_id')::uuid
   AND turma_id='a7000000-0000-4000-8000-000000000096' AND left_applied_at IS NULL;
DO $$ BEGIN
 IF (SELECT count(*) FROM internal.shared_lesson_members
      WHERE group_id=current_setting('fixture.group_id')::uuid AND left_at IS NOT NULL
        AND left_applied_at IS NULL)<>1
 OR (SELECT count(*) FROM internal.shared_lesson_group_slots
      WHERE group_id=current_setting('fixture.group_id')::uuid)<>3
 THEN RAISE EXCEPTION 'SHARED_LESSON_PENDING_STATE'; END IF;
END $$;
SET LOCAL ROLE authenticated;
DO $assert2$
DECLARE
 s uuid:='a7000000-0000-4000-8000-000000000001'; y uuid:='a7000000-0000-4000-8000-000000000003';
 a uuid:='a7000000-0000-4000-8000-000000000005'; b uuid:='a7000000-0000-4000-8000-000000000096';
 c uuid:='a7000000-0000-4000-8000-000000000113'; d uuid:='a7000000-0000-4000-8000-000000000013';
 p2 uuid:='a7000000-0000-4000-8000-000000000118';
 room2 uuid:='a7000000-0000-4000-8000-000000000114';
 separate_slot uuid:='a7000000-0000-4000-8000-000000000092';
 move_slot uuid:=current_setting('fixture.move_slot')::uuid;
 busy_slot uuid:=current_setting('fixture.busy_slot')::uuid;
 group_id uuid:=current_setting('fixture.group_id')::uuid;
 ra text:=current_setting('fixture.ra'); rc text:=current_setting('fixture.rc');
 oa uuid:=current_setting('fixture.oa')::uuid; ob uuid:=current_setting('fixture.ob')::uuid;
 oc uuid:=current_setting('fixture.oc')::uuid;
 readback jsonb; receipt jsonb; snapshot jsonb; rb text; b_dest uuid; oc2 uuid;
BEGIN
 readback:=public.pedagogical_shared_lesson_read_v1(s,y,a,c,d);
 IF jsonb_array_length(readback->'group'->'members')<>3 THEN RAISE EXCEPTION 'GET_MUTATED_DUE_SEPARATION'; END IF;
 PERFORM public.pedagogical_shared_lesson_apply_due_v1(s);
 readback:=public.pedagogical_shared_lesson_read_v1(s,y,a,c,d);
 SET CONSTRAINTS ALL IMMEDIATE; SET CONSTRAINTS ALL DEFERRED;
 IF jsonb_array_length(readback->'group'->'members')<>2
 OR EXISTS(SELECT 1 FROM jsonb_array_elements(readback->'group'->'members') e WHERE e->>'turma_id'=b::text)
 OR jsonb_array_length(readback->'group'->'slots')<>2
 -- Remaining two still grouped, reconciled with the column.
 OR NOT EXISTS(SELECT 1 FROM public.quadro_horarios q WHERE q.escola_id=s AND q.turma_id=a AND q.versao_id=oa AND q.slot_id=move_slot AND q.aula_conjunta_turma_id IS NULL)
 OR NOT EXISTS(SELECT 1 FROM public.quadro_horarios q WHERE q.escola_id=s AND q.turma_id=c AND q.versao_id=oc AND q.slot_id=move_slot AND q.aula_conjunta_turma_id=a)
 -- Leaving board republished at its destination, link cleared; the
 -- grouped version is preserved as history.
 OR NOT EXISTS(SELECT 1 FROM public.horario_versoes v JOIN public.quadro_horarios q
     ON (q.versao_id,q.escola_id,q.turma_id)=(v.id,v.escola_id,v.turma_id)
     WHERE v.escola_id=s AND v.turma_id=b AND v.status='publicada' AND v.id<>ob
       AND q.disciplina_id=d AND q.professor_id=p2 AND q.sala_id=room2
       AND q.slot_id<>move_slot AND q.aula_conjunta_turma_id IS NULL)
 OR NOT EXISTS(SELECT 1 FROM public.quadro_horarios q WHERE q.escola_id=s AND q.turma_id=b AND q.versao_id=ob AND q.slot_id=move_slot AND q.aula_conjunta_turma_id=a)
 THEN RAISE EXCEPTION 'SHARED_LESSON_DUE_SEPARATION_NOT_APPLIED %',readback; END IF;
 SELECT e->>'revision' INTO ra FROM jsonb_array_elements(readback->'group'->'members') e WHERE e->>'turma_id'=a::text;
 SELECT e->>'revision' INTO rc FROM jsonb_array_elements(readback->'group'->'members') e WHERE e->>'turma_id'=c::text;
 -- Guard still protects the remaining pair.
 BEGIN
   PERFORM public.upsert_quadro_horarios_versao_atomic(s,c,y,rc,jsonb_build_array(jsonb_build_object('slot_id',separate_slot,'disciplina_id',d,'professor_id',p2,'sala_id',room2,'aula_conjunta_turma_id',NULL)),true);
   SET CONSTRAINTS ALL IMMEDIATE;
   RAISE EXCEPTION 'DIRECT_REPUBLISH_DETACHED_REMAINING_GROUP';
 EXCEPTION WHEN SQLSTATE 'PT409' THEN IF SQLERRM<>'SHARED_LESSON_OFFICIAL_DETACHED' THEN RAISE; END IF; END;
 SET CONSTRAINTS ALL DEFERRED;
 -- Stale CAS on one member rejects the whole edit, boards unchanged.
 BEGIN
   PERFORM public.pedagogical_shared_lesson_write_v1(s,y,a,c,ra,rc,d,'[]'::jsonb,'edit',group_id,NULL,NULL,
     'a7000000-0000-4000-8000-000000000091',jsonb_build_object(a::text,ra,c::text,repeat('0',32)));
   RAISE EXCEPTION 'STALE_EDIT_ACCEPTED';
 EXCEPTION WHEN serialization_failure THEN IF SQLERRM<>'SHARED_LESSON_STALE' THEN RAISE; END IF; END;
 -- The separated turma rejoins, then the anchor leaves with two members
 -- remaining: the designated member is promoted and the group continues.
 SELECT q.slot_id INTO b_dest FROM public.quadro_horarios q
  JOIN public.horario_versoes v ON v.id=q.versao_id AND v.status='publicada'
  WHERE q.escola_id=s AND q.turma_id=b AND q.disciplina_id=d;
 snapshot:=public.pedagogical_timetable_editor_v1(s,b,y); rb:=snapshot->>'revision';
 receipt:=public.pedagogical_shared_lesson_write_v1(s,y,a,b,ra,rb,d,
   jsonb_build_array(jsonb_build_object('primary_slot_id',move_slot,'secondary_slot_id',move_slot,
     'secondary_from_slot_id',b_dest)),'join',group_id);
 SET CONSTRAINTS ALL IMMEDIATE; SET CONSTRAINTS ALL DEFERRED;
 ra:=receipt->>'primary_revision'; rb:=receipt->>'secondary_revision';
 IF jsonb_array_length(receipt->'members')<>3
 THEN RAISE EXCEPTION 'SHARED_LESSON_REJOIN_NOT_PERSISTED %',receipt; END IF;
 receipt:=public.pedagogical_shared_lesson_write_v1(s,y,b,a,rb,ra,d,'[]'::jsonb,'separate',group_id);
 SET CONSTRAINTS ALL IMMEDIATE; SET CONSTRAINTS ALL DEFERRED;
 IF receipt->>'valid_until' IS NOT NULL OR receipt->>'anchor_turma_id' IS DISTINCT FROM b::text
 OR (SELECT e->>'anchor' FROM jsonb_array_elements(receipt->'members') e WHERE e->>'turma_id'=b::text) IS DISTINCT FROM 'true'
 OR NOT EXISTS(SELECT 1 FROM public.horario_versoes v JOIN public.quadro_horarios q
     ON (q.versao_id,q.escola_id,q.turma_id)=(v.id,v.escola_id,v.turma_id)
     WHERE v.escola_id=s AND v.turma_id=b AND v.status='publicada'
       AND q.slot_id=move_slot AND q.disciplina_id=d AND q.aula_conjunta_turma_id IS NULL)
 OR NOT EXISTS(SELECT 1 FROM public.horario_versoes v JOIN public.quadro_horarios q
     ON (q.versao_id,q.escola_id,q.turma_id)=(v.id,v.escola_id,v.turma_id)
     WHERE v.escola_id=s AND v.turma_id=c AND v.status='publicada'
       AND q.slot_id=move_slot AND q.disciplina_id=d AND q.aula_conjunta_turma_id=b)
 OR NOT EXISTS(SELECT 1 FROM public.quadro_horarios q WHERE q.escola_id=s AND q.turma_id=c AND q.versao_id=oc AND q.slot_id=move_slot AND q.aula_conjunta_turma_id=a)
 OR NOT EXISTS(SELECT 1 FROM public.horario_versoes v JOIN public.quadro_horarios q
     ON (q.versao_id,q.escola_id,q.turma_id)=(v.id,v.escola_id,v.turma_id)
     WHERE v.escola_id=s AND v.turma_id=a AND v.status='publicada'
       AND q.slot_id=busy_slot AND q.disciplina_id=d)
 OR NOT EXISTS(SELECT 1 FROM public.horario_versoes v JOIN public.quadro_horarios q
     ON (q.versao_id,q.escola_id,q.turma_id)=(v.id,v.escola_id,v.turma_id)
     WHERE v.escola_id=s AND v.turma_id=a AND v.status='publicada'
       AND q.disciplina_id=d AND q.professor_id=p2 AND q.slot_id<>move_slot AND q.slot_id<>busy_slot
       AND q.aula_conjunta_turma_id IS NULL)
 THEN RAISE EXCEPTION 'SHARED_LESSON_ANCHOR_PROMOTION_NOT_PERSISTED %',receipt; END IF;
 readback:=public.pedagogical_shared_lesson_read_v1(s,y,b,c,d);
 SELECT e->>'revision' INTO rb FROM jsonb_array_elements(readback->'group'->'members') e WHERE e->>'turma_id'=b::text;
 SELECT e->>'revision',(e->>'official_id')::uuid INTO rc,oc2 FROM jsonb_array_elements(readback->'group'->'members') e WHERE e->>'turma_id'=c::text;
 -- Anchor leaves again with one member remaining: sole survivor is
 -- unlinked and the group dissolves at the effective instant.
 receipt:=public.pedagogical_shared_lesson_separation_preview_v1(s,y,group_id,b,now()+interval '2 days');
 IF receipt->>'dissolves_group' IS DISTINCT FROM 'true'
 OR receipt->'remaining_turma_ids' IS DISTINCT FROM jsonb_build_array(c)
 OR receipt->>'new_anchor_turma_id' IS NOT NULL
 THEN RAISE EXCEPTION 'SEPARATION_PREVIEW_DISSOLUTION_MISMATCH %',receipt; END IF;
 receipt:=public.pedagogical_shared_lesson_write_v1(s,y,c,b,rc,rb,d,'[]'::jsonb,'separate',group_id);
 SET CONSTRAINTS ALL IMMEDIATE; SET CONSTRAINTS ALL DEFERRED;
 IF receipt->>'valid_until' IS NULL OR receipt->>'separation_pending' IS DISTINCT FROM 'false'
 OR (SELECT e->>'anchor' FROM jsonb_array_elements(receipt->'members') e WHERE e->>'turma_id'=c::text) IS DISTINCT FROM 'true'
 OR NOT EXISTS(SELECT 1 FROM public.horario_versoes v JOIN public.quadro_horarios q
     ON (q.versao_id,q.escola_id,q.turma_id)=(v.id,v.escola_id,v.turma_id)
     WHERE v.escola_id=s AND v.turma_id=c AND v.status='publicada' AND v.id<>oc2
       AND q.slot_id=move_slot AND q.disciplina_id=d AND q.aula_conjunta_turma_id IS NULL)
 OR NOT EXISTS(SELECT 1 FROM public.quadro_horarios q WHERE q.escola_id=s AND q.turma_id=c AND q.versao_id=oc2 AND q.slot_id=move_slot AND q.aula_conjunta_turma_id=b)
 THEN RAISE EXCEPTION 'SHARED_LESSON_DISSOLUTION_NOT_PERSISTED %',receipt; END IF;
 readback:=public.pedagogical_shared_lesson_read_v1(s,y,b,c,d);
 IF readback->'group' IS DISTINCT FROM 'null'::jsonb
 THEN RAISE EXCEPTION 'SHARED_LESSON_DISSOLVED_GROUP_STILL_READABLE %',readback; END IF;
END $assert2$;
RESET ROLE;
DO $$ BEGIN
 IF (SELECT count(*) FROM internal.shared_lesson_groups WHERE valid_until IS NOT NULL)<>1
 OR (SELECT count(*) FROM internal.shared_lesson_members WHERE left_applied_at IS NOT NULL)<>2
 OR (SELECT count(*) FROM internal.shared_lesson_group_slots)<>3
 OR has_table_privilege('authenticated','internal.shared_lesson_groups','select')
 OR has_table_privilege('authenticated','internal.shared_lesson_members','select')
 OR has_function_privilege('anon','public.pedagogical_shared_lesson_write_v1(uuid,uuid,uuid,uuid,text,text,uuid,jsonb,text,uuid,timestamptz,uuid,uuid,jsonb)','execute')
 OR NOT has_function_privilege('authenticated','public.pedagogical_shared_lesson_write_v1(uuid,uuid,uuid,uuid,text,text,uuid,jsonb,text,uuid,timestamptz,uuid,uuid,jsonb)','execute')
 OR NOT has_function_privilege('authenticated','public.pedagogical_shared_lesson_read_v1(uuid,uuid,uuid,uuid,uuid)','execute')
 OR NOT has_function_privilege('authenticated','public.pedagogical_shared_lesson_apply_due_v1(uuid)','execute')
 OR has_function_privilege('authenticated','internal.apply_due_shared_lesson_separations(uuid,uuid,uuid,boolean)','execute')
 THEN RAISE EXCEPTION 'SHARED_LESSON_HISTORY_OR_AUTHORITY'; END IF;
 IF EXISTS (SELECT 1 FROM pg_catalog.pg_namespace WHERE nspname='cron')
    AND to_regclass('cron.job') IS NOT NULL THEN
   IF NOT EXISTS (SELECT 1 FROM cron.job WHERE jobname='klasse-shared-lesson-separations')
   THEN RAISE EXCEPTION 'SHARED_LESSON_CRON_JOB_MISSING'; END IF;
 END IF;
END $$;
ROLLBACK;
SELECT 'PASS N-member shared lessons: third join, room/time/teacher edit, rollback, future separation applied lazily, rejoin, anchor promotion and dissolution, history preserved';
