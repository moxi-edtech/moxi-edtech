-- Homologação: canonical nested event, verified receipt, no direct replay.
-- This SQL fixture supplies only a synthetic session inside the rolled-back
-- transaction. Separate signed HTTP QA must exercise real GoTrue login.
BEGIN;
DO $qa$
DECLARE x record; v_session uuid:=gen_random_uuid(); v_assessment uuid; v_receipt uuid; v_event uuid; v_fake uuid; v_count int; dg uuid; dg_session uuid:=gen_random_uuid();
BEGIN
 SELECT t.escola_id s,t.id turma,t.ano_letivo ano,t.session_id y,td.id oferta,td.avaliacao_disciplina_id aval_disc,cm.disciplina_id disc,
        pr.profile_id actor,m.id matricula,pl.id periodo INTO STRICT x
 FROM public.turmas t JOIN public.escolas e ON e.id=t.escola_id AND e.nome='[QA] Aula conjunta Estevão'
 JOIN public.turma_disciplinas td ON td.turma_id=t.id AND td.escola_id=t.escola_id
 JOIN public.curso_matriz cm ON cm.id=td.curso_matriz_id JOIN public.disciplinas_catalogo dc ON dc.id=cm.disciplina_id
 JOIN public.professores pr ON pr.id=td.professor_id AND pr.escola_id=t.escola_id
 JOIN public.matriculas m ON m.turma_id=t.id AND m.escola_id=t.escola_id AND m.ativo
 JOIN public.periodos_letivos pl ON pl.escola_id=t.escola_id AND pl.ano_letivo_id=t.session_id AND pl.numero=1 AND pl.tipo::text='TRIMESTRE' AND pl.offering_id IS NULL
 WHERE t.nome='[QA #844] Humanas' AND dc.nome='História';
 IF EXISTS(SELECT FROM public.pauta_conclusoes WHERE escola_id=x.s AND turma_disciplina_id=x.oferta AND periodo_letivo_id=x.periodo)
 THEN RAISE EXCEPTION 'fixture already completed'; END IF;
 INSERT INTO public.avaliacoes(escola_id,turma_disciplina_id,periodo_letivo_id,nome,ano_letivo,trimestre,tipo,nota_max)
 VALUES(x.s,x.oferta,x.periodo,'QA NPT',x.ano,1,'NPT',20) RETURNING id INTO v_assessment;
 SELECT eu.user_id INTO STRICT dg FROM public.escola_users eu JOIN public.profiles p ON p.user_id=eu.user_id AND p.deleted_at IS NULL
 JOIN auth.users u ON u.id=eu.user_id AND u.deleted_at IS NULL AND (u.banned_until IS NULL OR u.banned_until<=now())
 WHERE eu.escola_id=x.s AND eu.papel='diretor' AND p.role::text='diretor' ORDER BY eu.user_id LIMIT 1;
 INSERT INTO auth.sessions(id,user_id,created_at,updated_at) VALUES(dg_session,dg,now(),now());
 PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',dg,'role','authenticated','session_id',dg_session,'app_metadata',jsonb_build_object('escola_id',x.s))::text,true);
 INSERT INTO public.excecoes_pauta(escola_id,turma_id,disciplina_id,disciplina_catalogo_id,trimestre,user_id,motivo,expira_em,criado_por,status,aprovado_por,decidido_em,ano_letivo_id,decisao_motivo)
 VALUES(x.s,x.turma,x.aval_disc,x.disc,1,x.actor,'QA reabertura transitória',now()+interval '1 hour',dg,'APROVADO',dg,now(),x.y,'QA reabertura transitória');
 INSERT INTO auth.sessions(id,user_id,created_at,updated_at) VALUES(v_session,x.actor,now(),now());
 PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',x.actor,'role','authenticated','session_id',v_session,'app_metadata',jsonb_build_object('escola_id',x.s))::text,true);
 IF public.klasse_auth_session_live() IS NOT TRUE THEN RAISE EXCEPTION 'fixture session not live'; END IF;
 INSERT INTO public.notas(escola_id,avaliacao_id,matricula_id,valor) VALUES(x.s,v_assessment,x.matricula,14);
 PERFORM public.concluir_pauta_trimestral(x.s,x.oferta,x.periodo);
 SELECT id INTO STRICT v_receipt FROM public.pauta_conclusoes WHERE escola_id=x.s AND turma_disciplina_id=x.oferta AND periodo_letivo_id=x.periodo;
 SELECT id INTO STRICT v_event FROM public.eventos WHERE escola_id=x.s AND entidade_tipo='pauta_concluida' AND entidade_id=v_receipt;
 SELECT count(*) INTO v_count FROM public.notificacoes WHERE escola_id=x.s AND evento_id=v_event;
 IF v_count<2 THEN RAISE EXCEPTION 'completion recipients missing %',v_count; END IF;
 IF NOT EXISTS(SELECT FROM public.notificacoes n WHERE n.evento_id=v_event AND n.destinatario_id=x.actor
  AND n.action_url LIKE '%/professor/notas?ano_letivo_id=%' AND n.action_url LIKE '%turma_id='||x.turma::text||'&disciplina_id='||x.disc::text||'&trimestre=1')
 THEN RAISE EXCEPTION 'teacher context missing'; END IF;
 IF EXISTS(SELECT FROM public.notificacoes n JOIN public.escola_users eu ON eu.escola_id=n.escola_id AND eu.user_id=n.destinatario_id
  WHERE n.evento_id=v_event AND eu.papel='admin_financeiro' AND NOT EXISTS(SELECT FROM public.escola_users e2 WHERE e2.escola_id=eu.escola_id AND e2.user_id=eu.user_id AND e2.papel IN ('diretor','diretor_pedagogico','professor','admin','admin_escola','staff_admin','secretaria','admin_secretaria','admin_secretario')))
 THEN RAISE EXCEPTION 'finance-only recipient'; END IF;
 IF EXISTS(SELECT FROM public.notificacoes WHERE evento_id=v_event AND (action_label='Baixar pauta' OR action_url LIKE '/api/%'))
 THEN RAISE EXCEPTION 'receipt incorrectly promises file'; END IF;
 -- A forged standalone event with the exact receipt ID remains silent.
 BEGIN
  INSERT INTO public.eventos(escola_id,tipo,payload,actor_id,actor_role,entidade_tipo,entidade_id)
  VALUES(x.s,'notas.lancadas',jsonb_build_object('workflow','pauta_concluida','turma_nome','FORGED'),x.actor,'professor','pauta_concluida',v_receipt) RETURNING id INTO v_fake;
  IF EXISTS(SELECT FROM public.notificacoes WHERE evento_id=v_fake) THEN RAISE EXCEPTION 'standalone event replay notified'; END IF;
 EXCEPTION WHEN unique_violation THEN NULL; END;
 INSERT INTO public.eventos(escola_id,tipo,payload,actor_id,actor_role,entidade_tipo,entidade_id)
 VALUES(x.s,'notas.lancadas',jsonb_build_object('workflow','pauta_concluida','turma_nome','FORGED'),x.actor,'professor','pauta_concluida',gen_random_uuid()) RETURNING id INTO v_fake;
 IF EXISTS(SELECT FROM public.notificacoes WHERE evento_id=v_fake) THEN RAISE EXCEPTION 'false receipt notified'; END IF;
END $qa$;
ROLLBACK;
