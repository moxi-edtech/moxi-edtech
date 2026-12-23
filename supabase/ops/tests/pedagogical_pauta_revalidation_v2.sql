-- Synthetic staging only, after candidate. No permanent enrollment.
BEGIN;
DO $test$
DECLARE x record; before_count integer; dest uuid; missing int; changed int; state jsonb; actor uuid;
BEGIN
 SELECT pc.escola_id s,t.session_id y,t.id tid,td.id tdid,pc.periodo_letivo_id pid,pc.id receipt INTO STRICT x
 FROM public.pauta_conclusoes pc JOIN public.turma_disciplinas td ON td.id=pc.turma_disciplina_id
 JOIN public.turmas t ON t.id=td.turma_id JOIN public.escolas e ON e.id=t.escola_id
 WHERE e.nome='[QA] Aula conjunta Estevão' AND t.nome='[QA #844] CEJ';
 SELECT sum(pendentes) INTO missing FROM klasse_private.pauta_cells_v2(x.s,x.y,ARRAY[x.tid],x.tdid,x.pid);
 IF missing IS DISTINCT FROM 0 THEN RAISE EXCEPTION 'baseline %',missing; END IF;
 IF klasse_private.pauta_components_v2(x.s,x.tdid,'{"tipo":"trimestral","estado":"resolvido","componentes":[{"code":"MAC"},{"code":"NPP"},{"code":"PT"},{"code":"NPT"},{"code":"IGN","ativo":false}]}',1)
 IS DISTINCT FROM ARRAY['MAC','NPP','NPT'] THEN RAISE EXCEPTION 'technical'; END IF;
 IF EXISTS(SELECT FROM klasse_private.pauta_cells_v2(gen_random_uuid(),x.y,ARRAY[x.tid])) THEN RAISE EXCEPTION 'cross school'; END IF;
 BEGIN PERFORM public.document_gaps_v2(x.s,x.y,ARRAY[x.tid],true); RAISE EXCEPTION 'anonymous allowed'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN PERFORM public.teacher_completion_v2(x.s,x.tdid,x.pid); RAISE EXCEPTION 'anonymous teacher allowed'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN PERFORM public.concluir_pauta_trimestral(x.s,x.tdid,x.pid); RAISE EXCEPTION 'anonymous completion allowed'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN PERFORM public.document_gaps_v2(x.s,x.y,ARRAY[x.tid],true,1); RAISE EXCEPTION 'anonymous term allowed'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN PERFORM public.klasse_pedagogical_document_classes_v2(x.s,x.y,1,0); RAISE EXCEPTION 'anonymous classes v2 allowed'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN PERFORM public.klasse_pedagogical_document_pending_v2(x.s,x.y,x.tid,1,0); RAISE EXCEPTION 'anonymous pending v2 allowed'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 IF klasse_private.pauta_components_v2(x.s,x.tdid,'{"tipo":"trimestral","estado":"pendente_modelo"}',1) IS NOT NULL
 THEN RAISE EXCEPTION 'pending model must stay pending'; END IF;
 IF klasse_private.pauta_components_v2(x.s,x.tdid,'{"tipo":"estagio","estado":"resolvido","componentes":[{"code":"EST"}]}',1) IS NOT NULL
 THEN RAISE EXCEPTION 'non-quarterly regime must not gain components'; END IF;
 SELECT count(*) INTO before_count FROM public.notas WHERE escola_id=x.s;
 INSERT INTO public.alunos(escola_id,nome) VALUES(x.s,'QA Revalidação transaccional') RETURNING id INTO dest;
 INSERT INTO public.matriculas(escola_id,turma_id,session_id,ano_letivo,aluno_id,ativo,status,numero_chamada)
 SELECT x.s,x.tid,x.y,t.ano_letivo,dest,true,'ativo',99 FROM public.turmas t WHERE t.id=x.tid;
 GET DIAGNOSTICS changed = ROW_COUNT;
 IF changed<>1 THEN RAISE EXCEPTION 'fixture'; END IF;
 SELECT sum(pendentes) INTO missing FROM klasse_private.pauta_cells_v2(x.s,x.y,ARRAY[x.tid],x.tdid,x.pid);
 IF missing IS DISTINCT FROM 2 THEN RAISE EXCEPTION 'expected two gaps %',missing; END IF;
 SELECT a INTO STRICT state FROM jsonb_array_elements(klasse_private.school_grade_progress_core_v1(x.s,x.y,x.pid,'[QA #844] CEJ','todos',0,NULL,true)->'items') a WHERE a->>'id'=x.tdid::text;
 IF state->>'estado' IS DISTINCT FROM 'notas_pendentes' OR state->>'missing' IS DISTINCT FROM '2' OR state->>'concluido_em' IS NOT NULL THEN RAISE EXCEPTION 'stale receipt %',state; END IF;
 IF NOT EXISTS(SELECT FROM public.pauta_conclusoes WHERE id=x.receipt) OR (SELECT count(*) FROM public.notas WHERE escola_id=x.s)<>before_count THEN RAISE EXCEPTION 'lost data'; END IF;
 -- Closed and emitted records remain historical, never present current gaps.
 UPDATE public.turmas SET status_fecho='FECHADO' WHERE id=x.tid AND escola_id=x.s;
 IF EXISTS(SELECT FROM klasse_private.pauta_cells_v2(x.s,x.y,ARRAY[x.tid],x.tdid,x.pid)) THEN RAISE EXCEPTION 'closed class recalculated'; END IF;
 IF NOT EXISTS(SELECT FROM public.pauta_conclusoes WHERE id=x.receipt) THEN RAISE EXCEPTION 'closed receipt lost'; END IF;
 -- A synthetically revoked session claim must fail, even for an assigned
 -- actor. This negative-only SQL fixture does not attest genuine HTTP login.
 SELECT pr.profile_id INTO actor FROM public.turma_disciplinas td JOIN public.professores pr ON pr.id=td.professor_id AND pr.escola_id=x.s WHERE td.id=x.tdid;
 IF actor IS NULL THEN RAISE EXCEPTION 'fixture professor missing'; END IF;
 PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',actor,'role','authenticated','session_id',gen_random_uuid(),'app_metadata',jsonb_build_object('escola_id',x.s))::text,true);
 BEGIN PERFORM public.concluir_pauta_trimestral(x.s,x.tdid,x.pid); RAISE EXCEPTION 'revoked completion allowed'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN PERFORM public.teacher_completion_v2(x.s,x.tdid,x.pid); RAISE EXCEPTION 'revoked teacher reader allowed'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $test$;
ROLLBACK;
