-- Disposable PostgreSQL fixture. Before the delta, the same writer must
-- reject coexistence; after it, test busy draft, stale owner, and exact readback.
\if :{?expect_coexistence_block}
\else
\set expect_coexistence_block false
\endif
BEGIN;
UPDATE klasse_presence_private.institutional_staff_rollout
SET enabled=true,pedagogical_assignments_enabled=true,pedagogical_assignment_changes_enabled=true,
    pedagogical_timetables_enabled=true,pedagogical_timetable_sync_enabled=true,pedagogical_timetable_editor_enabled=true
WHERE school_id='a7000000-0000-4000-8000-000000000001';
UPDATE public.escola_users SET papel='diretor_pedagogico'
WHERE escola_id='a7000000-0000-4000-8000-000000000001' AND user_id='a7000000-0000-4000-8000-000000000020';
INSERT INTO public.escola_turma_polos(escola_id,turma_id,ano_letivo,polo_id)
SELECT escola_id,'a7000000-0000-4000-8000-000000000005'::uuid,ano_letivo,polo_id
FROM public.escola_turma_polos WHERE escola_id='a7000000-0000-4000-8000-000000000001' AND turma_id='a7000000-0000-4000-8000-000000000006'
ON CONFLICT DO NOTHING;
INSERT INTO public.escola_user_polos(escola_id,user_id,polo_id)
SELECT escola_id,'a7000000-0000-4000-8000-000000000020',polo_id FROM public.escola_turma_polos
WHERE escola_id='a7000000-0000-4000-8000-000000000001' AND turma_id='a7000000-0000-4000-8000-000000000005'
ON CONFLICT DO NOTHING;
INSERT INTO public.profiles(user_id,role) VALUES
 ('a7000000-0000-4000-8000-000000000080','professor'),('a7000000-0000-4000-8000-000000000081','professor'),('a7000000-0000-4000-8000-000000000082','professor');
INSERT INTO public.escola_users(escola_id,user_id,papel)
SELECT 'a7000000-0000-4000-8000-000000000001',user_id,'professor' FROM public.profiles
WHERE user_id IN ('a7000000-0000-4000-8000-000000000080','a7000000-0000-4000-8000-000000000081','a7000000-0000-4000-8000-000000000082');
INSERT INTO public.teachers(id,escola_id,profile_id,nome_completo,carga_horaria_maxima,turnos_disponiveis) VALUES
 ('a7000000-0000-4000-8000-000000000090','a7000000-0000-4000-8000-000000000001','a7000000-0000-4000-8000-000000000080','Docente actual',20,ARRAY['Manhã']),
 ('a7000000-0000-4000-8000-000000000091','a7000000-0000-4000-8000-000000000001','a7000000-0000-4000-8000-000000000081','Docente disponível',20,ARRAY['Manhã']),
 ('a7000000-0000-4000-8000-000000000092','a7000000-0000-4000-8000-000000000001','a7000000-0000-4000-8000-000000000082','Docente ocupado',20,ARRAY['Manhã']);
INSERT INTO public.professores(id,escola_id,profile_id) VALUES
 ('a7000000-0000-4000-8000-000000000100','a7000000-0000-4000-8000-000000000001','a7000000-0000-4000-8000-000000000080'),
 ('a7000000-0000-4000-8000-000000000101','a7000000-0000-4000-8000-000000000001','a7000000-0000-4000-8000-000000000081'),
 ('a7000000-0000-4000-8000-000000000102','a7000000-0000-4000-8000-000000000001','a7000000-0000-4000-8000-000000000082');
INSERT INTO public.horario_slots(id,escola_id,turno_id,dia_semana,inicio,fim,is_intervalo,ordem) VALUES
 ('a7000000-0000-4000-8000-000000000133','a7000000-0000-4000-8000-000000000001','matinal',3,'10:00','10:45',false,5),
 ('a7000000-0000-4000-8000-000000000134','a7000000-0000-4000-8000-000000000001','matinal',3,'11:00','11:45',false,6);
SELECT set_config('fixture.expect_coexistence_block', :'expect_coexistence_block',true),
       set_config('fixture.tenant','a7000000-0000-4000-8000-000000000001',true),
       set_config('fixture.live','true',true),set_config('fixture.role','diretor_pedagogico',true),
       set_config('fixture.actor','a7000000-0000-4000-8000-000000000020',true),
       set_config('request.jwt.claim.sub','a7000000-0000-4000-8000-000000000020',true);
SET LOCAL ROLE authenticated;
DO $test$
DECLARE
 s CONSTANT uuid:='a7000000-0000-4000-8000-000000000001'; y CONSTANT uuid:='a7000000-0000-4000-8000-000000000003';
 t CONSTANT uuid:='a7000000-0000-4000-8000-000000000006'; peer CONSTANT uuid:='a7000000-0000-4000-8000-000000000005';
 m CONSTANT uuid:='a7000000-0000-4000-8000-000000000014'; d CONSTANT uuid:='a7000000-0000-4000-8000-000000000013';
 p_old CONSTANT uuid:='a7000000-0000-4000-8000-000000000100'; p_new CONSTANT uuid:='a7000000-0000-4000-8000-000000000101'; p_busy CONSTANT uuid:='a7000000-0000-4000-8000-000000000102';
 old_slot CONSTANT uuid:='a7000000-0000-4000-8000-000000000133'; draft_slot CONSTANT uuid:='a7000000-0000-4000-8000-000000000134';
 expect_denied CONSTANT boolean:=current_setting('fixture.expect_coexistence_block')::boolean;
 current_class uuid; owner uuid; official_id uuid; draft_id uuid; next_id uuid;
 snap jsonb; choices jsonb; official_items jsonb; working_items jsonb; after_failure jsonb;
BEGIN
 FOREACH current_class IN ARRAY ARRAY[t,peer] LOOP
   SELECT td.professor_id INTO owner FROM public.turma_disciplinas td WHERE td.escola_id=s AND td.turma_id=current_class AND td.curso_matriz_id=m;
   IF owner IS NOT NULL THEN
     PERFORM public.remove_teacher_assignment_atomic(s,current_class,d,owner);
     SET CONSTRAINTS ALL IMMEDIATE; SET CONSTRAINTS ALL DEFERRED;
   END IF;
 END LOOP;
 PERFORM public.assign_professor_turma_disciplina_atomic(s,peer,m,p_busy);
 PERFORM public.assign_professor_turma_disciplina_atomic(s,t,m,p_old);
 SET CONSTRAINTS ALL IMMEDIATE; SET CONSTRAINTS ALL DEFERRED;
 snap:=public.pedagogical_timetable_editor_v1(s,peer,y);
 PERFORM public.upsert_quadro_horarios_versao_atomic(s,peer,y,snap->>'revision',
   jsonb_build_array(jsonb_build_object('slot_id',draft_slot,'disciplina_id',d,'professor_id',p_busy,'sala_id',NULL)),true);
 official_items:=jsonb_build_array(jsonb_build_object('slot_id',old_slot,'disciplina_id',d,'professor_id',p_old,'sala_id',NULL));
 working_items:=jsonb_build_array(jsonb_build_object('slot_id',draft_slot,'disciplina_id',d,'professor_id',p_old,'sala_id',NULL));
 snap:=public.pedagogical_timetable_editor_v1(s,t,y);
 snap:=public.upsert_quadro_horarios_versao_atomic(s,t,y,snap->>'revision',official_items,true);
 official_id:=(snap->>'official_id')::uuid;
 snap:=public.upsert_quadro_horarios_versao_atomic(s,t,y,snap->>'revision',working_items,false);
 draft_id:=(snap->>'draft_id')::uuid;
 IF official_id IS NULL OR draft_id IS NULL OR official_id=draft_id THEN RAISE EXCEPTION 'FIXTURE_MISSING_VERSIONS'; END IF;
 choices:=public.school_teacher_proposals_v1(s,y,t);
 IF expect_denied THEN
   IF EXISTS (SELECT 1 FROM jsonb_array_elements(choices->'assignedItems') x WHERE x->>'matrixId'=m::text)
    THEN RAISE EXCEPTION 'LEGACY_READER_ALREADY_EXPOSES_SWAP'; END IF;
   BEGIN
     PERFORM public.trocar_professor_turma_disciplina_atomic(s,t,m,p_old,p_new);
     RAISE EXCEPTION 'LEGACY_SWAP_NOT_BLOCKED';
   EXCEPTION WHEN SQLSTATE 'PT409' THEN
     IF SQLERRM<>'PEDAGOGICAL_ASSIGNMENT_SYNC_REQUIRED' THEN RAISE; END IF;
   END;
   RETURN;
 END IF;
 IF NOT EXISTS(SELECT 1 FROM jsonb_array_elements(choices->'assignedItems') x
    CROSS JOIN LATERAL jsonb_array_elements(x->'candidates') c
    WHERE x->>'matrixId'=m::text AND c->>'professorId'=p_new::text AND NOT (c->>'timetableConflict')::boolean)
   OR NOT EXISTS(SELECT 1 FROM jsonb_array_elements(choices->'assignedItems') x
    CROSS JOIN LATERAL jsonb_array_elements(x->'candidates') c
    WHERE x->>'matrixId'=m::text AND c->>'professorId'=p_busy::text AND (c->>'timetableConflict')::boolean)
 THEN RAISE EXCEPTION 'REPLACEMENT_PROPOSAL_WRONG %',choices; END IF;
 BEGIN
   PERFORM public.trocar_professor_turma_disciplina_atomic(s,t,m,p_old,p_busy);
   SET CONSTRAINTS ALL IMMEDIATE;
   RAISE EXCEPTION 'BUSY_DRAFT_TEACHER_ACCEPTED';
 EXCEPTION WHEN SQLSTATE 'PT409' THEN
   IF SQLERRM NOT LIKE 'HORARIO_SYNC_CONFLICT%' AND SQLERRM<>'TEACHER_REPLACE_SCHEDULE_CONFLICT' THEN RAISE; END IF;
 END;
 after_failure:=public.pedagogical_timetable_editor_v1(s,t,y);
 IF after_failure->>'official_id' IS DISTINCT FROM official_id::text OR after_failure->>'draft_id' IS DISTINCT FROM draft_id::text
   OR after_failure->'items'->0->>'professor_id' IS DISTINCT FROM p_old::text
   OR NOT EXISTS(SELECT 1 FROM public.turma_disciplinas td WHERE td.escola_id=s AND td.turma_id=t AND td.curso_matriz_id=m AND td.professor_id=p_old)
 THEN RAISE EXCEPTION 'CONFLICT_MUTATED_ASSIGNMENT'; END IF;
 PERFORM public.trocar_professor_turma_disciplina_atomic(s,t,m,p_old,p_new);
 SET CONSTRAINTS ALL IMMEDIATE; SET CONSTRAINTS ALL DEFERRED;
 snap:=public.pedagogical_timetable_editor_v1(s,t,y);
 next_id:=(snap->>'official_id')::uuid;
 IF next_id IS NULL OR next_id=official_id OR next_id=draft_id OR snap->>'draft_id' IS DISTINCT FROM draft_id::text
   OR snap->'items'->0->>'slot_id' IS DISTINCT FROM draft_slot::text OR snap->'items'->0->>'professor_id' IS DISTINCT FROM p_new::text
   OR NOT EXISTS(SELECT 1 FROM public.quadro_horarios q WHERE q.versao_id=next_id AND q.slot_id=old_slot AND q.professor_id=p_new)
   OR NOT EXISTS(SELECT 1 FROM public.quadro_horarios q JOIN public.horario_versoes h ON h.id=q.versao_id
      WHERE q.versao_id=official_id AND h.status='arquivada' AND q.slot_id=old_slot AND q.professor_id=p_old)
   OR NOT EXISTS(SELECT 1 FROM public.turma_disciplinas td WHERE td.escola_id=s AND td.turma_id=t AND td.curso_matriz_id=m AND td.professor_id=p_new)
   OR NOT EXISTS(SELECT 1 FROM public.turma_disciplinas_professores tdp WHERE tdp.escola_id=s AND tdp.turma_id=t AND tdp.disciplina_id=d AND tdp.professor_id=p_new)
 THEN RAISE EXCEPTION 'REPLACEMENT_DID_NOT_PRESERVE_DRAFT_OR_HISTORY %',snap; END IF;
 BEGIN
   PERFORM public.trocar_professor_turma_disciplina_atomic(s,t,m,p_old,p_new);
   RAISE EXCEPTION 'STALE_OWNER_ACCEPTED';
 EXCEPTION WHEN SQLSTATE 'PT409' THEN IF SQLERRM<>'TEACHER_REPLACE_PREVIOUS_MISMATCH' THEN RAISE; END IF; END;
 -- This change must not unlock removal in the dual-version state.
 BEGIN
   PERFORM public.remove_teacher_assignment_atomic(s,t,d,p_new);
   RAISE EXCEPTION 'REMOVAL_PROTECTION_WEAKENED';
 EXCEPTION WHEN SQLSTATE 'PT409' THEN IF SQLERRM<>'PEDAGOGICAL_ASSIGNMENT_SYNC_REQUIRED' THEN RAISE; END IF; END;
END $test$;
RESET ROLE;
ROLLBACK;
SELECT 'PASS scoped teacher replacement (legacy block expected: '||:'expect_coexistence_block'||')';
