-- Restores the previous writer and reader. Archived grades are kept.
BEGIN;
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
 IF v_scoped THEN
   PERFORM klasse_private.class_organization_assert_scope(v_escola,v_observed.turma_id,p_turma_destino_id,v_observed.session_id,v_observed.aluno_id);
   PERFORM klasse_private.class_organization_assert_execution(v_escola,v_observed.turma_id,p_turma_destino_id,'class');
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
   IF v_origem.curso_id IS DISTINCT FROM v_destino.curso_id OR v_origem.status_fecho IS DISTINCT FROM 'ABERTO' OR v_destino.status_fecho IS DISTINCT FROM 'ABERTO'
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
 IF coalesce((public.turma_transfer_academic_evidence_v1(v_m.id)->>'has_evidence')::boolean,true)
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
           AND internal.course_transfer_actor_v1(p_school)))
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
DROP FUNCTION public.klasse_class_correction_apply_v1(uuid,uuid,uuid,uuid,uuid,text,text,boolean);
DROP FUNCTION public.klasse_class_correction_preview_v1(uuid,uuid,uuid,uuid);
DROP FUNCTION internal.class_correction_plan_v1(uuid,uuid,uuid);
DROP FUNCTION internal.class_correction_student_evidence_v1(uuid,uuid,uuid,uuid,integer);
COMMIT;
