-- Candidate only: run after financeiro_resolver_preco_v1.sql in the same transaction.
-- Replace only the resolution blocks of the installed functions. Keep existing
-- authorization, transaction, scholarships, payments, fiscal and idempotency logic.
-- Exact source fingerprints and anchor checks fail closed on drift.
-- Rebased on installed 2026-12-07 generation functions: the batch suffix
-- retains imported enrollment start-date gating, month lower/upper limits,
-- scholarship effective dates, exam exception and both duplicate guards.
-- The trigger prefix retains the CRM capability and import deferral gates.
-- Its suffix retains the financial start date and no-price early return.
-- Do not replace those sections with definitions from earlier migrations.
DO $patch$
DECLARE v_oid oid; v_def text; v_source text; v_digest text; v_start integer; v_end integer;
BEGIN

 SELECT p.oid,p.prosrc,md5(p.prosrc) INTO STRICT v_oid,v_source,v_digest
 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
 WHERE n.nspname='public' AND p.proname='admissao_finalizar_matricula' AND p.pronargs=8;
 IF v_digest<>'046526a6ec288a3e82bd98957ca46d0e' THEN RAISE EXCEPTION 'PRICE_CONSUMER_DRIFT: admissao_finalizar_matricula'; END IF;
 v_def:=pg_get_functiondef(v_oid);
 v_start:=strpos(v_def,$anchor$WITH regras AS ($anchor$);
 IF v_start=0 THEN RAISE EXCEPTION 'PRICE_START_ANCHOR_MISSING: admissao_finalizar_matricula'; END IF;
 v_end:=strpos(substr(v_def,v_start),$anchor$IF v_preco_id IS NULL$anchor$);
 IF v_end=0 THEN RAISE EXCEPTION 'PRICE_END_ANCHOR_MISSING: admissao_finalizar_matricula'; END IF;
 v_def:=substr(v_def,1,v_start-1)||$replacement$SELECT f.id, CASE WHEN f.curso_id IS NOT NULL AND f.classe_id IS NOT NULL THEN 'especifica' WHEN f.classe_id IS NOT NULL THEN 'classe' WHEN f.curso_id IS NOT NULL THEN 'curso' ELSE 'geral' END,
 f.valor_matricula,f.valor_mensalidade,f.dia_vencimento
 INTO v_preco_id,v_origem_preco,v_valor_matricula,v_valor_mensalidade,v_dia_vencimento
 FROM public.financeiro_resolver_preco_v1(p_escola_id,v_turma.ano_letivo,v_turma.curso_id,v_turma.classe_id) f;

  $replacement$||substr(v_def,v_start+v_end-1);
 EXECUTE v_def;
 IF NOT EXISTS(SELECT 1 FROM pg_proc WHERE oid=v_oid AND strpos(prosrc,'public.financeiro_resolver_preco_v1')>0) THEN
 RAISE EXCEPTION 'PRICE_CONSUMER_NOT_PATCHED: admissao_finalizar_matricula'; END IF;

 SELECT p.oid,p.prosrc,md5(p.prosrc) INTO STRICT v_oid,v_source,v_digest
 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
 WHERE n.nspname='public' AND p.proname='gerar_mensalidades_lote' AND p.pronargs=5;
 IF v_digest<>'bbfd963232b2497e3d12685ff3829be5' THEN RAISE EXCEPTION 'PRICE_CONSUMER_DRIFT: gerar_mensalidades_lote'; END IF;
 v_def:=pg_get_functiondef(v_oid);
 v_start:=strpos(v_def,$anchor$WITH regras AS ($anchor$);
 IF v_start=0 THEN RAISE EXCEPTION 'PRICE_START_ANCHOR_MISSING: gerar_mensalidades_lote'; END IF;
 v_end:=strpos(substr(v_def,v_start),$anchor$WHERE m.escola_id = p_escola_id$anchor$);
 IF v_end=0 THEN RAISE EXCEPTION 'PRICE_END_ANCHOR_MISSING: gerar_mensalidades_lote'; END IF;
 v_def:=substr(v_def,1,v_start-1)||$replacement$WITH precos AS (
 SELECT m.id AS matricula_id, COALESCE(m.bolsa_integral,false) AS bolsa_integral,
 m.bolsa_integral_inicio,COALESCE(m.percentagem_desconto,0) AS percentagem_desconto,
 m.aluno_id,m.turma_id,t.curso_id,t.classe_id,
 public.is_turma_classe_exame(t.id) AS is_classe_exame,
 f.id AS tabela_id,coalesce(f.valor_mensalidade,0) AS valor_mensalidade,
 coalesce(f.dia_vencimento,p_dia_vencimento_default) AS dia_vencimento_resolvido
 FROM public.matriculas m JOIN public.turmas t ON t.id=m.turma_id AND t.escola_id=m.escola_id
 LEFT JOIN LATERAL public.financeiro_resolver_preco_v1(m.escola_id,p_ano_letivo,t.curso_id,t.classe_id) f ON true
 $replacement$||substr(v_def,v_start+v_end-1);
 EXECUTE v_def;
 IF NOT EXISTS(SELECT 1 FROM pg_proc WHERE oid=v_oid AND strpos(prosrc,'public.financeiro_resolver_preco_v1')>0) THEN
 RAISE EXCEPTION 'PRICE_CONSUMER_NOT_PATCHED: gerar_mensalidades_lote'; END IF;

 SELECT p.oid,p.prosrc,md5(p.prosrc) INTO STRICT v_oid,v_source,v_digest
 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
 WHERE n.nspname='public' AND p.proname='gerar_mensalidades_nova_matricula' AND p.pronargs=0;
 IF v_digest<>'1df89a50307bf3de6df46bf51219803b' THEN RAISE EXCEPTION 'PRICE_CONSUMER_DRIFT: gerar_mensalidades_nova_matricula'; END IF;
 v_def:=pg_get_functiondef(v_oid);
 v_start:=strpos(v_def,$anchor$select valor_mensalidade, dia_vencimento$anchor$);
 IF v_start=0 THEN RAISE EXCEPTION 'PRICE_START_ANCHOR_MISSING: gerar_mensalidades_nova_matricula'; END IF;
 v_end:=strpos(substr(v_def,v_start),$anchor$if v_tabela_preco is null then
    -- No configured tuition$anchor$);
 IF v_end=0 THEN RAISE EXCEPTION 'PRICE_END_ANCHOR_MISSING: gerar_mensalidades_nova_matricula'; END IF;
 v_def:=substr(v_def,1,v_start-1)||$replacement$SELECT f.valor_mensalidade,f.dia_vencimento INTO v_tabela_preco
 FROM public.financeiro_resolver_preco_v1(v_matricula.escola_id,v_matricula.ano_letivo,v_matricula.curso_id,v_matricula.classe_id) f;

  $replacement$||substr(v_def,v_start+v_end-1);
 EXECUTE v_def;
 IF NOT EXISTS(SELECT 1 FROM pg_proc WHERE oid=v_oid AND strpos(prosrc,'public.financeiro_resolver_preco_v1')>0) THEN
 RAISE EXCEPTION 'PRICE_CONSUMER_NOT_PATCHED: gerar_mensalidades_nova_matricula'; END IF;

 SELECT p.oid,p.prosrc,md5(p.prosrc) INTO STRICT v_oid,v_source,v_digest
 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
 WHERE n.nspname='public' AND p.proname='_assert_rematricula_payment_proof' AND p.pronargs=8;
 IF v_digest<>'2ade47a507f7e278089b4e22968cceb4' THEN RAISE EXCEPTION 'PRICE_CONSUMER_DRIFT: _assert_rematricula_payment_proof'; END IF;
 v_def:=pg_get_functiondef(v_oid);
 v_start:=strpos(v_def,$anchor$SELECT ft.valor_confirmacao,$anchor$);
 IF v_start=0 THEN RAISE EXCEPTION 'PRICE_START_ANCHOR_MISSING: _assert_rematricula_payment_proof'; END IF;
 v_end:=strpos(substr(v_def,v_start),$anchor$IF FOUND THEN$anchor$);
 IF v_end=0 THEN RAISE EXCEPTION 'PRICE_END_ANCHOR_MISSING: _assert_rematricula_payment_proof'; END IF;
 v_def:=substr(v_def,1,v_start-1)||$replacement$SELECT ft.valor_confirmacao,(ft.classe_id IS NOT NULL AND ft.classe_id=v_classe_id) AS class_scope
 INTO v_tabela FROM public.financeiro_resolver_preco_v1(p_escola_id,p_ano_destino,v_curso_id,v_classe_id) ft;

  $replacement$||substr(v_def,v_start+v_end-1);
 EXECUTE v_def;
 IF NOT EXISTS(SELECT 1 FROM pg_proc WHERE oid=v_oid AND strpos(prosrc,'public.financeiro_resolver_preco_v1')>0) THEN
 RAISE EXCEPTION 'PRICE_CONSUMER_NOT_PATCHED: _assert_rematricula_payment_proof'; END IF;

 SELECT p.oid,p.prosrc,md5(p.prosrc) INTO STRICT v_oid,v_source,v_digest
 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
 WHERE n.nspname='public' AND p.proname='aluno_iniciar_rematricula' AND p.pronargs=2;
 IF v_digest<>'34a94b6bff3459fdbe2f93653568a25e' THEN RAISE EXCEPTION 'PRICE_CONSUMER_DRIFT: aluno_iniciar_rematricula'; END IF;
 v_def:=pg_get_functiondef(v_oid);
 v_start:=strpos(v_def,$anchor$SELECT ft.id,
         ft.valor_confirmacao,$anchor$);
 IF v_start=0 THEN RAISE EXCEPTION 'PRICE_START_ANCHOR_MISSING: aluno_iniciar_rematricula'; END IF;
 v_end:=strpos(substr(v_def,v_start),$anchor$IF v_valor_confirmacao IS NULL THEN$anchor$);
 IF v_end=0 THEN RAISE EXCEPTION 'PRICE_END_ANCHOR_MISSING: aluno_iniciar_rematricula'; END IF;
 v_def:=substr(v_def,1,v_start-1)||$replacement$SELECT ft.id,ft.valor_confirmacao,
 CASE WHEN ft.curso_id IS NOT NULL AND ft.classe_id IS NOT NULL THEN 'classe_curso'
 WHEN ft.classe_id IS NOT NULL THEN 'classe' WHEN ft.curso_id IS NOT NULL THEN 'curso' ELSE 'geral' END
 INTO v_tabela_preco_id,v_valor_confirmacao,v_pricing_origin
 FROM public.financeiro_resolver_preco_v1(v_escola_id,v_ano_destino,v_curso_destino_id,v_classe_destino_id) ft;

  $replacement$||substr(v_def,v_start+v_end-1);
 EXECUTE v_def;
 IF NOT EXISTS(SELECT 1 FROM pg_proc WHERE oid=v_oid AND strpos(prosrc,'public.financeiro_resolver_preco_v1')>0) THEN
 RAISE EXCEPTION 'PRICE_CONSUMER_NOT_PATCHED: aluno_iniciar_rematricula'; END IF;

 SELECT p.oid,p.prosrc,md5(p.prosrc) INTO STRICT v_oid,v_source,v_digest
 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
 WHERE n.nspname='internal' AND p.proname='sync_matricula_financeiro_turma_v1' AND p.pronargs=0;
 IF v_digest<>'d719954dca3947d05f02fc3f3aed0586' THEN RAISE EXCEPTION 'PRICE_CONSUMER_DRIFT: sync_matricula_financeiro_turma_v1'; END IF;
 v_def:=pg_get_functiondef(v_oid);
 v_start:=strpos(v_def,$anchor$SELECT array_agg(id ORDER BY id) INTO v_price_ids FROM ($anchor$);
 IF v_start=0 THEN RAISE EXCEPTION 'PRICE_START_ANCHOR_MISSING: sync_matricula_financeiro_turma_v1'; END IF;
 v_end:=strpos(substr(v_def,v_start),$anchor$IF coalesce(cardinality(v_price_ids),0)<>1 THEN$anchor$);
 IF v_end=0 THEN RAISE EXCEPTION 'PRICE_END_ANCHOR_MISSING: sync_matricula_financeiro_turma_v1'; END IF;
 v_def:=substr(v_def,1,v_start-1)||$replacement$SELECT array_agg(f.id) INTO v_price_ids
 FROM public.financeiro_resolver_preco_v1(NEW.escola_id,NEW.ano_letivo,v_target.curso_id,v_target.classe_id) f
 WHERE f.valor_mensalidade>=0;
   $replacement$||substr(v_def,v_start+v_end-1);
 EXECUTE v_def;
 IF NOT EXISTS(SELECT 1 FROM pg_proc WHERE oid=v_oid AND strpos(prosrc,'public.financeiro_resolver_preco_v1')>0) THEN
 RAISE EXCEPTION 'PRICE_CONSUMER_NOT_PATCHED: sync_matricula_financeiro_turma_v1'; END IF;
END
$patch$;
-- Historical origin of transfer and review remains exact and conservative.
-- Do not infer a former price from the current rule; preserve manual holds.
