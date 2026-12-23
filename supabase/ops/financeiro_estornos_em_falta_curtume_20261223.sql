-- Regularização pontual: 11 pagamentos anulados do Curtume cujo estorno nunca entrou na razão financeira.
-- NÃO é uma migração. Só acrescenta 11 débitos (39.000 Kz) pelo contrato canónico; não altera nem apaga nada.
-- Aborta se o conjunto não for exactamente o validado. Repetir não acrescenta nada.
-- Por omissão desfaz tudo. Para gravar, depois de autorizado: psql -v gravar=1 -v ON_ERROR_STOP=1 -f <este ficheiro>
\set ON_ERROR_STOP 1
BEGIN;
CREATE TEMP TABLE alvo (id uuid PRIMARY KEY, valor numeric NOT NULL) ON COMMIT DROP;
INSERT INTO alvo VALUES
  ('1af3e6b2-3370-4103-8ec2-bcb8477f8cf0',4000),('36c32a0b-18c7-4637-a14b-e1d68ab9e149',4000),
  ('39ba7765-8550-4019-90bf-6a8cea8d1781',4000),('57b63a3a-7b8f-48a3-a616-fcac7841e9b3',4000),
  ('e409d103-c9a4-46af-a274-5a1edad30b85',4000),('f67a904e-3f04-4bd0-a143-8cd43b746c2c',4000),
  ('fc01cf48-cd74-4626-ac9b-df6d1a4f4d4b',4000),('97dceed3-b59f-4c66-a804-a0da66c7491a',4000),
  ('61376fa8-6326-418f-b75b-469c9d888fa6',3000),('fae4e5e9-cc67-4e70-a256-47dec0f0a062',2000),
  ('87893cdd-f561-43cc-8d9e-556ba03c707f',2000);

-- Trava os pagamentos enquanto confere.
SELECT count(*) AS travados FROM (SELECT p.id FROM public.pagamentos p JOIN alvo USING (id) FOR UPDATE OF p) t;

CREATE TEMP TABLE antes ON COMMIT DROP AS
SELECT l.aluno_id, sum(CASE WHEN l.tipo='debito' THEN l.valor ELSE -l.valor END) AS saldo
FROM public.financeiro_ledger l
WHERE l.aluno_id IN (SELECT p.aluno_id FROM public.pagamentos p JOIN alvo USING (id)) GROUP BY 1;

DO $$
DECLARE r record; v_n int; v_novos int := 0;
BEGIN
  SELECT count(*) INTO v_n FROM public.pagamentos p JOIN alvo a USING (id)
  WHERE p.escola_id='3744879f-2e19-4671-8995-78604302d8c5' AND p.status='voided' AND p.valor_pago=a.valor
    AND (SELECT count(*) FROM public.financeiro_ledger l WHERE l.referencia_tabela='pagamentos' AND l.referencia_id=p.id AND l.tipo='credito' AND l.valor=a.valor)=1;
  IF v_n<>11 THEN RAISE EXCEPTION 'Conjunto diferente do validado: % de 11', v_n; END IF;
  -- Não pode haver outros casos por explicar.
  SELECT count(*) INTO v_n FROM public.pagamentos p WHERE p.status='voided' AND NOT EXISTS (SELECT 1 FROM alvo a WHERE a.id=p.id)
    AND EXISTS (SELECT 1 FROM public.financeiro_ledger l WHERE l.referencia_tabela='pagamentos' AND l.referencia_id=p.id AND l.tipo='credito')
    AND NOT EXISTS (SELECT 1 FROM public.financeiro_ledger l WHERE l.referencia_tabela='pagamentos' AND l.referencia_id=p.id AND l.tipo='debito');
  IF v_n<>0 THEN RAISE EXCEPTION 'Existem % casos fora do conjunto validado', v_n; END IF;

  FOR r IN SELECT p.* FROM public.pagamentos p JOIN alvo USING (id)
           WHERE NOT EXISTS (SELECT 1 FROM public.financeiro_ledger l WHERE l.referencia_tabela='pagamentos' AND l.referencia_id=p.id AND l.tipo='debito')
           ORDER BY p.id LOOP
    PERFORM public.fn_ledger_insert_once(r.escola_id, r.aluno_id, 'debito'::public.financeiro_tipo_transacao, 'estorno'::public.financeiro_origem,
      'pagamentos'::text, r.id, 'voided'::text, 1, format('pagamentos:%s:voided:v1', r.id), r.valor_pago::numeric,
      coalesce(r.data_pagamento, r.created_at::date), 'Reversão de pagamento liquidado'::text,
      jsonb_build_object('metodo', r.metodo, 'status', 'voided', 'regularizacao', 'estorno_em_falta_20261223'));
    INSERT INTO public.audit_logs (escola_id, action, entity, entity_id, portal, details)
    VALUES (r.escola_id, 'LEDGER_ESTORNO_REGULARIZADO', 'pagamentos', r.id::text, 'financeiro', jsonb_build_object('valor', r.valor_pago, 'regularizacao', 'estorno_em_falta_20261223'));
    v_novos := v_novos + 1;
  END LOOP;

  IF (SELECT sum(CASE WHEN l.tipo='credito' THEN l.valor ELSE -l.valor END) FROM public.financeiro_ledger l JOIN alvo a ON a.id=l.referencia_id WHERE l.referencia_tabela='pagamentos')<>0 THEN
    RAISE EXCEPTION 'Os créditos e estornos não se anulam';
  END IF;
  RAISE NOTICE 'Estornos acrescentados: %', v_novos;
END $$;

SELECT a.aluno_id, a.saldo AS antes, sum(CASE WHEN l.tipo='debito' THEN l.valor ELSE -l.valor END) AS depois
FROM antes a JOIN public.financeiro_ledger l USING (aluno_id) GROUP BY 1,2 ORDER BY 1;

\if :{?gravar}
COMMIT;
\else
ROLLBACK;
\endif
