-- Candidate only; caller MUST execute inside one transaction. No historical replay.
-- In an environment with conflicting rows, run the reviewed reconciliation
-- script in the same transaction before this candidate.
SET LOCAL lock_timeout='3s';
LOCK TABLE public.financeiro_tabelas IN ACCESS EXCLUSIVE MODE;
LOCK TABLE public.tabelas_mensalidade IN ACCESS EXCLUSIVE MODE;
DO $$
BEGIN
 IF EXISTS(SELECT 1 FROM public.financeiro_tabelas GROUP BY escola_id,ano_letivo,curso_id,classe_id HAVING count(*)>1) THEN
  RAISE EXCEPTION 'PRICING_RECONCILIATION_REQUIRED' USING ERRCODE='23514';
 END IF;
 IF EXISTS(SELECT 1 FROM public.tabelas_mensalidade) THEN
  RAISE EXCEPTION 'LEGACY_PRICES_REQUIRE_RECONCILIATION' USING ERRCODE='23514';
 END IF;
 IF EXISTS(SELECT 1 FROM public.financeiro_tabelas f WHERE
  (f.session_id IS NULL AND (SELECT count(*) FROM public.anos_letivos y WHERE y.escola_id=f.escola_id AND y.ano=f.ano_letivo)<>1)
  OR (f.session_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM public.anos_letivos y WHERE y.id=f.session_id AND y.escola_id=f.escola_id AND y.ano=f.ano_letivo))) THEN
  RAISE EXCEPTION 'PRICING_SESSION_RECONCILIATION_REQUIRED' USING ERRCODE='23514';
 END IF;
END $$;
-- Backfill identity only, never money, fiscal fields or the referenced price ID.
UPDATE public.financeiro_tabelas f SET session_id=y.id
FROM public.anos_letivos y WHERE f.session_id IS NULL AND y.escola_id=f.escola_id AND y.ano=f.ano_letivo;
-- Keep existing constraint name and ON CONFLICT inference contract.
ALTER TABLE public.financeiro_tabelas DROP CONSTRAINT financeiro_tabelas_escola_id_ano_letivo_curso_id_classe_id_key;
ALTER TABLE public.financeiro_tabelas ADD CONSTRAINT financeiro_tabelas_escola_id_ano_letivo_curso_id_classe_id_key
 UNIQUE NULLS NOT DISTINCT (escola_id,ano_letivo,curso_id,classe_id);
-- Retain old readers during transition; do not create a second source of prices.
REVOKE INSERT, UPDATE, DELETE, TRUNCATE, TRIGGER ON public.tabelas_mensalidade FROM PUBLIC,anon,authenticated,service_role;
DO $$
BEGIN
 IF EXISTS(SELECT 1 FROM public.financeiro_tabelas WHERE session_id IS NULL) THEN RAISE EXCEPTION 'PRICING_SESSION_BACKFILL_INCOMPLETE'; END IF;
 IF EXISTS(SELECT 1 FROM unnest(ARRAY['anon','authenticated','service_role']) role_name
  WHERE has_table_privilege(role_name,'public.tabelas_mensalidade','INSERT')
     OR has_table_privilege(role_name,'public.tabelas_mensalidade','UPDATE')
     OR has_table_privilege(role_name,'public.tabelas_mensalidade','DELETE')
     OR has_table_privilege(role_name,'public.tabelas_mensalidade','TRUNCATE')) THEN
  RAISE EXCEPTION 'LEGACY_PRICING_WRITE_PRIVILEGE_REMAINS';
 END IF;
END $$;
