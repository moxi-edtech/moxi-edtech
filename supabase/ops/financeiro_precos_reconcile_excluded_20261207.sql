-- One-off production reconciliation. Operator must run within an explicit transaction.
-- No active price amount is changed. Archive entire snapshots in existing audit_logs.
SET LOCAL lock_timeout='2s';
SET LOCAL statement_timeout='20s';
LOCK TABLE public.escolas,public.configuracoes_financeiro,public.matriculas,public.candidaturas,public.servico_pedidos,public.pagamento_intents,public.pagamentos,public.mensalidades IN SHARE MODE;
LOCK TABLE public.financeiro_tabelas IN SHARE ROW EXCLUSIVE MODE;
CREATE TEMP TABLE pr586_archive ON COMMIT DROP AS
SELECT f.id,f.escola_id,to_jsonb(f) snapshot,
 CASE WHEN e.status='excluida' THEN 'Regra de escola excluída; preçário requer confirmação antes de eventual reactivação.'
 ELSE 'Regra geral redundante: vencimento divergente da política financeira vigente.' END reason
FROM public.financeiro_tabelas f JOIN public.escolas e ON e.id=f.escola_id
WHERE (e.nome='Escola Graciano' AND e.status='excluida' AND f.ano_letivo=2025 AND f.curso_id IS NULL AND f.classe_id IS NULL)
 OR (e.nome='Colegio Teste II' AND e.status='excluida' AND f.ano_letivo=2025 AND f.id='2a94bfce-74d1-4a96-a79a-fec48ab315b6' AND f.valor_mensalidade=-1)
 OR (e.nome='Escola KLASSE' AND e.status='ativa' AND f.id='c3c7151a-10ed-4c89-82b1-74d0cc2e8324' AND f.ano_letivo=2026 AND f.curso_id IS NULL AND f.classe_id IS NULL AND f.dia_vencimento=10);
DO $validate$
DECLARE n integer;
BEGIN
 IF (SELECT count(*) FROM pg_temp.pr586_archive)<>29 THEN RAISE EXCEPTION 'ARCHIVE_SCOPE_CHANGED'; END IF;
 IF (SELECT md5(jsonb_agg(a.snapshot ORDER BY a.id)::text) FROM pg_temp.pr586_archive a JOIN public.escolas e ON e.id=a.escola_id WHERE e.nome='Escola Graciano') IS DISTINCT FROM '6cfcdccff12c301e1854e564db17ecd8' THEN RAISE EXCEPTION 'GRACIANO_SNAPSHOT_CHANGED'; END IF;
 IF (SELECT md5(jsonb_agg(a.snapshot ORDER BY a.id)::text) FROM pg_temp.pr586_archive a JOIN public.escolas e ON e.id=a.escola_id WHERE e.nome='Colegio Teste II') IS DISTINCT FROM '62c48dac4270eb1b954994ba229f26f5' THEN RAISE EXCEPTION 'TESTE_SNAPSHOT_CHANGED'; END IF;
 IF (SELECT md5(jsonb_agg(to_jsonb(f) ORDER BY f.id)::text) FROM public.financeiro_tabelas f JOIN public.escolas e ON e.id=f.escola_id WHERE e.nome='Escola KLASSE' AND f.ano_letivo=2026 AND f.curso_id IS NULL AND f.classe_id IS NULL) IS DISTINCT FROM 'f31eea20895d2b794f6ba47050b95698' THEN RAISE EXCEPTION 'KLASSE_SNAPSHOT_CHANGED'; END IF;
 IF EXISTS(SELECT 1 FROM public.escolas e WHERE e.nome IN ('Escola Graciano','Colegio Teste II') AND (e.status<>'excluida' OR EXISTS(SELECT 1 FROM public.matriculas m WHERE m.escola_id=e.id AND m.ativo) OR EXISTS(SELECT 1 FROM public.mensalidades m WHERE m.escola_id=e.id))) THEN RAISE EXCEPTION 'EXCLUDED_SCHOOL_REACTIVATED_OR_FINANCIALLY_ACTIVE'; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.financeiro_tabelas keep JOIN public.financeiro_tabelas old ON old.escola_id=keep.escola_id JOIN public.configuracoes_financeiro cf ON cf.escola_id=keep.escola_id WHERE keep.id='ee68278c-f53d-4540-b93d-f51e6bbe7d53' AND old.id='c3c7151a-10ed-4c89-82b1-74d0cc2e8324' AND cf.dia_vencimento_padrao=5 AND keep.dia_vencimento=5 AND (to_jsonb(keep)-ARRAY['id','dia_vencimento','created_at','updated_at','updated_by'])=(to_jsonb(old)-ARRAY['id','dia_vencimento','created_at','updated_at','updated_by'])) THEN RAISE EXCEPTION 'KLASSE_POLICY_OR_AMOUNTS_CHANGED'; END IF;
 IF EXISTS(SELECT 1 FROM pg_temp.pr586_archive a WHERE
 EXISTS(SELECT 1 FROM public.mensalidades x WHERE x.tabela_id=a.id OR (x.escola_id=a.escola_id AND strpos(to_jsonb(x)::text,a.id::text)>0))
 OR EXISTS(SELECT 1 FROM public.candidaturas x WHERE x.escola_id=a.escola_id AND strpos(to_jsonb(x)::text,a.id::text)>0)
 OR EXISTS(SELECT 1 FROM public.servico_pedidos x WHERE x.escola_id=a.escola_id AND strpos(to_jsonb(x)::text,a.id::text)>0)
 OR EXISTS(SELECT 1 FROM public.pagamento_intents x WHERE x.escola_id=a.escola_id AND strpos(to_jsonb(x)::text,a.id::text)>0)
 OR EXISTS(SELECT 1 FROM public.pagamentos x WHERE x.escola_id=a.escola_id AND strpos(to_jsonb(x)::text,a.id::text)>0)) THEN RAISE EXCEPTION 'PRICE_REFERENCE_FOUND'; END IF;
 IF NOT EXISTS(SELECT 1 FROM pg_trigger WHERE tgrelid='public.financeiro_tabelas'::regclass AND tgname='trg_audit_dml_complete' AND tgenabled IN('O','A')) THEN RAISE EXCEPTION 'PRICE_AUDIT_REQUIRED'; END IF;
 INSERT INTO public.audit_logs(escola_id,actor_role,portal,action,entity,entity_id,details,before,acao,tabela,registro_id,meta)
 SELECT escola_id,'system','financeiro','PRICING_RULE_ARCHIVED','financeiro_tabelas',id::text,jsonb_build_object('operation','PR586_RECONCILIATION_20261207','reason',reason,'retained_rule_id',CASE WHEN id='c3c7151a-10ed-4c89-82b1-74d0cc2e8324' THEN 'ee68278c-f53d-4540-b93d-f51e6bbe7d53' ELSE NULL END),snapshot,'PRICING_RULE_ARCHIVED','financeiro_tabelas',id::text,jsonb_build_object('operation','PR586_RECONCILIATION_20261207') FROM pg_temp.pr586_archive;
 DELETE FROM public.financeiro_tabelas f USING pg_temp.pr586_archive a WHERE f.id=a.id AND to_jsonb(f)=a.snapshot;
 GET DIAGNOSTICS n=ROW_COUNT;
 IF n<>29 THEN RAISE EXCEPTION 'ARCHIVE_ROW_COUNT_CHANGED'; END IF;
 IF EXISTS(SELECT 1 FROM pg_temp.pr586_archive a WHERE NOT EXISTS(SELECT 1 FROM public.audit_logs l WHERE l.entity='financeiro_tabelas' AND l.entity_id=a.id::text AND l.action='PRICING_RULE_ARCHIVED' AND l.before=a.snapshot AND l.details->>'operation'='PR586_RECONCILIATION_20261207') OR NOT EXISTS(SELECT 1 FROM public.audit_logs l WHERE l.entity='financeiro_tabelas' AND l.entity_id=a.id::text AND l.action='DELETE' AND l.before=a.snapshot)) THEN RAISE EXCEPTION 'ARCHIVE_SNAPSHOT_OR_DML_AUDIT_MISSING'; END IF;
 IF EXISTS(SELECT 1 FROM public.financeiro_tabelas GROUP BY escola_id,ano_letivo,curso_id,classe_id HAVING count(*)>1) OR EXISTS(SELECT 1 FROM public.financeiro_tabelas WHERE valor_mensalidade<0 OR valor_matricula<0 OR valor_confirmacao<0) THEN RAISE EXCEPTION 'PRICING_CONFLICT_REMAINS'; END IF;
END $validate$;
SELECT count(*) AS archived_rules FROM pg_temp.pr586_archive;
-- Explicit COMMIT only after reviewing evidence. Do not replay.
