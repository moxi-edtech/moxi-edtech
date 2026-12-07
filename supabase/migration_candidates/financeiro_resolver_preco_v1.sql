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
