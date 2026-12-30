DO $assert$
DECLARE s uuid:='00000000-0000-4000-8000-000000000001'; a uuid:='00000000-0000-4000-8000-000000000003'; b uuid:='00000000-0000-4000-8000-000000000004'; c uuid:='00000000-0000-4000-8000-000000000005';
 m uuid:='00000000-0000-4000-8000-000000000006'; u uuid:='00000000-0000-4000-8000-000000000009'; p uuid:='00000000-0000-4000-8000-000000000010';
 day date:=(statement_timestamp() AT TIME ZONE 'Africa/Luanda')::date-2; marks text[]; summaries text[];
BEGIN
 PERFORM set_config('qa.school',s::text,true); PERFORM set_config('qa.actor',u::text,true);
 PERFORM set_config('qa.live','true',true); PERFORM set_config('qa.role','diretor_pedagogico',true); PERFORM set_config('qa.cap','true',true);
 PERFORM set_config('qa.class',a::text,true);
 SET LOCAL ROLE authenticated;
 SELECT array_agg(right(id::text,2) ORDER BY id) INTO marks FROM public.frequencias;
 SELECT array_agg(right(id::text,2) ORDER BY id) INTO summaries FROM public.frequencia_status_periodo;
 IF marks IS DISTINCT FROM ARRAY['31','34','35','36'] OR summaries IS DISTINCT FROM ARRAY['41'] THEN
 RAISE EXCEPTION 'origin scope mismatched % %',marks,summaries; END IF;
 PERFORM set_config('qa.class',b::text,true);
 SELECT array_agg(right(id::text,2) ORDER BY id) INTO marks FROM public.frequencias;
 SELECT array_agg(right(id::text,2) ORDER BY id) INTO summaries FROM public.frequencia_status_periodo;
 IF marks IS DISTINCT FROM ARRAY['32','37'] OR summaries IS DISTINCT FROM ARRAY['42','45'] THEN
 RAISE EXCEPTION 'destination scope mismatched % %',marks,summaries; END IF;
 IF klasse_private.pedagogical_attendance_event_scope_v1(s,m,p,gen_random_uuid(),day) THEN RAISE EXCEPTION 'forged record'; END IF;
 PERFORM set_config('qa.class',c::text,true);
 IF EXISTS(SELECT 1 FROM public.frequencias) OR EXISTS(SELECT 1 FROM public.frequencia_status_periodo) THEN RAISE EXCEPTION 'unrelated class exposed'; END IF;
 PERFORM set_config('qa.class',a::text,true); PERFORM set_config('qa.cap','false',true);
 IF EXISTS(SELECT 1 FROM public.frequencias) OR EXISTS(SELECT 1 FROM public.frequencia_status_periodo) THEN RAISE EXCEPTION 'capability bypass'; END IF;
 PERFORM set_config('qa.cap','true',true); PERFORM set_config('qa.live','false',true);
 IF EXISTS(SELECT 1 FROM public.frequencias) THEN RAISE EXCEPTION 'revoked session'; END IF;
 PERFORM set_config('qa.live','true',true); PERFORM set_config('qa.school',gen_random_uuid()::text,true);
 IF EXISTS(SELECT 1 FROM public.frequencias) THEN RAISE EXCEPTION 'foreign school'; END IF;
 RESET ROLE;
 -- Existing immutable summary on origin remains closed; fixture opens only
 -- destination's current period to ensure old-source closure still blocks.
 DELETE FROM public.frequencia_status_periodo WHERE turma_id=b AND periodo_letivo_id=p;
 PERFORM set_config('qa.school',s::text,true); PERFORM set_config('qa.role','admin_escola',true);
 SET LOCAL ROLE authenticated;
 BEGIN UPDATE public.frequencias SET status='presente' WHERE id='00000000-0000-4000-8000-000000000031';
   RAISE EXCEPTION 'closed origin accepted'; EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'Período fechado para frequência.' THEN RAISE; END IF; END;
 UPDATE public.frequencias SET status='atraso' WHERE id='00000000-0000-4000-8000-000000000032';
 IF NOT FOUND THEN RAISE EXCEPTION 'open destination edit denied'; END IF;
 BEGIN UPDATE public.frequencias SET status='presente' WHERE id='00000000-0000-4000-8000-000000000035';
   RAISE EXCEPTION 'ambiguous historical write'; EXCEPTION WHEN SQLSTATE 'PT409' THEN IF SQLERRM<>'TEMPORAL_ATTENDANCE_MEMBERSHIP_UNPROVEN' THEN RAISE; END IF; END;
 BEGIN UPDATE public.frequencias SET aula_id='00000000-0000-4000-8000-000000000021' WHERE id='00000000-0000-4000-8000-000000000032';
   RAISE EXCEPTION 'identity edit accepted'; EXCEPTION WHEN check_violation THEN IF SQLERRM<>'TEMPORAL_ATTENDANCE_EVIDENCE_IDENTITY' THEN RAISE; END IF; END;
 INSERT INTO public.frequencias VALUES(gen_random_uuid(),s,m,'00000000-0000-4000-8000-000000000028',day+1,p,'presente');
 BEGIN INSERT INTO public.frequencias VALUES(gen_random_uuid(),s,m,'00000000-0000-4000-8000-000000000029',day+1,p,'presente');
   RAISE EXCEPTION 'wrong origin after transfer'; EXCEPTION WHEN SQLSTATE 'PT409' THEN IF SQLERRM<>'TEMPORAL_ATTENDANCE_MEMBERSHIP_UNPROVEN' THEN RAISE; END IF; END;
 BEGIN INSERT INTO public.frequencias VALUES(gen_random_uuid(),s,m,'00000000-0000-4000-8000-000000000027',day,p,'presente');
   RAISE EXCEPTION 'shared member duplicate accepted'; EXCEPTION WHEN SQLSTATE 'PT409' THEN IF SQLERRM<>'TEMPORAL_ATTENDANCE_MEMBERSHIP_UNPROVEN' THEN RAISE; END IF; END;
 BEGIN DELETE FROM public.frequencias WHERE id='00000000-0000-4000-8000-000000000031';
   RAISE EXCEPTION 'history deleted'; EXCEPTION WHEN SQLSTATE 'PT409' THEN IF SQLERRM<>'TEMPORAL_ATTENDANCE_HISTORY_DELETE_REQUIRES_REVIEW' THEN RAISE; END IF; END;
 DELETE FROM public.frequencias WHERE id='00000000-0000-4000-8000-000000000037';
 IF NOT FOUND THEN RAISE EXCEPTION 'legacy delete changed'; END IF;
 RESET ROLE;
 IF (SELECT status FROM public.frequencias WHERE id='00000000-0000-4000-8000-000000000031') IS DISTINCT FROM 'falta' THEN RAISE EXCEPTION 'original evidence altered'; END IF;
 IF has_function_privilege('authenticated','internal.academic_attendance_occurrence_v1(uuid,uuid,uuid,date,uuid,uuid)','EXECUTE')
 OR has_function_privilege('service_role','internal.academic_attendance_occurrence_v1(uuid,uuid,uuid,date,uuid,uuid)','EXECUTE')
 THEN RAISE EXCEPTION 'private resolver exposed'; END IF;
END $assert$;
SELECT 'PASS event-scoped DP RLS, same-day boundaries, shared duplicates, immutable historical closure, legacy path';
