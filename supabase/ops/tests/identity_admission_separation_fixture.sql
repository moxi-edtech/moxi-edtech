-- Disposable fixture additions from verified schema metadata. Approve/submit
-- bodies are extracted from repository definitions, not asserted as hosted hashes.
ALTER TABLE public.candidaturas ADD COLUMN expires_at timestamptz, ADD COLUMN percentagem_desconto numeric, ADD COLUMN motivo_desconto text;
CREATE TABLE public.classes(id uuid PRIMARY KEY,escola_id uuid,curso_id uuid);
GRANT SELECT ON public.classes,public.turmas TO authenticated;
GRANT DELETE ON public.candidaturas TO authenticated;
CREATE OR REPLACE FUNCTION public.admissao_submit(
  p_escola_id uuid,
  p_candidatura_id uuid,
  p_source text DEFAULT NULL::text
)
RETURNS uuid
LANGUAGE plpgsql
SET search_path TO 'pg_catalog', 'public', 'extensions'
AS $$
DECLARE
  v_tenant_escola_id uuid := public.current_tenant_escola_id();
  v_cand record;
  v_turma record;
  v_classe record;
BEGIN
  IF p_escola_id IS NULL OR p_escola_id <> v_tenant_escola_id THEN
    RAISE EXCEPTION 'Acesso negado: escola inválida';
  END IF;

  IF p_candidatura_id IS NULL THEN
    RAISE EXCEPTION 'p_candidatura_id é obrigatório';
  END IF;

  SELECT
    c.status,
    c.curso_id,
    c.ano_letivo,
    c.classe_id,
    c.turma_preferencial_id,
    c.source
  INTO v_cand
  FROM public.candidaturas c
  WHERE c.id = p_candidatura_id
    AND c.escola_id = v_tenant_escola_id
  FOR UPDATE;

  IF v_cand.status IS NULL THEN
    RAISE EXCEPTION 'Candidatura não encontrada ou acesso negado';
  END IF;

  IF v_cand.status = 'submetida' THEN
    RETURN p_candidatura_id;
  END IF;

  IF v_cand.status <> 'rascunho' THEN
    RAISE EXCEPTION 'Transição inválida: status atual = %', v_cand.status;
  END IF;

  IF v_cand.curso_id IS NULL THEN
    RAISE EXCEPTION 'Não é possível submeter: curso_id obrigatório';
  END IF;

  IF v_cand.ano_letivo IS NULL THEN
    RAISE EXCEPTION 'Não é possível submeter: ano_letivo obrigatório';
  END IF;

  IF v_cand.classe_id IS NOT NULL THEN
    SELECT cl.escola_id, cl.curso_id
    INTO v_classe
    FROM public.classes cl
    WHERE cl.id = v_cand.classe_id;

    IF v_classe.escola_id <> v_tenant_escola_id THEN
      RAISE EXCEPTION 'Classe inválida para esta escola';
    END IF;

    IF v_classe.curso_id IS NOT NULL AND v_classe.curso_id <> v_cand.curso_id THEN
      RAISE EXCEPTION 'Incoerência: Classe não pertence ao curso selecionado';
    END IF;
  END IF;

  IF v_cand.turma_preferencial_id IS NOT NULL THEN
    SELECT t.escola_id, t.curso_id, t.classe_id, t.ano_letivo
    INTO v_turma
    FROM public.turmas t
    WHERE t.id = v_cand.turma_preferencial_id;

    IF v_turma.escola_id <> v_tenant_escola_id THEN
      RAISE EXCEPTION 'Turma preferencial inválida para esta escola';
    END IF;

    IF v_turma.curso_id <> v_cand.curso_id THEN
      RAISE EXCEPTION 'Incoerência: Turma preferencial pertence a outro curso';
    END IF;

    IF v_cand.classe_id IS NOT NULL AND v_turma.classe_id <> v_cand.classe_id THEN
      RAISE EXCEPTION 'Incoerência: Turma preferencial pertence a outra classe';
    END IF;

    IF v_turma.ano_letivo <> v_cand.ano_letivo THEN
      RAISE EXCEPTION 'Incoerência: Turma preferencial pertence a outro ano letivo';
    END IF;
  END IF;

  PERFORM set_config('app.rpc_internal', 'on', true);

  UPDATE public.candidaturas c
  SET
    status = 'submetida',
    source = coalesce(nullif(p_source, ''), v_cand.source, 'walkin'),
    updated_at = now()
  WHERE c.id = p_candidatura_id
    AND c.escola_id = v_tenant_escola_id;

  RETURN p_candidatura_id;
END;
$$;
CREATE OR REPLACE FUNCTION public.admissao_approve(
  p_escola_id uuid,
  p_candidatura_id uuid,
  p_observacao text DEFAULT NULL::text
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_tenant uuid := public.current_tenant_escola_id();
  v_cand record;
  v_turma record;
  v_classe record;
  v_target_status text := 'aguardando_pagamento';
  v_reserva_expiracao_horas integer := 48;
  v_reserva_expira_at timestamptz;
BEGIN
  IF p_escola_id IS NULL OR p_escola_id <> v_tenant THEN
    RAISE EXCEPTION 'Acesso negado: escola inválida';
  END IF;

  IF NOT public.user_has_role_in_school(p_escola_id, array['secretaria','diretor','admin','admin_escola','staff_admin']) THEN
    RAISE EXCEPTION 'Acesso negado: permissões insuficientes';
  END IF;

  SELECT *
  INTO v_cand
  FROM public.candidaturas
  WHERE id = p_candidatura_id
    AND escola_id = v_tenant
  FOR UPDATE;

  IF v_cand.status IS NULL THEN
    RAISE EXCEPTION 'Candidatura não encontrada ou acesso negado';
  END IF;

  IF v_cand.status = 'matriculado' THEN
    RETURN p_candidatura_id;
  END IF;

  IF v_cand.status NOT IN ('submetida', 'documentos_reenviados', 'em_analise', 'pendente', 'aguardando_pagamento', 'aprovada') THEN
    RAISE EXCEPTION 'Transição inválida: status atual = %', v_cand.status;
  END IF;

  IF v_cand.curso_id IS NULL OR v_cand.ano_letivo IS NULL THEN
    RAISE EXCEPTION 'Candidatura incompleta para aprovação';
  END IF;

  IF v_cand.classe_id IS NOT NULL THEN
    SELECT cl.escola_id, cl.curso_id
    INTO v_classe
    FROM public.classes cl
    WHERE cl.id = v_cand.classe_id;

    IF v_classe.escola_id <> v_tenant THEN
      RAISE EXCEPTION 'Classe inválida para esta escola';
    END IF;

    IF v_classe.curso_id IS NOT NULL AND v_classe.curso_id <> v_cand.curso_id THEN
      RAISE EXCEPTION 'Incoerência: Classe não pertence ao curso selecionado';
    END IF;
  END IF;

  IF v_cand.turma_preferencial_id IS NOT NULL THEN
    SELECT t.escola_id, t.curso_id, t.classe_id, t.ano_letivo
    INTO v_turma
    FROM public.turmas t
    WHERE t.id = v_cand.turma_preferencial_id;

    IF v_turma.escola_id <> v_tenant THEN
      RAISE EXCEPTION 'Turma preferencial inválida para esta escola';
    END IF;

    IF v_turma.curso_id <> v_cand.curso_id THEN
      RAISE EXCEPTION 'Incoerência: Turma preferencial pertence a outro curso';
    END IF;

    IF v_cand.classe_id IS NOT NULL AND v_turma.classe_id <> v_cand.classe_id THEN
      RAISE EXCEPTION 'Incoerência: Turma preferencial pertence a outra classe';
    END IF;

    IF v_turma.ano_letivo <> v_cand.ano_letivo THEN
      RAISE EXCEPTION 'Incoerência: Turma preferencial pertence a outro ano letivo';
    END IF;
  END IF;

  SELECT
    CASE
      WHEN coalesce(e.config_portal_admissao->>'reserva_expiracao_horas', '') ~ '^[0-9]+$'
        THEN greatest(1, least(168, (e.config_portal_admissao->>'reserva_expiracao_horas')::integer))
      ELSE 48
    END
  INTO v_reserva_expiracao_horas
  FROM public.escolas e
  WHERE e.id = v_tenant;

  v_reserva_expiracao_horas := coalesce(v_reserva_expiracao_horas, 48);
  v_reserva_expira_at := now() + make_interval(hours => v_reserva_expiracao_horas);

  INSERT INTO public.candidaturas_status_log (
    escola_id,
    candidatura_id,
    from_status,
    to_status,
    motivo
  ) VALUES (
    p_escola_id,
    p_candidatura_id,
    v_cand.status,
    v_target_status,
    p_observacao
  );

  PERFORM set_config('app.rpc_internal', 'on', true);

  UPDATE public.candidaturas
  SET
    status = v_target_status,
    expires_at = v_reserva_expira_at,
    dados_candidato = coalesce(dados_candidato, '{}'::jsonb) ||
      jsonb_build_object(
        'aprovacao_obs', p_observacao,
        'aprovada_at', now(),
        'reserva_expira_at', v_reserva_expira_at,
        'reserva_expiracao_horas', v_reserva_expiracao_horas
      ),
    updated_at = now()
  WHERE id = p_candidatura_id
    AND escola_id = v_tenant;

  RETURN p_candidatura_id;
END;
$$;
GRANT EXECUTE ON FUNCTION public.admissao_submit(uuid,uuid,text), public.admissao_approve(uuid,uuid,text) TO authenticated;

-- Same contract, stable synthetic price ID across preparation/finalization.
CREATE OR REPLACE FUNCTION public.financeiro_resolver_preco_v1(uuid,integer,uuid,uuid)
RETURNS TABLE(id uuid,curso_id uuid,classe_id uuid,valor_matricula numeric,valor_mensalidade numeric,dia_vencimento integer)
LANGUAGE sql AS $$SELECT '70000000-0000-0000-0000-000000000001'::uuid,$3,$4,4000::numeric,30000::numeric,5$$;
CREATE ROLE service_role NOLOGIN BYPASSRLS;
GRANT USAGE ON SCHEMA public,auth TO service_role;
GRANT INSERT,SELECT ON public.candidaturas TO service_role;
GRANT EXECUTE ON FUNCTION auth.uid(),public.klasse_auth_session_live() TO service_role;
