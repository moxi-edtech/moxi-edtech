-- Candidate only; never apply by itself in production. Exact installed baseline
-- audited 2026-12-05. Preserve the existing financial/historical calculations.
BEGIN;
DO $gate$
BEGIN
  IF (SELECT md5(prosrc) FROM pg_proc WHERE oid=to_regprocedure('public.get_aluno_dossier(uuid,uuid)')) IS DISTINCT FROM 'ab9158f0254752bb5b6f792c725f965e'
    OR (SELECT md5(prosrc) FROM pg_proc WHERE oid=to_regprocedure('public.get_aluno_dossier_contextual(uuid,uuid,integer)')) IS DISTINCT FROM 'b63124c2ac8c55677f39bf0db1c5bb41'
  THEN RAISE EXCEPTION 'STUDENT_DOSSIER_BASELINE_CHANGED: reconcile installed definitions before rollout'; END IF;
END $gate$;
CREATE OR REPLACE FUNCTION public.get_aluno_dossier(p_escola_id uuid, p_aluno_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_aluno jsonb;
  v_matriculas jsonb;
  v_financeiro jsonb;
  v_ano_letivo int;
  v_matricula_ativa jsonb;
  v_matricula_ativa_id uuid;
BEGIN
  -- The RPC is called directly by authenticated clients. HTTP guards alone do
  -- not protect it. Use live profile/membership, not the claimed role in JWT.
  IF auth.uid() IS NULL OR p_escola_id IS NULL OR p_aluno_id IS NULL
    OR NOT EXISTS (
      SELECT 1 FROM public.profiles p
      WHERE p.user_id = auth.uid() AND p.deleted_at IS NULL
    )
    OR NOT (
      EXISTS (
        SELECT 1 FROM public.profiles p
        WHERE p.user_id = auth.uid() AND p.deleted_at IS NULL
          AND p.role::text IN ('super_admin','global_admin')
      )
      OR (
        public.current_tenant_escola_id() IS NOT DISTINCT FROM p_escola_id
        AND EXISTS (
          SELECT 1 FROM public.escola_users eu
          WHERE eu.user_id = auth.uid() AND eu.escola_id = p_escola_id
            AND eu.papel IN ('secretaria','secretaria_financeiro','admin_financeiro',
              'admin','admin_escola','staff_admin','diretor','admin_secretaria',
              'admin_secretario','financeiro')
        )
      )
    )
  THEN
    RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE = '42501';
  END IF;

  -- Explicit fields consumed by the existing dossier and Balcao. Do not
  -- serialize arbitrary JSON, identity internals, or future columns.
  SELECT jsonb_build_object(
    'id', a.id, 'escola_id', a.escola_id, 'nome', a.nome,
    'nome_completo', a.nome_completo, 'foto_url', a.foto_url,
    'status', a.status, 'numero_processo', a.numero_processo,
    'bi_numero', a.bi_numero, 'data_nascimento', a.data_nascimento,
    'encarregado_nome', a.encarregado_nome, 'responsavel', a.responsavel,
    'encarregado_telefone', a.encarregado_telefone,
    'telefone_responsavel', a.telefone_responsavel,
    'responsavel_contato', a.responsavel_contato,
    'endereco', a.endereco, 'provincia', a.provincia
  ) INTO v_aluno
  FROM public.alunos a
  WHERE a.id = p_aluno_id
    AND a.escola_id = p_escola_id;

  IF v_aluno IS NULL THEN
    RETURN NULL;
  END IF;

  SELECT al.ano
    INTO v_ano_letivo
  FROM public.anos_letivos al
  WHERE al.escola_id = p_escola_id
    AND al.ativo = true
  ORDER BY al.ano DESC NULLS LAST
  LIMIT 1;

  SELECT m.id, row_to_json(m.*)
    INTO v_matricula_ativa_id, v_matricula_ativa
  FROM (
    SELECT
      m.id,
      m.ano_letivo,
      m.status,
      m.data_matricula,
      m.numero_matricula,
      t.id AS turma_id,
      t.nome AS turma,
      t.turno,
      t.turma_codigo,
      t.turma_code,
      c.nome AS classe,
      t.ano_letivo AS turma_ano_letivo,
      cu.nome AS curso,
      COALESCE(cu.codigo, cu.course_code) AS curso_codigo
    FROM public.matriculas m
    LEFT JOIN public.turmas t ON t.id = m.turma_id
    LEFT JOIN public.classes c ON c.id = t.classe_id
    LEFT JOIN public.cursos cu ON cu.id = t.curso_id
    WHERE m.aluno_id = p_aluno_id
      AND m.escola_id = p_escola_id
      AND m.status IN ('ativo', 'ativa', 'active')
      AND (v_ano_letivo IS NULL OR m.ano_letivo = v_ano_letivo)
    ORDER BY m.data_matricula DESC NULLS LAST
    LIMIT 1
  ) m;

  SELECT jsonb_agg(row_to_json(m.*) ORDER BY m.ano_letivo DESC, m.data_matricula DESC)
    INTO v_matriculas
  FROM (
    SELECT
      m.id,
      m.ano_letivo,
      m.status,
      m.data_matricula,
      m.numero_matricula,
      t.id AS turma_id,
      t.nome AS turma,
      t.turno,
      t.turma_codigo,
      t.turma_code,
      c.nome AS classe,
      t.ano_letivo AS turma_ano_letivo,
      cu.nome AS curso,
      COALESCE(cu.codigo, cu.course_code) AS curso_codigo
    FROM public.matriculas m
    LEFT JOIN public.turmas t ON t.id = m.turma_id
    LEFT JOIN public.classes c ON c.id = t.classe_id
    LEFT JOIN public.cursos cu ON cu.id = t.curso_id
    WHERE m.aluno_id = p_aluno_id
      AND m.escola_id = p_escola_id
    ORDER BY m.ano_letivo DESC, m.data_matricula DESC NULLS LAST
  ) m;

  SELECT jsonb_build_object(
    'total_previsto', COALESCE(SUM(m.valor_previsto), 0),
    'total_pago', COALESCE(SUM(m.valor_pago_total), 0),
    'total_em_atraso', COALESCE(SUM(
      CASE
        WHEN m.status <> 'pago' AND m.data_vencimento < CURRENT_DATE
        THEN (m.valor_previsto - m.valor_pago_total)
        ELSE 0
      END
    ), 0),
    'mensalidades', COALESCE(jsonb_agg(jsonb_build_object(
      'id', m.id,
      'mes', m.mes_referencia,
      'ano', m.ano_referencia,
      'valor', m.valor_previsto,
      'pago', m.valor_pago_total,
      'status', m.status,
      'vencimento', m.data_vencimento,
      'pago_em', m.data_pagamento_efetiva
    ) ORDER BY m.ano_referencia DESC, m.mes_referencia DESC), '[]'::jsonb)
  )
  INTO v_financeiro
  FROM public.mensalidades m
  WHERE m.escola_id = p_escola_id
    AND (
      m.aluno_id = p_aluno_id
      OR EXISTS (
        SELECT 1
        FROM public.matriculas mat
        WHERE mat.id = m.matricula_id
          AND mat.escola_id = p_escola_id
          AND mat.aluno_id = p_aluno_id
      )
    );

  RETURN jsonb_build_object(
    'perfil', v_aluno,
    'historico', COALESCE(v_matriculas, '[]'::jsonb),
    'matricula_ativa', v_matricula_ativa,
    'ano_letivo_ativo', v_ano_letivo,
    'financeiro', COALESCE(v_financeiro, '{}'::jsonb)
  );
END;
$function$;
REVOKE ALL ON FUNCTION public.get_aluno_dossier(uuid,uuid) FROM PUBLIC,anon;
REVOKE ALL ON FUNCTION public.get_aluno_dossier_contextual(uuid,uuid,integer) FROM PUBLIC,anon;
COMMIT;
