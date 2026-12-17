-- Incremental after 20280109000000: grouped history and scoped proof reads.
-- No payment mutations or changes to canonical financial validators.
BEGIN;
CREATE VIEW public.vw_recebimentos_manuais_historico WITH (security_invoker=true) AS
WITH raw AS (
 SELECT p.escola_id,p.aluno_id,p.id,'mensalidade'::text AS tipo_entidade,
  COALESCE(NULLIF(p.meta->>'lote_id',''),p.id::text) AS operation_key,
  p.evidence_url,p.status,p.valor_pago AS valor,p.created_at,p.settled_at,
  p.meta, m.ano_referencia::text||'-'||lpad(m.mes_referencia::text,2,'0') AS competencia,
  NULL::text AS servico_nome,p.reference
 FROM public.pagamentos p
 LEFT JOIN public.mensalidades m ON m.id=p.mensalidade_id AND m.escola_id=p.escola_id AND m.aluno_id=p.aluno_id
 WHERE p.mensalidade_id IS NOT NULL AND NULLIF(p.evidence_url,'') IS NOT NULL
 AND p.escola_id=public.current_tenant_escola_id() AND public.user_has_role_in_school(p.escola_id,ARRAY['secretaria','financeiro','secretaria_financeiro','admin_financeiro','admin_escola','admin','staff_admin'])
 UNION ALL
 SELECT pi.escola_id,pi.aluno_id,pi.id,'servico',pi.id::text,
 pi.evidence_url,pi.status,pi.amount,pi.created_at,pi.settled_at,pi.meta,NULL::text,sp.servico_nome,pi.reference
 FROM public.pagamento_intents pi
 LEFT JOIN public.servico_pedidos sp ON sp.id=pi.servico_pedido_id AND sp.escola_id=pi.escola_id AND sp.aluno_id=pi.aluno_id
 WHERE NULLIF(pi.evidence_url,'') IS NOT NULL
 AND pi.escola_id=public.current_tenant_escola_id() AND public.user_has_role_in_school(pi.escola_id,ARRAY['secretaria','financeiro','secretaria_financeiro','admin_financeiro','admin_escola','admin','staff_admin'])
), dated AS (
 SELECT raw.*,COALESCE(CASE WHEN meta->'comprovativo'->>'resubmitted_at' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}[T ][0-9]{2}:[0-9]{2}:[0-9]{2}.*(Z|[+-][0-9]{2}(:?[0-9]{2})?)$' AND pg_input_is_valid(meta->'comprovativo'->>'resubmitted_at','timestamp with time zone') THEN (meta->'comprovativo'->>'resubmitted_at')::timestamptz END,CASE WHEN meta->>'submitted_at' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}[T ][0-9]{2}:[0-9]{2}:[0-9]{2}.*(Z|[+-][0-9]{2}(:?[0-9]{2})?)$' AND pg_input_is_valid(meta->>'submitted_at','timestamp with time zone') THEN (meta->>'submitted_at')::timestamptz END) AS enviado_em,
 CASE WHEN status='settled' THEN COALESCE(settled_at,CASE WHEN meta->'validacao'->>'validated_at' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}[T ][0-9]{2}:[0-9]{2}:[0-9]{2}.*(Z|[+-][0-9]{2}(:?[0-9]{2})?)$' AND pg_input_is_valid(meta->'validacao'->>'validated_at','timestamp with time zone') THEN (meta->'validacao'->>'validated_at')::timestamptz END,CASE WHEN meta->>'validated_at' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}[T ][0-9]{2}:[0-9]{2}:[0-9]{2}.*(Z|[+-][0-9]{2}(:?[0-9]{2})?)$' AND pg_input_is_valid(meta->>'validated_at','timestamp with time zone') THEN (meta->>'validated_at')::timestamptz END)
 WHEN status IN ('rejected','failed') THEN COALESCE(CASE WHEN meta->'validacao'->>'validated_at' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}[T ][0-9]{2}:[0-9]{2}:[0-9]{2}.*(Z|[+-][0-9]{2}(:?[0-9]{2})?)$' AND pg_input_is_valid(meta->'validacao'->>'validated_at','timestamp with time zone') THEN (meta->'validacao'->>'validated_at')::timestamptz END,CASE WHEN meta->>'validated_at' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}[T ][0-9]{2}:[0-9]{2}:[0-9]{2}.*(Z|[+-][0-9]{2}(:?[0-9]{2})?)$' AND pg_input_is_valid(meta->>'validated_at','timestamp with time zone') THEN (meta->>'validated_at')::timestamptz END) END AS decidido_em,
 CASE WHEN status='settled' THEN 'approved'
 WHEN status='rejected' OR (status='failed' AND NULLIF(meta->>'reject_reason','') IS NOT NULL) THEN 'rejected'
 WHEN status='pending' THEN 'pending' ELSE 'other' END AS decision
 FROM raw
), grouped AS (
 SELECT escola_id,aluno_id,tipo_entidade,operation_key,evidence_url,
 (array_agg(id ORDER BY id))[1] AS pagamento_id,
 count(*)::integer AS quantidade_itens,sum(valor) AS valor_declarado,
 array_agg(DISTINCT competencia ORDER BY competencia) FILTER(WHERE competencia IS NOT NULL) AS competencias,
 max(servico_nome) AS servico_nome,max(reference) AS reference,
 CASE WHEN count(enviado_em)=count(*) THEN min(enviado_em) END AS enviado_em,
 CASE WHEN count(decidido_em)=count(*) THEN max(decidido_em) END AS decidido_em,
 max(created_at) AS registado_em,
 CASE WHEN bool_and(decision='approved') THEN 'approved'
 WHEN bool_and(decision='rejected') THEN 'rejected'
 WHEN bool_and(decision='other') THEN 'other' ELSE 'mixed' END AS estado
 FROM dated GROUP BY escola_id,aluno_id,tipo_entidade,operation_key,evidence_url
 HAVING bool_or(decision<>'pending')
)
SELECT g.pagamento_id,g.escola_id,g.aluno_id,g.tipo_entidade,g.quantidade_itens,g.valor_declarado,g.competencias,g.servico_nome,g.reference,g.enviado_em,g.decidido_em,g.registado_em,g.estado,
 COALESCE(NULLIF(a.nome_completo,''),NULLIF(a.nome,''),'Aluno não disponível') AS aluno_nome
FROM grouped g LEFT JOIN public.alunos a ON a.id=g.aluno_id AND a.escola_id=g.escola_id;
REVOKE ALL ON public.vw_recebimentos_manuais_historico FROM PUBLIC,anon;
GRANT SELECT ON public.vw_recebimentos_manuais_historico TO authenticated,service_role;
CREATE VIEW public.vw_recebimentos_manuais_datas WITH (security_invoker=true) AS
SELECT q.*,
 CASE WHEN q.comprovante_url IS NULL THEN NULL::timestamptz
 ELSE COALESCE(CASE WHEN p.meta->'comprovativo'->>'resubmitted_at' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}[T ][0-9]{2}:[0-9]{2}:[0-9]{2}.*(Z|[+-][0-9]{2}(:?[0-9]{2})?)$' AND pg_input_is_valid(p.meta->'comprovativo'->>'resubmitted_at','timestamp with time zone') THEN (p.meta->'comprovativo'->>'resubmitted_at')::timestamptz END,CASE WHEN p.meta->>'submitted_at' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}[T ][0-9]{2}:[0-9]{2}:[0-9]{2}.*(Z|[+-][0-9]{2}(:?[0-9]{2})?)$' AND pg_input_is_valid(p.meta->>'submitted_at','timestamp with time zone') THEN (p.meta->>'submitted_at')::timestamptz END,CASE WHEN pi.meta->>'submitted_at' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}[T ][0-9]{2}:[0-9]{2}:[0-9]{2}.*(Z|[+-][0-9]{2}(:?[0-9]{2})?)$' AND pg_input_is_valid(pi.meta->>'submitted_at','timestamp with time zone') THEN (pi.meta->>'submitted_at')::timestamptz END) END AS comprovativo_enviado_em
FROM public.vw_recebimentos_manuais q
LEFT JOIN public.pagamentos p ON q.tipo_entidade='mensalidade' AND p.id=q.pagamento_id AND p.escola_id=q.escola_id AND p.aluno_id=q.aluno_id
LEFT JOIN public.pagamento_intents pi ON q.tipo_entidade='servico' AND pi.id=q.pagamento_id AND pi.escola_id=q.escola_id AND pi.aluno_id=q.aluno_id;
REVOKE ALL ON public.vw_recebimentos_manuais_datas FROM PUBLIC,anon;
GRANT SELECT ON public.vw_recebimentos_manuais_datas TO authenticated,service_role;

-- Existing SELECT policies are permissive and tenant-only on payments/Storage.
-- Intersect them with finance authority or the actual student/guardian relationship.
-- Existing cross-school policies remain in force. Verify legitimate non-K12 flows before deployment.
CREATE POLICY manual_payment_evidence_read_scope ON public.pagamentos AS RESTRICTIVE FOR SELECT TO authenticated
USING (evidence_url IS NULL OR public.check_super_admin_role() OR
 public.user_has_role_in_school(escola_id,ARRAY['secretaria','financeiro','secretaria_financeiro','admin_financeiro','admin_escola','admin','staff_admin']) OR (escola_id=public.current_tenant_escola_id() AND public.portal_user_can_access_aluno(aluno_id)));
CREATE POLICY manual_intent_evidence_read_scope ON public.pagamento_intents AS RESTRICTIVE FOR SELECT TO authenticated
USING (evidence_url IS NULL OR public.check_super_admin_role() OR
 public.user_has_role_in_school(escola_id,ARRAY['secretaria','financeiro','secretaria_financeiro','admin_financeiro','admin_escola','admin','staff_admin']) OR (escola_id=public.current_tenant_escola_id() AND public.portal_user_can_access_aluno(aluno_id)));
CREATE POLICY billing_proof_student_read_scope ON storage.objects AS RESTRICTIVE FOR SELECT TO authenticated
USING (bucket_id<>'billing-proofs' OR public.check_super_admin_role() OR (
 (storage.foldername(name))[1]=public.current_tenant_escola_id()::text AND (
 public.user_has_role_in_school(public.current_tenant_escola_id(),ARRAY['secretaria','financeiro','secretaria_financeiro','admin_financeiro','admin_escola','admin','staff_admin']) OR
 CASE WHEN (storage.foldername(name))[2] ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
 THEN public.portal_user_can_access_aluno(((storage.foldername(name))[2])::uuid) AND EXISTS (
 SELECT 1 FROM public.alunos a WHERE a.id=((storage.foldername(name))[2])::uuid AND a.escola_id=public.current_tenant_escola_id())
 ELSE false END
 )));
COMMIT;
