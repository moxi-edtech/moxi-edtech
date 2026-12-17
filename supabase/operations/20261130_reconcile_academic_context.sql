-- One-off bounded repair. Default is a rollback rehearsal. Never run as an API role.
DO $repair$
DECLARE
  v_dry_run boolean := true;
  v_eval_count integer;
  v_offer_count integer;
  v_klasse constant uuid := 'f406f5a7-a077-431c-b118-297224925726';
  v_curtume constant uuid := '3744879f-2e19-4671-8995-78604302d8c5';
BEGIN
  IF session_user <> 'postgres' OR current_user <> 'postgres' THEN RAISE EXCEPTION 'OPERATOR_ONLY'; END IF;
  PERFORM set_config('lock_timeout','2s',true);
  PERFORM set_config('statement_timeout','30s',true);
  IF NOT pg_try_advisory_xact_lock(hashtextextended('klasse:teacher-assign:'||v_curtume::text,0)) THEN RAISE EXCEPTION 'REPAIR_BUSY'; END IF;
  -- No bypass of historical-grade or assignment triggers. Fail fast on any competing writer.
  LOCK TABLE public.avaliacoes,public.turma_disciplinas IN SHARE ROW EXCLUSIVE MODE NOWAIT;
  LOCK TABLE public.anos_letivos,public.turmas,public.periodos_letivos,public.curso_curriculos,public.curso_matriz,
    public.notas,public.notas_avaliacoes,public.lancamentos,public.calendario_avaliacoes_auditoria,public._bk_20260924_notas,
    public.pautas_oficiais,public.calendario_avaliacoes,public.aulas,public.dependencias_academicas_transicao,
    public.exame_resultados,public.melhoria_nota_pedidos,public.pauta_conclusoes,public.planos_aula,public.reapreciacao_pedidos,
    public.turma_disciplinas_professores,public.professores,public.teachers IN SHARE MODE NOWAIT;

  CREATE TEMP TABLE academic_eval_plan ON COMMIT DROP AS
  SELECT a.id,a.escola_id,a.ano_letivo old_year,a.periodo_letivo_id old_period,
    t.ano_letivo new_year,np.id new_period,to_jsonb(a) before_row
  FROM public.avaliacoes a
  JOIN public.turma_disciplinas td ON td.id=a.turma_disciplina_id AND td.escola_id=a.escola_id
  JOIN public.turmas t ON t.id=td.turma_id AND t.escola_id=td.escola_id AND t.session_id=t.ano_letivo_id
  JOIN public.anos_letivos y ON y.id=t.ano_letivo_id AND y.escola_id=t.escola_id AND y.ano=t.ano_letivo AND NOT y.ativo
  JOIN public.periodos_letivos p ON p.id=a.periodo_letivo_id AND p.escola_id=a.escola_id
  JOIN public.periodos_letivos np ON np.escola_id=a.escola_id AND np.ano_letivo_id=t.ano_letivo_id
    AND np.tipo=p.tipo AND np.numero=p.numero AND np.offering_id IS NOT DISTINCT FROM p.offering_id
  WHERE a.escola_id=v_klasse AND t.ano_letivo=2025 AND a.ano_letivo=2026 AND p.ano_letivo_id<>t.ano_letivo_id
    AND p.tipo='TRIMESTRE' AND p.numero=a.trimestre AND p.offering_id IS NULL AND t.status_fecho='ABERTO'
    AND (np.trava_notas_em IS NULL OR np.trava_notas_em>now())
    AND NOT EXISTS(SELECT 1 FROM public.avaliacoes x WHERE x.id<>a.id AND x.escola_id=a.escola_id
      AND x.turma_disciplina_id=a.turma_disciplina_id AND x.ano_letivo=t.ano_letivo AND x.trimestre=a.trimestre AND x.tipo=a.tipo)
    AND NOT EXISTS(SELECT 1 FROM public.notas n WHERE n.avaliacao_id=a.id)
    AND NOT EXISTS(SELECT 1 FROM public.notas_avaliacoes n WHERE n.avaliacao_id=a.id)
    AND NOT EXISTS(SELECT 1 FROM public.lancamentos n WHERE n.avaliacao_id=a.id)
    AND NOT EXISTS(SELECT 1 FROM public.calendario_avaliacoes_auditoria n WHERE n.avaliacao_id=a.id)
    AND NOT EXISTS(SELECT 1 FROM public._bk_20260924_notas n WHERE n.avaliacao_id=a.id)
    AND NOT EXISTS(SELECT 1 FROM public.pautas_oficiais x WHERE x.escola_id=a.escola_id AND x.turma_id=t.id);
  IF (SELECT count(*) FROM pg_temp.academic_eval_plan)<>682
    OR (SELECT count(DISTINCT id) FROM pg_temp.academic_eval_plan)<>682
  THEN RAISE EXCEPTION 'EVALUATION_PLAN_CHANGED'; END IF;

  CREATE TEMP TABLE academic_offer_plan ON COMMIT DROP AS
  SELECT td.id,td.escola_id,td.curso_matriz_id old_matrix,nm.id new_matrix,to_jsonb(td) before_row
  FROM public.turma_disciplinas td
  JOIN public.turmas t ON t.id=td.turma_id AND t.escola_id=td.escola_id AND t.session_id=t.ano_letivo_id
  JOIN public.anos_letivos y ON y.id=t.ano_letivo_id AND y.escola_id=t.escola_id AND y.ativo
  JOIN public.curso_matriz cm ON cm.id=td.curso_matriz_id AND cm.escola_id=td.escola_id AND cm.curso_id=t.curso_id AND cm.classe_id=t.classe_id
  JOIN public.curso_curriculos c ON c.id=cm.curso_curriculo_id AND c.escola_id=td.escola_id AND c.status='archived' AND c.ano_letivo_id=y.id
  JOIN public.curso_curriculos nc ON nc.escola_id=t.escola_id AND nc.ano_letivo_id=t.ano_letivo_id AND nc.curso_id=t.curso_id AND nc.classe_id=t.classe_id AND nc.status='published'
  JOIN public.curso_matriz nm ON nm.curso_curriculo_id=nc.id AND nm.escola_id=nc.escola_id AND nm.curso_id=t.curso_id AND nm.classe_id=t.classe_id AND nm.disciplina_id=cm.disciplina_id AND nm.ativo
  WHERE td.escola_id=v_curtume
    AND (to_jsonb(cm)-ARRAY['id','curso_curriculo_id','created_at','ordem'])=(to_jsonb(nm)-ARRAY['id','curso_curriculo_id','created_at','ordem'])
    AND td.avaliacao_disciplina_id IS NOT DISTINCT FROM coalesce(nm.avaliacao_disciplina_id,nm.disciplina_id)
    AND NOT EXISTS(SELECT 1 FROM public.turma_disciplinas x WHERE x.escola_id=td.escola_id AND x.turma_id=td.turma_id AND x.curso_matriz_id=nm.id)
    AND NOT EXISTS(SELECT 1 FROM public.avaliacoes x WHERE x.turma_disciplina_id=td.id)
    AND NOT EXISTS(SELECT 1 FROM public.aulas x WHERE x.turma_disciplina_id=td.id)
    AND NOT EXISTS(SELECT 1 FROM public.calendario_avaliacoes x WHERE x.turma_disciplina_id=td.id)
    AND NOT EXISTS(SELECT 1 FROM public.dependencias_academicas_transicao x WHERE x.turma_disciplina_origem_id=td.id)
    AND NOT EXISTS(SELECT 1 FROM public.exame_resultados x WHERE x.turma_disciplina_id=td.id)
    AND NOT EXISTS(SELECT 1 FROM public.melhoria_nota_pedidos x WHERE x.turma_disciplina_id=td.id)
    AND NOT EXISTS(SELECT 1 FROM public.pauta_conclusoes x WHERE x.turma_disciplina_id=td.id)
    AND NOT EXISTS(SELECT 1 FROM public.planos_aula x WHERE x.turma_disciplina_id=td.id)
    AND NOT EXISTS(SELECT 1 FROM public.reapreciacao_pedidos x WHERE x.turma_disciplina_id=td.id);
  IF (SELECT count(*) FROM pg_temp.academic_offer_plan)<>108
    OR (SELECT count(DISTINCT id) FROM pg_temp.academic_offer_plan)<>108
  THEN RAISE EXCEPTION 'OFFER_PLAN_CHANGED'; END IF;

  UPDATE public.avaliacoes a SET ano_letivo=x.new_year,periodo_letivo_id=x.new_period
    FROM pg_temp.academic_eval_plan x WHERE a.id=x.id AND a.escola_id=x.escola_id AND a.ano_letivo=x.old_year AND a.periodo_letivo_id=x.old_period;
  GET DIAGNOSTICS v_eval_count=ROW_COUNT;
  UPDATE public.turma_disciplinas td SET curso_matriz_id=x.new_matrix
    FROM pg_temp.academic_offer_plan x WHERE td.id=x.id AND td.escola_id=x.escola_id AND td.curso_matriz_id=x.old_matrix;
  GET DIAGNOSTICS v_offer_count=ROW_COUNT;
  IF v_eval_count<>682 OR v_offer_count<>108 THEN RAISE EXCEPTION 'REPAIR_COUNT_CHANGED'; END IF;
  IF EXISTS(SELECT 1 FROM pg_temp.academic_eval_plan x JOIN public.avaliacoes a ON a.id=x.id
      WHERE a.ano_letivo IS DISTINCT FROM x.new_year OR a.periodo_letivo_id IS DISTINCT FROM x.new_period
      OR (to_jsonb(a)-ARRAY['ano_letivo','periodo_letivo_id']) IS DISTINCT FROM (x.before_row-ARRAY['ano_letivo','periodo_letivo_id']))
    OR EXISTS(SELECT 1 FROM pg_temp.academic_offer_plan x JOIN public.turma_disciplinas td ON td.id=x.id
      WHERE td.curso_matriz_id IS DISTINCT FROM x.new_matrix OR (to_jsonb(td)-'curso_matriz_id') IS DISTINCT FROM (x.before_row-'curso_matriz_id'))
  THEN RAISE EXCEPTION 'UNEXPECTED_MUTATION'; END IF;

  INSERT INTO public.audit_logs(escola_id,portal,acao,tabela,registro_id,details,before,after,actor_role)
  SELECT x.escola_id,'sistema','AVALIACAO_CONTEXTO_RECONCILIADO','avaliacoes',x.id::text,jsonb_build_object('operation','academic-context-20261130','reason','empty assessment, exact historical period, no collision'),x.before_row,to_jsonb(a),'postgres'
    FROM pg_temp.academic_eval_plan x JOIN public.avaliacoes a ON a.id=x.id;
  INSERT INTO public.audit_logs(escola_id,portal,acao,tabela,registro_id,details,before,after,actor_role)
  SELECT x.escola_id,'sistema','CURRICULO_VINCULO_RECONCILIADO','turma_disciplinas',x.id::text,jsonb_build_object('operation','academic-context-20261130','reason','equivalent published matrix, same identity'),x.before_row,to_jsonb(td),'postgres'
    FROM pg_temp.academic_offer_plan x JOIN public.turma_disciplinas td ON td.id=x.id;
  IF v_dry_run THEN RAISE EXCEPTION 'DRY_RUN_OK: % assessments, % curriculum links; rollback',v_eval_count,v_offer_count; END IF;
END $repair$;
