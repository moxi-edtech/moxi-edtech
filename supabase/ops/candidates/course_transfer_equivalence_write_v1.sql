-- Candidate ONLY, depends on course_transfer_equivalence_plan_v1.sql.
-- New reviewed contract; no ordinary transfer or grade guard is weakened.
-- Archive keeps original assessment evidence (including the notes which carry
-- forward); the live grade store contains only destination-valid references.
CREATE TABLE IF NOT EXISTS internal.course_transfer_reviews_v1(
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  escola_id uuid NOT NULL, matricula_id uuid NOT NULL,
  source_turma_id uuid NOT NULL, target_turma_id uuid NOT NULL,
  actor_id uuid NOT NULL, motivo text NOT NULL, revision text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  source_enrollment jsonb NOT NULL, source_notes jsonb NOT NULL,
  source_conclusions jsonb NOT NULL, result jsonb,
  UNIQUE(escola_id,matricula_id,revision)
);
ALTER TABLE internal.course_transfer_reviews_v1 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON internal.course_transfer_reviews_v1 FROM PUBLIC,anon,authenticated,service_role;

-- School management must knowingly review the exact revision. A nonce is
-- scoped to this one reviewed correction, issued only after all evidence
-- and invariants have passed, and removed before the transaction returns.
CREATE OR REPLACE FUNCTION public.reconcile_course_transfer_v1(
  p_escola_id uuid,p_matricula_id uuid,p_turma_destino_id uuid,p_revision text,p_motivo text
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $$
DECLARE
  actor uuid:=auth.uid(); m public.matriculas%ROWTYPE; after_m public.matriculas%ROWTYPE;
  s_id uuid; plan jsonb; entry jsonb; rec record; prev internal.course_transfer_reviews_v1%ROWTYPE;
  archive_id uuid; old_notes jsonb; old_fees jsonb; new_fees jsonb;
  finance_evidence jsonb; v_result jsonb; receipts jsonb:='[]'; note_count int;
  n_equiv int:=0; n_hist int:=0; n_rows int; result_pauta jsonb; errmsg text;
  reason text:=nullif(btrim(p_motivo),''); course_before uuid; class_before uuid;
BEGIN
  IF NOT coalesce(internal.course_transfer_actor_v1(p_escola_id),false)
  THEN RAISE EXCEPTION 'Sem autorização para conciliar mudança de curso' USING ERRCODE='42501'; END IF;
  IF reason IS NULL OR length(reason) NOT BETWEEN 10 AND 300 OR p_revision IS NULL OR p_revision !~ '^[a-f0-9]{32}$'
  THEN RAISE EXCEPTION 'Confirme a prévia e indique um motivo' USING ERRCODE='23514'; END IF;
  SELECT * INTO m FROM public.matriculas WHERE escola_id=p_escola_id AND id=p_matricula_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Matrícula não encontrada' USING ERRCODE='P0002'; END IF;
  s_id:=m.turma_id;
  SELECT * INTO prev FROM internal.course_transfer_reviews_v1
    WHERE escola_id=p_escola_id AND matricula_id=p_matricula_id AND revision=p_revision;
  IF FOUND THEN
    IF prev.target_turma_id IS DISTINCT FROM p_turma_destino_id OR m.turma_id IS DISTINCT FROM p_turma_destino_id
       OR prev.result IS NULL OR NOT coalesce(cc_security.allowed_turma(p_escola_id,prev.source_turma_id,m.ano_letivo),false)
       OR NOT coalesce(cc_security.allowed_turma(p_escola_id,prev.target_turma_id,m.ano_letivo),false)
    THEN RAISE EXCEPTION 'Revisão já utilizada ou turma não autorizada' USING ERRCODE='40001'; END IF;
    RETURN prev.result || jsonb_build_object('replayed',true);
  END IF;
  IF s_id IS NULL OR s_id=p_turma_destino_id
    OR NOT coalesce(cc_security.allowed_turma(p_escola_id,s_id,m.ano_letivo),false)
    OR NOT coalesce(cc_security.allowed_turma(p_escola_id,p_turma_destino_id,m.ano_letivo),false)
  THEN RAISE EXCEPTION 'Turmas não autorizadas' USING ERRCODE='42501'; END IF;

  -- Classes then enrollment: existing transfer and publication order.
  PERFORM 1 FROM public.turmas WHERE escola_id=p_escola_id AND id IN(s_id,p_turma_destino_id)
    ORDER BY id FOR UPDATE;
  GET DIAGNOSTICS n_rows=ROW_COUNT;
  IF n_rows<>2 THEN RAISE EXCEPTION 'Turmas não encontradas' USING ERRCODE='23514'; END IF;
  SELECT * INTO m FROM public.matriculas WHERE escola_id=p_escola_id AND id=p_matricula_id
    AND turma_id=s_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Matrícula alterada; actualize a prévia' USING ERRCODE='40001'; END IF;

  -- Lock only relevant active-year curriculum and assessment references.
  PERFORM 1 FROM public.turma_disciplinas td JOIN public.curso_matriz cm
    ON cm.id=td.curso_matriz_id AND cm.escola_id=p_escola_id
    JOIN public.curso_curriculos cc ON cc.id=cm.curso_curriculo_id AND cc.escola_id=p_escola_id
    WHERE td.escola_id=p_escola_id AND td.turma_id IN(s_id,p_turma_destino_id)
    ORDER BY td.id FOR SHARE OF td,cm,cc NOWAIT;
  PERFORM 1 FROM public.avaliacoes a JOIN public.turma_disciplinas td
    ON td.id=a.turma_disciplina_id AND td.escola_id=p_escola_id
    JOIN public.periodos_letivos pl ON pl.id=a.periodo_letivo_id AND pl.escola_id=p_escola_id
    WHERE a.escola_id=p_escola_id AND td.turma_id IN(s_id,p_turma_destino_id)
    AND a.ano_letivo=m.ano_letivo ORDER BY a.id FOR SHARE OF a,pl NOWAIT;
  PERFORM 1 FROM public.notas WHERE escola_id=p_escola_id AND matricula_id=m.id ORDER BY id FOR UPDATE;
  IF NOT pg_try_advisory_xact_lock(hashtextextended('financeiro:student:'||p_escola_id::text||':'||m.aluno_id::text,0))
  THEN RAISE EXCEPTION 'Pagamento em processamento; tente novamente' USING ERRCODE='40001'; END IF;
  PERFORM 1 FROM public.mensalidades WHERE escola_id=p_escola_id AND matricula_id=m.id ORDER BY id FOR UPDATE;
  -- Acquire every canonical completion key for both classes (including
  -- offerings not yet concluded), so a new conclusion cannot race the roster.
  FOR rec IN SELECT td.id turma_disciplina_id,pl.id periodo_letivo_id FROM public.turma_disciplinas td
    JOIN public.periodos_letivos pl ON pl.escola_id=p_escola_id AND pl.ano_letivo_id=m.session_id
      AND pl.tipo::text='TRIMESTRE' AND pl.offering_id IS NULL
    WHERE td.escola_id=p_escola_id AND td.turma_id IN(s_id,p_turma_destino_id)
    ORDER BY td.id,pl.id
  LOOP
    IF NOT pg_try_advisory_xact_lock(hashtextextended(p_escola_id::text||':'||rec.turma_disciplina_id::text||':'||rec.periodo_letivo_id::text,0))
    THEN RAISE EXCEPTION 'Pauta em conclusão; tente novamente' USING ERRCODE='40001'; END IF;
  END LOOP;
  -- A completion writer takes its advisory lock before the class: fail rather
  -- than waiting in reverse order. Never touch conclusões of another term/year.
  FOR rec IN SELECT pc.* FROM public.pauta_conclusoes pc JOIN public.turma_disciplinas td
    ON td.id=pc.turma_disciplina_id AND td.escola_id=p_escola_id
    JOIN public.periodos_letivos pl ON pl.id=pc.periodo_letivo_id AND pl.escola_id=p_escola_id
    WHERE pc.escola_id=p_escola_id AND td.turma_id IN(s_id,p_turma_destino_id) AND pl.ano_letivo_id=m.session_id
    ORDER BY pc.turma_disciplina_id,pc.periodo_letivo_id FOR UPDATE OF pc NOWAIT
  LOOP
    IF NOT pg_try_advisory_xact_lock(hashtextextended(p_escola_id::text||':'||rec.turma_disciplina_id::text||':'||rec.periodo_letivo_id::text,0))
    THEN RAISE EXCEPTION 'Pauta em conclusão; tente novamente' USING ERRCODE='40001'; END IF;
    IF NOT EXISTS(SELECT 1 FROM public.periodos_letivos p WHERE p.id=rec.periodo_letivo_id AND p.escola_id=p_escola_id
       AND public.academic_grade_window_state(p.data_inicio,p.data_fim,p.trava_notas_em,now())='current')
    THEN RAISE EXCEPTION 'Conclusão em período fechado; solicite reabertura oficial' USING ERRCODE='23514'; END IF;
  END LOOP;

  -- Re-read all evidence under locks, in the same transaction as the write.
  plan:=internal.course_transfer_plan_v1(p_escola_id,m.id,p_turma_destino_id);
  IF plan->>'revision' IS DISTINCT FROM p_revision
  THEN RAISE EXCEPTION 'Dados alterados; actualize e confirme novamente' USING ERRCODE='40001'; END IF;
  IF plan->'blockers' IS DISTINCT FROM '[]'::jsonb
  THEN RAISE EXCEPTION 'Reconciliação bloqueada; revise a prévia' USING ERRCODE='23514'; END IF;

  -- This version is deliberately narrow: equal-price, unchanged obligations,
  -- no holds, no repricing or settled payments. More complex moves must have
  -- a separately reviewed financial plan, not a false academic success.
  IF EXISTS(SELECT 1 FROM internal.mensalidade_transfer_holds WHERE escola_id=p_escola_id AND matricula_id=m.id)
    OR EXISTS(SELECT 1 FROM public.mensalidades WHERE escola_id=p_escola_id AND matricula_id=m.id
       AND (status NOT IN('pendente','atrasado') OR valor_pago_total IS DISTINCT FROM 0
         OR fiscal_documento_id IS NOT NULL OR turma_id IS DISTINCT FROM s_id))
  THEN RAISE EXCEPTION 'Existem títulos protegidos; concilie o financeiro primeiro' USING ERRCODE='23514'; END IF;
  SELECT coalesce(jsonb_agg(to_jsonb(mn)-ARRAY['turma_id','tabela_id','updated_at','updated_by'] ORDER BY mn.id),'[]') INTO old_fees
    FROM public.mensalidades mn WHERE escola_id=p_escola_id AND matricula_id=m.id;

  -- All originals and their academic references are captured before any
  -- reassignment. History-only grades are never counted in the new offering.
  SELECT coalesce(jsonb_agg(jsonb_build_object('note',to_jsonb(n),'assessment',to_jsonb(a),
    'mapping',g.value) ORDER BY n.id),'[]') INTO old_notes
    FROM public.notas n JOIN public.avaliacoes a ON a.id=n.avaliacao_id AND a.escola_id=p_escola_id
    JOIN jsonb_array_elements(plan->'grades') g(value) ON (g.value->>'note_id')::uuid=n.id
    WHERE n.escola_id=p_escola_id AND n.matricula_id=m.id;
  IF jsonb_array_length(old_notes)<>(plan->>'source_count')::int
    THEN RAISE EXCEPTION 'Histórico incompleto' USING ERRCODE='23514'; END IF;
  INSERT INTO internal.course_transfer_reviews_v1(escola_id,matricula_id,source_turma_id,target_turma_id,
    actor_id,motivo,revision,source_enrollment,source_notes,source_conclusions)
  VALUES(p_escola_id,m.id,s_id,p_turma_destino_id,actor,reason,p_revision,to_jsonb(m),old_notes,plan->'conclusions')
  RETURNING id INTO archive_id;
  -- Extension of the existing audited retificação context, not a general
  -- permission: one exact enrollment, source, target and actor. All other
  -- enrollment and grade guards remain active and any refusal aborts.
  INSERT INTO public.balcao_pauta_turma_correction_nonce(escola_id,matricula_id,actor_id,turma_origem_id,turma_destino_id)
    VALUES(p_escola_id,m.id,actor,s_id,p_turma_destino_id);
  UPDATE public.matriculas SET turma_id=p_turma_destino_id,updated_at=now(),updated_by=actor
    WHERE escola_id=p_escola_id AND id=m.id AND turma_id=s_id;
  GET DIAGNOSTICS n_rows=ROW_COUNT;
  IF n_rows<>1 THEN RAISE EXCEPTION 'Matrícula não alterada' USING ERRCODE='40001'; END IF;
  DELETE FROM public.balcao_pauta_turma_correction_nonce WHERE escola_id=p_escola_id AND matricula_id=m.id
    AND actor_id=actor AND turma_origem_id=s_id AND turma_destino_id=p_turma_destino_id;

  -- Modify only canonical assessment reference, never the grade's value.
  FOR entry IN SELECT value FROM jsonb_array_elements(plan->'grades') ORDER BY value->>'note_id' LOOP
    IF entry->>'disposition'='equivalent' THEN
      UPDATE public.notas SET avaliacao_id=(entry->>'target_assessment')::uuid
        WHERE id=(entry->>'note_id')::uuid AND escola_id=p_escola_id AND matricula_id=m.id
          AND avaliacao_id=(entry->>'source_assessment')::uuid;
      GET DIAGNOSTICS n_rows=ROW_COUNT;
      n_equiv:=n_equiv+1;
    ELSIF entry->>'disposition'='history_only' THEN
      -- Archive was written above in this transaction. Do not leave the
      -- obsolete assessment in the live grade reader's domain.
      DELETE FROM public.notas WHERE id=(entry->>'note_id')::uuid AND escola_id=p_escola_id AND matricula_id=m.id
          AND avaliacao_id=(entry->>'source_assessment')::uuid;
      GET DIAGNOSTICS n_rows=ROW_COUNT;
      n_hist:=n_hist+1;
    ELSE RAISE EXCEPTION 'Equivalência não decidida' USING ERRCODE='23514'; END IF;
    IF n_rows<>1 THEN RAISE EXCEPTION 'Nota alterada durante reconciliação' USING ERRCODE='40001'; END IF;
  END LOOP;
  SELECT count(*) INTO note_count FROM public.notas WHERE escola_id=p_escola_id AND matricula_id=m.id;
  IF note_count<>n_equiv OR n_equiv<>(plan->>'equivalent_count')::int OR n_hist<>(plan->>'history_only_count')::int
    OR EXISTS(SELECT 1 FROM jsonb_array_elements(old_notes) e
       LEFT JOIN public.notas n ON n.id=(e->'note'->>'id')::uuid AND n.escola_id=p_escola_id AND n.matricula_id=m.id
       WHERE (e->'mapping'->>'disposition'='equivalent' AND
         (n.id IS NULL OR n.avaliacao_id IS DISTINCT FROM (e->'mapping'->>'target_assessment')::uuid
          OR (to_jsonb(n)-ARRAY['avaliacao_id','updated_at','updated_by']) IS DISTINCT FROM ((e->'note')-ARRAY['avaliacao_id','updated_at','updated_by'])))
       OR (e->'mapping'->>'disposition'='history_only' AND n.id IS NOT NULL))
  THEN RAISE EXCEPTION 'Notas reconciliadas sem paridade' USING ERRCODE='23514'; END IF;

  -- Reuse the canonical completion writer and recompute from the current
  -- eligible roster and required components. Old receipts remain archived;
  -- if genuinely incomplete, leave the current receipt absent, not stale.
  FOR entry IN SELECT value FROM jsonb_array_elements(plan->'conclusions') ORDER BY value->>'id' LOOP
    DELETE FROM public.pauta_conclusoes WHERE escola_id=p_escola_id AND id=(entry->>'id')::uuid
      AND turma_disciplina_id=(entry->>'turma_disciplina_id')::uuid AND periodo_letivo_id=(entry->>'periodo_letivo_id')::uuid;
    GET DIAGNOSTICS n_rows=ROW_COUNT;
    IF n_rows<>1 THEN RAISE EXCEPTION 'Conclusão alterada durante reconciliação' USING ERRCODE='40001'; END IF;
    BEGIN
      result_pauta:=public.concluir_pauta_trimestral(p_escola_id,(entry->>'turma_disciplina_id')::uuid,(entry->>'periodo_letivo_id')::uuid);
      IF result_pauta->>'ok' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'Revalidação de pauta falhou'; END IF;
      receipts:=receipts||jsonb_build_array(jsonb_build_object('previous_id',entry->>'id','status','revalidada','result',result_pauta));
    EXCEPTION WHEN SQLSTATE 'P0001' THEN
      GET STACKED DIAGNOSTICS errmsg=MESSAGE_TEXT;
      IF errmsg NOT LIKE 'Ainda faltam % notas/componentes nesta pauta.%' AND errmsg<>'A turma não possui matrículas ativas.'
      THEN RAISE; END IF;
      receipts:=receipts||jsonb_build_array(jsonb_build_object('previous_id',entry->>'id','status','pendente','reason',errmsg));
    END;
  END LOOP;

  SELECT * INTO after_m FROM public.matriculas WHERE escola_id=p_escola_id AND id=m.id;
  IF after_m.turma_id IS DISTINCT FROM p_turma_destino_id
    OR (to_jsonb(after_m)-ARRAY['turma_id','numero_chamada','updated_at','updated_by']) IS DISTINCT FROM
       (to_jsonb(m)-ARRAY['turma_id','numero_chamada','updated_at','updated_by'])
  THEN RAISE EXCEPTION 'Identidade ou contexto financeiro da matrícula alterado' USING ERRCODE='23514'; END IF;
  SELECT coalesce(jsonb_agg(to_jsonb(mn)-ARRAY['turma_id','tabela_id','updated_at','updated_by'] ORDER BY mn.id),'[]') INTO new_fees
    FROM public.mensalidades mn WHERE escola_id=p_escola_id AND matricula_id=m.id;
  SELECT details INTO finance_evidence FROM public.audit_logs WHERE escola_id=p_escola_id AND entity_id=m.id::text
    AND action='MATRICULA_FINANCEIRO_SINCRONIZADO' AND details->>'txid'=txid_current()::text
    AND details->>'turma_origem_id'=s_id::text AND details->>'turma_destino_id'=p_turma_destino_id::text
    ORDER BY id DESC LIMIT 1;
  IF old_fees IS DISTINCT FROM new_fees OR finance_evidence IS NULL
    OR coalesce((finance_evidence->>'pendentes_protegidas')::int,-1)<>0
    OR coalesce((finance_evidence->>'ajuste_total')::numeric,1)<>0
    OR EXISTS(SELECT 1 FROM public.mensalidades WHERE escola_id=p_escola_id AND matricula_id=m.id AND turma_id IS DISTINCT FROM p_turma_destino_id)
  THEN RAISE EXCEPTION 'Financeiro não preservado; operação revertida' USING ERRCODE='23514'; END IF;
  v_result:=jsonb_build_object('ok',true,'id',archive_id,'matricula_id',m.id,'turma_destino_id',p_turma_destino_id,
    'equivalent_count',n_equiv,'history_only_count',n_hist,'original_count',jsonb_array_length(old_notes),
    'monthly_count',jsonb_array_length(old_fees),'conclusions',receipts,'replayed',false);
  UPDATE internal.course_transfer_reviews_v1 SET result=v_result
    WHERE id=archive_id AND escola_id=p_escola_id AND matricula_id=m.id;
  INSERT INTO public.audit_logs(escola_id,actor_id,action,entity,entity_id,portal,details,before,after)
    VALUES(p_escola_id,actor,'MATRICULA_CURSO_RECONCILIADO','matriculas',m.id::text,'secretaria',
      jsonb_build_object('review_id',archive_id,'motivo',reason,'revision',p_revision,'equivalentes',n_equiv,'historico',n_hist,'mensalidades',jsonb_array_length(old_fees)),
      jsonb_build_object('turma_id',s_id),jsonb_build_object('turma_id',p_turma_destino_id));
  RETURN v_result;
END $$;
REVOKE ALL ON FUNCTION public.reconcile_course_transfer_v1(uuid,uuid,uuid,text,text) FROM PUBLIC,anon,service_role;
GRANT EXECUTE ON FUNCTION public.reconcile_course_transfer_v1(uuid,uuid,uuid,text,text) TO authenticated;

CREATE OR REPLACE FUNCTION public.course_transfer_history_v1(p_escola_id uuid,p_matricula_id uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO '' AS $$
DECLARE h jsonb;
BEGIN
  IF NOT coalesce(internal.course_transfer_actor_v1(p_escola_id),false)
  THEN RAISE EXCEPTION 'Sem autorização' USING ERRCODE='42501'; END IF;
  SELECT coalesce(jsonb_agg(jsonb_build_object('id',r.id,'source_turma_id',r.source_turma_id,
    'target_turma_id',r.target_turma_id,'created_at',r.created_at,'notes',r.source_notes,'reason',r.motivo) ORDER BY r.created_at,r.id),'[]')
    INTO h FROM internal.course_transfer_reviews_v1 r JOIN public.matriculas m
    ON m.id=r.matricula_id AND m.escola_id=p_escola_id
    WHERE r.escola_id=p_escola_id AND r.matricula_id=p_matricula_id AND r.result IS NOT NULL
      AND cc_security.allowed_turma(p_escola_id,r.source_turma_id,m.ano_letivo)
      AND cc_security.allowed_turma(p_escola_id,r.target_turma_id,m.ano_letivo);
  RETURN h;
END $$;
REVOKE ALL ON FUNCTION public.course_transfer_history_v1(uuid,uuid) FROM PUBLIC,anon,service_role;
GRANT EXECUTE ON FUNCTION public.course_transfer_history_v1(uuid,uuid) TO authenticated;

-- Permit legacy Director-Geral to revalidate ONLY a pre-existing receipt
-- archived inside his currently executing course transfer. Does not let a
-- financial operator conclude arbitrary mini-pautas. No externally writable row.
CREATE OR REPLACE FUNCTION internal.course_transfer_revalidation_allowed_v1(p_school uuid,p_td uuid,p_period uuid,p_actor uuid)
RETURNS boolean LANGUAGE sql STABLE SET search_path TO '' AS $$
 SELECT p_actor IS NOT NULL AND p_actor=auth.uid() AND coalesce(internal.course_transfer_actor_v1(p_school),false)
   AND EXISTS(SELECT 1 FROM public.escola_users eu WHERE eu.escola_id=p_school AND eu.user_id=p_actor AND eu.papel='admin_financeiro')
   AND EXISTS(SELECT 1 FROM internal.course_transfer_reviews_v1 r
     CROSS JOIN LATERAL jsonb_array_elements(r.source_conclusions) c
     WHERE r.escola_id=p_school AND r.actor_id=p_actor AND r.result IS NULL
       AND c->>'turma_disciplina_id'=p_td::text AND c->>'periodo_letivo_id'=p_period::text)
$$;
REVOKE ALL ON FUNCTION internal.course_transfer_revalidation_allowed_v1(uuid,uuid,uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;

-- Existing canonical completion contract, adding solely the scoped active
-- transfer context above. Reject drift rather than overwrite another release.
DO $$BEGIN
 IF md5(pg_get_functiondef('public.concluir_pauta_trimestral(uuid,uuid,uuid)'::regprocedure)) IS DISTINCT FROM '3c71b5017e46eae8b3f284fbdf13eeaf'
 THEN RAISE EXCEPTION 'PAUTA_CONCLUSION_CONTRACT_DRIFT'; END IF;
END $$;

CREATE OR REPLACE FUNCTION public.concluir_pauta_trimestral(p_escola_id uuid, p_turma_disciplina_id uuid, p_periodo_letivo_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_uid uuid := auth.uid();
  v_ctx record;
  v_required text[];
  v_ano_id uuid;
  v_trimestre integer;
  v_total integer;
  v_missing integer;
  v_new_id uuid;
  v_assigned boolean;
BEGIN
  IF v_uid IS NULL OR public.klasse_auth_session_live() IS NOT TRUE
    OR p_escola_id IS DISTINCT FROM public.current_tenant_escola_id() THEN
    RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'Sessão ou escola não autorizada.';
  END IF;

  SELECT td.turma_id, td.periodos_ativos, t.nome AS turma_nome,
         t.curso_id, t.classe_id, t.ano_letivo_id AS ano_id, t.ano_letivo AS ano_numero,
         t.status_validacao, t.status_fecho,
         cm.disciplina_id, cm.avaliacao_mode, cm.avaliacao_modelo_id,
         cm.avaliacao_disciplina_id
  INTO v_ctx
  FROM public.turma_disciplinas td
  JOIN public.turmas t ON t.id = td.turma_id AND t.escola_id = p_escola_id
    AND t.session_id=t.ano_letivo_id
  JOIN public.anos_letivos y ON y.id=t.session_id AND y.escola_id=p_escola_id
    AND y.ano=t.ano_letivo AND y.ativo AND y.arquivado_em IS NULL
  JOIN public.curso_matriz cm ON cm.id = td.curso_matriz_id AND cm.escola_id = p_escola_id
    AND cm.curso_id=t.curso_id AND cm.classe_id=t.classe_id AND cm.ativo
  JOIN public.curso_curriculos cc ON cc.id=cm.curso_curriculo_id AND cc.escola_id=p_escola_id
    AND cc.ano_letivo_id=y.id AND cc.status='published'
  WHERE td.id = p_turma_disciplina_id AND td.escola_id = p_escola_id;

  IF NOT FOUND OR v_ctx.ano_id IS NULL THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'Disciplina/turma/ano não encontrados nesta escola.';
  END IF;
  v_ano_id := v_ctx.ano_id;

  SELECT pl.numero INTO v_trimestre
  FROM public.periodos_letivos pl
  WHERE pl.id = p_periodo_letivo_id AND pl.escola_id = p_escola_id
    AND pl.ano_letivo_id = v_ano_id
    AND pl.tipo::text = 'TRIMESTRE'
    AND pl.offering_id IS NULL;
  IF NOT FOUND THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'Trimestre não corresponde à turma e ao ano letivo.';
  END IF;

  IF coalesce(array_length(v_ctx.periodos_ativos,1),0) > 0
     AND NOT v_trimestre = ANY(v_ctx.periodos_ativos) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'Esta disciplina não é oferecida neste trimestre.';
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM public.professores pr
    JOIN public.turma_disciplinas td ON td.id = p_turma_disciplina_id
      AND td.escola_id = p_escola_id AND td.turma_id = v_ctx.turma_id
    WHERE pr.profile_id = v_uid AND pr.escola_id = p_escola_id
      AND EXISTS (SELECT 1 FROM public.escola_users eu WHERE eu.escola_id=p_escola_id AND eu.user_id=v_uid AND eu.papel='professor')
      AND (
        td.professor_id = pr.id
        OR EXISTS (
          SELECT 1 FROM public.turma_disciplinas_professores tdp
          WHERE tdp.professor_id = pr.id AND tdp.escola_id = p_escola_id
            AND tdp.turma_id = v_ctx.turma_id
            AND tdp.disciplina_id = v_ctx.disciplina_id
        )
      )
  ) OR EXISTS (
    SELECT 1 FROM public.escola_users eu
    WHERE eu.escola_id = p_escola_id AND eu.user_id = v_uid
      AND eu.papel = ANY(ARRAY['secretaria','admin_secretaria','admin_secretario',
                               'admin','admin_escola','staff_admin','diretor','diretor_pedagogico'])
  ) INTO v_assigned;
  v_assigned := v_assigned OR coalesce(internal.course_transfer_revalidation_allowed_v1(p_escola_id,p_turma_disciplina_id,p_periodo_letivo_id,v_uid),false);
  IF NOT v_assigned OR NOT coalesce(cc_security.allowed_turma(p_escola_id,v_ctx.turma_id,v_ctx.ano_numero),false) THEN
    RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'Sem permissão para concluir esta pauta.';
  END IF;
  IF v_ctx.status_validacao IS DISTINCT FROM 'ativo' OR v_ctx.status_fecho IS DISTINCT FROM 'ABERTO'
    OR EXISTS (SELECT 1 FROM public.pautas_oficiais po WHERE po.escola_id=p_escola_id AND po.turma_id=v_ctx.turma_id
       AND po.periodo_letivo_id=p_periodo_letivo_id AND po.status='SUCCESS') THEN
    RAISE EXCEPTION USING ERRCODE='P0001', MESSAGE='A pauta está encerrada ou já foi emitida oficialmente.';
  END IF;

  -- One transaction wins a completion. Repeated clicks cannot publish twice.
  PERFORM pg_advisory_xact_lock(hashtextextended(
    p_escola_id::text || ':' || p_turma_disciplina_id::text || ':' || p_periodo_letivo_id::text,0
  ));
  -- Never use a historic receipt as proof of current completeness.
  SELECT klasse_private.pauta_components_v2(p_escola_id,td.id,td.avaliacao_modelo_snapshot,v_trimestre)
    INTO v_required FROM public.turma_disciplinas td
    WHERE td.id=p_turma_disciplina_id AND td.escola_id=p_escola_id;
  IF coalesce(array_length(v_required,1),0) = 0 THEN
    RAISE EXCEPTION USING ERRCODE='P0001',
      MESSAGE='Configure os componentes da avaliação antes de concluir a pauta.';
  END IF;

  -- Acquire the publication fence before reading the eligible roster,
  -- not only when writing the completion row.
  IF internal.matricula_curricular_enabled_v1() THEN
    PERFORM 1 FROM public.turmas t WHERE t.id=v_ctx.turma_id AND t.escola_id=p_escola_id FOR UPDATE NOWAIT;
  END IF;
  SELECT count(*)::integer INTO v_total
  FROM public.matriculas m
  WHERE m.escola_id = p_escola_id AND m.turma_id = v_ctx.turma_id
    AND m.session_id = v_ano_id AND m.ativo IS TRUE
    AND internal.matricula_curricular_eligible_v1(p_escola_id,m.id,p_turma_disciplina_id);
  IF v_total = 0 THEN
    RAISE EXCEPTION USING ERRCODE='P0001', MESSAGE='A turma não possui matrículas ativas.';
  END IF;

  SELECT count(*)::integer INTO v_missing
  FROM public.matriculas m
  CROSS JOIN unnest(v_required) required(tipo)
  WHERE m.escola_id = p_escola_id AND m.turma_id = v_ctx.turma_id
    AND m.session_id = v_ano_id AND m.ativo IS TRUE
    AND internal.matricula_curricular_eligible_v1(p_escola_id,m.id,p_turma_disciplina_id)
    AND NOT EXISTS (
      SELECT 1 FROM public.notas n
      JOIN public.avaliacoes a ON a.id = n.avaliacao_id AND a.escola_id = p_escola_id
      WHERE n.escola_id = p_escola_id AND n.matricula_id = m.id
        AND a.turma_disciplina_id = p_turma_disciplina_id
        AND a.periodo_letivo_id = p_periodo_letivo_id
        AND a.trimestre = v_trimestre
        AND (upper(trim(a.tipo)) = required.tipo
          OR (required.tipo IN ('NPT','PT') AND upper(trim(a.tipo)) IN ('NPT','PT')))
        AND (n.valor IS NOT NULL OR n.is_isento)
    );
  IF v_missing > 0 THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001',
      MESSAGE = format('Ainda faltam %s notas/componentes nesta pauta. Guarde-as antes de concluir.',v_missing);
  END IF;

  INSERT INTO public.pauta_conclusoes(
    escola_id,turma_disciplina_id,periodo_letivo_id,total_alunos,total_componentes,concluido_por
  ) VALUES (
    p_escola_id,p_turma_disciplina_id,p_periodo_letivo_id,v_total,array_length(v_required,1),v_uid
  )
  ON CONFLICT (escola_id,turma_disciplina_id,periodo_letivo_id) DO NOTHING
  RETURNING id INTO v_new_id;
  RETURN jsonb_build_object(
    'ok',true,'already_completed',v_new_id IS NULL,
    'total_alunos',v_total,'total_componentes',array_length(v_required,1)
  );
END;
$function$
;
