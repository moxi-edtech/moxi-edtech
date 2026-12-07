-- Operator-only transaction template, NEVER run unattended or as a historical migration.
-- Prepare a reviewed manifest of ONE retained ID for each conflicting scope,
-- including a fingerprint of every complete source row. No default choice.
-- In psql: BEGIN; CREATE TEMP TABLE pricing_scope_approval (... see below);
-- INSERT the approved manifest, then include this file. Inspect before COMMIT.
-- Manifest schema:
-- CREATE TEMP TABLE pricing_scope_approval (keep_id uuid PRIMARY KEY, scope_digest text NOT NULL, reason text NOT NULL CHECK(length(btrim(reason))>=10));
-- Digest: md5(jsonb_agg(to_jsonb(f) ORDER BY f.id)::text) grouped by escola_id,ano_letivo,curso_id,classe_id.
-- Export the complete rows to restricted evidence storage before approval.
SET LOCAL lock_timeout='3s';
LOCK TABLE public.financeiro_tabelas IN ACCESS EXCLUSIVE MODE;
LOCK TABLE public.mensalidades IN SHARE ROW EXCLUSIVE MODE;
DO $$
DECLARE v_group record; v_keep uuid; v_reason text; v_digest text; v_count integer;
BEGIN
 IF NOT EXISTS(SELECT 1 FROM pg_trigger WHERE tgrelid='public.financeiro_tabelas'::regclass AND tgname='trg_audit_dml_complete' AND tgenabled IN ('O','A')) THEN
   RAISE EXCEPTION 'PRICING_AUDIT_TRIGGER_REQUIRED';
 END IF;
 FOR v_group IN SELECT escola_id,ano_letivo,curso_id,classe_id,array_agg(id ORDER BY id) ids,
  md5(jsonb_agg(to_jsonb(f) ORDER BY id)::text) digest
  FROM public.financeiro_tabelas f GROUP BY 1,2,3,4 HAVING count(*)>1
 LOOP
  SELECT count(*) INTO v_count FROM pg_temp.pricing_scope_approval WHERE keep_id=ANY(v_group.ids);
  IF v_count<>1 THEN RAISE EXCEPTION 'PRICING_EXPLICIT_APPROVAL_REQUIRED'; END IF;
  SELECT keep_id,scope_digest,reason INTO STRICT v_keep,v_digest,v_reason
    FROM pg_temp.pricing_scope_approval WHERE keep_id=ANY(v_group.ids);
  IF v_digest IS DISTINCT FROM v_group.digest OR length(btrim(coalesce(v_reason,'')))<10 THEN
    RAISE EXCEPTION 'PRICING_APPROVAL_STALE';
  END IF;
  IF EXISTS(SELECT 1 FROM public.mensalidades WHERE tabela_id=ANY(v_group.ids) AND tabela_id<>v_keep) THEN
    RAISE EXCEPTION 'PRICING_REFERENCED_RULE_REQUIRES_SEPARATE_REVIEW';
  END IF;
  -- Existing audit trigger records old rows; no issued charge is touched.
  DELETE FROM public.financeiro_tabelas WHERE id=ANY(v_group.ids) AND id<>v_keep;
  GET DIAGNOSTICS v_count=ROW_COUNT;
  IF v_count<>cardinality(v_group.ids)-1 THEN RAISE EXCEPTION 'PRICING_RECONCILIATION_COUNT_MISMATCH'; END IF;
 END LOOP;
 IF EXISTS(SELECT 1 FROM public.financeiro_tabelas GROUP BY escola_id,ano_letivo,curso_id,classe_id HAVING count(*)>1) THEN
  RAISE EXCEPTION 'PRICING_RECONCILIATION_REQUIRED';
 END IF;
END $$;
-- Install the unique constraint in THIS SAME transaction, before releasing locks.
ALTER TABLE public.financeiro_tabelas DROP CONSTRAINT financeiro_tabelas_escola_id_ano_letivo_curso_id_classe_id_key;
ALTER TABLE public.financeiro_tabelas ADD CONSTRAINT financeiro_tabelas_escola_id_ano_letivo_curso_id_classe_id_key
 UNIQUE NULLS NOT DISTINCT (escola_id,ano_letivo,curso_id,classe_id);
-- No COMMIT here: operator must validate the audited result first.
