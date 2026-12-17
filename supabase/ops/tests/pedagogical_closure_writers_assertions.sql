BEGIN;
INSERT INTO auth.users(id) VALUES('10000000-0000-4000-8000-000000000009');
INSERT INTO public.profiles(user_id,role) VALUES('10000000-0000-4000-8000-000000000009','diretor_pedagogico');
INSERT INTO public.escola_users VALUES('00000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000009','k12','diretor_pedagogico');
INSERT INTO auth.sessions(id,user_id) VALUES('10000000-0000-4000-8000-000000000099','10000000-0000-4000-8000-000000000009');
INSERT INTO klasse_presence_private.institutional_staff_rollout(school_id,enabled) VALUES('00000000-0000-4000-8000-000000000001',true);
-- Exercise the pre-MED branch here; verified MED/window semantics have a separate
-- canonical suite. The closing writer and its RLS boundary are the actual bodies.
UPDATE public.anos_letivos SET ano=2025,data_inicio=DATE '2025-09-01',data_fim=DATE '2026-08-31';
UPDATE public.turmas SET ano_letivo=2025;
UPDATE public.matriculas SET ano_letivo=2025;
UPDATE public.periodos_letivos SET data_inicio=DATE '2025-09-01',data_fim=DATE '2025-12-01';
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000009',true),set_config('test.sid','10000000-0000-4000-8000-000000000099',true),set_config('test.school','00000000-0000-4000-8000-000000000001',true);
DO $test$
DECLARE a uuid:='00000000-0000-4000-8000-000000000001'; y uuid:='20000000-0000-4000-8000-000000000001';
 t uuid:='80000000-0000-4000-8000-000000000001'; outside uuid:='80000000-0000-4000-8000-000000000003';
 p uuid; n integer; period_lock bigint;
BEGIN
 SELECT id INTO p FROM public.periodos_letivos WHERE escola_id=a AND ano_letivo_id=y AND numero=1;
 IF NOT klasse_private.pedagogical_closure_scope(a,y,ARRAY[t],NULL) THEN RAISE EXCEPTION 'own scope denied'; END IF;
 IF klasse_private.pedagogical_closure_scope(a,y,ARRAY[outside],NULL) OR klasse_private.pedagogical_closure_scope(a,y,NULL,NULL) THEN RAISE EXCEPTION 'foreign polo scope allowed'; END IF;
 IF klasse_private.pedagogical_closure_scope(a,NULL,NULL,ARRAY['b0000000-0000-4000-8000-000000000047']::uuid[]) THEN RAISE EXCEPTION 'foreign enrollment allowed'; END IF;
 SELECT count(*) INTO n FROM public.klasse_pedagogical_closure_enrollments_v1(a,y,ARRAY[t],0,50);
 IF n<>45 THEN RAISE EXCEPTION 'incomplete minimum projection: %',n; END IF;
 IF EXISTS(SELECT 1 FROM public.matriculas) THEN RAISE EXCEPTION 'raw enrollment boundary opened'; END IF;
 BEGIN PERFORM * FROM public.klasse_pedagogical_closure_enrollments_v1(a,y,ARRAY[t],0,51); RAISE EXCEPTION 'oversized page'; EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
 BEGIN PERFORM * FROM public.klasse_pedagogical_closure_enrollments_v1(a,y,ARRAY[outside],0,50); RAISE EXCEPTION 'foreign reader'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 PERFORM set_config('test.window','open',true);
 BEGIN PERFORM public.fechar_periodo_academico(a,t,p); RAISE EXCEPTION 'early period close'; EXCEPTION WHEN check_violation THEN IF SQLERRM<>'ACADEMIC_CLOSURE_WINDOW_NOT_CLOSED' THEN RAISE; END IF; END;
 PERFORM set_config('test.window','locked',true);
 PERFORM public.fechar_periodo_academico(a,t,p);
 period_lock:=hashtextextended('attendance-period:'||a::text||':'||t::text||':'||p::text,0);
 IF NOT EXISTS(SELECT 1 FROM pg_locks l WHERE l.pid=pg_backend_pid() AND l.locktype='advisory'
   AND l.granted AND l.mode='ExclusiveLock' AND l.objsubid=1
   AND l.classid::bigint=((period_lock>>32)&4294967295::bigint)
   AND l.objid::bigint=(period_lock&4294967295::bigint))
 THEN RAISE EXCEPTION 'canonical attendance-period lock missing'; END IF;
 BEGIN PERFORM public.fechar_periodo_academico(a,outside,p); RAISE EXCEPTION 'foreign period close'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN PERFORM public.finalizar_matricula_blindada(a,'b0000000-0000-4000-8000-000000000001',NULL,true,'anulado'); RAISE EXCEPTION 'administrative override allowed'; EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'AUTH: Permissão negada.' THEN RAISE; END IF; END;
 IF EXISTS(SELECT 1 FROM public.get_turma_notas_pendentes_detalhe(a,t,1) WHERE professor_telefone IS NOT NULL) THEN RAISE EXCEPTION 'teacher contact leaked'; END IF;
END $test$;
RESET ROLE;
DO $$ BEGIN
 IF NOT EXISTS(SELECT 1 FROM public.frequencia_status_periodo) OR NOT EXISTS(SELECT 1 FROM public.audit_logs WHERE action='FECHAMENTO_PERIODO' AND actor_id='10000000-0000-4000-8000-000000000009') THEN RAISE EXCEPTION 'canonical closing/audit missing'; END IF;
 IF EXISTS(SELECT 1 FROM public.fixture_closure_writer_baseline b JOIN pg_proc p ON p.oid=b.oid WHERE (b.proowner,b.proacl,b.prosecdef,b.pronargdefaults) IS DISTINCT FROM (p.proowner,p.proacl,p.prosecdef,p.pronargdefaults)) THEN RAISE EXCEPTION 'closing contract drift'; END IF;
END $$;
UPDATE public.anos_letivos SET ativo=false;
SET LOCAL ROLE authenticated;
DO $$ BEGIN
 IF klasse_private.pedagogical_closure_scope('00000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000001',ARRAY['80000000-0000-4000-8000-000000000001']::uuid[],NULL) THEN RAISE EXCEPTION 'closed-year writer allowed'; END IF;
 IF NOT klasse_private.pedagogical_closure_job_scope('00000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000001',ARRAY['80000000-0000-4000-8000-000000000001']::uuid[],NULL) THEN RAISE EXCEPTION 'completed-year queue metadata blocked'; END IF;
END $$;
RESET ROLE;
DELETE FROM auth.sessions WHERE user_id='10000000-0000-4000-8000-000000000009';
SET LOCAL ROLE authenticated;
DO $$ BEGIN IF klasse_private.pedagogical_closure_job_scope('00000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000001',ARRAY['80000000-0000-4000-8000-000000000001']::uuid[],NULL) THEN RAISE EXCEPTION 'revoked queue scope'; END IF; END $$;
ROLLBACK;
SELECT 'PASS: closure scopes, minimum enrollment projection, canonical period writer/audit, original invoker contract, teacher privacy, administrative override denial, completed-year metadata and revocation';
