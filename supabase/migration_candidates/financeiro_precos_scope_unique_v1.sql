-- Candidate only. Requires explicit reconciliation of conflicting historical rules.
-- Apply transactionally after approved reconciliation. No historical replay.
BEGIN;
SET LOCAL lock_timeout='3s';
LOCK TABLE public.financeiro_tabelas IN ACCESS EXCLUSIVE MODE;
DO $$
BEGIN
 IF EXISTS(SELECT 1 FROM public.financeiro_tabelas GROUP BY escola_id,ano_letivo,curso_id,classe_id HAVING count(*)>1) THEN
  RAISE EXCEPTION 'PRICING_RECONCILIATION_REQUIRED' USING ERRCODE='23514';
 END IF;
END $$;
-- Keep the existing constraint name and ON CONFLICT inference contract.
ALTER TABLE public.financeiro_tabelas DROP CONSTRAINT financeiro_tabelas_escola_id_ano_letivo_curso_id_classe_id_key;
ALTER TABLE public.financeiro_tabelas ADD CONSTRAINT financeiro_tabelas_escola_id_ano_letivo_curso_id_classe_id_key
 UNIQUE NULLS NOT DISTINCT (escola_id,ano_letivo,curso_id,classe_id);
COMMIT;
