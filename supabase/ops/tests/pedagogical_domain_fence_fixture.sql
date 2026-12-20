DO $fixture$
DECLARE rel text;
BEGIN
 FOREACH rel IN ARRAY ARRAY[
 'pagamentos','mensalidades','pagamento_intents','pagamentos_saas',
 'financeiro_agregados_familiares','financeiro_campanhas_cobranca','financeiro_cobranca_cases',
 'financeiro_cobranca_events','financeiro_cobrancas','financeiro_contratos','financeiro_estornos',
 'financeiro_fiscal_links','financeiro_itens','financeiro_lancamentos','financeiro_ledger',
 'financeiro_pagamento_alocacoes','financeiro_pagamento_reversoes','financeiro_politicas_desconto_familiar',
 'financeiro_recibo_alocacoes','financeiro_reconciliacoes_mensalidades','financeiro_tabelas',
 'financeiro_templates_cobranca','financeiro_templates_mensagem','financeiro_titulos',
 'financeiro_transacoes_importadas','notificacoes_pagamento_admin','matriculas'] LOOP
  IF to_regclass('public.'||rel) IS NULL THEN
   EXECUTE format('CREATE TABLE public.%I(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),escola_id uuid NOT NULL,payload text)',rel);
  END IF;
  EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY',rel);
  EXECUTE format('GRANT SELECT,INSERT,UPDATE,DELETE ON public.%I TO authenticated',rel);
  -- Deliberately permissive fixture to verify restrictive intersection.
  EXECUTE format('CREATE POLICY fixture_pedagogical_tenant ON public.%I FOR ALL TO authenticated USING (escola_id=public.current_tenant_escola_id()) WITH CHECK (escola_id=public.current_tenant_escola_id())',rel);
 END LOOP;
END $fixture$;
