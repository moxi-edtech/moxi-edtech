DO $assert$
DECLARE s uuid:='00000000-0000-4000-8000-000000000001'; y uuid:='00000000-0000-4000-8000-000000000002';
 a uuid:='00000000-0000-4000-8000-000000000003'; b uuid:='00000000-0000-4000-8000-000000000004';
 d uuid:='00000000-0000-4000-8000-000000000050'; p uuid:='00000000-0000-4000-8000-000000000010';
 m uuid:='00000000-0000-4000-8000-000000000006'; u uuid:='00000000-0000-4000-8000-000000000009';
 md uuid:='00000000-0000-4000-8000-000000000071'; sd uuid:='00000000-0000-4000-8000-000000000072';
 actor_role text; denied boolean;
BEGIN
 IF EXISTS(SELECT 1 FROM public.matriculas WHERE turma_id=a) THEN RAISE EXCEPTION 'QA origin should have zero current roster'; END IF;
 IF EXISTS(SELECT 1 FROM public.frequencia_resumo_periodo(a,p))
 THEN RAISE EXCEPTION 'Legacy origin closure would not be the zero-row counterexample'; END IF;
 PERFORM set_config('qa.school',s::text,true); PERFORM set_config('qa.actor',u::text,true);
 PERFORM set_config('qa.live','true',true); PERFORM set_config('qa.role','diretor_pedagogico',true);
 PERFORM set_config('qa.cap','true',true); PERFORM set_config('qa.class',a::text,true);
 SET LOCAL ROLE authenticated;
 denied:=false;
 BEGIN PERFORM public.fechar_periodo_academico(s,a,p);
 EXCEPTION WHEN SQLSTATE 'PT409' THEN IF SQLERRM<>'TEMPORAL_ATTENDANCE_CLOSURE_REQUIRES_RECONCILIATION' THEN RAISE; END IF; denied:=true; END;
 IF NOT denied THEN RAISE EXCEPTION 'Zero-row DP origin closure claimed success'; END IF;
 denied:=false;
 BEGIN PERFORM klasse_private.academic_temporal_attendance_assert_closure_v1(s,b,p);
 EXCEPTION WHEN insufficient_privilege THEN denied:=true; END;
 IF NOT denied THEN RAISE EXCEPTION 'Direct assertion disclosed other polo'; END IF;
 PERFORM set_config('qa.live','false',true);
 denied:=false;
 BEGIN PERFORM klasse_private.academic_temporal_attendance_assert_closure_v1(s,a,p);
 EXCEPTION WHEN insufficient_privilege THEN denied:=true; END;
 IF NOT denied THEN RAISE EXCEPTION 'Revoked session asserted closure'; END IF;
 PERFORM set_config('qa.live','true',true); PERFORM set_config('qa.role','admin_escola',true);
 denied:=false;
 BEGIN PERFORM public.fechar_periodo_academico(s,b,p);
 EXCEPTION WHEN SQLSTATE 'PT409' THEN IF SQLERRM<>'TEMPORAL_ATTENDANCE_CLOSURE_REQUIRES_RECONCILIATION' THEN RAISE; END IF; denied:=true; END;
 IF NOT denied THEN RAISE EXCEPTION 'Admin closure of mixed destination accepted'; END IF;
 denied:=false;
 BEGIN PERFORM klasse_private.fechar_periodo_academico_core(s,a,p);
 EXCEPTION WHEN SQLSTATE 'PT409' THEN denied:=true; END;
 IF NOT denied THEN RAISE EXCEPTION 'Direct authenticated core bypassed closure gate'; END IF;
 denied:=false;
 BEGIN UPDATE public.frequencia_status_periodo SET faltas=0 WHERE id='00000000-0000-4000-8000-000000000041';
 EXCEPTION WHEN SQLSTATE 'PT409' THEN IF SQLERRM<>'TEMPORAL_ATTENDANCE_SUMMARY_REQUIRES_RECONCILIATION' THEN RAISE; END IF; denied:=true; END;
 IF NOT denied THEN RAISE EXCEPTION 'Historical closed summary was rewritten'; END IF;
 denied:=false;
 BEGIN DELETE FROM public.frequencia_status_periodo WHERE id='00000000-0000-4000-8000-000000000041';
 EXCEPTION WHEN SQLSTATE 'PT409' THEN denied:=true; END;
 IF NOT denied THEN RAISE EXCEPTION 'Historical closed summary was deleted'; END IF;
 denied:=false;
 BEGIN INSERT INTO public.frequencia_status_periodo(escola_id,matricula_id,aluno_id,turma_id,periodo_letivo_id)
 VALUES(s,md,sd,a,p);
 EXCEPTION WHEN SQLSTATE 'PT409' THEN denied:=true; END;
 IF NOT denied THEN RAISE EXCEPTION 'Untracked row sidestepped affected class-period guard'; END IF;
 denied:=false;
 BEGIN PERFORM public.refresh_frequencia_status_periodo_deprecated(b,p);
 EXCEPTION WHEN SQLSTATE 'PT409' THEN denied:=true; END;
 IF NOT denied THEN RAISE EXCEPTION 'Deprecated refresh bypassed the summary gate'; END IF;
 RESET ROLE;
 denied:=false;
 BEGIN TRUNCATE public.frequencia_status_periodo;
 EXCEPTION WHEN SQLSTATE 'PT409' THEN denied:=true; END;
 IF NOT denied THEN RAISE EXCEPTION 'Temporal official summaries truncated'; END IF;
 IF EXISTS(SELECT 1 FROM public.audit_logs)
 OR EXISTS(SELECT row_data FROM internal.qa_closure_existing_summary EXCEPT ALL SELECT to_jsonb(f) FROM public.frequencia_status_periodo f)
 OR EXISTS(SELECT to_jsonb(f) FROM public.frequencia_status_periodo f EXCEPT ALL SELECT row_data FROM internal.qa_closure_existing_summary)
 THEN RAISE EXCEPTION 'Blocked closure/refresh wrote or altered official summaries/audit'; END IF;

 -- Unaffected legacy class in the SAME school retains official recorded
 -- arithmetic and closure behavior even while other classes are tracked.
 SET LOCAL ROLE authenticated;
 PERFORM public.fechar_periodo_academico(s,d,p);
 RESET ROLE;
 IF NOT EXISTS(SELECT 1 FROM public.frequencia_status_periodo
 WHERE escola_id=s AND turma_id=d AND matricula_id=md AND aulas_previstas=2 AND presencas=1
 AND faltas=0 AND atrasos=0 AND percentual_presenca=50 AND frequencia_min_percent=80 AND abaixo_minimo)
 OR (SELECT count(*) FROM public.audit_logs WHERE action='FECHAMENTO_PERIODO')<>1
 OR EXISTS(SELECT row_data FROM internal.qa_closure_existing_summary EXCEPT ALL SELECT to_jsonb(f) FROM public.frequencia_status_periodo f)
 THEN RAISE EXCEPTION 'Unaffected legacy closure changed behavior'; END IF;
 FOREACH actor_role IN ARRAY ARRAY['anon','service_role'] LOOP
   IF has_function_privilege(actor_role,'klasse_private.academic_temporal_attendance_assert_closure_v1(uuid,uuid,uuid)','EXECUTE')
   THEN RAISE EXCEPTION 'Closure assertion unexpectedly exposed to %',actor_role; END IF;
 END LOOP;
 IF EXISTS(SELECT 1 FROM unnest(ARRAY['anon','authenticated','service_role']) n(role_name)
 WHERE has_function_privilege(n.role_name,'internal.academic_temporal_attendance_assert_summary_write_v1(uuid,uuid,uuid,uuid)','EXECUTE')
 OR has_function_privilege(n.role_name,'internal.academic_attendance_period_recorded_v1(uuid,uuid,uuid)','EXECUTE'))
 THEN RAISE EXCEPTION 'Private summary or period aggregate exposed'; END IF;
END $assert$;
SELECT 'PASS actual DP/admin closure zero-row refusal, direct/legacy refresh/DML containment, untouched official snapshot and legacy 1/2 attendance';
