-- Incremental replacement. Existing aggregate tables remain the canonical membership.
-- The new version follows the repository's existing migration sequence.
CREATE OR REPLACE FUNCTION public.klasse_recalcular_familia_v1(
  p_escola_id uuid, p_ano_letivo_id uuid, p_alunos uuid[]
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  m record;
  v_percent numeric;
  v_total integer;
  v_old numeric;
  v_changed integer;
  v_count integer := 0;
  v_titles integer := 0;
  v_preserved integer := 0;
  v_open integer;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.anos_letivos y WHERE y.id=p_ano_letivo_id AND y.escola_id=p_escola_id) THEN
    RAISE EXCEPTION 'ANO_INVALIDO' USING ERRCODE='22023';
  END IF;
  FOR m IN
    SELECT mt.id, mt.aluno_id, af.id AS agregado_id, mt.percentagem_desconto,
           coalesce(mt.motivo_desconto,'') AS motivo
    FROM public.matriculas mt
    LEFT JOIN public.financeiro_agregados_membros am ON am.aluno_id=mt.aluno_id
    LEFT JOIN public.financeiro_agregados_familiares af ON af.id=am.agregado_id AND af.escola_id=mt.escola_id
    WHERE mt.escola_id=p_escola_id AND mt.session_id=p_ano_letivo_id
      AND mt.status IN ('ativa','ativo','active','matriculado')
      AND NOT mt.bolsa_integral AND mt.bolsa_parcial_periodos='[]'::jsonb
      AND (af.id IS NOT NULL OR mt.motivo_desconto LIKE 'Desconto familiar automático%')
      AND (p_alunos IS NULL OR mt.aluno_id=ANY(p_alunos))
    ORDER BY mt.id FOR UPDATE OF mt
  LOOP
    IF m.motivo<>'' AND m.motivo NOT LIKE 'Desconto familiar automático%' THEN CONTINUE; END IF;
    v_old := coalesce(m.percentagem_desconto,0);
    IF m.motivo='' AND v_old<>0 THEN CONTINUE; END IF;
    SELECT count(DISTINCT mt.aluno_id)::integer INTO v_total
      FROM public.matriculas mt JOIN public.financeiro_agregados_membros am ON am.aluno_id=mt.aluno_id
      WHERE mt.escola_id=p_escola_id AND mt.session_id=p_ano_letivo_id
        AND mt.status IN ('ativa','ativo','active','matriculado') AND am.agregado_id=m.agregado_id;
    SELECT p.percentagem INTO v_percent FROM public.financeiro_politicas_desconto_familiar p
      WHERE p.escola_id=p_escola_id AND p.ano_letivo_id=p_ano_letivo_id AND p.ativo AND p.minimo_filhos<=v_total
      ORDER BY p.minimo_filhos DESC LIMIT 1;
    v_percent := coalesce(v_percent,0);
    IF v_percent=v_old THEN CONTINUE; END IF;
    IF EXISTS (SELECT 1 FROM public.financeiro_contratos c WHERE c.escola_id=p_escola_id AND c.matricula_id=m.id AND coalesce(c.desconto_percentual,0)<>0) THEN CONTINUE; END IF;
    UPDATE public.matriculas SET percentagem_desconto=v_percent,
      motivo_desconto=CASE WHEN v_percent>0 THEN format('Desconto familiar automático · %s filhos',v_total) ELSE NULL END,
      updated_at=now()
      WHERE id=m.id AND escola_id=p_escola_id AND NOT bolsa_integral AND bolsa_parcial_periodos='[]'::jsonb;
    IF NOT FOUND THEN CONTINUE; END IF;
    -- Lock eligible titles before checking dependent payment and fiscal records.
    PERFORM 1 FROM public.mensalidades b WHERE b.escola_id=p_escola_id AND b.matricula_id=m.id
      AND b.status='pendente' ORDER BY b.id FOR UPDATE;
    SELECT count(*)::integer INTO v_open FROM public.mensalidades b WHERE b.escola_id=p_escola_id AND b.matricula_id=m.id AND b.status IN ('pendente','atrasado','pago_parcial');
    UPDATE public.mensalidades b SET
      valor_original=coalesce(b.valor_original,b.valor),
      desconto_aplicado=round(coalesce(b.valor_original,b.valor)*v_percent/100,2),
      valor=round(coalesce(b.valor_original,b.valor)*(1-v_percent/100),2),
      valor_previsto=round(coalesce(b.valor_original,b.valor)*(1-v_percent/100),2),
      observacoes=CASE WHEN b.observacoes IS NULL OR b.observacoes LIKE 'Desconto familiar automático:%'
        THEN CASE WHEN v_percent>0 THEN format('Desconto familiar automático: %s%% (%s filhos)',v_percent,v_total) ELSE NULL END
        ELSE b.observacoes END,
      updated_at=now()
      WHERE b.escola_id=p_escola_id AND b.matricula_id=m.id AND b.status='pendente'
        AND coalesce(b.valor_pago_total,0)=0 AND b.fiscal_documento_id IS NULL
        AND coalesce(b.status_fiscal,'pending')='pending'
        AND coalesce(b.valor_original,b.valor)>0
        AND (v_old=0 OR b.valor_original IS NOT NULL)
        AND b.valor=round(coalesce(b.valor_original,b.valor)*(1-v_old/100),2)
        AND coalesce(b.valor_previsto,b.valor)=b.valor
        AND coalesce(b.desconto_aplicado,0)=round(coalesce(b.valor_original,b.valor)*v_old/100,2)
        AND NOT EXISTS (SELECT 1 FROM public.pagamentos p WHERE p.mensalidade_id=b.id)
        AND NOT EXISTS (SELECT 1 FROM public.documentos_emitidos d WHERE d.escola_id=p_escola_id AND d.mensalidade_id=b.id)
        AND NOT EXISTS (SELECT 1 FROM public.financeiro_pagamento_alocacoes p WHERE p.escola_id=p_escola_id AND p.mensalidade_id=b.id)
        AND NOT EXISTS (SELECT 1 FROM public.financeiro_cobrancas p WHERE p.escola_id=p_escola_id AND p.mensalidade_id=b.id);
    GET DIAGNOSTICS v_changed=ROW_COUNT;
    v_titles:=v_titles+v_changed;
    v_preserved:=v_preserved+greatest(0,v_open-v_changed);
    v_count:=v_count+1;
  END LOOP;
  RETURN jsonb_build_object('ok',true,'matriculas_aplicadas',v_count,'mensalidades_atualizadas',v_titles,'mensalidades_preservadas',v_preserved);
END;
$$;
REVOKE ALL ON FUNCTION public.klasse_recalcular_familia_v1(uuid,uuid,uuid[]) FROM PUBLIC,anon,authenticated;

CREATE OR REPLACE FUNCTION public.aplicar_desconto_familiar_interno(p_escola_id uuid,p_ano_letivo_id uuid)
RETURNS jsonb LANGUAGE sql SECURITY DEFINER SET search_path='' AS $$
 SELECT public.klasse_recalcular_familia_v1(p_escola_id,p_ano_letivo_id,NULL);
$$;
REVOKE ALL ON FUNCTION public.aplicar_desconto_familiar_interno(uuid,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.aplicar_desconto_familiar_interno(uuid,uuid) TO service_role;

CREATE OR REPLACE FUNCTION public.klasse_alterar_agregado_v1(
 p_escola_id uuid,p_aluno_id uuid,p_agregado_id uuid,p_confirmado boolean,
 p_remover boolean DEFAULT false,p_nome text DEFAULT NULL,p_telefone text DEFAULT NULL,
 p_ano_letivo_id uuid DEFAULT NULL
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE
 v_group uuid:=p_agregado_id;
 v_existing uuid;
 v_year uuid:=p_ano_letivo_id;
 v_students uuid[];
 v_result jsonb;
BEGIN
 IF auth.uid() IS NULL OR NOT coalesce(public.user_has_role_in_school(p_escola_id,ARRAY['admin_escola','admin','secretaria','financeiro','admin_financeiro','staff_admin']),false) THEN
   RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE='42501';
 END IF;
 IF p_confirmado IS DISTINCT FROM true OR p_remover IS NULL THEN
   RAISE EXCEPTION 'CONFIRMACAO_NECESSARIA' USING ERRCODE='22023';
 END IF;
 -- Serialise membership mutations per school (not the whole database).
 PERFORM pg_advisory_xact_lock(hashtextextended('klasse-family:'||p_escola_id::text,0));
 PERFORM 1 FROM public.alunos a WHERE a.id=p_aluno_id AND a.escola_id=p_escola_id AND a.deleted_at IS NULL FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'ALUNO_INVALIDO' USING ERRCODE='22023'; END IF;
 IF v_year IS NULL THEN
   v_year := (SELECT y.id FROM public.anos_letivos y WHERE y.escola_id=p_escola_id AND y.ativo AND y.data_fim>=current_date);
 ELSIF NOT EXISTS(SELECT 1 FROM public.anos_letivos y WHERE y.id=v_year AND y.escola_id=p_escola_id AND y.data_fim>=current_date) THEN
   RAISE EXCEPTION 'ANO_INVALIDO' USING ERRCODE='22023';
 END IF;
 SELECT am.agregado_id INTO v_existing FROM public.financeiro_agregados_membros am WHERE am.aluno_id=p_aluno_id;
 IF v_group IS NULL THEN
   IF p_remover OR v_existing IS NOT NULL OR length(btrim(coalesce(p_nome,''))) NOT BETWEEN 2 AND 160 THEN
     RAISE EXCEPTION 'AGREGADO_INVALIDO' USING ERRCODE='22023';
   END IF;
   INSERT INTO public.financeiro_agregados_familiares(escola_id,nome,telefone)
     VALUES(p_escola_id,btrim(p_nome),nullif(btrim(p_telefone),'')) RETURNING id INTO v_group;
 ELSE
   PERFORM 1 FROM public.financeiro_agregados_familiares af WHERE af.id=v_group AND af.escola_id=p_escola_id FOR UPDATE;
   IF NOT FOUND THEN RAISE EXCEPTION 'AGREGADO_INVALIDO' USING ERRCODE='22023'; END IF;
 END IF;
 IF v_existing IS NOT NULL AND v_existing<>v_group THEN RAISE EXCEPTION 'ALUNO_NOUTRO_AGREGADO' USING ERRCODE='23505'; END IF;
 IF p_remover THEN
   DELETE FROM public.financeiro_agregados_membros WHERE agregado_id=v_group AND aluno_id=p_aluno_id;
 ELSE
   INSERT INTO public.financeiro_agregados_membros(agregado_id,aluno_id) VALUES(v_group,p_aluno_id)
     ON CONFLICT (agregado_id,aluno_id) DO NOTHING;
 END IF;
 SELECT array_agg(DISTINCT id) INTO v_students FROM (
   SELECT p_aluno_id AS id UNION SELECT aluno_id FROM public.financeiro_agregados_membros WHERE agregado_id=v_group
 ) s;
 IF v_year IS NOT NULL THEN
   v_result:=public.klasse_recalcular_familia_v1(p_escola_id,v_year,v_students);
 END IF;
 INSERT INTO public.audit_logs(escola_id,actor_id,action,entity,entity_id,portal,details)
 VALUES(p_escola_id,auth.uid(),CASE WHEN p_remover THEN 'FAMILY_MEMBER_REMOVED' ELSE 'FAMILY_MEMBER_CONFIRMED' END,
 'financeiro_agregados_familiares',v_group::text,'secretaria',jsonb_build_object('aluno_id',p_aluno_id,'ano_letivo_id',v_year,'aplicacao',v_result));
 RETURN jsonb_build_object('ok',true,'agregado_id',v_group,'aplicacao',v_result);
END;
$$;
REVOKE ALL ON FUNCTION public.klasse_alterar_agregado_v1(uuid,uuid,uuid,boolean,boolean,text,text,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.klasse_alterar_agregado_v1(uuid,uuid,uuid,boolean,boolean,text,text,uuid) TO authenticated;
-- All authenticated membership mutations must pass through the confirmed RPC.
REVOKE INSERT,UPDATE,DELETE ON public.financeiro_agregados_membros, public.financeiro_agregados_familiares FROM PUBLIC,authenticated,anon;
