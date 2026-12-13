BEGIN;
SET LOCAL ROLE authenticated;
SELECT set_config('test.actor','10000000-0000-4000-8000-000000000001',true),set_config('test.school','00000000-0000-4000-8000-000000000001',true);
DO $$ DECLARE r record; setting text; n integer;
BEGIN
 SELECT * INTO STRICT r FROM public.get_turma_disciplinas_pedagogico('00000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000001');
 IF r.professor_email IS NOT NULL OR r.professor_nome<>'Docente' OR r.carga_horaria_semanal<>0 THEN RAISE EXCEPTION 'projection/zero invalid'; END IF;
 FOREACH setting IN ARRAY ARRAY['test.live','test.gate','test.cap'] LOOP
  PERFORM set_config(setting,'false',true);
  BEGIN
   PERFORM public.get_turma_disciplinas_pedagogico('00000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000001');
   RAISE EXCEPTION 'accepted %',setting;
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  PERFORM set_config(setting,'true',true);
 END LOOP;
 FOREACH setting IN ARRAY ARRAY['test.rotation','test.forged'] LOOP
  PERFORM set_config(setting,'true',true);
  BEGIN
   PERFORM public.get_turma_disciplinas_pedagogico('00000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000001');
   RAISE EXCEPTION 'accepted %',setting;
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  PERFORM set_config(setting,'false',true);
 END LOOP;
 BEGIN
  PERFORM public.get_turma_disciplinas_pedagogico('00000000-0000-4000-8000-000000000002','20000000-0000-4000-8000-000000000001');
  RAISE EXCEPTION 'accepted foreign school';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN
  PERFORM public.get_turma_disciplinas_pedagogico('00000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000002');
  RAISE EXCEPTION 'accepted unassigned polo/year';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 PERFORM set_config('test.actor','10000000-0000-4000-8000-000000000002',true);
 SELECT * INTO STRICT r FROM public.get_turma_disciplinas_pedagogico('00000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000001');
 IF r.professor_email IS DISTINCT FROM 'private@example.invalid' THEN RAISE EXCEPTION 'legacy projection changed'; END IF;
 PERFORM set_config('test.actor','',true);
 BEGIN
  PERFORM public.get_turma_disciplinas_pedagogico('00000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000001');
  RAISE EXCEPTION 'accepted unauthenticated';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
ROLLBACK;
SELECT 'PASS class reader: projection, zero, live session, rotation, gate, capabilities, actor, tenant, polo/year, legacy and unauthenticated';
