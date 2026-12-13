BEGIN;
SELECT set_config('fixture.actor','a7000000-0000-4000-8000-000000000020',true),set_config('fixture.tenant','a7000000-0000-4000-8000-000000000001',true),set_config('fixture.live','true',true),set_config('fixture.role','diretor_pedagogico',true);
INSERT INTO public.horario_slots(id,escola_id,turno_id,dia_semana,inicio,fim,is_intervalo,ordem) VALUES
 ('a7000000-0000-4000-8000-000000000034','a7000000-0000-4000-8000-000000000001','matinal',1,'09:30','10:15',false,3);
UPDATE klasse_presence_private.institutional_staff_rollout SET pedagogical_assignment_changes_enabled=true,pedagogical_timetables_enabled=true,pedagogical_timetable_sync_enabled=true WHERE school_id='a7000000-0000-4000-8000-000000000001';
SET LOCAL ROLE authenticated;
DO $$ BEGIN
 BEGIN PERFORM public.pedagogical_timetable_editor_v1('a7000000-0000-4000-8000-000000000001','a7000000-0000-4000-8000-000000000007','a7000000-0000-4000-8000-000000000003');RAISE EXCEPTION 'EDITOR_GATE';EXCEPTION WHEN insufficient_privilege THEN NULL;END;
END $$;
RESET ROLE;
UPDATE klasse_presence_private.institutional_staff_rollout SET pedagogical_timetable_editor_enabled=true WHERE school_id='a7000000-0000-4000-8000-000000000001';
SET LOCAL ROLE authenticated;
DO $$
DECLARE s uuid:='a7000000-0000-4000-8000-000000000001'; t uuid:='a7000000-0000-4000-8000-000000000007'; y uuid:='a7000000-0000-4000-8000-000000000003'; d uuid:='a7000000-0000-4000-8000-000000000013'; p uuid:='a7000000-0000-4000-8000-000000000024'; v uuid; v2 uuid; a jsonb; b jsonb; c jsonb; items jsonb;
BEGIN
 BEGIN PERFORM public.pedagogical_timetable_editor_v1(s,'a7000000-0000-4000-8000-000000000005',y);RAISE EXCEPTION 'POLO_READ';EXCEPTION WHEN insufficient_privilege THEN NULL;END;
 BEGIN PERFORM public.pedagogical_timetable_editor_v1('a7000000-0000-4000-8000-000000000002',t,y);RAISE EXCEPTION 'TENANT_READ';EXCEPTION WHEN insufficient_privilege THEN NULL;END;
 a:=public.pedagogical_timetable_editor_v1(s,t,y);
 IF jsonb_array_length(a->'slots')<>3 OR jsonb_array_length(a->'subjects')<>1 THEN RAISE EXCEPTION 'EDITOR_PROJECTION %',a;END IF;
 items:=jsonb_build_array(jsonb_build_object('slot_id','a7000000-0000-4000-8000-000000000031','disciplina_id',d,'professor_id',p,'sala_id',NULL));
 b:=public.upsert_quadro_horarios_versao_atomic(s,t,y,a->>'revision',items,false);
 v:=(b->>'draft_id')::uuid;
 IF v IS NULL OR b->>'official_id' IS NOT NULL THEN RAISE EXCEPTION 'DRAFT_NOT_SAVED %',b;END IF;
 BEGIN PERFORM public.upsert_quadro_horarios_versao_atomic(s,t,y,a->>'revision',items,false);RAISE EXCEPTION 'STALE_DRAFT';EXCEPTION WHEN SQLSTATE 'PT409' THEN NULL;END;
 BEGIN PERFORM public.upsert_quadro_horarios_versao_atomic(s,t,v,items,true);RAISE EXCEPTION 'CAS_BYPASS';EXCEPTION WHEN SQLSTATE 'PT409' THEN NULL;END;
 c:=public.upsert_quadro_horarios_versao_atomic(s,t,y,b->>'revision',items,true);
 IF c->>'official_id' IS DISTINCT FROM v::text OR c->>'draft_id' IS NOT NULL THEN RAISE EXCEPTION 'FIRST_PUBLISH %',c;END IF;
 items:=jsonb_set(items,'{0,slot_id}',to_jsonb('a7000000-0000-4000-8000-000000000034'::text));
 a:=public.upsert_quadro_horarios_versao_atomic(s,t,y,c->>'revision',items,false);
 v2:=(a->>'draft_id')::uuid;
 IF v2 IS NULL OR v2=v OR a->>'official_id' IS DISTINCT FROM v::text THEN RAISE EXCEPTION 'OFFICIAL_NOT_PRESERVED';END IF;
 BEGIN PERFORM public.upsert_quadro_horarios_versao_atomic(s,t,y,a->>'revision',jsonb_set(items,'{0,professor_id}',to_jsonb(gen_random_uuid())),true);RAISE EXCEPTION 'INVALID_PROFESSOR';EXCEPTION WHEN check_violation THEN NULL;END;
 IF NOT EXISTS(SELECT 1 FROM public.horario_versoes WHERE id=v AND status='publicada') THEN RAISE EXCEPTION 'FAILED_REPUBLISH_DIRTY';END IF;
 b:=public.upsert_quadro_horarios_versao_atomic(s,t,y,a->>'revision',items,true);
 IF b->>'official_id' IS DISTINCT FROM v2::text OR NOT EXISTS(SELECT 1 FROM public.horario_versoes WHERE id=v AND status='arquivada')
 OR NOT EXISTS(SELECT 1 FROM public.quadro_horarios WHERE versao_id=v AND slot_id='a7000000-0000-4000-8000-000000000031')
 THEN RAISE EXCEPTION 'REPUBLICATION_FAILED %',b;END IF;
 BEGIN PERFORM public.upsert_quadro_horarios_versao_atomic(s,t,y,c->>'revision',items,true);RAISE EXCEPTION 'STALE_OFFICIAL';EXCEPTION WHEN SQLSTATE 'PT409' THEN NULL;END;
 BEGIN PERFORM klasse_private.pedagogical_manual_timetable_context(s,t,v2,'write');RAISE EXCEPTION 'PRIVATE_CONTEXT';EXCEPTION WHEN insufficient_privilege THEN NULL;END;
END $$;
RESET ROLE;
DO $$ BEGIN IF EXISTS(SELECT 1 FROM internal.pedagogical_manual_timetable_context) THEN RAISE EXCEPTION 'CONTEXT_NOT_DRAINED'; END IF;END $$;
SELECT set_config('fixture.live','false',true);
SET LOCAL ROLE authenticated;
DO $$ BEGIN
 BEGIN PERFORM public.pedagogical_timetable_editor_v1('a7000000-0000-4000-8000-000000000001','a7000000-0000-4000-8000-000000000007','a7000000-0000-4000-8000-000000000003');RAISE EXCEPTION 'REVOKED_EDITOR';EXCEPTION WHEN insufficient_privilege THEN NULL;END;
END $$;
RESET ROLE;
ROLLBACK;
SELECT 'PASS DP editor: scoped projection, CAS draft and official, atomic republication, protected legacy entrypoints';
