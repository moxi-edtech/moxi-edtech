-- Candidate: correct a wrong class (or class and course) when the student
-- already has grades. The originals are archived, never carried to another
-- class. Additive, except two existing functions replaced after an exact check:
--   retificar_classe_matricula: accepts the private 'correction' context;
--   klasse_class_organization_history_v1: also lists these corrections.
BEGIN;
DO $preflight$ BEGIN
 IF md5(pg_get_functiondef('public.retificar_classe_matricula(uuid,uuid,text,boolean)'::regprocedure)) IS DISTINCT FROM '2f77952c6e02f379c7a6056b31e55b51'
 OR md5(pg_get_functiondef('public.klasse_class_organization_history_v1(uuid,uuid,uuid)'::regprocedure)) NOT IN ('42e68661e04d2b6f9531f4adf25cccc1','f3f70aff3d8f511e4cdd5ace7c39a0e5')
 OR md5(pg_get_functiondef('public.concluir_pauta_trimestral(uuid,uuid,uuid)'::regprocedure)) IS DISTINCT FROM '9ae2412498ef970c0fb9b2896a5b4be4'
 OR to_regclass('internal.course_transfer_reviews_v1') IS NULL OR to_regclass('klasse_private.class_organization_nonce_v1') IS NULL
 THEN RAISE EXCEPTION 'CLASS_CORRECTION_BASELINE_CHANGED'; END IF;
END $preflight$;

-- Conditions that belong to THIS student and that a correction must not carry
-- away. Grades are handled separately (archived). excecoes_pauta is a deadline
-- exception of the whole class, not evidence about the student.
CREATE FUNCTION internal.class_correction_student_evidence_v1(p_school uuid,p_matricula uuid,p_turma uuid,p_aluno uuid,p_ano integer)
RETURNS boolean LANGUAGE sql STABLE SET search_path TO '' AS $$
 SELECT EXISTS(SELECT 1 FROM public.notas_avaliacoes WHERE matricula_id=p_matricula)
 OR EXISTS(SELECT 1 FROM public.lancamentos WHERE matricula_id=p_matricula AND escola_id=p_school)
 OR EXISTS(SELECT 1 FROM public.historico_snapshot_locks WHERE matricula_id=p_matricula AND escola_id=p_school)
 OR EXISTS(SELECT 1 FROM public.historico_anos h WHERE h.escola_id=p_school AND
    (h.matricula_id=p_matricula OR (h.matricula_id IS NULL AND h.aluno_id=p_aluno AND h.turma_id=p_turma AND h.ano_letivo=p_ano)))
 OR EXISTS(SELECT 1 FROM public.reapreciacao_pedidos WHERE matricula_id=p_matricula AND escola_id=p_school)
 OR EXISTS(SELECT 1 FROM public.raa_indisciplina_eventos WHERE matricula_id=p_matricula AND escola_id=p_school)
 OR EXISTS(SELECT 1 FROM public.melhoria_nota_pedidos WHERE matricula_id=p_matricula AND escola_id=p_school)
 OR EXISTS(SELECT 1 FROM public.dependencias_academicas_transicao d WHERE d.escola_id=p_school AND (d.matricula_origem_id=p_matricula OR d.matricula_destino_id=p_matricula))
 OR EXISTS(SELECT 1 FROM public.promocoes_com_pendencias d WHERE d.escola_id=p_school AND (d.matricula_origem_id=p_matricula OR d.matricula_destino_id=p_matricula))
 OR EXISTS(SELECT 1 FROM internal.matricula_curricular_opcoes WHERE escola_id=p_school AND matricula_id=p_matricula)
$$;
REVOKE ALL ON FUNCTION internal.class_correction_student_evidence_v1(uuid,uuid,uuid,uuid,integer) FROM PUBLIC,anon,authenticated,service_role;

-- Read-only plan. The writer calls it again under locks and compares revision.
CREATE FUNCTION internal.class_correction_plan_v1(p_school uuid,p_enrollment uuid,p_target uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SET search_path TO '' AS $$
DECLARE m public.matriculas%ROWTYPE; s public.turmas%ROWTYPE; d public.turmas%ROWTYPE;
 b text[]:='{}'; v_notes jsonb; v_conclusions jsonb; v_fees jsonb; v_occupied int; v_open int; v_paid int; v_review int;
 v_old numeric; v_new numeric; v_prices int;
BEGIN
 SELECT * INTO m FROM public.matriculas WHERE escola_id=p_school AND id=p_enrollment AND ativo AND status='ativo';
 IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='P0002',MESSAGE='Matrícula activa não encontrada.'; END IF;
 SELECT * INTO s FROM public.turmas WHERE escola_id=p_school AND id=m.turma_id;
 SELECT * INTO d FROM public.turmas WHERE escola_id=p_school AND id=p_target;
 IF s.id IS NULL OR d.id IS NULL OR s.id=d.id OR s.classe_id IS NULL OR d.classe_id IS NULL OR s.classe_id=d.classe_id
  OR s.curso_id IS NULL OR d.curso_id IS NULL
  OR s.session_id IS DISTINCT FROM m.session_id OR d.session_id IS DISTINCT FROM m.session_id
  OR s.ano_letivo_id IS DISTINCT FROM m.session_id OR d.ano_letivo_id IS DISTINCT FROM m.session_id
  OR s.ano_letivo IS DISTINCT FROM m.ano_letivo OR d.ano_letivo IS DISTINCT FROM m.ano_letivo
 THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='Destino incompatível.'; END IF;

 IF s.status_validacao IS DISTINCT FROM 'ativo' OR s.status_fecho IS DISTINCT FROM 'ABERTO' THEN b:=array_append(b,'turma_origem_fechada'); END IF;
 IF d.status_validacao IS DISTINCT FROM 'ativo' OR d.status_fecho IS DISTINCT FROM 'ABERTO' THEN b:=array_append(b,'turma_destino_fechada'); END IF;
 SELECT count(*) INTO v_occupied FROM public.matriculas e WHERE e.escola_id=p_school AND e.turma_id=d.id
   AND public.canonicalize_matricula_status_text(e.status)='ativo';
 IF coalesce(d.capacidade_maxima,0)<=0 THEN b:=array_append(b,'destino_sem_capacidade');
 ELSIF v_occupied>=d.capacidade_maxima THEN b:=array_append(b,'destino_sem_vagas'); END IF;
 IF NOT EXISTS(SELECT 1 FROM public.turma_disciplinas td
   JOIN public.curso_matriz cm ON cm.id=td.curso_matriz_id AND cm.escola_id=p_school AND cm.curso_id=d.curso_id AND cm.classe_id=d.classe_id AND cm.ativo
   JOIN public.curso_curriculos cc ON cc.id=cm.curso_curriculo_id AND cc.escola_id=p_school AND cc.ano_letivo_id=m.session_id AND cc.status='published'
   WHERE td.escola_id=p_school AND td.turma_id=d.id) THEN b:=array_append(b,'destino_sem_disciplinas'); END IF;

 IF internal.class_organization_document_blocked_v1(p_school,ARRAY[s.id,d.id]) THEN b:=array_append(b,'pauta_oficial'); END IF;
 IF EXISTS(SELECT 1 FROM public.documentos_emitidos e WHERE e.escola_id=p_school AND e.aluno_id=m.aluno_id AND e.revoked_at IS NULL
   AND e.tipo::text IN('boletim_trimestral','declaracao_notas','certificado','declaracao_frequencia')
   AND (e.dados_snapshot->>'matricula_id'=m.id::text OR e.dados_snapshot->>'turma_id'=s.id::text))
 THEN b:=array_append(b,'documento_emitido'); END IF;
 IF EXISTS(SELECT 1 FROM public.exame_resultados WHERE escola_id=p_school AND matricula_id=m.id) THEN b:=array_append(b,'exames'); END IF;
 IF EXISTS(SELECT 1 FROM public.frequencias WHERE escola_id=p_school AND matricula_id=m.id)
  OR EXISTS(SELECT 1 FROM public.frequencia_status_periodo WHERE escola_id=p_school AND matricula_id=m.id)
  OR EXISTS(SELECT 1 FROM public.presencas WHERE escola_id=p_school AND aluno_id=m.aluno_id AND turma_id=s.id)
  OR EXISTS(SELECT 1 FROM public.presencas_deprecated WHERE escola_id=p_school AND aluno_id=m.aluno_id AND turma_id=s.id)
  OR EXISTS(SELECT 1 FROM public.aluno_falta_justificacoes WHERE escola_id=p_school AND matricula_id=m.id)
 THEN b:=array_append(b,'frequencia'); END IF;
 IF internal.class_correction_student_evidence_v1(p_school,m.id,s.id,m.aluno_id,m.ano_letivo) THEN b:=array_append(b,'processo_academico'); END IF;
 IF EXISTS(SELECT 1 FROM public.fechamento_academico_jobs j WHERE j.escola_id=p_school AND j.ano_letivo_id=m.session_id
   AND j.estado NOT IN('DONE','FAILED') AND (m.id=ANY(j.matricula_ids) OR s.id=ANY(j.turma_ids) OR d.id=ANY(j.turma_ids)
     OR (coalesce(cardinality(j.matricula_ids),0)=0 AND coalesce(cardinality(j.turma_ids),0)=0)))
 THEN b:=array_append(b,'fecho_em_curso'); END IF;

 -- Originals with their labels, exactly as they will be archived.
 SELECT coalesce(jsonb_agg(jsonb_build_object('note',to_jsonb(n),'assessment',to_jsonb(a),'mapping',jsonb_build_object(
   'note_id',n.id,'source_assessment',n.avaliacao_id,'discipline_name',dc.nome,'component',a.tipo,'period_id',a.periodo_letivo_id,
   'disposition','history_only')) ORDER BY n.id),'[]'::jsonb) INTO v_notes
 FROM public.notas n LEFT JOIN public.avaliacoes a ON a.id=n.avaliacao_id AND a.escola_id=p_school
 LEFT JOIN public.turma_disciplinas td ON td.id=a.turma_disciplina_id AND td.escola_id=p_school
 LEFT JOIN public.curso_matriz cm ON cm.id=td.curso_matriz_id AND cm.escola_id=p_school
 LEFT JOIN public.disciplinas_catalogo dc ON dc.id=cm.disciplina_id AND dc.escola_id=p_school
 WHERE n.escola_id=p_school AND n.matricula_id=m.id;
 SELECT coalesce(jsonb_agg(to_jsonb(pc)||jsonb_build_object('turma_id',td.turma_id) ORDER BY pc.id),'[]'::jsonb) INTO v_conclusions
 FROM public.pauta_conclusoes pc JOIN public.turma_disciplinas td ON td.id=pc.turma_disciplina_id AND td.escola_id=p_school
 JOIN public.periodos_letivos pl ON pl.id=pc.periodo_letivo_id AND pl.escola_id=p_school
 WHERE pc.escola_id=p_school AND td.turma_id IN(s.id,d.id) AND pl.ano_letivo_id=m.session_id;
 IF EXISTS(SELECT 1 FROM (SELECT x->'mapping'->>'period_id' pid FROM jsonb_array_elements(v_notes) x
     UNION SELECT x->>'periodo_letivo_id' FROM jsonb_array_elements(v_conclusions) x) q
   LEFT JOIN public.periodos_letivos p ON p.id=q.pid::uuid AND p.escola_id=p_school
   WHERE p.id IS NULL OR public.academic_grade_window_state(p.data_inicio,p.data_fim,p.trava_notas_em,now()) IS DISTINCT FROM 'current')
 THEN b:=array_append(b,'periodo_fechado'); END IF;

 -- The enrollment trigger is the only financial writer; this only tells the
 -- operator beforehand what that trigger is going to find.
 SELECT coalesce(jsonb_agg(to_jsonb(mn) ORDER BY mn.id),'[]'::jsonb),
   count(*) FILTER(WHERE mn.status IN('pendente','atrasado','parcial','pago_parcial')),
   count(*) FILTER(WHERE mn.status='pago'),
   count(*) FILTER(WHERE mn.status IN('parcial','pago_parcial') OR (mn.status IN('pendente','atrasado') AND (mn.valor_pago_total IS DISTINCT FROM 0
     OR mn.fiscal_documento_id IS NOT NULL OR EXISTS(SELECT 1 FROM internal.mensalidade_transfer_holds h WHERE h.mensalidade_id=mn.id))))
 INTO v_fees,v_open,v_paid,v_review
 FROM public.mensalidades mn WHERE mn.escola_id=p_school AND mn.matricula_id=m.id;
 SELECT f.valor_mensalidade INTO v_old FROM public.financeiro_resolver_preco_v1(p_school,m.ano_letivo,s.curso_id,s.classe_id) f LIMIT 1;
 SELECT count(*),min(f.valor_mensalidade) INTO v_prices,v_new FROM public.financeiro_resolver_preco_v1(p_school,m.ano_letivo,d.curso_id,d.classe_id) f WHERE f.valor_mensalidade>=0;
 IF v_open>0 AND v_prices<>1 THEN b:=array_append(b,'preco_destino_em_falta'); END IF;
 IF EXISTS(SELECT 1 FROM public.mensalidades mn WHERE mn.escola_id=p_school AND mn.matricula_id=m.id
   AND (EXISTS(SELECT 1 FROM public.pagamentos p WHERE p.escola_id=p_school AND p.mensalidade_id=mn.id AND p.status::text='pending')
    OR EXISTS(SELECT 1 FROM public.payment_references r WHERE r.school_id=p_school AND r.obligation_id=mn.id AND r.status::text IN('pending','active'))
    OR EXISTS(SELECT 1 FROM public.finance_payment_intents pi WHERE pi.escola_id=p_school AND pi.mensalidade_id=mn.id AND pi.status::text='pending')
    OR EXISTS(SELECT 1 FROM public.pagamento_intents pi WHERE pi.escola_id=p_school AND pi.aluno_id=m.aluno_id AND pi.meta->>'mensalidade_id'=mn.id::text
      AND coalesce(pi.status,'') NOT IN('settled','canceled','cancelado','cancelled','failed','expired'))))
 THEN b:=array_append(b,'pagamento_em_curso'); END IF;

 RETURN jsonb_build_object('matricula_id',m.id,'turma_origem_id',s.id,'turma_destino_id',d.id,'session_id',m.session_id,
  'blockers',to_jsonb(b),'notes',v_notes,'conclusions',v_conclusions,
  'summary',jsonb_build_object('notes_count',jsonb_array_length(v_notes),
    'disciplines',(SELECT coalesce(jsonb_agg(q.nome ORDER BY q.nome),'[]'::jsonb) FROM (SELECT DISTINCT coalesce(x->'mapping'->>'discipline_name','Disciplina') nome FROM jsonb_array_elements(v_notes) x) q),
    'reports_source',(SELECT count(*) FROM jsonb_array_elements(v_conclusions) x WHERE x->>'turma_id'=s.id::text),
    'reports_target',(SELECT count(*) FROM jsonb_array_elements(v_conclusions) x WHERE x->>'turma_id'=d.id::text),
    'fees_paid',v_paid,'fees_open',v_open-v_review,'fees_review',v_review,'fee_old',v_old,'fee_new',CASE WHEN v_prices=1 THEN v_new END),
  'vagas_restantes',greatest(0,coalesce(d.capacidade_maxima,0)-v_occupied),'mudanca_turno',s.turno IS DISTINCT FROM d.turno,
  'revision',md5(jsonb_build_object('enrollment',to_jsonb(m),'source',to_jsonb(s),'target',to_jsonb(d),'notes',v_notes,'conclusions',v_conclusions,
    'fees',v_fees,'occupied',v_occupied,'price',v_new,'blockers',to_jsonb(b))::text));
END $$;
REVOKE ALL ON FUNCTION internal.class_correction_plan_v1(uuid,uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;

-- Without target: every class of the year this person may use, each with the
-- operation it needs. With target: what is going to change, or what prevents it.
CREATE FUNCTION public.klasse_class_correction_preview_v1(p_school uuid,p_year uuid,p_student uuid,p_target uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO '' AS $$
DECLARE v_year uuid:=p_year; n int; m public.matriculas%ROWTYPE; s public.turmas%ROWTYPE; v_items jsonb; v_notes boolean; v_course boolean; plan jsonb;
BEGIN
 IF NOT klasse_private.class_organization_allowed(p_school) OR p_student IS NULL OR NOT coalesce(cc_security.allowed_aluno(p_school,p_student),false)
 THEN RAISE EXCEPTION USING ERRCODE='42501',MESSAGE='Operação académica indisponível.'; END IF;
 IF v_year IS NULL THEN
  SELECT count(*),min(id::text)::uuid INTO n,v_year FROM public.anos_letivos WHERE escola_id=p_school AND ativo AND arquivado_em IS NULL;
  IF n<>1 THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='Confirme o ano lectivo activo.'; END IF;
 END IF;
 SELECT count(*) INTO n FROM public.matriculas WHERE escola_id=p_school AND aluno_id=p_student AND session_id=v_year AND ativo AND status='ativo';
 IF n<>1 THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='O aluno não tem uma única matrícula activa neste ano lectivo.'; END IF;
 SELECT * INTO m FROM public.matriculas WHERE escola_id=p_school AND aluno_id=p_student AND session_id=v_year AND ativo AND status='ativo';
 PERFORM klasse_private.class_organization_assert_scope(p_school,m.turma_id,p_target,v_year,p_student);
 SELECT * INTO s FROM public.turmas WHERE id=m.turma_id AND escola_id=p_school;
 IF p_target IS NOT NULL THEN
  plan:=internal.class_correction_plan_v1(p_school,m.id,p_target);
  -- The pedagogical profile does not read the student's finances.
  IF public.klasse_institutional_membership_authority(p_school)->>'membership_role'='diretor_pedagogico' THEN
   plan:=jsonb_set(plan,'{summary}',(plan->'summary')-ARRAY['fees_paid','fees_open','fees_review','fee_old','fee_new']);
  END IF;
  RETURN (plan-ARRAY['notes','conclusions'])||jsonb_build_object('ok',true,'allow',plan->'blockers'='[]'::jsonb,
   'turma_atual_id',s.id,'ano_letivo_id',v_year,'ano_letivo',m.ano_letivo);
 END IF;
 v_notes:=EXISTS(SELECT 1 FROM public.notas WHERE escola_id=p_school AND matricula_id=m.id);
 v_course:=coalesce(internal.course_transfer_actor_v1(p_school),false);
 SELECT coalesce(jsonb_agg(jsonb_build_object('id',t.id,'nome',t.nome,'turma_codigo',t.turma_codigo,'turno',t.turno,'ano_letivo',t.ano_letivo,
   'curso_id',t.curso_id,'curso_nome',c.nome,'classe_id',t.classe_id,'classe_num',t.classe_num,'classe_nome',k.nome,
   'vagas',greatest(0,coalesce(t.capacidade_maxima,0)-(SELECT count(*) FROM public.matriculas e WHERE e.escola_id=p_school AND e.turma_id=t.id AND e.ativo AND e.status='ativo')),
   'kind',CASE WHEN t.id=s.id THEN 'current' WHEN t.classe_id=s.classe_id AND t.curso_id=s.curso_id THEN 'individual'
     WHEN v_notes AND t.curso_id<>s.curso_id AND t.classe_num=s.classe_num THEN CASE WHEN v_course THEN 'course' ELSE 'course_denied' END
     ELSE 'correction' END)
   ORDER BY t.classe_num NULLS LAST,c.nome,t.nome,t.id),'[]'::jsonb) INTO v_items
 FROM public.turmas t LEFT JOIN public.cursos c ON c.id=t.curso_id AND c.escola_id=p_school
 LEFT JOIN public.classes k ON k.id=t.classe_id AND k.escola_id=p_school
 WHERE t.escola_id=p_school AND t.session_id=v_year AND t.ano_letivo_id=v_year AND t.curso_id IS NOT NULL AND t.classe_id IS NOT NULL
  AND (t.id=s.id OR (t.status_validacao='ativo' AND t.status_fecho='ABERTO')) AND cc_security.allowed_turma(p_school,t.id,t.ano_letivo);
 RETURN jsonb_build_object('ok',true,'items',v_items,'matricula_id',m.id,'turma_atual_id',s.id,'ano_letivo_id',v_year,'ano_letivo',m.ano_letivo);
END $$;
REVOKE ALL ON FUNCTION public.klasse_class_correction_preview_v1(uuid,uuid,uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.klasse_class_correction_preview_v1(uuid,uuid,uuid,uuid) TO authenticated;

-- Archive, clear, move and re-check reports in one transaction.
CREATE FUNCTION public.klasse_class_correction_apply_v1(p_school uuid,p_year uuid,p_student uuid,p_source uuid,p_target uuid,p_revision text,p_reason text,p_confirm boolean)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' SET statement_timeout TO '25s' SET lock_timeout TO '3s' AS $$
DECLARE v_actor uuid:=auth.uid(); reason text:=btrim(coalesce(p_reason,'')); m public.matriculas%ROWTYPE; prev internal.course_transfer_reviews_v1%ROWTYPE;
 plan jsonb; entry jsonb; rec record; n int; archive_id uuid; settled_before jsonb; settled_after jsonb; fin jsonb; res jsonb;
 v_pauta jsonb; v_msg text; v_reopened int:=0; v_checked int:=0;
BEGIN
 IF p_confirm IS DISTINCT FROM true OR p_target IS NULL OR p_source IS NULL OR p_target=p_source
  OR p_revision IS NULL OR p_revision !~ '^[0-9a-f]{32}$' OR length(reason) NOT BETWEEN 10 AND 300
 THEN RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='Confirme a operação e indique o motivo.'; END IF;
 IF p_student IS NULL THEN RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='Aluno inválido.'; END IF;
 PERFORM klasse_private.class_organization_assert_scope(p_school,p_source,p_target,p_year,p_student);
 -- Same order as every other enrollment writer: classes, then enrollment.
 PERFORM 1 FROM public.turmas WHERE escola_id=p_school AND id IN(p_source,p_target) ORDER BY id FOR UPDATE;
 GET DIAGNOSTICS n=ROW_COUNT;
 IF n<>2 THEN RAISE EXCEPTION USING ERRCODE='42501',MESSAGE='Turmas indisponíveis.'; END IF;
 SELECT count(*) INTO n FROM public.matriculas WHERE escola_id=p_school AND aluno_id=p_student AND session_id=p_year AND ativo AND status='ativo';
 IF n<>1 THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='O aluno não tem uma única matrícula activa neste ano lectivo.'; END IF;
 SELECT * INTO m FROM public.matriculas WHERE escola_id=p_school AND aluno_id=p_student AND session_id=p_year AND ativo AND status='ativo' FOR UPDATE;
 -- A repeated click or a retry after a lost answer returns the first result.
 SELECT * INTO prev FROM internal.course_transfer_reviews_v1 WHERE escola_id=p_school AND matricula_id=m.id AND revision=p_revision;
 IF FOUND THEN
  IF prev.result IS NULL OR prev.source_turma_id<>p_source OR prev.target_turma_id<>p_target OR m.turma_id<>p_target
  THEN RAISE EXCEPTION USING ERRCODE='PT409',MESSAGE='A matrícula mudou. Reveja a correcção.'; END IF;
  RETURN prev.result||jsonb_build_object('replayed',true);
 END IF;
 IF m.turma_id IS DISTINCT FROM p_source THEN RAISE EXCEPTION USING ERRCODE='PT409',MESSAGE='A matrícula mudou. Reveja a correcção.'; END IF;
 PERFORM 1 FROM public.notas WHERE escola_id=p_school AND matricula_id=m.id ORDER BY id FOR UPDATE NOWAIT;
 IF NOT pg_try_advisory_xact_lock(hashtextextended('financeiro:student:'||p_school::text||':'||m.aluno_id::text,0))
 THEN RAISE EXCEPTION USING ERRCODE='PT409',MESSAGE='Pagamento em processamento.'; END IF;
 PERFORM 1 FROM public.mensalidades WHERE escola_id=p_school AND matricula_id=m.id ORDER BY id FOR UPDATE NOWAIT;
 FOR rec IN SELECT td.id td_id,pl.id pl_id FROM public.turma_disciplinas td JOIN public.periodos_letivos pl ON pl.escola_id=p_school
   AND pl.ano_letivo_id=p_year AND pl.tipo::text='TRIMESTRE' AND pl.offering_id IS NULL
   WHERE td.escola_id=p_school AND td.turma_id IN(p_source,p_target) ORDER BY td.id,pl.id LOOP
  IF NOT pg_try_advisory_xact_lock(hashtextextended(p_school::text||':'||rec.td_id::text||':'||rec.pl_id::text,0))
  THEN RAISE EXCEPTION USING ERRCODE='PT409',MESSAGE='Pauta em conclusão.'; END IF;
 END LOOP;

 plan:=internal.class_correction_plan_v1(p_school,m.id,p_target);
 IF plan->>'revision' IS DISTINCT FROM p_revision THEN RAISE EXCEPTION USING ERRCODE='PT409',MESSAGE='Os dados mudaram. Reveja a correcção.'; END IF;
 IF plan->'blockers' IS DISTINCT FROM '[]'::jsonb THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='A correcção não pode ser feita no estado actual.'; END IF;
 SELECT coalesce(jsonb_agg(to_jsonb(mn) ORDER BY mn.id),'[]'::jsonb) INTO settled_before FROM public.mensalidades mn
  WHERE mn.escola_id=p_school AND mn.matricula_id=m.id AND mn.status NOT IN('pendente','atrasado');

 INSERT INTO internal.course_transfer_reviews_v1(escola_id,matricula_id,source_turma_id,target_turma_id,actor_id,motivo,revision,source_enrollment,source_notes,source_conclusions)
 VALUES(p_school,m.id,p_source,p_target,v_actor,reason,p_revision,to_jsonb(m),plan->'notes',plan->'conclusions') RETURNING id INTO archive_id;
 DELETE FROM public.notas WHERE escola_id=p_school AND matricula_id=m.id
  AND id IN(SELECT (x->'note'->>'id')::uuid FROM jsonb_array_elements(plan->'notes') x);
 GET DIAGNOSTICS n=ROW_COUNT;
 IF n<>jsonb_array_length(plan->'notes') OR EXISTS(SELECT 1 FROM public.notas WHERE escola_id=p_school AND matricula_id=m.id)
 THEN RAISE EXCEPTION USING ERRCODE='PT409',MESSAGE='As notas mudaram. Reveja a correcção.'; END IF;

 INSERT INTO klasse_private.class_organization_nonce_v1(tx,actor,school,source,target,kind) VALUES(txid_current(),v_actor,p_school,p_source,p_target,'correction');
 IF public.retificar_classe_matricula(m.id,p_target,reason,true) IS DISTINCT FROM m.id THEN RAISE EXCEPTION 'CLASS_CORRECTION_INVALID_WRITE_RESULT'; END IF;
 DELETE FROM klasse_private.class_organization_nonce_v1 WHERE tx=txid_current() AND actor=auth.uid();

 -- Reports are recomputed from who is now in each class; one that became
 -- incomplete goes back to open instead of staying falsely concluded.
 FOR entry IN SELECT value FROM jsonb_array_elements(plan->'conclusions') ORDER BY value->>'id' LOOP
  DELETE FROM public.pauta_conclusoes WHERE escola_id=p_school AND id=(entry->>'id')::uuid;
  GET DIAGNOSTICS n=ROW_COUNT;
  IF n<>1 THEN RAISE EXCEPTION USING ERRCODE='PT409',MESSAGE='A mini-pauta mudou. Reveja a correcção.'; END IF;
  BEGIN
   v_pauta:=public.concluir_pauta_trimestral(p_school,(entry->>'turma_disciplina_id')::uuid,(entry->>'periodo_letivo_id')::uuid);
   IF v_pauta->>'ok' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'CLASS_CORRECTION_REPORT_FAILED'; END IF;
   v_checked:=v_checked+1;
  EXCEPTION WHEN SQLSTATE 'P0001' THEN
   GET STACKED DIAGNOSTICS v_msg=MESSAGE_TEXT;
   IF v_msg NOT LIKE 'Ainda faltam % notas/componentes nesta pauta.%' AND v_msg<>'A turma não possui matrículas ativas.' THEN RAISE; END IF;
   v_reopened:=v_reopened+1;
  END;
 END LOOP;

 SELECT coalesce(jsonb_agg(to_jsonb(mn) ORDER BY mn.id),'[]'::jsonb) INTO settled_after FROM public.mensalidades mn
  WHERE mn.escola_id=p_school AND mn.matricula_id=m.id AND mn.id IN(SELECT (x->>'id')::uuid FROM jsonb_array_elements(settled_before) x);
 IF settled_after IS DISTINCT FROM settled_before THEN RAISE EXCEPTION 'CLASS_CORRECTION_SETTLED_FEES_CHANGED' USING ERRCODE='23514'; END IF;
 SELECT details INTO fin FROM public.audit_logs WHERE escola_id=p_school AND entity_id=m.id::text AND action='MATRICULA_FINANCEIRO_SINCRONIZADO'
  AND details->>'txid'=txid_current()::text AND details->>'turma_destino_id'=p_target::text ORDER BY id DESC LIMIT 1;
 IF fin IS NULL THEN RAISE EXCEPTION 'CLASS_CORRECTION_FINANCE_NOT_SYNCHRONIZED' USING ERRCODE='23514'; END IF;
 res:=jsonb_build_object('ok',true,'kind','correction','id',archive_id,'matricula_id',m.id,'target_turma_id',p_target,'transferred',1,
  'notes_archived',jsonb_array_length(plan->'notes'),'reports_checked',v_checked,'reports_reopened',v_reopened,
  'fees_updated',coalesce((fin->>'sincronizadas')::int,0),'fees_review',coalesce((fin->>'pendentes_protegidas')::int,0),'replayed',false);
 UPDATE internal.course_transfer_reviews_v1 SET result=res WHERE id=archive_id;
 INSERT INTO public.audit_logs(escola_id,actor_id,action,entity,entity_id,portal,details,before,after)
 VALUES(p_school,v_actor,'MATRICULA_CORRIGIDA','matriculas',m.id::text,'secretaria',(res-'ok')||jsonb_build_object('review_id',archive_id,'motivo',reason,'revision',p_revision),
  jsonb_build_object('turma_id',p_source),jsonb_build_object('turma_id',p_target));
 RETURN res;
EXCEPTION WHEN lock_not_available OR serialization_failure THEN
 RAISE EXCEPTION USING ERRCODE='PT409',MESSAGE='Há outra operação em curso nesta turma. Tente novamente.';
END $$;
REVOKE ALL ON FUNCTION public.klasse_class_correction_apply_v1(uuid,uuid,uuid,uuid,uuid,text,text,boolean) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.klasse_class_correction_apply_v1(uuid,uuid,uuid,uuid,uuid,text,text,boolean) TO authenticated;

-- Existing canonical writer, plus the private correction context.
CREATE OR REPLACE FUNCTION public.retificar_classe_matricula(p_matricula_id uuid, p_turma_destino_id uuid, p_motivo text, p_confirmar_historico boolean DEFAULT false)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
 v_escola uuid := public.current_tenant_escola_id();
 v_m public.matriculas%ROWTYPE;
 v_origem public.turmas%ROWTYPE;
 v_destino public.turmas%ROWTYPE;
 v_motivo text := nullif(btrim(p_motivo),'');
 v_historico jsonb;
 v_historico_apos jsonb;
 v_m_apos public.matriculas%ROWTYPE;
 v_observed public.matriculas%ROWTYPE;
 v_locked_turmas integer;
 v_tabela_destino uuid;
 v_valor_destino numeric;
 v_abertas integer := 0;
 v_reprecificadas integer := 0;
 v_revisao_manual integer := 0;
 v_scoped boolean := false;
 v_correction boolean := false;
BEGIN
 v_scoped := NOT coalesce(public.user_has_role_in_school(v_escola,ARRAY['secretaria','admin_secretaria','admin_secretario','admin_financeiro','admin','admin_escola','staff_admin','diretor']),false);
 IF auth.uid() IS NULL OR v_escola IS NULL OR (v_scoped AND NOT klasse_private.class_organization_allowed(v_escola))
 THEN RAISE EXCEPTION 'AUTH: Sem permissão para corrigir esta matrícula.'; END IF;
 IF v_motivo IS NULL OR length(v_motivo) NOT BETWEEN 10 AND 300 THEN RAISE EXCEPTION 'DATA: Motivo deve ter entre 10 e 300 caracteres.'; END IF;
 -- Follow the existing transfer writer's lock order: both turmas first,
 -- then the enrollment. This serialises publication of turma-only pautas
 -- and avoids a deadlock with concurrent transfers and academic evidence.
 SELECT * INTO v_observed FROM public.matriculas
 WHERE id=p_matricula_id AND escola_id=v_escola;
 IF NOT FOUND OR v_observed.turma_id IS NULL OR v_observed.turma_id=p_turma_destino_id
 THEN RAISE EXCEPTION 'DATA: Escolha uma turma de destino diferente.'; END IF;
 -- Issued only by klasse_class_correction_apply_v1, after the confirmed preview
 -- has archived this student's grades. Nothing else can create the context.
 v_correction := EXISTS(SELECT 1 FROM klasse_private.class_organization_nonce_v1 n
   WHERE n.tx=txid_current() AND n.actor=auth.uid() AND n.school=v_escola
     AND n.source=v_observed.turma_id AND n.target=p_turma_destino_id AND n.kind='correction');
 IF v_scoped THEN
   PERFORM klasse_private.class_organization_assert_scope(v_escola,v_observed.turma_id,p_turma_destino_id,v_observed.session_id,v_observed.aluno_id);
   PERFORM klasse_private.class_organization_assert_execution(v_escola,v_observed.turma_id,p_turma_destino_id,CASE WHEN v_correction THEN 'correction' ELSE 'class' END);
 END IF;
 PERFORM 1 FROM public.turmas t
 WHERE t.escola_id=v_escola AND t.id IN (v_observed.turma_id,p_turma_destino_id)
 ORDER BY t.id FOR UPDATE;
 GET DIAGNOSTICS v_locked_turmas = ROW_COUNT;
 IF v_locked_turmas <> 2
 THEN RAISE EXCEPTION 'DATA: Turma atual ou destino inválida.'; END IF;
 SELECT * INTO v_m FROM public.matriculas
 WHERE id=p_matricula_id AND escola_id=v_escola FOR UPDATE;
 IF NOT FOUND OR v_m.turma_id IS DISTINCT FROM v_observed.turma_id
    OR v_m.session_id IS DISTINCT FROM v_observed.session_id
    OR v_m.ano_letivo IS DISTINCT FROM v_observed.ano_letivo
 THEN RAISE EXCEPTION 'CONFLICT: Matrícula alterada; atualize antes de repetir.'
    USING ERRCODE='40001'; END IF;
 IF v_m.ativo IS DISTINCT FROM true
    OR public.canonicalize_matricula_status_text(v_m.status) <> 'ativo'
 THEN RAISE EXCEPTION 'DATA: Matrícula inativa ou inexistente.'; END IF;
 SELECT * INTO v_origem FROM public.turmas WHERE id=v_m.turma_id AND escola_id=v_escola;
 IF NOT FOUND THEN RAISE EXCEPTION 'DATA: Turma atual inválida.'; END IF;
 SELECT * INTO v_destino FROM public.turmas WHERE id=p_turma_destino_id AND escola_id=v_escola;
 IF NOT FOUND THEN RAISE EXCEPTION 'DATA: Turma destino inválida.'; END IF;
 IF v_scoped THEN
   PERFORM klasse_private.class_organization_assert_scope(v_escola,v_origem.id,v_destino.id,v_m.session_id,v_m.aluno_id);
   IF (NOT v_correction AND v_origem.curso_id IS DISTINCT FROM v_destino.curso_id) OR v_origem.status_fecho IS DISTINCT FROM 'ABERTO' OR v_destino.status_fecho IS DISTINCT FROM 'ABERTO'
   THEN RAISE EXCEPTION USING ERRCODE='P1052',MESSAGE='Corrija a classe dentro do mesmo curso e em turmas abertas.'; END IF;
 END IF;
 IF v_origem.classe_id IS NOT DISTINCT FROM v_destino.classe_id THEN RAISE EXCEPTION 'DATA: Use transferência de turma para a mesma classe.'; END IF;
 IF v_origem.ano_letivo IS DISTINCT FROM v_destino.ano_letivo OR v_origem.session_id IS DISTINCT FROM v_destino.session_id
 THEN RAISE EXCEPTION 'DATA: As turmas devem pertencer ao mesmo ano e sessão.'; END IF;
 IF v_destino.capacidade_maxima IS NULL OR v_destino.capacidade_maxima <= 0 THEN RAISE EXCEPTION 'DATA: Configure a capacidade da turma destino.'; END IF;
 IF (SELECT count(*) FROM public.matriculas m WHERE m.turma_id=v_destino.id AND m.escola_id=v_escola AND public.canonicalize_matricula_status_text(m.status)='ativo') >= v_destino.capacidade_maxima
 THEN RAISE EXCEPTION 'DATA: Turma sem vagas.'; END IF;
 -- Corrigir matrícula não é progressão: apenas o ano atualmente ativo,
 -- sem alterar ligações de turma para avaliações ou pautas já emitidas.
 IF v_m.session_id IS NULL OR v_m.session_id IS DISTINCT FROM v_origem.session_id
    OR v_m.ano_letivo IS DISTINCT FROM v_origem.ano_letivo
    OR v_destino.ano_letivo_id IS DISTINCT FROM v_destino.session_id
    OR v_origem.status_validacao IS DISTINCT FROM 'ativo'
    OR v_destino.status_validacao IS DISTINCT FROM 'ativo'
    OR NOT EXISTS (SELECT 1 FROM public.anos_letivos y
                   WHERE y.id=v_m.session_id AND y.escola_id=v_escola
                     AND y.ativo IS TRUE AND y.ano=v_m.ano_letivo)
 THEN RAISE EXCEPTION 'DATA: Matrícula ou turmas não pertencem ao ano ativo.'; END IF;
 IF NOT v_correction AND coalesce((public.turma_transfer_academic_evidence_v1(v_m.id)->>'has_evidence')::boolean,true)
 THEN RAISE EXCEPTION 'HISTORICO: Existem notas, pautas ou frequência. Regularize antes de corrigir a classe.'
   USING ERRCODE='P1050'; END IF;
 -- Existing records stay intact and retain their original references.
 SELECT jsonb_build_object(
  'notas',(SELECT count(*) FROM public.notas WHERE matricula_id=v_m.id),
  'avaliacoes',(SELECT count(*) FROM public.notas_avaliacoes WHERE matricula_id=v_m.id),
  'pedidos_melhoria',(SELECT count(*) FROM public.melhoria_nota_pedidos WHERE matricula_id=v_m.id),
  'pautas_turma_origem',(SELECT count(*) FROM public.pautas_oficiais WHERE turma_id=v_origem.id),
  'pagamentos',(SELECT count(*) FROM public.pagamentos WHERE aluno_id=v_m.aluno_id AND escola_id=v_escola),
  'cobrancas',(SELECT count(*) FROM public.financeiro_cobrancas WHERE aluno_id=v_m.aluno_id AND escola_id=v_escola),
  'mensalidades',(SELECT count(*) FROM public.mensalidades WHERE matricula_id=v_m.id),
  'contratos',(SELECT count(*) FROM public.financeiro_contratos WHERE matricula_id=v_m.id),
  'lancamentos',(SELECT count(*) FROM public.financeiro_lancamentos WHERE matricula_id=v_m.id),
  'exames',(SELECT count(*) FROM public.exame_resultados WHERE matricula_id=v_m.id),
  'frequencia',(SELECT count(*) FROM public.frequencia_status_periodo WHERE matricula_id=v_m.id)
 ) INTO v_historico;
 IF EXISTS(SELECT 1 FROM jsonb_each_text(v_historico) AS h(k,v) WHERE v::integer>0) AND NOT coalesce(p_confirmar_historico,false)
 THEN RAISE EXCEPTION 'CONFIRMACAO: Revise o histórico e confirme a preservação dos registos anteriores.'; END IF;
 IF NOT pg_try_advisory_xact_lock(hashtextextended('financeiro:student:'||v_m.escola_id::text||':'||v_m.aluno_id::text,0))
 THEN RAISE EXCEPTION 'FINANCEIRO: pagamento em processamento; tente novamente.' USING ERRCODE='40001'; END IF;
 -- Lock all monthly records (including paid ones) before moving the enrollment.
 -- Settlements racing with this correction must finish first or see the new price.
 PERFORM 1 FROM public.mensalidades mn
 WHERE mn.matricula_id = v_m.id AND mn.escola_id = v_escola
 ORDER BY mn.id FOR UPDATE;

 SELECT count(*) INTO v_abertas FROM public.mensalidades mn
 WHERE mn.matricula_id = v_m.id AND mn.escola_id = v_escola
   AND mn.status IN ('pendente','atrasado','parcial','pago_parcial');

 -- Contexto temporário acessível só à função, eliminado na mesma transação.
 -- Os guards globais preservam as regras para qualquer outro UPDATE.
 INSERT INTO public.balcao_pauta_turma_correction_nonce(
   escola_id,matricula_id,actor_id,turma_origem_id,turma_destino_id
 ) VALUES(v_escola,v_m.id,auth.uid(),v_origem.id,v_destino.id);
 UPDATE public.matriculas SET turma_id=v_destino.id, updated_at=now(), updated_by=auth.uid() WHERE id=v_m.id AND escola_id=v_escola;
 DELETE FROM public.balcao_pauta_turma_correction_nonce
 WHERE escola_id=v_escola AND matricula_id=v_m.id AND actor_id=auth.uid();

 -- The synchronous enrollment trigger owns the financial write.
 SELECT (al.details->>'sincronizadas')::integer,
        (al.details->>'pendentes_protegidas')::integer,
        (al.details->>'tabela_destino_id')::uuid,
        (al.details->>'propina_destino')::numeric
 INTO v_reprecificadas,v_revisao_manual,v_tabela_destino,v_valor_destino
 FROM public.audit_logs al
 WHERE al.escola_id=v_escola AND al.entity_id=v_m.id::text
   AND al.action='MATRICULA_FINANCEIRO_SINCRONIZADO'
   AND al.details->>'txid'=txid_current()::text
   AND al.details->>'turma_origem_id'=v_origem.id::text AND al.details->>'turma_destino_id'=v_destino.id::text
 ORDER BY al.created_at DESC, al.id DESC LIMIT 1;
 IF NOT FOUND THEN RAISE EXCEPTION 'INTEGRIDADE: sincronização financeira não executada.'; END IF;

 -- Transactional postconditions: any broken link aborts the correction and rolls back.
 SELECT * INTO v_m_apos FROM public.matriculas WHERE id=v_m.id AND escola_id=v_escola;
 IF NOT FOUND OR v_m_apos.aluno_id IS DISTINCT FROM v_m.aluno_id
   OR v_m_apos.session_id IS DISTINCT FROM v_m.session_id
   OR v_m_apos.ano_letivo IS DISTINCT FROM v_m.ano_letivo
   OR v_m_apos.data_inicio_financeiro IS DISTINCT FROM v_m.data_inicio_financeiro
   OR v_m_apos.turma_id IS DISTINCT FROM v_destino.id
 THEN RAISE EXCEPTION 'INTEGRIDADE: matrícula, aluno ou contexto académico alterado indevidamente.'; END IF;
 SELECT jsonb_build_object(
  'notas',(SELECT count(*) FROM public.notas WHERE matricula_id=v_m.id),
  'avaliacoes',(SELECT count(*) FROM public.notas_avaliacoes WHERE matricula_id=v_m.id),
  'pedidos_melhoria',(SELECT count(*) FROM public.melhoria_nota_pedidos WHERE matricula_id=v_m.id),
  'pautas_turma_origem',(SELECT count(*) FROM public.pautas_oficiais WHERE turma_id=v_origem.id),
  'pagamentos',(SELECT count(*) FROM public.pagamentos WHERE aluno_id=v_m.aluno_id AND escola_id=v_escola),
  'cobrancas',(SELECT count(*) FROM public.financeiro_cobrancas WHERE aluno_id=v_m.aluno_id AND escola_id=v_escola),
  'mensalidades',(SELECT count(*) FROM public.mensalidades WHERE matricula_id=v_m.id),
  'contratos',(SELECT count(*) FROM public.financeiro_contratos WHERE matricula_id=v_m.id),
  'lancamentos',(SELECT count(*) FROM public.financeiro_lancamentos WHERE matricula_id=v_m.id),
  'exames',(SELECT count(*) FROM public.exame_resultados WHERE matricula_id=v_m.id),
  'frequencia',(SELECT count(*) FROM public.frequencia_status_periodo WHERE matricula_id=v_m.id)
 ) INTO v_historico_apos;
 IF v_historico_apos IS DISTINCT FROM v_historico THEN
  RAISE EXCEPTION 'INTEGRIDADE: alteração inesperada nos vínculos académicos ou financeiros.';
 END IF;
 INSERT INTO public.audit_logs(escola_id,actor_id,action,entity,entity_id,portal,details,before,after)
 VALUES(v_escola,auth.uid(),'MATRICULA_CLASSE_RETIFICADA','matriculas',v_m.id::text,'secretaria',jsonb_build_object('motivo',v_motivo,'tipo','retificacao_classe','historico_preservado',v_historico,'matricula_id_preservado',v_m.id,'aluno_id_preservado',v_m.aluno_id,'sessao_preservada',v_m.session_id,'confirmacao_historico',p_confirmar_historico,'mensalidades_abertas',v_abertas,'mensalidades_reprecificadas',v_reprecificadas,'mensalidades_para_revisao',v_revisao_manual,'tabela_destino_id',v_tabela_destino,'propina_destino',v_valor_destino),jsonb_build_object('turma_id',v_origem.id,'classe_id',v_origem.classe_id),jsonb_build_object('turma_id',v_destino.id,'classe_id',v_destino.classe_id));
 RETURN v_m.id;
END;
$function$;

-- Existing history reader, plus the corrections written above.
CREATE OR REPLACE FUNCTION public.klasse_class_organization_history_v1(p_school uuid, p_student uuid, p_year uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE v_year uuid:=p_year; found_years int; result jsonb;
BEGIN
 IF NOT klasse_private.class_organization_allowed(p_school) OR p_student IS NULL
 OR NOT coalesce(cc_security.allowed_aluno(p_school,p_student),false)
 THEN RAISE EXCEPTION USING ERRCODE='42501',MESSAGE='Histórico académico indisponível.'; END IF;
 IF v_year IS NULL THEN
   SELECT count(*),min(id::text)::uuid INTO found_years,v_year FROM public.anos_letivos WHERE escola_id=p_school AND ativo AND arquivado_em IS NULL;
   IF found_years<>1 THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='Seleccione o ano lectivo.'; END IF;
 END IF;
 IF NOT EXISTS(SELECT 1 FROM public.anos_letivos y WHERE y.id=v_year AND y.escola_id=p_school)
 THEN RAISE EXCEPTION USING ERRCODE='42501',MESSAGE='Ano lectivo indisponível.'; END IF;
 WITH allowed AS MATERIALIZED (
   SELECT r.id,r.created_at,r.source_turma_id,r.target_turma_id,r.source_notes,
     CASE WHEN s.curso_id<>d.curso_id THEN concat_ws(' · ',nullif(sc.nome,''),coalesce(nullif(s.nome,''),nullif(s.turma_codigo,''),'Turma de origem'))
          ELSE coalesce(nullif(s.nome,''),nullif(s.turma_codigo,''),'Turma de origem') END source_name,
     CASE WHEN s.curso_id<>d.curso_id THEN concat_ws(' · ',nullif(dc.nome,''),coalesce(nullif(d.nome,''),nullif(d.turma_codigo,''),'Turma de destino'))
          ELSE coalesce(nullif(d.nome,''),nullif(d.turma_codigo,''),'Turma de destino') END target_name
   FROM internal.course_transfer_reviews_v1 r
   JOIN public.matriculas m ON m.id=r.matricula_id AND m.escola_id=p_school AND m.aluno_id=p_student AND m.session_id=v_year
   JOIN public.turmas s ON s.id=r.source_turma_id AND s.escola_id=p_school AND s.session_id=v_year
   JOIN public.turmas d ON d.id=r.target_turma_id AND d.escola_id=p_school AND d.session_id=v_year
   LEFT JOIN public.cursos sc ON sc.id=s.curso_id AND sc.escola_id=p_school
   LEFT JOIN public.cursos dc ON dc.id=d.curso_id AND dc.escola_id=p_school
   WHERE r.escola_id=p_school AND r.result IS NOT NULL
     AND s.curso_id IS NOT NULL AND d.curso_id IS NOT NULL AND s.classe_id IS NOT NULL AND d.classe_id IS NOT NULL
     AND ((s.curso_id=d.curso_id AND s.classe_id=d.classe_id)
       OR (s.curso_id<>d.curso_id AND s.classe_num IS NOT NULL AND s.classe_num=d.classe_num
           AND internal.course_transfer_actor_v1(p_school))
       OR (r.result->>'kind'='correction' AND s.classe_id<>d.classe_id))
     AND cc_security.allowed_turma(p_school,s.id,m.ano_letivo) AND cc_security.allowed_turma(p_school,d.id,m.ano_letivo)
   ORDER BY r.created_at DESC,r.id DESC LIMIT 51
 ), items AS (
   SELECT a.id,a.created_at,a.source_name,a.target_name,
      jsonb_array_length(a.source_notes) note_count,
      (SELECT coalesce(jsonb_agg(jsonb_build_object(
        'discipline',n.value->'mapping'->>'discipline_name','component',n.value->'mapping'->>'component',
        'term',n.value->'assessment'->'trimestre','value',n.value->'note'->'valor',
        'exempt',coalesce(n.value->'note'->'is_isento'='true'::jsonb,false))
        ORDER BY n.value->'mapping'->>'discipline_name',n.value->'assessment'->>'trimestre',n.value->'mapping'->>'component',n.ordinality),'[]'::jsonb)
        FROM jsonb_array_elements(a.source_notes) WITH ORDINALITY n(value,ordinality)) notes
   FROM allowed a ORDER BY a.created_at DESC,a.id DESC LIMIT 50
 )
 SELECT jsonb_build_object('ok',true,'items',coalesce(jsonb_agg(to_jsonb(i) ORDER BY i.created_at DESC,i.id DESC),'[]'::jsonb),
    'has_more',(SELECT count(*) FROM allowed)>50) INTO result FROM items i;
 RETURN result;
END $function$;
COMMIT;
