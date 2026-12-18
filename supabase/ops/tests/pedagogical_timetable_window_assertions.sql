-- Subject window contract: persisted per class offering, shared by editor and writers.
BEGIN;
SELECT set_config('fixture.actor','a7000000-0000-4000-8000-000000000020',true),set_config('fixture.tenant','a7000000-0000-4000-8000-000000000001',true),set_config('fixture.live','true',true),set_config('fixture.role','diretor_pedagogico',true);
UPDATE klasse_presence_private.institutional_staff_rollout SET enabled=true,pedagogical_assignments_enabled=true,pedagogical_assignment_changes_enabled=true,pedagogical_timetables_enabled=true,pedagogical_timetable_sync_enabled=true,pedagogical_timetable_editor_enabled=true WHERE school_id='a7000000-0000-4000-8000-000000000001';
UPDATE public.escola_users SET papel='diretor_pedagogico' WHERE escola_id='a7000000-0000-4000-8000-000000000001' AND user_id='a7000000-0000-4000-8000-000000000020';
INSERT INTO public.escola_turma_polos(escola_id,turma_id,ano_letivo,polo_id) SELECT 'a7000000-0000-4000-8000-000000000001','a7000000-0000-4000-8000-000000000005',2026,polo_id FROM public.escola_turma_polos WHERE escola_id='a7000000-0000-4000-8000-000000000001' AND turma_id='a7000000-0000-4000-8000-000000000006' ON CONFLICT DO NOTHING;
UPDATE public.turmas SET turno='N' WHERE escola_id='a7000000-0000-4000-8000-000000000001' AND id='a7000000-0000-4000-8000-000000000005';
INSERT INTO public.horario_slots(id,escola_id,turno_id,dia_semana,inicio,fim,is_intervalo,ordem) VALUES
 ('a7000000-0000-4000-8000-000000000041','a7000000-0000-4000-8000-000000000001','tarde',2,'14:00','14:45',false,1),
 ('a7000000-0000-4000-8000-000000000042','a7000000-0000-4000-8000-000000000001','tarde',3,'15:00','15:45',false,2),
 ('a7000000-0000-4000-8000-000000000043','a7000000-0000-4000-8000-000000000001','noite',6,'08:00','08:45',false,9);
SET LOCAL ROLE authenticated;
DO $$
DECLARE
 s uuid:='a7000000-0000-4000-8000-000000000001';
 y uuid:='a7000000-0000-4000-8000-000000000003';
 b uuid:='a7000000-0000-4000-8000-000000000006';
 c uuid:='a7000000-0000-4000-8000-000000000005';
 m uuid:='a7000000-0000-4000-8000-000000000014';
 d uuid:='a7000000-0000-4000-8000-000000000013';
 snap jsonb; saved jsonb; pub jsonb; subj jsonb;
 opp_slot uuid:='a7000000-0000-4000-8000-000000000041';
 opp_slot2 uuid:='a7000000-0000-4000-8000-000000000042';
 sat_slot uuid:='a7000000-0000-4000-8000-000000000043';
 own_slot uuid:='a7000000-0000-4000-8000-000000000034';
BEGIN
 -- Projection carries the canonical per-offering window.
 snap:=public.pedagogical_timetable_editor_v1(s,b,y);
 SELECT x INTO subj FROM jsonb_array_elements(snap->'subjects') x WHERE x->>'id'=d::text;
 IF subj IS NULL OR subj->>'janela_horario' IS DISTINCT FROM 'turno_da_turma' THEN RAISE EXCEPTION 'WINDOW_PROJECTION %',snap->'subjects'; END IF;
 IF snap->>'turno_turma' IS DISTINCT FROM 'matinal' OR EXISTS (SELECT 1 FROM jsonb_array_elements(snap->'slots') x WHERE x->>'id'=opp_slot::text) THEN RAISE EXCEPTION 'DEFAULT_WINDOW_EXPOSED_OPPOSITE_SLOT %',snap->'slots'; END IF;
 -- Default window rejects an opposite-shift slot at the item validator.
 BEGIN
  PERFORM public.upsert_quadro_horarios_versao_atomic(s,b,y,snap->>'revision',jsonb_build_array(jsonb_build_object('slot_id',opp_slot,'disciplina_id',d,'professor_id',NULL,'sala_id',NULL)),false);
  RAISE EXCEPTION 'OPPOSITE_ACCEPTED_BY_DEFAULT';
 EXCEPTION WHEN check_violation THEN IF SQLERRM NOT LIKE 'HORARIO_INVALID_CURRICULUM_OR_ASSIGNMENT%' THEN RAISE; END IF; END;
 -- Explicit configuration is persisted and confirmed by projection.
 -- Other tenant is refused.
 BEGIN
  PERFORM public.set_turma_disciplina_janela_horario_v1('a7000000-0000-4000-8000-000000000002',b,y,m,'turno_oposto');
  RAISE EXCEPTION 'WINDOW_CROSS_TENANT';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 saved:=public.set_turma_disciplina_janela_horario_v1(s,b,y,m,'turno_oposto');
 IF saved->>'janela_horario' IS DISTINCT FROM 'turno_oposto' THEN RAISE EXCEPTION 'WINDOW_NOT_SAVED %',saved; END IF;
 snap:=public.pedagogical_timetable_editor_v1(s,b,y);
 SELECT x INTO subj FROM jsonb_array_elements(snap->'subjects') x WHERE x->>'id'=d::text;
 IF subj->>'janela_horario' IS DISTINCT FROM 'turno_oposto' THEN RAISE EXCEPTION 'WINDOW_NOT_PROJECTED %',subj; END IF;
 IF NOT EXISTS (SELECT 1 FROM jsonb_array_elements(snap->'slots') x WHERE x->>'id'=opp_slot::text AND x->>'turno_id'='tarde') THEN RAISE EXCEPTION 'EXPLICIT_WINDOW_SLOT_MISSING %',snap->'slots'; END IF;
 -- Opposite-shift lesson is accepted for the configured offering and retains teacher/room validation.
 saved:=public.upsert_quadro_horarios_versao_atomic(s,b,y,snap->>'revision',jsonb_build_array(jsonb_build_object('slot_id',opp_slot,'disciplina_id',d,'professor_id',NULL,'sala_id',NULL)),false);
 IF saved->>'draft_id' IS NULL OR saved->>'official_id' IS NOT NULL THEN RAISE EXCEPTION 'WINDOW_DRAFT_FAILED %',saved; END IF;
 BEGIN
  PERFORM public.upsert_quadro_horarios_versao_atomic(s,b,y,saved->>'revision',jsonb_build_array(jsonb_build_object('slot_id',own_slot,'disciplina_id',d,'professor_id',NULL,'sala_id',NULL)),false);
  RAISE EXCEPTION 'OWN_SHIFT_ACCEPTED_OUTSIDE_WINDOW';
 EXCEPTION WHEN check_violation THEN IF SQLERRM NOT LIKE 'HORARIO_INVALID_CURRICULUM_OR_ASSIGNMENT%' THEN RAISE; END IF; END;
 -- Changing window with a saved opposite-shift lesson is blocked until the lesson is moved/removed.
 BEGIN
  PERFORM public.set_turma_disciplina_janela_horario_v1(s,b,y,m,'turno_da_turma');
  RAISE EXCEPTION 'WINDOW_CHANGED_WITH_LESSON';
 EXCEPTION WHEN SQLSTATE 'PT409' THEN IF SQLERRM NOT LIKE 'HORARIO_JANELA_COM_AULAS%' THEN RAISE; END IF; END;
 -- Publish the opposite-shift lesson through the real publication guard.
 pub:=public.upsert_quadro_horarios_versao_atomic(s,b,y,saved->>'revision',jsonb_build_array(jsonb_build_object('slot_id',opp_slot,'disciplina_id',d,'professor_id',NULL,'sala_id',NULL)),true);
 IF pub->>'official_id' IS NULL OR NOT EXISTS(SELECT 1 FROM public.quadro_horarios q WHERE q.turma_id=b AND q.versao_id=(pub->>'official_id')::uuid AND q.slot_id=opp_slot AND q.disciplina_id=d) THEN RAISE EXCEPTION 'WINDOW_PUBLISH_FAILED %',pub; END IF;
 snap:=public.pedagogical_timetable_editor_v1(s,b,y);
 IF NOT EXISTS (SELECT 1 FROM jsonb_array_elements(snap->'slots') x WHERE x->>'id'=opp_slot::text) OR NOT EXISTS (SELECT 1 FROM jsonb_array_elements(snap->'items') x WHERE x->>'slot_id'=opp_slot::text AND x->>'disciplina_id'=d::text) THEN RAISE EXCEPTION 'PUBLISHED_OPPOSITE_NOT_READABLE_IN_EDITOR'; END IF;
 -- Second opposite-shift slot can be drafted after publication; own overlap validation stays active.
 snap:=public.pedagogical_timetable_editor_v1(s,b,y);
 saved:=public.upsert_quadro_horarios_versao_atomic(s,b,y,snap->>'revision',jsonb_build_array(jsonb_build_object('slot_id',opp_slot,'disciplina_id',d,'professor_id',NULL,'sala_id',NULL),jsonb_build_object('slot_id',opp_slot2,'disciplina_id',d,'professor_id',NULL,'sala_id',NULL)),false);
 IF saved->>'draft_id' IS NULL THEN RAISE EXCEPTION 'WINDOW_SECOND_DRAFT_FAILED %',saved; END IF;
 -- Night shift cannot use an opposite shift; Saturday is accepted as its window on a Saturday own-shift slot.
 BEGIN
  PERFORM public.set_turma_disciplina_janela_horario_v1(s,c,y,m,'turno_oposto');
  RAISE EXCEPTION 'NIGHT_OPPOSITE_ACCEPTED';
 EXCEPTION WHEN check_violation THEN IF SQLERRM NOT LIKE 'HORARIO_JANELA_INVALIDA%' THEN RAISE; END IF; END;
 saved:=public.set_turma_disciplina_janela_horario_v1(s,c,y,m,'sabado');
 IF saved->>'janela_horario' IS DISTINCT FROM 'sabado' THEN RAISE EXCEPTION 'SATURDAY_WINDOW_NOT_SAVED %',saved; END IF;
 snap:=public.pedagogical_timetable_editor_v1(s,c,y);
 saved:=public.upsert_quadro_horarios_versao_atomic(s,c,y,snap->>'revision',jsonb_build_array(jsonb_build_object('slot_id',sat_slot,'disciplina_id',d,'professor_id',NULL,'sala_id',NULL)),false);
 IF saved->>'draft_id' IS NULL THEN RAISE EXCEPTION 'SATURDAY_DRAFT_FAILED %',saved; END IF;
 snap:=public.pedagogical_timetable_editor_v1(s,c,y);
 IF snap->>'turno_turma' IS DISTINCT FROM 'noite' OR NOT EXISTS (SELECT 1 FROM jsonb_array_elements(snap->'slots') x WHERE x->>'id'=sat_slot::text AND (x->>'dia_semana')::int=6) THEN RAISE EXCEPTION 'SATURDAY_SLOT_MISSING_FROM_EDITOR'; END IF;
 -- Invalid enum is rejected at the database boundary.
 BEGIN
  PERFORM public.set_turma_disciplina_janela_horario_v1(s,c,y,m,'invalida');
  RAISE EXCEPTION 'INVALID_WINDOW_ACCEPTED';
 EXCEPTION WHEN check_violation THEN IF SQLERRM NOT LIKE 'HORARIO_JANELA_INVALIDA%' THEN RAISE; END IF; END;
END $$;
RESET ROLE;
ROLLBACK;
SELECT 'PASS subject window: default rejects opposite shift, explicit window persisted/projected, opposite draft and publication, window change blocked with lessons, night rejects opposite and accepts Saturday';
