-- Joint lesson: reuse real assignment + CAS writer and publication guard in disposable PG17.
BEGIN;
SELECT set_config('fixture.actor','a7000000-0000-4000-8000-000000000022',true),set_config('fixture.tenant','a7000000-0000-4000-8000-000000000001',true),set_config('fixture.live','true',true),set_config('fixture.role','admin_escola',true),set_config('request.jwt.claim.sub','a7000000-0000-4000-8000-000000000022',true);
UPDATE klasse_presence_private.institutional_staff_rollout SET pedagogical_assignments_enabled=true,pedagogical_assignment_changes_enabled=true,pedagogical_timetables_enabled=true,pedagogical_timetable_sync_enabled=true,pedagogical_timetable_editor_enabled=true WHERE school_id='a7000000-0000-4000-8000-000000000001';
-- Earlier shared-concurrency scenarios re-role this synthetic actor to admin_financeiro; restore the declared admin_escola baseline for this rolled-back scenario.
UPDATE public.escola_users SET papel='admin_escola' WHERE escola_id='a7000000-0000-4000-8000-000000000001' AND user_id='a7000000-0000-4000-8000-000000000022';
-- Give the fixture actor explicit scope over both classes; this rolls back below.
INSERT INTO public.escola_user_polos SELECT escola_id,'a7000000-0000-4000-8000-000000000022'::uuid,polo_id FROM public.escola_turma_polos WHERE escola_id='a7000000-0000-4000-8000-000000000001' AND turma_id IN ('a7000000-0000-4000-8000-000000000005','a7000000-0000-4000-8000-000000000006') ON CONFLICT DO NOTHING;
-- Both fixture classes must be eligible for the production editor (active, open and same session).
UPDATE public.turmas SET ano_letivo_id='a7000000-0000-4000-8000-000000000003',session_id='a7000000-0000-4000-8000-000000000003',ano_letivo=(SELECT ano FROM public.anos_letivos WHERE id='a7000000-0000-4000-8000-000000000003'),status_validacao='ativo',status_fecho='ABERTO'
WHERE escola_id='a7000000-0000-4000-8000-000000000001' AND id IN ('a7000000-0000-4000-8000-000000000005','a7000000-0000-4000-8000-000000000006');
INSERT INTO public.profiles(user_id,role) VALUES('a7000000-0000-4000-8000-000000000080','professor');
INSERT INTO public.escola_users(escola_id,user_id,papel) VALUES('a7000000-0000-4000-8000-000000000001','a7000000-0000-4000-8000-000000000080','professor');
INSERT INTO public.teachers(id,escola_id,profile_id,nome_completo,carga_horaria_maxima,turnos_disponiveis) VALUES('a7000000-0000-4000-8000-000000000090','a7000000-0000-4000-8000-000000000001','a7000000-0000-4000-8000-000000000080','Joint fixture',20,ARRAY['Manhã']);
INSERT INTO public.professores(id,escola_id,profile_id) VALUES('a7000000-0000-4000-8000-000000000100','a7000000-0000-4000-8000-000000000001','a7000000-0000-4000-8000-000000000080');
SET LOCAL ROLE authenticated;
DO $$
DECLARE s uuid:='a7000000-0000-4000-8000-000000000001'; y uuid:='a7000000-0000-4000-8000-000000000003'; a uuid:='a7000000-0000-4000-8000-000000000005'; b uuid:='a7000000-0000-4000-8000-000000000006'; m uuid:='a7000000-0000-4000-8000-000000000014'; d uuid:='a7000000-0000-4000-8000-000000000013'; p uuid:='a7000000-0000-4000-8000-000000000100'; old uuid; snap jsonb; pair jsonb; normal jsonb; res jsonb; planned int;
BEGIN
 SELECT professor_id INTO old FROM public.turma_disciplinas WHERE escola_id=s AND turma_id=b AND curso_matriz_id=m;
 IF old IS NOT NULL THEN PERFORM public.remove_teacher_assignment_atomic(s,b,d,old); SET CONSTRAINTS ALL IMMEDIATE; SET CONSTRAINTS ALL DEFERRED; END IF;
 PERFORM public.assign_professor_turma_disciplina_atomic(s,a,m,p,NULL,NULL);
 PERFORM public.assign_professor_turma_disciplina_atomic(s,b,m,p,NULL,NULL);
 SET CONSTRAINTS ALL IMMEDIATE; SET CONSTRAINTS ALL DEFERRED;
 SELECT sum(coalesce(td.carga_horaria_semanal,cm.carga_horaria_semanal,0))::int INTO planned FROM public.turma_disciplinas td JOIN public.curso_matriz cm ON cm.id=td.curso_matriz_id AND cm.escola_id=td.escola_id WHERE td.escola_id=s AND td.professor_id=p;
 PERFORM set_config('fixture.joint_planned',planned::text,true);
 normal:=jsonb_build_array(jsonb_build_object('slot_id','a7000000-0000-4000-8000-000000000030','disciplina_id',d,'professor_id',p,'sala_id',NULL,'aula_conjunta_turma_id',NULL));
 snap:=public.pedagogical_timetable_editor_v1(s,a,y);
 res:=public.upsert_quadro_horarios_versao_atomic(s,a,y,snap->>'revision',normal,true);
 IF res->>'official_id' IS NULL THEN RAISE EXCEPTION 'FIRST_PUBLISH_FAILED'; END IF;
 snap:=public.pedagogical_timetable_editor_v1(s,b,y);
 IF NOT EXISTS(SELECT 1 FROM jsonb_array_elements(snap->'joint_candidates') c WHERE c->>'turma_id'=a::text AND c->>'professor_id'=p::text) THEN RAISE EXCEPTION 'JOINT_CANDIDATE_MISSING %',snap; END IF;
 BEGIN PERFORM public.upsert_quadro_horarios_versao_atomic(s,b,y,snap->>'revision',normal,true); RAISE EXCEPTION 'UNCONFIRMED_OVERLAP_ACCEPTED'; EXCEPTION WHEN check_violation OR SQLSTATE 'PT409' THEN IF SQLERRM NOT LIKE 'HORARIO_CONFLICT%' THEN RAISE; END IF; END;
 pair:=jsonb_set(normal,'{0,aula_conjunta_turma_id}',to_jsonb(a));
 BEGIN PERFORM public.upsert_quadro_horarios_versao_atomic(s,b,y,snap->>'revision',jsonb_set(pair,'{0,aula_conjunta_turma_id}',to_jsonb(b)),false); RAISE EXCEPTION 'SELF_JOIN_ACCEPTED'; EXCEPTION WHEN check_violation OR SQLSTATE 'PT409' THEN NULL; END;
 res:=public.upsert_quadro_horarios_versao_atomic(s,b,y,snap->>'revision',pair,false);
 IF res->'items'->0->>'aula_conjunta_turma_id' IS DISTINCT FROM a::text THEN RAISE EXCEPTION 'JOINT_DRAFT_NOT_PERSISTED %',res; END IF;
 res:=public.upsert_quadro_horarios_versao_atomic(s,b,y,res->>'revision',pair,true);
 IF res->'items'->0->>'aula_conjunta_turma_id' IS DISTINCT FROM a::text OR res->>'official_id' IS NULL THEN RAISE EXCEPTION 'JOINT_PUBLISH_FAILED %',res; END IF;

END $$;
RESET ROLE;
DO $$ BEGIN IF (SELECT tempos FROM public.teacher_weekly_load_internal('a7000000-0000-4000-8000-000000000001','a7000000-0000-4000-8000-000000000003','a7000000-0000-4000-8000-000000000100')) IS DISTINCT FROM current_setting('fixture.joint_planned')::int-1 THEN RAISE EXCEPTION 'JOINT_LOAD_DUPLICATED'; END IF; END $$;
SELECT set_config('fixture.actor','a7000000-0000-4000-8000-000000000020',true),set_config('fixture.role','diretor_pedagogico',true),set_config('request.jwt.claim.sub','a7000000-0000-4000-8000-000000000020',true);
SET LOCAL ROLE authenticated;
DO $$ DECLARE r jsonb; BEGIN
 r:=public.pedagogical_timetable_editor_v1('a7000000-0000-4000-8000-000000000001','a7000000-0000-4000-8000-000000000006','a7000000-0000-4000-8000-000000000003');
 IF EXISTS(SELECT 1 FROM jsonb_array_elements(r->'joint_candidates') c WHERE c->>'turma_id'='a7000000-0000-4000-8000-000000000005') THEN RAISE EXCEPTION 'PEER_POLO_LEAK'; END IF;
END $$;
RESET ROLE;
ROLLBACK;
SELECT 'PASS explicit joint lesson: unconfirmed overlap rejected, draft and publish persistence, workload, polo';
