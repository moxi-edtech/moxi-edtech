SET LOCAL statement_timeout='25s';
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

-- Incremental candidate, install after null-safe uniqueness and approved reconciliation.
-- Do not replay historical migrations. Execute inside a transaction.
DO $$
BEGIN
 IF NOT EXISTS (SELECT 1 FROM pg_index i WHERE i.indrelid='public.financeiro_tabelas'::regclass
 AND i.indisunique AND i.indnullsnotdistinct
 AND pg_get_indexdef(i.indexrelid) LIKE '%(escola_id, ano_letivo, curso_id, classe_id)%') THEN
 RAISE EXCEPTION 'PRICING_SCOPE_CONSTRAINT_REQUIRED';
 END IF;
 IF EXISTS(SELECT 1 FROM public.financeiro_tabelas WHERE valor_mensalidade<0 OR valor_matricula<0 OR valor_confirmacao<0) THEN
  RAISE EXCEPTION 'PRICING_NEGATIVE_RECONCILIATION_REQUIRED' USING ERRCODE='23514';
 END IF;
 IF EXISTS(SELECT 1 FROM public.financeiro_tabelas f JOIN public.classes c ON c.id=f.classe_id
 JOIN public.anos_letivos y ON y.id=c.ano_letivo_id
 WHERE (y.escola_id IS DISTINCT FROM f.escola_id OR y.ano IS DISTINCT FROM f.ano_letivo)
 AND NOT (
   y.escola_id=f.escola_id AND y.ano>f.ano_letivo
   AND c.escola_id=f.escola_id AND c.curso_id=f.curso_id
   AND EXISTS (
     SELECT 1 FROM public.anos_letivos old_y
     JOIN public.turmas t ON t.escola_id=old_y.escola_id AND t.ano_letivo=old_y.ano AND t.session_id=old_y.id
     JOIN public.matriculas m ON m.escola_id=t.escola_id AND m.turma_id=t.id AND m.session_id=old_y.id AND m.ano_letivo=old_y.ano
     JOIN public.candidaturas a ON a.escola_id=m.escola_id AND a.matricula_id=m.id AND a.ano_letivo=old_y.ano
     WHERE old_y.id=f.session_id AND old_y.escola_id=f.escola_id AND old_y.ano=f.ano_letivo AND old_y.ativo=false
       AND t.curso_id=f.curso_id AND t.classe_id=f.classe_id AND a.classe_id=f.classe_id
       AND a.status='matriculado' AND a.dados_candidato->'pagamento'->>'financeiro_tabela_id'=f.id::text
   )
 )) THEN
  RAISE EXCEPTION 'PRICING_CLASS_YEAR_RECONCILIATION_REQUIRED' USING ERRCODE='23514';
 END IF;
END $$;
CREATE OR REPLACE FUNCTION public.financeiro_resolver_preco_v1(
 p_escola_id uuid,p_ano_letivo integer,p_curso_id uuid,p_classe_id uuid
) RETURNS SETOF public.financeiro_tabelas
LANGUAGE sql STABLE SECURITY INVOKER
SET search_path=pg_catalog,public
AS $resolver$
 SELECT f.* FROM public.financeiro_tabelas f
 WHERE f.escola_id=p_escola_id AND f.ano_letivo=p_ano_letivo
 AND (f.curso_id=p_curso_id OR f.curso_id IS NULL)
 AND (f.classe_id=p_classe_id OR f.classe_id IS NULL)
 AND EXISTS (SELECT 1 FROM public.anos_letivos y WHERE y.escola_id=f.escola_id AND y.ano=f.ano_letivo AND y.id=f.session_id)
 AND (p_curso_id IS NULL OR EXISTS(SELECT 1 FROM public.cursos c WHERE c.id=p_curso_id AND c.escola_id=p_escola_id))
 -- Historical classes were sometimes reused in a later session. The old
 -- exact price remains readable only in its original, now inactive year,
 -- with an actual matching historical turma. Never fall back across years
 -- or relax the guard on new writes.
 AND (p_classe_id IS NULL OR EXISTS(
   SELECT 1 FROM public.classes c
   WHERE c.id=p_classe_id AND c.escola_id=p_escola_id AND (p_curso_id IS NULL OR c.curso_id=p_curso_id)
   AND (c.ano_letivo_id IS NULL OR c.ano_letivo_id=f.session_id OR (
      f.classe_id=p_classe_id AND f.curso_id=p_curso_id AND c.curso_id=f.curso_id
      AND EXISTS(SELECT 1 FROM public.anos_letivos cy WHERE cy.id=c.ano_letivo_id AND cy.escola_id=f.escola_id AND cy.ano>f.ano_letivo)
      AND EXISTS(SELECT 1 FROM public.anos_letivos old_y JOIN public.turmas t ON t.escola_id=old_y.escola_id AND t.ano_letivo=old_y.ano AND t.session_id=old_y.id
        WHERE old_y.id=f.session_id AND old_y.escola_id=f.escola_id AND old_y.ano=f.ano_letivo AND old_y.ativo=false AND t.curso_id=f.curso_id AND t.classe_id=f.classe_id)
   ))
 ))
 ORDER BY CASE WHEN f.curso_id IS NOT NULL AND f.classe_id IS NOT NULL THEN 1
 WHEN f.classe_id IS NOT NULL THEN 2 WHEN f.curso_id IS NOT NULL THEN 3 ELSE 4 END
 LIMIT 1
$resolver$;
REVOKE ALL ON FUNCTION public.financeiro_resolver_preco_v1(uuid,integer,uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.financeiro_resolver_preco_v1(uuid,integer,uuid,uuid) TO authenticated,service_role;

REVOKE INSERT,UPDATE,DELETE,TRUNCATE,TRIGGER ON public.financeiro_tabelas FROM PUBLIC,anon;
REVOKE TRUNCATE,TRIGGER ON public.financeiro_tabelas FROM authenticated;
-- Direct API writes must not rely on membership alone. Existing RLS tenant and
-- live-session policies remain in effect; restrictive policies compose with them.
CREATE POLICY financeiro_tabelas_price_insert_guard ON public.financeiro_tabelas
 AS RESTRICTIVE FOR INSERT TO authenticated
 WITH CHECK (public.user_has_role_in_school(escola_id,ARRAY['admin','financeiro','admin_financeiro','admin_escola','staff_admin']::text[]));
CREATE POLICY financeiro_tabelas_price_update_guard ON public.financeiro_tabelas
 AS RESTRICTIVE FOR UPDATE TO authenticated
 USING (public.user_has_role_in_school(escola_id,ARRAY['admin','financeiro','admin_financeiro','admin_escola','staff_admin']::text[]))
 WITH CHECK (public.user_has_role_in_school(escola_id,ARRAY['admin','financeiro','admin_financeiro','admin_escola','staff_admin']::text[]));
CREATE POLICY financeiro_tabelas_price_delete_guard ON public.financeiro_tabelas
 AS RESTRICTIVE FOR DELETE TO authenticated
 USING (false);

-- Enforce scope identity at storage, including direct writes and onboarding.
-- Existing legitimate writers may omit session_id; derive it only unambiguously.
CREATE OR REPLACE FUNCTION internal.financeiro_price_scope_guard_v1()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,public AS $guard$
DECLARE v_session uuid; v_count integer;
BEGIN
 IF TG_OP='UPDATE' AND (NEW.escola_id,NEW.ano_letivo,NEW.curso_id,NEW.classe_id)
 IS DISTINCT FROM (OLD.escola_id,OLD.ano_letivo,OLD.curso_id,OLD.classe_id) THEN
  RAISE EXCEPTION 'PRICE_SCOPE_IMMUTABLE' USING ERRCODE='23514';
 END IF;
 SELECT count(*),min(y.id::text)::uuid INTO v_count,v_session FROM public.anos_letivos y
 WHERE y.escola_id=NEW.escola_id AND y.ano=NEW.ano_letivo;
 IF v_count<>1 OR (NEW.session_id IS NOT NULL AND NEW.session_id<>v_session) THEN
  RAISE EXCEPTION 'PRICE_SESSION_INVALID' USING ERRCODE='23514';
 END IF;
 NEW.session_id:=v_session;
 IF NEW.curso_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM public.cursos c WHERE c.id=NEW.curso_id AND c.escola_id=NEW.escola_id) THEN
  RAISE EXCEPTION 'PRICE_COURSE_INVALID' USING ERRCODE='23514';
 END IF;
 IF NEW.classe_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM public.classes c WHERE c.id=NEW.classe_id AND c.escola_id=NEW.escola_id AND (NEW.curso_id IS NULL OR c.curso_id=NEW.curso_id) AND (c.ano_letivo_id IS NULL OR c.ano_letivo_id=v_session)) THEN
  RAISE EXCEPTION 'PRICE_CLASS_INVALID' USING ERRCODE='23514';
 END IF;
 IF NEW.valor_mensalidade<0 OR NEW.valor_matricula<0 OR NEW.valor_confirmacao<0 THEN
  RAISE EXCEPTION 'PRICE_AMOUNT_INVALID' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END
$guard$;
REVOKE ALL ON FUNCTION internal.financeiro_price_scope_guard_v1() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER trg_financeiro_price_scope_guard BEFORE INSERT OR UPDATE ON public.financeiro_tabelas
 FOR EACH ROW EXECUTE FUNCTION internal.financeiro_price_scope_guard_v1();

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
