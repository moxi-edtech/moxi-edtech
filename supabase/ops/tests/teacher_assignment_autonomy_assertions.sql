-- Execute only in the disposable school setup fixture, after shared timetable CAS.
BEGIN;
SELECT set_config('fixture.actor','a7000000-0000-4000-8000-000000000020',true),set_config('fixture.tenant','a7000000-0000-4000-8000-000000000001',true),set_config('fixture.live','true',true),set_config('fixture.role','diretor_pedagogico',true);
UPDATE klasse_presence_private.institutional_staff_rollout SET pedagogical_assignments_enabled=true,pedagogical_assignment_changes_enabled=true,pedagogical_timetables_enabled=true,pedagogical_timetable_sync_enabled=true,pedagogical_timetable_editor_enabled=true WHERE school_id='a7000000-0000-4000-8000-000000000001';
INSERT INTO public.profiles(user_id,role) SELECT ('a7000000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid,'professor' FROM generate_series(80,84) n;
INSERT INTO public.escola_users(escola_id,user_id,papel) SELECT 'a7000000-0000-4000-8000-000000000001',('a7000000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid,'professor' FROM generate_series(80,84) n;
INSERT INTO public.teachers(id,escola_id,profile_id,nome_completo,carga_horaria_maxima,turnos_disponiveis) SELECT ('a7000000-0000-4000-8000-'||lpad((n+10)::text,12,'0'))::uuid,'a7000000-0000-4000-8000-000000000001',('a7000000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid,'Docente sem competência '||n,1,ARRAY['Noite'] FROM generate_series(80,84) n;
INSERT INTO public.professores(id,escola_id,profile_id) SELECT ('a7000000-0000-4000-8000-'||lpad((n+20)::text,12,'0'))::uuid,'a7000000-0000-4000-8000-000000000001',('a7000000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid FROM generate_series(80,84) n;
INSERT INTO klasse_presence_private.school_staff_suspensions VALUES('a7000000-0000-4000-8000-000000000001','a7000000-0000-4000-8000-000000000084');
SELECT set_config('request.jwt.claim.sub','a7000000-0000-4000-8000-000000000020',true);
SET LOCAL ROLE authenticated;
DO $$
DECLARE s uuid:='a7000000-0000-4000-8000-000000000001'; y uuid:='a7000000-0000-4000-8000-000000000003'; t uuid:='a7000000-0000-4000-8000-000000000006'; m uuid:='a7000000-0000-4000-8000-000000000014'; d uuid:='a7000000-0000-4000-8000-000000000013'; p uuid:='a7000000-0000-4000-8000-000000000103'; nextp uuid:='a7000000-0000-4000-8000-000000000102'; snapshot jsonb; saved jsonb; plan jsonb; items jsonb; v uuid;
BEGIN
 IF public.safe_auth_uid() IS DISTINCT FROM auth.uid() THEN RAISE EXCEPTION 'ACTOR_MISMATCH'; END IF;
 BEGIN INSERT INTO internal.pedagogical_curricular_execution_context(transaction_id,actor_id,escola_id,turma_id,year_id,capability,matrix_id,new_professor) VALUES(txid_current(),auth.uid(),s,t,y,'teachers.assign',m,p); RAISE EXCEPTION 'PRIVATE_CONTEXT_WRITABLE'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 snapshot:=public.pedagogical_timetable_editor_v1(s,t,y);
 IF snapshot->>'official_id' IS NOT NULL THEN RAISE EXCEPTION 'FIXTURE_EXPECTED_UNPUBLISHED_CLASS'; END IF;
 -- Earlier suites left a legitimate assignment; remove it through the canonical writer.
 PERFORM public.remove_teacher_assignment_atomic(s,t,d,'a7000000-0000-4000-8000-000000000024');
 SET CONSTRAINTS ALL IMMEDIATE; SET CONSTRAINTS ALL DEFERRED;
 snapshot:=public.pedagogical_timetable_editor_v1(s,t,y);
 items:=jsonb_build_array(jsonb_build_object('slot_id','a7000000-0000-4000-8000-000000000030','disciplina_id',d,'professor_id',NULL,'sala_id',NULL));
 saved:=public.upsert_quadro_horarios_versao_atomic(s,t,y,snapshot->>'revision',items,false);
 v:=(saved->>'draft_id')::uuid;
 plan:=public.school_teacher_proposals_v1(s,y,t);
 IF jsonb_array_length(plan->'items'->0->'candidates')<4 OR NOT EXISTS(SELECT 1 FROM jsonb_array_elements(plan->'items'->0->'candidates') c WHERE c->>'professorId'=p::text AND c->>'recommended'='false' AND c->>'preferredShift'='false') OR EXISTS(SELECT 1 FROM jsonb_array_elements(plan->'items'->0->'candidates') c WHERE c->>'professorId'='a7000000-0000-4000-8000-000000000104') THEN RAISE EXCEPTION 'AUTONOMY_ROSTER %',plan; END IF;
 BEGIN PERFORM public.school_teacher_confirm_proposal_v1(s,y,'a7000000-0000-4000-8000-000000000005',m,p); RAISE EXCEPTION 'POLO_BYPASS'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN PERFORM public.school_teacher_confirm_proposal_v1('a7000000-0000-4000-8000-000000000002',y,t,m,p); RAISE EXCEPTION 'TENANT_BYPASS'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 PERFORM public.school_teacher_confirm_proposal_v1(s,y,t,m,p);
 SET CONSTRAINTS ALL IMMEDIATE; SET CONSTRAINTS ALL DEFERRED;
 IF NOT EXISTS(SELECT 1 FROM public.turma_disciplinas WHERE escola_id=s AND turma_id=t AND professor_id=p) OR NOT EXISTS(SELECT 1 FROM public.quadro_horarios WHERE versao_id=v AND slot_id='a7000000-0000-4000-8000-000000000030') THEN RAISE EXCEPTION 'DRAFT_OR_PAIR_LOST'; END IF;
 snapshot:=public.pedagogical_timetable_editor_v1(s,t,y);
 items:=jsonb_set(items,'{0,professor_id}',to_jsonb(p));
 saved:=public.upsert_quadro_horarios_versao_atomic(s,t,y,snapshot->>'revision',items,true);
 IF saved->>'official_id' IS DISTINCT FROM v::text THEN RAISE EXCEPTION 'FIRST_PUBLISH_FAILED %',saved; END IF;
 PERFORM public.trocar_professor_turma_disciplina_atomic(s,t,m,p,nextp);
 SET CONSTRAINTS ALL IMMEDIATE; SET CONSTRAINTS ALL DEFERRED;
 IF NOT EXISTS(SELECT 1 FROM public.horario_versoes hv JOIN public.quadro_horarios q ON q.versao_id=hv.id WHERE hv.turma_id=t AND hv.escola_id=s AND hv.status='publicada' AND q.professor_id=nextp) THEN RAISE EXCEPTION 'OFFICIAL_SYNC_FAILED'; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.horario_versoes hv JOIN public.quadro_horarios q ON q.versao_id=hv.id WHERE hv.id=v AND hv.status='arquivada' AND q.professor_id=p) THEN RAISE EXCEPTION 'ORIGINAL_OFFICIAL_LOST'; END IF;
END $$;
RESET ROLE;
DO $$ BEGIN
 IF EXISTS(SELECT 1 FROM internal.pedagogical_curricular_execution_context) THEN RAISE EXCEPTION 'CONTEXT_NOT_DRAINED'; END IF;
 BEGIN UPDATE public.turma_disciplinas SET professor_id=NULL WHERE turma_id='a7000000-0000-4000-8000-000000000006'; RAISE EXCEPTION 'DIRECTOR_CONTEXT_BYPASS'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
ROLLBACK;
SELECT 'PASS teacher autonomy: more than three candidates, no skill/shift requirement, suspended exclusion, tenant/polo, first draft publication and immutable official swap';
