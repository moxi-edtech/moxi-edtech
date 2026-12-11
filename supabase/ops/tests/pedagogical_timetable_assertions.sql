BEGIN;
INSERT INTO public.horario_slots(id,escola_id,turno_id,dia_semana,inicio,fim,is_intervalo,ordem) VALUES
 ('a7000000-0000-4000-8000-000000000030','a7000000-0000-4000-8000-000000000001','matinal',1,'08:00','08:45',false,1),
 ('a7000000-0000-4000-8000-000000000031','a7000000-0000-4000-8000-000000000001','matinal',1,'08:45','09:30',false,2);
INSERT INTO public.salas(id,escola_id,nome) VALUES('a7000000-0000-4000-8000-000000000032','a7000000-0000-4000-8000-000000000001','Sala A');
INSERT INTO public.horario_versoes(id,escola_id,turma_id,status) VALUES('a7000000-0000-4000-8000-000000000033','a7000000-0000-4000-8000-000000000001','a7000000-0000-4000-8000-000000000005','draft');
SELECT set_config('fixture.actor','a7000000-0000-4000-8000-000000000020',true),set_config('fixture.tenant','a7000000-0000-4000-8000-000000000001',true),set_config('fixture.live','true',true),set_config('fixture.role','diretor_pedagogico',true);
SET LOCAL ROLE authenticated;
DO $$ BEGIN
 BEGIN PERFORM public.ensure_horario_versao('a7000000-0000-4000-8000-000000000001','a7000000-0000-4000-8000-000000000004',NULL,'draft');RAISE EXCEPTION 'CLOSED_GATE';EXCEPTION WHEN insufficient_privilege THEN NULL;END;
 IF EXISTS(SELECT 1 FROM public.horario_versoes) THEN RAISE EXCEPTION 'CLOSED_READ_GATE';END IF;
END $$;
RESET ROLE;
UPDATE klasse_presence_private.institutional_staff_rollout SET pedagogical_timetables_enabled=true WHERE school_id='a7000000-0000-4000-8000-000000000001';
SET LOCAL ROLE authenticated;
DO $$
DECLARE s uuid:='a7000000-0000-4000-8000-000000000001'; t uuid:='a7000000-0000-4000-8000-000000000004'; t2 uuid:='a7000000-0000-4000-8000-000000000006'; p uuid:='a7000000-0000-4000-8000-000000000024'; v uuid; v2 uuid; payload jsonb; res jsonb; n int;
BEGIN
 IF EXISTS(SELECT 1 FROM public.horario_versoes WHERE turma_id='a7000000-0000-4000-8000-000000000005') THEN RAISE EXCEPTION 'POLO_READ';END IF;
 BEGIN PERFORM public.ensure_horario_versao(s,'a7000000-0000-4000-8000-000000000005',NULL,'draft');RAISE EXCEPTION 'POLO_WRITE';EXCEPTION WHEN insufficient_privilege THEN NULL;END;
 BEGIN PERFORM public.ensure_horario_versao('a7000000-0000-4000-8000-000000000002',t,NULL,'draft');RAISE EXCEPTION 'TENANT_WRITE';EXCEPTION WHEN insufficient_privilege THEN NULL;END;
 BEGIN INSERT INTO public.horario_versoes(escola_id,turma_id,status) VALUES(s,t,'draft');RAISE EXCEPTION 'RAW_INSERT';EXCEPTION WHEN insufficient_privilege THEN NULL;END;
 UPDATE public.horario_slots SET fim='09:00' WHERE escola_id=s;GET DIAGNOSTICS n=ROW_COUNT;IF n<>0 THEN RAISE EXCEPTION 'RAW_SLOT_UPDATE';END IF;
 v:=public.ensure_horario_versao(s,t,NULL,'draft');
 IF public.ensure_horario_versao(s,t,NULL,'draft') IS DISTINCT FROM v OR public.ensure_horario_versao(s,t,v,'draft') IS DISTINCT FROM v THEN RAISE EXCEPTION 'DRAFT_DUPLICATED'; END IF;
 payload:=jsonb_build_array(jsonb_build_object('disciplina_id','a7000000-0000-4000-8000-000000000013','professor_id',p,'sala_id','a7000000-0000-4000-8000-000000000032','slot_id','a7000000-0000-4000-8000-000000000030'));
 BEGIN PERFORM public.upsert_quadro_horarios_versao_atomic(s,t,v,payload,false);RAISE EXCEPTION 'DRAFT_EDIT';EXCEPTION WHEN SQLSTATE 'PT409' THEN NULL;END;
 BEGIN PERFORM public.upsert_quadro_horarios_versao_atomic(s,t,v,jsonb_set(payload,'{0,professor_id}',to_jsonb(gen_random_uuid())),true);RAISE EXCEPTION 'ARBITRARY_TEACHER';EXCEPTION WHEN check_violation THEN NULL;END;
 BEGIN PERFORM public.publish_horario_versao(s,t,v);RAISE EXCEPTION 'DIRECT_PUBLISH_GRANT';EXCEPTION WHEN insufficient_privilege THEN NULL;END;
 RESET ROLE;
 INSERT INTO public.professor_disponibilidade(escola_id,professor_id,dia_semana,periodo_inicio,periodo_fim,tipo) VALUES(s,p,1,'08:00','08:45','indisponivel');
 SET LOCAL ROLE authenticated;
 BEGIN PERFORM public.upsert_quadro_horarios_versao_atomic(s,t,v,payload,true);RAISE EXCEPTION 'UNAVAILABLE_TEACHER';EXCEPTION WHEN check_violation THEN NULL;END;
 RESET ROLE;
 DELETE FROM public.professor_disponibilidade WHERE escola_id=s AND professor_id=p;
 SET LOCAL ROLE authenticated;
 res:=public.upsert_quadro_horarios_versao_atomic(s,t,v,payload,true,true);
 IF res->>'published_id' IS DISTINCT FROM v::text THEN RAISE EXCEPTION 'PUBLISH_FAILED %',res;END IF;
 IF (SELECT count(*) FROM public.quadro_horarios WHERE escola_id=s AND versao_id=v)<>1 THEN RAISE EXCEPTION 'SNAPSHOT_MISSING';END IF;
 BEGIN PERFORM public.ensure_horario_versao(s,t,NULL,'draft');RAISE EXCEPTION 'REPUBLICATION';EXCEPTION WHEN SQLSTATE 'PT409' THEN NULL;END;
 v2:=public.ensure_horario_versao(s,t2,NULL,'draft');
 BEGIN PERFORM public.upsert_quadro_horarios_versao_atomic(s,t2,v2,payload,true);RAISE EXCEPTION 'CONFLICT_PUBLISHED';EXCEPTION WHEN check_violation THEN NULL;END;
 IF EXISTS(SELECT 1 FROM public.quadro_horarios WHERE escola_id=s AND versao_id=v2) THEN RAISE EXCEPTION 'FAILED_PUBLISH_DIRTY';END IF;
 -- Canonical optional teacher/room semantics remain valid.
 v2:=public.ensure_horario_versao(s,'a7000000-0000-4000-8000-000000000007',NULL,'draft');
 res:=public.upsert_quadro_horarios_versao_atomic(s,'a7000000-0000-4000-8000-000000000007',v2,
  jsonb_build_array(jsonb_build_object('disciplina_id','a7000000-0000-4000-8000-000000000013','slot_id','a7000000-0000-4000-8000-000000000031')),true,true);
 IF res->>'published_id' IS DISTINCT FROM v2::text OR NOT EXISTS(SELECT 1 FROM public.quadro_horarios WHERE versao_id=v2 AND professor_id IS NULL AND sala_id IS NULL)
 THEN RAISE EXCEPTION 'OPTIONAL_RESOURCES_REGRESSED'; END IF;

END $$;
RESET ROLE;
DO $$ BEGIN
 IF (SELECT count(*) FROM public.horario_eventos WHERE escola_id='a7000000-0000-4000-8000-000000000001' AND created_by='a7000000-0000-4000-8000-000000000020' AND tipo IN ('DRAFT_SAVE','PUBLISH'))<>4 THEN RAISE EXCEPTION 'AUDIT_MISSING';END IF;
END $$;
SELECT set_config('fixture.live','false',true);
SET LOCAL ROLE authenticated;
DO $$ BEGIN
 IF EXISTS(SELECT 1 FROM public.quadro_horarios) THEN RAISE EXCEPTION 'REVOKED_READ';END IF;
 BEGIN PERFORM public.ensure_horario_versao('a7000000-0000-4000-8000-000000000001','a7000000-0000-4000-8000-000000000006',NULL,'draft');RAISE EXCEPTION 'REVOKED_WRITE';EXCEPTION WHEN insufficient_privilege THEN NULL;END;
END $$;
RESET ROLE;
ROLLBACK;
SELECT 'PASS DP timetable: exact gate, polo, canonical assignment, protected version, conflicts, atomic audit, revocation';
