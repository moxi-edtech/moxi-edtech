BEGIN;
DO $test$
DECLARE s uuid:=gen_random_uuid(); y uuid:=gen_random_uuid(); p uuid:=gen_random_uuid(); t uuid:=gen_random_uuid(); td uuid:=gen_random_uuid(); c uuid:=gen_random_uuid(); cl uuid:=gen_random_uuid(); e uuid:=gen_random_uuid(); future_e uuid:=gen_random_uuid(); draft_e uuid:=gen_random_uuid(); actor uuid:=gen_random_uuid(); today date:=(now() AT TIME ZONE 'Africa/Luanda')::date; v jsonb;
BEGIN
 INSERT INTO public.escolas VALUES(s,'activa',true,false,true,'{}');
 INSERT INTO public.anos_letivos(id,escola_id,ano,ativo,data_inicio,data_fim) VALUES(y,s,2025,true,today-20,today+20);
 INSERT INTO public.periodos_letivos(id,escola_id,ano_letivo_id,data_inicio,data_fim,peso,tipo,numero) VALUES(p,s,y,today-20,today+20,100,'TRIMESTRE',1);
 INSERT INTO public.turmas(id,escola_id,ano_letivo,session_id,ano_letivo_id,curso_id,classe_id,nome,status_fecho,status_validacao) VALUES(t,s,2025,y,y,c,cl,'Teste realização','ABERTO','ativo');
 INSERT INTO public.turma_disciplinas(id,escola_id,turma_id) VALUES(td,s,t);
 PERFORM set_config('fixture.actor',actor::text,true);
 PERFORM set_config('fixture.tenant',s::text,true);
 PERFORM set_config('fixture.role','admin_escola',true);
 PERFORM set_config('fixture.live','true',true);
 INSERT INTO public.calendario_avaliacoes(id,escola_id,ano_letivo_id,periodo_letivo_id,turma_id,turma_disciplina_id,tipo,data,inicio,fim,estado)
 VALUES(e,s,y,p,t,td,'Teste',today-1,'08:00','09:00','publicado'),
 (future_e,s,y,p,t,td,'Teste',today+1,'08:00','09:00','publicado'),
 (draft_e,s,y,p,t,td,'Trabalho',today-1,'10:00','11:00','rascunho');
 v:=klasse_private.school_operational_readiness_core(s,2025,true);
 IF (v->'resolution'->>'assessment_realization_pending')::int<>1 THEN RAISE EXCEPTION 'DUE_COUNT_MISMATCH %',v; END IF;
 IF NOT EXISTS(SELECT 1 FROM jsonb_array_elements(v->'resolution'->'academic_followups') f WHERE f->>'code'='ASSESSMENT_REALIZATION_PENDING')
 OR EXISTS(SELECT 1 FROM jsonb_array_elements(v->'blockers') f WHERE f->>'code'='ASSESSMENT_REALIZATION_PENDING')
 OR (klasse_private.school_operational_readiness_core(s,2025,false) ? 'resolution')
 OR (klasse_private.school_operational_readiness_core(s,2025,false)->'summary') IS DISTINCT FROM v->'summary'
 THEN RAISE EXCEPTION 'ACTIVITY_MIXED_WITH_SETUP'; END IF;
 SET LOCAL ROLE authenticated;
 PERFORM set_config('fixture.role','professor',true);
 UPDATE public.calendario_avaliacoes SET realizacao_confirmada_em=now() WHERE id=e;
 IF FOUND THEN RAISE EXCEPTION 'PROFESSOR_ACCEPTED'; END IF;
 PERFORM set_config('fixture.role','admin_escola',true);
 PERFORM set_config('fixture.tenant',gen_random_uuid()::text,true);
 UPDATE public.calendario_avaliacoes SET realizacao_confirmada_em=now() WHERE id=e;
 IF FOUND THEN RAISE EXCEPTION 'FOREIGN_TENANT_ACCEPTED'; END IF;
 PERFORM set_config('fixture.tenant',s::text,true);
 BEGIN UPDATE public.calendario_avaliacoes SET realizacao_confirmada_em=now() WHERE id=future_e; RAISE EXCEPTION 'FUTURE_ACCEPTED'; EXCEPTION WHEN check_violation THEN NULL; END;
 BEGIN UPDATE public.calendario_avaliacoes SET realizacao_confirmada_em=now() WHERE id=draft_e; RAISE EXCEPTION 'DRAFT_ACCEPTED'; EXCEPTION WHEN check_violation THEN NULL; END;
 PERFORM set_config('fixture.live','false',true);
 BEGIN UPDATE public.calendario_avaliacoes SET realizacao_confirmada_em=now() WHERE id=e; RAISE EXCEPTION 'REVOKED_ACCEPTED'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 PERFORM set_config('fixture.live','true',true);
 UPDATE public.calendario_avaliacoes SET realizacao_confirmada_em='2000-01-01',realizacao_confirmada_por=gen_random_uuid() WHERE id=e;
 IF NOT EXISTS(SELECT 1 FROM public.calendario_avaliacoes WHERE id=e AND realizacao_confirmada_por=actor AND realizacao_confirmada_em>now()-interval '1 minute' AND estado='publicado' AND published_at IS NOT NULL)
 THEN RAISE EXCEPTION 'ATTESTATION_INVALID'; END IF;
 BEGIN UPDATE public.calendario_avaliacoes SET estado='cancelado' WHERE id=e; RAISE EXCEPTION 'CONFIRMED_CANCELLED'; EXCEPTION WHEN check_violation THEN NULL; END;
 BEGIN UPDATE public.calendario_avaliacoes SET realizacao_confirmada_em=NULL WHERE id=e; RAISE EXCEPTION 'UNAUDITED_RESET'; EXCEPTION WHEN check_violation THEN NULL; END;
 UPDATE public.calendario_avaliacoes SET realizacao_confirmada_em=NULL,realizacao_revisao_motivo='registo_incorrecto' WHERE id=e;
 IF NOT EXISTS(SELECT 1 FROM public.calendario_avaliacoes_auditoria WHERE avaliacao_id=e AND acao='REALIZACAO_CONFIRMADA' AND actor_id=actor)
 OR NOT EXISTS(SELECT 1 FROM public.calendario_avaliacoes_auditoria WHERE avaliacao_id=e AND acao='REALIZACAO_REVOGADA' AND depois->>'realizacao_revisao_motivo'='registo_incorrecto')
 THEN RAISE EXCEPTION 'AUDIT_MISSING'; END IF;
 RESET ROLE;
 UPDATE public.turmas SET status_fecho='FECHADO' WHERE id=t;
 SET LOCAL ROLE authenticated;
 BEGIN UPDATE public.calendario_avaliacoes SET realizacao_confirmada_em=now(),realizacao_revisao_motivo=NULL WHERE id=e; RAISE EXCEPTION 'CLOSED_ACCEPTED'; EXCEPTION WHEN check_violation THEN NULL; END;
 RESET ROLE;
 UPDATE public.turmas SET status_fecho='ABERTO' WHERE id=t;
 v:=klasse_private.school_operational_readiness_core(s,2025,true);
 IF (v->'resolution'->>'assessment_realization_pending')::int<>1 THEN RAISE EXCEPTION 'REVISION_NOT_REOPENED'; END IF;
 IF EXISTS(SELECT 1 FROM public.notas n WHERE n.escola_id=s) OR EXISTS(SELECT 1 FROM public.avaliacoes a WHERE a.escola_id=s) THEN RAISE EXCEPTION 'GRADES_MUTATED'; END IF;
END $test$;
ROLLBACK;
SELECT 'PASS: explicit realization, due time, live session, actor, audit, correction and unchanged grades';
