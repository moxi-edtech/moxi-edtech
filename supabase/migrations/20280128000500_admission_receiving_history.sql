BEGIN;
-- Read-only projection. Existing manual history and ledger remain the writers' sources.
-- Do not reinterpret an enrolment status as a financial settlement.
CREATE VIEW public.vw_recebimentos_historico_unificado_v1
WITH (security_invoker=true) AS
WITH scope AS (
  SELECT public.current_tenant_escola_id() AS escola_id
  WHERE auth.uid() IS NOT NULL
    AND public.klasse_auth_session_live()
    AND public.user_has_role_in_school(public.current_tenant_escola_id(),
       ARRAY['secretaria','financeiro','secretaria_financeiro','admin_financeiro','admin_escola','admin','staff_admin'])
), admission_rows AS (
  SELECT p.id,p.escola_id,p.aluno_id,p.status,p.valor_pago,p.created_at,p.settled_at,p.reference,p.evidence_url,p.meta,
    m.id AS matricula_id,
    coalesce(nullif(p.meta->>'batch_idempotency_key',''),p.id::text) AS operation_key,
    CASE WHEN pg_input_is_valid(p.meta->>'valor_total','numeric')
          AND p.meta->>'valor_total' ~ '^[0-9]+([.][0-9]+)?$'
         THEN (p.meta->>'valor_total')::numeric END AS expected_total
  FROM public.pagamentos p
  JOIN scope s ON s.escola_id=p.escola_id
  JOIN public.matriculas m ON m.escola_id=p.escola_id AND m.aluno_id=p.aluno_id
    AND m.id=CASE WHEN pg_input_is_valid(p.meta->>'matricula_id','uuid') THEN (p.meta->>'matricula_id')::uuid END
  WHERE p.meta->>'origem'='admissao'
), admission_groups AS (
  SELECT r.escola_id,r.aluno_id,r.matricula_id,r.operation_key,
    (array_agg(r.id ORDER BY r.id))[1] AS pagamento_id,
    count(*)::integer AS quantidade_itens,sum(r.valor_pago)::numeric AS valor_declarado,
    max(r.reference) AS reference,max(r.created_at) AS registado_em,
    CASE WHEN bool_and(r.status='settled' AND r.settled_at IS NOT NULL) THEN max(r.settled_at) END AS decidido_em,
    CASE WHEN bool_and(r.status='settled') AND count(r.expected_total)=count(*)
               AND min(r.expected_total)=max(r.expected_total)
               AND sum(r.valor_pago)=max(r.expected_total) THEN 'approved'
         WHEN bool_and(r.status='rejected') THEN 'rejected'
         WHEN bool_and(r.status='pending') THEN 'other'
         WHEN bool_or(r.status='settled') THEN 'mixed'
         ELSE 'other' END::text AS estado,
    CASE WHEN count(r.evidence_url)=count(*) AND count(DISTINCT r.evidence_url)=1 THEN max(r.evidence_url) END AS proof_locator
  FROM admission_rows r GROUP BY r.escola_id,r.aluno_id,r.matricula_id,r.operation_key
)
SELECT h.pagamento_id,h.escola_id,h.aluno_id,h.aluno_nome,h.tipo_entidade,h.quantidade_itens,h.valor_declarado,
  h.competencias,h.servico_nome,h.reference,h.enviado_em,h.decidido_em,h.registado_em,h.estado,
  NULL::uuid AS candidatura_id,true AS proof_available
FROM public.vw_recebimentos_manuais_historico h JOIN scope s ON s.escola_id=h.escola_id
-- Admission batch instalments already participate in the grouped checkout below.
WHERE NOT EXISTS(SELECT 1 FROM admission_rows r WHERE r.id=h.pagamento_id AND r.escola_id=h.escola_id)
UNION ALL
SELECT g.pagamento_id,g.escola_id,g.aluno_id,
  coalesce(nullif(a.nome_completo,''),nullif(a.nome,''),'Aluno não disponível'),
  'matricula'::text,g.quantidade_itens,g.valor_declarado,
  NULL::text[],'Matrícula'::text,g.reference,
  NULL::timestamptz,g.decidido_em,g.registado_em,g.estado,c.id,
  coalesce(g.proof_locator IS NOT NULL AND g.proof_locator IN
    (c.dados_candidato->'pagamento'->>'comprovativo_path',c.dados_candidato->'pagamento'->>'comprovativo_url'),false)
FROM admission_groups g
LEFT JOIN public.alunos a ON a.escola_id=g.escola_id AND a.id=g.aluno_id
LEFT JOIN LATERAL (
  SELECT ca.id,ca.dados_candidato FROM public.candidaturas ca
  WHERE ca.escola_id=g.escola_id AND ca.aluno_id=g.aluno_id AND ca.matricula_id=g.matricula_id
  ORDER BY ca.id LIMIT 1
) c ON true
UNION ALL
SELECT l.id,l.escola_id,c.aluno_id,coalesce(nullif(c.nome_candidato,''),'Candidato sem nome'),
  'matricula'::text,1,
  NULL::numeric,NULL::text[],'Matrícula'::text,NULL::text,NULL::timestamptz,
  l.created_at,l.created_at,'rejected'::text,c.id,false
FROM public.candidaturas_status_log l
JOIN scope s ON s.escola_id=l.escola_id
JOIN public.candidaturas c ON c.escola_id=l.escola_id AND c.id=l.candidatura_id
WHERE l.metadata->>'origem'='financeiro_candidaturas_rejeitar'
  AND l.from_status IN ('aguardando_pagamento','aguardando_compensacao')
  AND l.to_status='rejeitada';
REVOKE ALL ON public.vw_recebimentos_historico_unificado_v1 FROM PUBLIC,anon,authenticated;
GRANT SELECT ON public.vw_recebimentos_historico_unificado_v1 TO authenticated;
COMMENT ON VIEW public.vw_recebimentos_historico_unificado_v1 IS
  'Histórico escolar por operação de recebimento; nenhuma liquidação é inferida da matrícula. Valores e datas históricas desconhecidos permanecem NULL.';
COMMIT;
