BEGIN;
SELECT set_config('fixture.actor','a7000000-0000-4000-8000-000000000020',true),set_config('fixture.tenant','a7000000-0000-4000-8000-000000000001',true),set_config('fixture.live','true',true),set_config('fixture.role','diretor_pedagogico',true),set_config('request.jwt.claim.sub','a7000000-0000-4000-8000-000000000020',true);
UPDATE klasse_presence_private.institutional_staff_rollout SET pedagogical_assignments_enabled=true,pedagogical_assignment_changes_enabled=true,pedagogical_timetables_enabled=true,pedagogical_timetable_editor_enabled=true,pedagogical_classes_enabled=true WHERE school_id='a7000000-0000-4000-8000-000000000001';
SET LOCAL ROLE authenticated;
DO $$
DECLARE s uuid:='a7000000-0000-4000-8000-000000000001'; y uuid:='a7000000-0000-4000-8000-000000000003'; t uuid:='a7000000-0000-4000-8000-000000000006'; first jsonb; second jsonb;
BEGIN
 first:=public.pedagogical_timetable_create_room_v1(s,t,y,'Sala de teste',42);
 second:=public.pedagogical_timetable_create_room_v1(s,t,y,' sala de teste ',42);
 IF first->>'id' IS NULL OR first->>'id' IS DISTINCT FROM second->>'id' THEN RAISE EXCEPTION 'ROOM_DUPLICATED'; END IF;
 BEGIN PERFORM public.pedagogical_timetable_create_room_v1('a7000000-0000-4000-8000-000000000002',t,y,'Outra escola',42); RAISE EXCEPTION 'ROOM_TENANT_BYPASS'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN PERFORM public.pedagogical_timetable_create_room_v1(s,'a7000000-0000-4000-8000-000000000005',y,'Outro polo',42); RAISE EXCEPTION 'ROOM_POLO_BYPASS'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
RESET ROLE;
DO $$ BEGIN
 IF (SELECT count(*) FROM public.salas WHERE escola_id='a7000000-0000-4000-8000-000000000001' AND nome='Sala de teste')<>1 THEN RAISE EXCEPTION 'ROOM_NOT_PERSISTED'; END IF;
END $$;
ROLLBACK;
