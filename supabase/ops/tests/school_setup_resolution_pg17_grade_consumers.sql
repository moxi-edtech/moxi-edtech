-- Deterministic time boundaries independent of actual run date.
DO $$ BEGIN
 IF public.academic_grade_deadline('2026-12-20',NULL) IS DISTINCT FROM '2026-12-20 23:00:00+00'::timestamptz
 OR public.academic_grade_deadline('2026-12-20','2026-12-26 00:00:00+00') IS DISTINCT FROM '2026-12-20 23:00:00+00'::timestamptz
 OR public.academic_grade_deadline('2026-12-20','2026-12-20 20:00:00+00') IS DISTINCT FROM '2026-12-20 20:00:00+00'::timestamptz
 OR public.academic_grade_deadline(NULL,'2026-12-20 20:00:00+00') IS NOT NULL THEN RAISE EXCEPTION 'effective deadline mismatch'; END IF;
 IF public.academic_grade_window_state('2026-09-01','2026-12-20',NULL,'2026-12-20 22:59:59+00')<>'current'
 OR public.academic_grade_window_state('2026-09-01','2026-12-20','2026-12-26 00:00:00+00','2026-12-20 23:00:00+00')<>'past'
 OR public.academic_grade_window_state('2026-09-01','2026-12-20','2026-12-20 20:00:00+00','2026-12-20 20:00:00+00')<>'locked'
 OR public.academic_grade_window_state('2026-09-01','2026-12-20',NULL,'2026-08-31 22:59:59+00')<>'future'
 OR public.academic_grade_window_state(NULL,'2026-12-20',NULL,now())<>'unconfigured' THEN RAISE EXCEPTION 'window mismatch'; END IF;
 IF has_function_privilege('anon','public.academic_grade_deadline(date,timestamptz)','EXECUTE') THEN RAISE EXCEPTION 'unexpected anonymous grant'; END IF;
END $$;
DO $$
DECLARE s uuid:=gen_random_uuid(); y uuid:=gen_random_uuid(); t uuid:=gen_random_uuid(); t2 uuid:=gen_random_uuid(); td uuid:=gen_random_uuid(); p uuid:=gen_random_uuid(); a uuid:=gen_random_uuid(); m uuid:=gen_random_uuid(); f uuid:=gen_random_uuid(); original timestamptz; today date:=(now() AT TIME ZONE 'Africa/Luanda')::date;
BEGIN
 INSERT INTO public.escolas VALUES(s,'ativa',true,false,true,'{}');
 INSERT INTO public.anos_letivos(id,escola_id,ano,ativo,data_inicio,data_fim) VALUES(y,s,2025,true,today-60,today+60);
 INSERT INTO public.turmas(id,escola_id,ano_letivo,session_id) VALUES(t,s,2025,y),(t2,s,2025,y);
 INSERT INTO public.turma_disciplinas(id,escola_id,turma_id) VALUES(td,s,t);
 INSERT INTO public.matriculas(id,escola_id,ano_letivo,ativo,session_id,turma_id) VALUES(m,s,2025,true,y,t);
 INSERT INTO public.periodos_letivos(id,escola_id,ano_letivo_id,data_inicio,data_fim,peso,tipo,numero) VALUES(p,s,y,today-20,today+2,100,'TRIMESTRE',1),(f,s,y,today+3,today+30,0,'TRIMESTRE',2);
 INSERT INTO public.avaliacoes VALUES(a,s,td,p,2025,1);
 INSERT INTO public.notas(escola_id,avaliacao_id,matricula_id,valor) VALUES(s,a,m,12);
 INSERT INTO public.pautas_oficiais(escola_id,turma_id,periodo_letivo_id,status) VALUES(s,t,p,'PROCESSING');
 BEGIN INSERT INTO public.pauta_conclusoes(escola_id,turma_disciplina_id,periodo_letivo_id) VALUES(s,td,f); RAISE EXCEPTION 'future conclusion accepted'; EXCEPTION WHEN check_violation THEN IF SQLERRM<>'ACADEMIC_PUBLICATION_PERIOD_UNAVAILABLE' THEN RAISE; END IF; END;
 PERFORM set_config('fixture.tenant',s::text,false); PERFORM set_config('fixture.actor',gen_random_uuid()::text,false); PERFORM set_config('fixture.role','admin',false); PERFORM set_config('fixture.live','true',false);
 BEGIN PERFORM public.fechar_periodo_academico(s,t,p); RAISE EXCEPTION 'early closure accepted'; EXCEPTION WHEN check_violation THEN IF SQLERRM<>'ACADEMIC_CLOSURE_WINDOW_NOT_CLOSED' THEN RAISE; END IF; END;
 -- A legacy configured deadline later than official end cannot extend grades.
 UPDATE public.periodos_letivos SET data_fim=today-1,trava_notas_em=now()+interval '1 day' WHERE id=p;
 BEGIN INSERT INTO public.notas(escola_id,avaliacao_id,matricula_id,valor) VALUES(s,a,m,13); RAISE EXCEPTION 'late grade accepted'; EXCEPTION WHEN raise_exception THEN IF SQLERRM='late grade accepted' THEN RAISE; END IF; END;
 BEGIN INSERT INTO public.avaliacoes VALUES(gen_random_uuid(),s,td,p,2025,1); RAISE EXCEPTION 'late assessment accepted'; EXCEPTION WHEN raise_exception THEN IF SQLERRM='late assessment accepted' THEN RAISE; END IF; END;
 PERFORM set_config('fixture.reopen','true',false);
 INSERT INTO public.notas(escola_id,avaliacao_id,matricula_id,valor) VALUES(s,a,m,14);
 PERFORM set_config('fixture.reopen','false',false);
 SELECT trava_notas_em INTO original FROM public.periodos_letivos WHERE id=p;
 PERFORM public.fechar_periodo_academico(s,t,p);
 IF (SELECT trava_notas_em FROM public.periodos_letivos WHERE id=p) IS DISTINCT FROM original THEN RAISE EXCEPTION 'class closure rewrote shared deadline'; END IF;
 INSERT INTO public.pautas_oficiais(escola_id,turma_id,periodo_letivo_id,status) VALUES(s,t,p,'SUCCESS');
END $$;
SELECT 'grade_publication_closure_consumers_passed';
