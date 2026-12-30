-- Homologação only. Run after the two candidates, within rollback rehearsal.
BEGIN;
DO $notice$
DECLARE x record; a uuid; key text; base_events int; base_notices int; current_events int; current_notices int;
BEGIN
 SELECT pc.escola_id s,t.session_id y,t.id tid,td.id tdid,pc.periodo_letivo_id pid,pl.numero term,t.ano_letivo ano INTO STRICT x
 FROM public.pauta_conclusoes pc JOIN public.turma_disciplinas td ON td.id=pc.turma_disciplina_id
 JOIN public.turmas t ON t.id=td.turma_id JOIN public.escolas e ON e.id=t.escola_id
 JOIN public.periodos_letivos pl ON pl.id=pc.periodo_letivo_id
 WHERE e.nome='[QA] Aula conjunta Estevão' AND t.nome='[QA #844] CEJ';
 key:='pauta_alunos_novos:'||x.term||':'||x.tdid||':'||x.term;
 SELECT count(*) INTO base_events FROM public.eventos WHERE escola_id=x.s AND payload->>'agrupamento_chave'=key;
 SELECT count(*) INTO base_notices FROM public.notificacoes WHERE escola_id=x.s AND agrupamento_chave=key;
 IF EXISTS(SELECT FROM public.notificacoes WHERE escola_id=x.s AND agrupamento_chave=key AND NOT arquivada AND created_at>=now()-interval '24 hours')
 THEN RAISE EXCEPTION 'fixture has current deduplication window'; END IF;
 SET CONSTRAINTS trg_pauta_alunos_novos IMMEDIATE;
 INSERT INTO public.alunos(escola_id,nome) VALUES(x.s,'QA Notificação matricula 1') RETURNING id INTO a;
 INSERT INTO public.matriculas(escola_id,turma_id,session_id,ano_letivo,aluno_id,ativo,status,numero_chamada)
 VALUES(x.s,x.tid,x.y,x.ano,a,true,'ativo',96);
 SELECT count(*) INTO current_events FROM public.eventos WHERE escola_id=x.s AND payload->>'agrupamento_chave'=key;
 SELECT count(*) INTO current_notices FROM public.notificacoes WHERE escola_id=x.s AND agrupamento_chave=key;
 IF current_events<>base_events+1 OR current_notices<=base_notices THEN RAISE EXCEPTION 'eligible reopen should emit one grouped notice event %/%',current_events,current_notices; END IF;
 IF EXISTS(SELECT FROM public.notificacoes n WHERE n.escola_id=x.s AND n.agrupamento_chave=key AND NOT n.arquivada AND (n.action_url IS NULL OR n.action_url LIKE '/api/%' OR n.action_label NOT IN ('Lançar notas','Consultar pauta'))) THEN RAISE EXCEPTION 'invalid enrollment CTA'; END IF;
 IF EXISTS(SELECT FROM public.notificacoes n JOIN public.escola_users eu ON eu.user_id=n.destinatario_id AND eu.escola_id=n.escola_id WHERE n.escola_id=x.s AND n.agrupamento_chave=key AND n.created_at>=now() AND eu.papel='admin_financeiro' AND NOT EXISTS(SELECT FROM public.escola_users e2 WHERE e2.escola_id=eu.escola_id AND e2.user_id=eu.user_id AND e2.papel IN ('diretor','diretor_pedagogico','professor'))) THEN RAISE EXCEPTION 'finance-only recipient'; END IF;
 INSERT INTO public.alunos(escola_id,nome) VALUES(x.s,'QA Notificação matricula 2') RETURNING id INTO a;
 INSERT INTO public.matriculas(escola_id,turma_id,session_id,ano_letivo,aluno_id,ativo,status,numero_chamada)
 VALUES(x.s,x.tid,x.y,x.ano,a,true,'ativo',97);
 IF (SELECT count(*) FROM public.eventos WHERE escola_id=x.s AND payload->>'agrupamento_chave'=key)<>current_events
 OR (SELECT count(*) FROM public.notificacoes WHERE escola_id=x.s AND agrupamento_chave=key)<>current_notices THEN RAISE EXCEPTION 'duplicate event/recipient'; END IF;
 UPDATE public.turmas SET status_fecho='FECHADO' WHERE id=x.tid AND escola_id=x.s;
 -- Reset only the test's notification dedupe; a closed term must remain silent.
 UPDATE public.notificacoes SET arquivada=true WHERE escola_id=x.s AND agrupamento_chave=key;
 INSERT INTO public.alunos(escola_id,nome) VALUES(x.s,'QA Notificação matricula fechada') RETURNING id INTO a;
 INSERT INTO public.matriculas(escola_id,turma_id,session_id,ano_letivo,aluno_id,ativo,status,numero_chamada)
 VALUES(x.s,x.tid,x.y,x.ano,a,true,'ativo',98);
 IF (SELECT count(*) FROM public.eventos WHERE escola_id=x.s AND payload->>'agrupamento_chave'=key)<>current_events
 THEN RAISE EXCEPTION 'closed class notified'; END IF;
END $notice$;
ROLLBACK;
