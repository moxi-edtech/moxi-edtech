-- Synthetic PG17 fixture from school-setup-resolution.
BEGIN;
INSERT INTO auth.users(id) VALUES('a7000000-0000-4000-8000-000000000022') ON CONFLICT DO NOTHING;
INSERT INTO auth.sessions(id,user_id,not_after) VALUES
 ('08310000-0000-4000-8000-000000000092','a7000000-0000-4000-8000-000000000022',now()+interval '1 hour');
SELECT set_config('request.jwt.claim.role','authenticated',true),
 set_config('request.jwt.claims','{"role":"authenticated","sub":"a7000000-0000-4000-8000-000000000022","session_id":"08310000-0000-4000-8000-000000000092"}',true);
SELECT set_config('fixture.actor','a7000000-0000-4000-8000-000000000022',true),
 set_config('fixture.tenant','a7000000-0000-4000-8000-000000000001',true),
 set_config('fixture.live','true',true),set_config('fixture.role','admin_escola',true),
 set_config('request.jwt.claim.sub','a7000000-0000-4000-8000-000000000022',true);
UPDATE cc_security.enforced_schools SET enabled=false WHERE escola_id='a7000000-0000-4000-8000-000000000001';
UPDATE public.escola_users SET papel='admin_escola'
WHERE escola_id='a7000000-0000-4000-8000-000000000001' AND user_id='a7000000-0000-4000-8000-000000000022';
UPDATE public.turmas SET ano_letivo_id='a7000000-0000-4000-8000-000000000003',session_id='a7000000-0000-4000-8000-000000000003',
 ano_letivo=(SELECT ano FROM public.anos_letivos WHERE id='a7000000-0000-4000-8000-000000000003'),status_validacao='ativo',status_fecho='ABERTO',turno='M'
WHERE escola_id='a7000000-0000-4000-8000-000000000001' AND id='a7000000-0000-4000-8000-000000000005';
-- Existing afternoon slots overlap the requested special clock block.
INSERT INTO public.horario_slots(id,escola_id,turno_id,dia_semana,ordem,inicio,fim,is_intervalo) VALUES
 ('08310000-0000-4000-8000-000000000001','a7000000-0000-4000-8000-000000000001','tarde',5,41,'13:50','14:40',false),
 ('08310000-0000-4000-8000-000000000002','a7000000-0000-4000-8000-000000000001','tarde',5,42,'14:40','15:30',false);
CREATE FUNCTION pg_temp.scope_allows(s uuid,t uuid,y uuid,d uuid,x uuid)
RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path='' AS $$
 SELECT internal.timetable_slot_allowed_for_offering_v1(s,t,y,d,x,'matinal','turno_da_turma','special:'||x::text,5)
$$;
DO $acl$
BEGIN
 IF has_function_privilege('anon','public.pedagogical_timetable_exception_create_v1(uuid,uuid,uuid[],uuid,integer,time,time,text)','EXECUTE')
 OR has_table_privilege('authenticated','internal.timetable_exception_scope_v1','INSERT')
 THEN RAISE EXCEPTION 'exception-time permissions too broad'; END IF;
END $acl$;
SET LOCAL ROLE authenticated;
DO $test$
DECLARE
 s uuid:='a7000000-0000-4000-8000-000000000001'; y uuid:='a7000000-0000-4000-8000-000000000003';
 c uuid:='a7000000-0000-4000-8000-000000000005'; d uuid:='a7000000-0000-4000-8000-000000000013';
 other uuid:='a7000000-0000-4000-8000-000000000006'; r jsonb; snap jsonb; sid uuid;
BEGIN
 r:=public.pedagogical_timetable_exception_create_v1(s,y,ARRAY[c],d,5,'14:30','16:00','tarde');
 sid:=(r->>'slot_id')::uuid;
 IF r IS DISTINCT FROM public.pedagogical_timetable_exception_create_v1(s,y,ARRAY[c],d,5,'14:30','16:00','tarde')
 THEN RAISE EXCEPTION 'retry duplicated the exceptional block'; END IF;
 IF NOT pg_temp.scope_allows(s,c,y,d,sid) OR pg_temp.scope_allows(s,other,y,d,sid) OR pg_temp.scope_allows(s,c,y,other,sid)
 OR pg_temp.scope_allows(s,c,other,d,sid)
 THEN RAISE EXCEPTION 'wrong exceptional scope'; END IF;
 BEGIN
 PERFORM public.pedagogical_timetable_exception_create_v1(other,y,ARRAY[c],d,5,'14:30','16:00','tarde');
 RAISE EXCEPTION 'other tenant accepted';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 snap:=public.pedagogical_timetable_editor_v1(s,c,y);
 IF NOT EXISTS (SELECT 1 FROM jsonb_array_elements(snap->'slots') x WHERE (x->>'id')::uuid=sid
  AND x->>'inicio'='14:30:00' AND x->>'fim'='16:00:00' AND (x->>'disciplina_excepcional_id')::uuid=d)
 THEN RAISE EXCEPTION 'editor did not return exact exceptional time'; END IF;
 r:=public.upsert_quadro_horarios_versao_atomic(s,c,y,snap->>'revision',
 jsonb_build_array(jsonb_build_object('slot_id',sid,'disciplina_id',d)),true);
 IF r->>'official_id' IS NULL THEN RAISE EXCEPTION 'official publication unsuccessful'; END IF;
 -- The grid may present overlapping choices, but the physical clock still
 -- rejects publishing two lessons in the same class at the same time.
 r:=public.pedagogical_timetable_exception_create_v1(s,y,ARRAY[c],d,5,'15:30','16:15','tarde');
 snap:=public.pedagogical_timetable_editor_v1(s,c,y);
 BEGIN
 PERFORM public.upsert_quadro_horarios_versao_atomic(s,c,y,snap->>'revision',
 jsonb_build_array(jsonb_build_object('slot_id',sid,'disciplina_id',d),jsonb_build_object('slot_id',r->>'slot_id','disciplina_id',d)),true);
 RAISE EXCEPTION 'overlapping exceptional lessons incorrectly published';
 EXCEPTION WHEN check_violation THEN
   IF SQLERRM NOT LIKE 'HORARIO_CONFLICT%' THEN RAISE; END IF;
 END;
 IF public.pedagogical_timetable_editor_v1(s,c,y)->>'official_id' IS DISTINCT FROM snap->>'official_id'
 THEN RAISE EXCEPTION 'failed publication replaced official'; END IF;
END $test$;
RESET ROLE;
DO $unchanged$
BEGIN
 BEGIN
   UPDATE public.horario_slots SET inicio='14:35' WHERE turno_id LIKE 'special:%';
   RAISE EXCEPTION 'regular slot update reached exceptional clocks';
 EXCEPTION WHEN check_violation THEN
   IF SQLERRM <> 'HORARIO_ESPECIAL_IMUTAVEL' THEN RAISE; END IF;
 END;
 IF (SELECT count(*) FROM public.horario_slots WHERE id in ('08310000-0000-4000-8000-000000000001','08310000-0000-4000-8000-000000000002') AND turno_id='tarde' AND retired_at IS NULL)<>2
 THEN RAISE EXCEPTION 'normal afternoon grid changed'; END IF;
END $unchanged$;
ROLLBACK;
SELECT 'PASS: exact clock, scoped offering, tenant denial, idempotence, publication and unchanged common grid';
