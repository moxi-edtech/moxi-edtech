-- Synthetic PostgreSQL 17 only; exercises the candidate's actual writer and
-- publication guards. JWT claims are fixture inputs, not a hosted GoTrue login.
BEGIN;
INSERT INTO auth.users(id) VALUES('a7000000-0000-4000-8000-000000000022') ON CONFLICT DO NOTHING;
INSERT INTO auth.sessions(id,user_id,not_after) VALUES('a7000000-0000-4000-8000-000000000099','a7000000-0000-4000-8000-000000000022',now()+interval '1 hour');
SELECT set_config('request.jwt.claim.role','authenticated',true),set_config('request.jwt.claims','{"role":"authenticated","sub":"a7000000-0000-4000-8000-000000000022","session_id":"a7000000-0000-4000-8000-000000000099"}',true);
SELECT set_config('fixture.temporal_existing_draft', 'true',true);
SELECT set_config('fixture.actor','a7000000-0000-4000-8000-000000000022',true),
 set_config('fixture.tenant','a7000000-0000-4000-8000-000000000001',true),
 set_config('fixture.live','true',true),set_config('fixture.role','admin_escola',true),
 set_config('request.jwt.claim.sub','a7000000-0000-4000-8000-000000000022',true);
-- Test the existing unrestricted school role; scoped rejection is a separate P0.
UPDATE cc_security.enforced_schools SET enabled=false WHERE escola_id='a7000000-0000-4000-8000-000000000001';
UPDATE public.escola_users SET papel='admin_escola'
WHERE escola_id='a7000000-0000-4000-8000-000000000001' AND user_id='a7000000-0000-4000-8000-000000000022';
UPDATE public.turmas SET ano_letivo_id='a7000000-0000-4000-8000-000000000003',session_id='a7000000-0000-4000-8000-000000000003',
 ano_letivo=(SELECT ano FROM public.anos_letivos WHERE id='a7000000-0000-4000-8000-000000000003'),status_validacao='ativo',status_fecho='ABERTO',turno='M'
WHERE escola_id='a7000000-0000-4000-8000-000000000001'
 AND id='a7000000-0000-4000-8000-000000000005';
DO $fixture$ DECLARE
 s uuid:='a7000000-0000-4000-8000-000000000001'; c uuid:='a7000000-0000-4000-8000-000000000005';
 v1 uuid:='07780000-0000-4000-8000-000000000001'; v2 uuid:='07780000-0000-4000-8000-000000000002'; v3 uuid:='07780000-0000-4000-8000-000000000003';
 t uuid:='07780000-0000-4000-8000-000000000004'; subj uuid:='a7000000-0000-4000-8000-000000000013';
BEGIN
 -- The installed test guards apply to all versions. Use the existing
 -- publisher to seed an official version and then genuinely archive it.
 INSERT INTO public.horario_slots(id,escola_id,turno_id,dia_semana,inicio,fim,is_intervalo,ordem)
 VALUES(t,s,'matinal',5,'08:00','08:45',false,1);
 INSERT INTO public.horario_versoes(id,escola_id,turma_id,status) VALUES(v1,s,c,'draft');
 INSERT INTO public.quadro_horarios(escola_id,turma_id,disciplina_id,slot_id,versao_id) VALUES(s,c,subj,t,v1);
 PERFORM public.publish_horario_versao(s,c,v1);
 INSERT INTO public.horario_versoes(id,escola_id,turma_id,status) VALUES(v2,s,c,'draft');
 INSERT INTO public.quadro_horarios(escola_id,turma_id,disciplina_id,slot_id,versao_id) VALUES(s,c,subj,t,v2);
 PERFORM public.publish_horario_versao(s,c,v2);
 IF current_setting('fixture.temporal_existing_draft')::boolean THEN
  INSERT INTO public.horario_versoes(id,escola_id,turma_id,status) VALUES(v3,s,c,'draft');
  INSERT INTO public.quadro_horarios(escola_id,turma_id,disciplina_id,slot_id,versao_id) VALUES(s,c,subj,t,v3);
 END IF;
END $fixture$;

-- Synthetic legacy data only: import lesson reference into a live interval,
-- as found in the incident. No security trigger is disabled.
INSERT INTO public.horario_slots(id,escola_id,turno_id,dia_semana,inicio,fim,is_intervalo,ordem)
VALUES('07780000-0000-4000-8000-000000000005','a7000000-0000-4000-8000-000000000001','matinal',5,'08:45','09:05',true,2);
UPDATE public.quadro_horarios SET slot_id='07780000-0000-4000-8000-000000000005'
 WHERE versao_id='07780000-0000-4000-8000-000000000003';
INSERT INTO public.quadro_horarios(escola_id,turma_id,disciplina_id,slot_id,versao_id)
VALUES('a7000000-0000-4000-8000-000000000001','a7000000-0000-4000-8000-000000000005',
 'a7000000-0000-4000-8000-000000000013','07780000-0000-4000-8000-000000000004','07780000-0000-4000-8000-000000000003');
-- Capture IDs and complete original rows; checks run after the actual RPC.
CREATE TEMP TABLE cascade_expected AS
 SELECT v.id AS version_id,v.status,to_jsonb(q) AS lesson,to_jsonb(s) AS slot
 FROM public.horario_versoes v JOIN public.quadro_horarios q ON q.versao_id=v.id
 JOIN public.horario_slots s ON s.id=q.slot_id
 WHERE v.id IN ('07780000-0000-4000-8000-000000000001','07780000-0000-4000-8000-000000000002','07780000-0000-4000-8000-000000000003');
GRANT SELECT ON cascade_expected TO authenticated;
SET LOCAL ROLE authenticated;
DO $test$ DECLARE prev jsonb; next jsonb; err_detail text;
 school uuid:='a7000000-0000-4000-8000-000000000001'; turma uuid:='a7000000-0000-4000-8000-000000000005';
 pause uuid:='07780000-0000-4000-8000-000000000005';
BEGIN
 SELECT jsonb_agg(to_jsonb(h) ORDER BY ordem) INTO prev FROM public.horario_slots h
 WHERE h.escola_id=school AND turno_id='matinal' AND dia_semana=5 AND retired_at IS NULL;
 SELECT jsonb_agg(CASE WHEN e->>'id'=pause::text THEN e||jsonb_build_object('inicio','08:50','fim','09:10')
 ELSE e||jsonb_build_object('inicio','08:05','fim','08:50') END ORDER BY (e->>'ordem')::int)
 INTO next FROM jsonb_array_elements(prev) e;
 -- With no free lesson slot, the canonical writer must roll back everything.
 BEGIN
   PERFORM public.horario_slots_save_revision_v1(school,next,prev,false,true);
   RAISE EXCEPTION 'CASCATA_NO_DESTINATION_ALLOWED';
 EXCEPTION WHEN check_violation THEN
   GET STACKED DIAGNOSTICS err_detail=PG_EXCEPTION_DETAIL;
   IF SQLERRM<>'HORARIO_REVISION_REMAP_REQUIRED' OR err_detail::jsonb->>'reason' IS DISTINCT FROM 'no_free_teaching_slot' THEN RAISE; END IF;
 END;
 IF EXISTS(SELECT 1 FROM cascade_expected e WHERE NOT EXISTS(
   SELECT 1 FROM public.horario_versoes v JOIN public.quadro_horarios q ON q.versao_id=v.id
   JOIN public.horario_slots s ON s.id=q.slot_id WHERE v.id=e.version_id AND v.status=e.status
      AND to_jsonb(q)=e.lesson AND to_jsonb(s)=e.slot))
 THEN RAISE EXCEPTION 'CASCATA_REFUSED_SAVE_CHANGED_DATA'; END IF;
 BEGIN
   PERFORM public.horario_slots_save_revision_v1(gen_random_uuid(),next,prev,false,true);
   RAISE EXCEPTION 'CASCATA_CROSS_TENANT_ALLOWED';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 -- Proposed board adds one empty teaching slot. Preserve the imported lesson.
 next:=next||jsonb_build_array(jsonb_build_object('escola_id',school,'turno_id','matinal','dia_semana',5,'ordem',3,'inicio','09:10','fim','09:55','is_intervalo',false));
 PERFORM public.horario_slots_save_revision_v1(school,next,prev,false,true);
 IF (SELECT count(*) FROM public.horario_versoes v JOIN public.quadro_horarios q ON q.versao_id=v.id
   JOIN public.horario_slots s ON s.id=q.slot_id
   WHERE v.escola_id=school AND v.turma_id=turma AND v.status='publicada' AND s.dia_semana=5
     AND s.inicio='08:05'::time AND s.fim='08:50'::time AND s.retired_at IS NULL AND NOT s.is_intervalo)<>1
 THEN RAISE EXCEPTION 'CASCATA_OFFICIAL_NOT_UPDATED'; END IF;
 IF (SELECT count(*) FROM public.quadro_horarios q JOIN public.horario_slots s ON s.id=q.slot_id
   JOIN cascade_expected e ON e.version_id=q.versao_id AND e.status='draft'
   WHERE to_jsonb(q)-'slot_id'=e.lesson-'slot_id' AND s.retired_at IS NULL AND NOT s.is_intervalo AND s.dia_semana=5)<>2
 THEN RAISE EXCEPTION 'CASCATA_DRAFT_LESSON_LOST'; END IF;
 IF EXISTS(SELECT 1 FROM cascade_expected e WHERE e.status IN ('publicada','arquivada') AND NOT EXISTS(
   SELECT 1 FROM public.horario_versoes v JOIN public.quadro_horarios q ON q.versao_id=v.id
   JOIN public.horario_slots s ON s.id=q.slot_id WHERE v.id=e.version_id AND v.status='arquivada'
   AND to_jsonb(q)=e.lesson AND to_jsonb(s)-'retired_at'=e.slot-'retired_at'))
 THEN RAISE EXCEPTION 'CASCATA_ARCHIVE_REWRITTEN'; END IF;
 BEGIN
   PERFORM public.horario_slots_save_revision_v1(school,next,prev,false,true);
   RAISE EXCEPTION 'CASCATA_STALE_ALLOWED';
 EXCEPTION WHEN serialization_failure THEN
   IF SQLERRM<>'HORARIO_REVISION_STALE' THEN RAISE; END IF;
 END;
END $test$;
RESET ROLE;
ROLLBACK;
SELECT 'PASS: one save updates official and draft, retains original lesson and archives';
