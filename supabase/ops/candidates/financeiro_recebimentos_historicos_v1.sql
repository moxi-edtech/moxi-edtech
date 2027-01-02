-- Historical tuition receipts: documentary monthly receipt history, not a cash transaction.
-- No write to pagamentos, mensalidades, cash closing, fiscal documents, or notification outboxes.
BEGIN;

CREATE TABLE public.financeiro_recebimentos_historicos_lotes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  escola_id uuid NOT NULL REFERENCES public.escolas(id),
  ano_letivo_id uuid NOT NULL REFERENCES public.anos_letivos(id),
  competencia_final date NOT NULL CHECK (competencia_final = date_trunc('month', competencia_final)::date),
  fonte text NOT NULL CHECK (length(fonte) BETWEEN 1 AND 255),
  fonte_sha256 text NOT NULL CHECK (fonte_sha256 ~ '^[0-9a-f]{64}$'),
  lote_fingerprint text NOT NULL,
  total_itens integer NOT NULL CHECK (total_itens > 0),
  total_valor numeric(18,2) NOT NULL CHECK (total_valor > 0),
  importado_por uuid NOT NULL,
  importado_em timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE (escola_id,ano_letivo_id,fonte_sha256,competencia_final)
);
CREATE TABLE public.financeiro_recebimentos_historicos (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  lote_id uuid NOT NULL REFERENCES public.financeiro_recebimentos_historicos_lotes(id),
  escola_id uuid NOT NULL REFERENCES public.escolas(id),
  ano_letivo_id uuid NOT NULL REFERENCES public.anos_letivos(id),
  aluno_id uuid NOT NULL REFERENCES public.alunos(id),
  matricula_id uuid NOT NULL REFERENCES public.matriculas(id),
  competencia date NOT NULL CHECK (competencia = date_trunc('month',competencia)::date),
  valor numeric(18,2) NOT NULL CHECK (valor > 0),
  linha_origem integer NOT NULL CHECK (linha_origem > 0),
  numero_processo_origem text NOT NULL,
  UNIQUE (escola_id,aluno_id,competencia),
  UNIQUE (lote_id,linha_origem,competencia)
);
CREATE INDEX IF NOT EXISTS financeiro_recebimentos_historicos_escola_comp_idx
 ON public.financeiro_recebimentos_historicos(escola_id,competencia,aluno_id);
ALTER TABLE public.financeiro_recebimentos_historicos_lotes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.financeiro_recebimentos_historicos ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.financeiro_recebimentos_historicos_lotes,public.financeiro_recebimentos_historicos FROM PUBLIC,anon,authenticated,service_role;

CREATE OR REPLACE FUNCTION internal.financeiro_historico_authority_v1(p_escola uuid,p_escrita boolean)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF auth.uid() IS NULL OR NOT coalesce(public.klasse_auth_session_live(),false) OR
    (NOT coalesce(public.is_super_admin(),false) AND (
       public.current_tenant_escola_id() IS DISTINCT FROM p_escola OR
       NOT coalesce(public.user_has_role_in_school(p_escola,
          CASE WHEN p_escrita THEN ARRAY['financeiro','secretaria_financeiro','admin_financeiro','admin','admin_escola','staff_admin']
               ELSE ARRAY['secretaria','financeiro','secretaria_financeiro','admin_financeiro','admin','admin_escola','staff_admin','diretor'] END),false)))
 THEN RAISE EXCEPTION 'HISTORICO_NOT_ALLOWED' USING ERRCODE='42501'; END IF;
END $$;
REVOKE ALL ON FUNCTION internal.financeiro_historico_authority_v1(uuid,boolean) FROM PUBLIC,anon,authenticated,service_role;

-- A receipt history cannot be turned into a second bill by moving the live collection date backwards.
CREATE OR REPLACE FUNCTION internal.financeiro_historico_start_guard_v1()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF EXISTS (SELECT 1 FROM public.financeiro_recebimentos_historicos_lotes l
    WHERE l.escola_id=NEW.escola_id AND l.ano_letivo_id=NEW.ano_letivo_id
      AND NEW.inicio<=l.competencia_final)
 THEN RAISE EXCEPTION 'HISTORICO_RECONCILIAR_ANTES_DE_REABRIR' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION internal.financeiro_historico_start_guard_v1() FROM PUBLIC,anon,authenticated,service_role;
DROP TRIGGER IF EXISTS trg_financeiro_historico_inicio ON public.financeiro_inicio_cobranca;
CREATE TRIGGER trg_financeiro_historico_inicio BEFORE INSERT OR UPDATE OF inicio ON public.financeiro_inicio_cobranca
 FOR EACH ROW EXECUTE FUNCTION internal.financeiro_historico_start_guard_v1();

-- New debt or payment for a competence already attested is an explicit reconciliation, not a routine write.
CREATE OR REPLACE FUNCTION internal.financeiro_historico_month_guard_v1()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF NEW.status IN ('pendente','pago','pago_parcial') AND coalesce(NEW.valor_previsto,NEW.valor,0)>0
 AND EXISTS (SELECT 1 FROM public.financeiro_recebimentos_historicos h
   WHERE h.escola_id=NEW.escola_id AND h.aluno_id=NEW.aluno_id
     AND h.competencia=make_date(NEW.ano_referencia,NEW.mes_referencia,1))
 THEN RAISE EXCEPTION 'HISTORICO_RECONCILIAR_ANTES_DE_COBRAR' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION internal.financeiro_historico_month_guard_v1() FROM PUBLIC,anon,authenticated,service_role;
DROP TRIGGER IF EXISTS trg_zzz_financeiro_historico_month ON public.mensalidades;
-- Inspect the final status after the ordinary start gate; waived rows can still be generated.
CREATE TRIGGER trg_zzz_financeiro_historico_month BEFORE INSERT OR UPDATE OF escola_id,aluno_id,ano_referencia,mes_referencia,valor,valor_previsto,status,valor_pago_total ON public.mensalidades
 FOR EACH ROW EXECUTE FUNCTION internal.financeiro_historico_month_guard_v1();

CREATE OR REPLACE FUNCTION internal.financeiro_importar_historico_v1(
 p_escola uuid,p_ano uuid,p_fim date,p_fonte text,p_sha text,p_linhas jsonb,p_confirmar boolean DEFAULT false
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' SET statement_timeout='50s' SET lock_timeout='5s' AS $$
DECLARE y public.anos_letivos%ROWTYPE; v_lote public.financeiro_recebimentos_historicos_lotes%ROWTYPE;
 v_count int; v_total numeric(18,2); v_rows jsonb; v_erros jsonb; v_fingerprint text; v_id uuid;
 v_source text:=btrim(p_fonte); v_sha text:=lower(btrim(p_sha)); v_inicio date;
BEGIN
 PERFORM internal.financeiro_historico_authority_v1(p_escola,true);
 IF p_fim IS NULL OR NOT isfinite(p_fim) OR p_fim<>date_trunc('month',p_fim)::date OR
 p_fim>=date_trunc('month',now() AT TIME ZONE 'Africa/Luanda')::date OR
 v_source IS NULL OR length(v_source) NOT BETWEEN 1 AND 255 OR v_sha IS NULL OR v_sha !~ '^[0-9a-f]{64}$' OR
 p_linhas IS NULL OR jsonb_typeof(p_linhas)<>'array' OR jsonb_array_length(p_linhas) NOT BETWEEN 1 AND 12000
 THEN RAISE EXCEPTION 'HISTORICO_INPUT_INVALIDO' USING ERRCODE='22023'; END IF;
 SELECT * INTO y FROM public.anos_letivos WHERE id=p_ano AND escola_id=p_escola AND ativo=true;
 IF NOT FOUND OR y.data_inicio IS NULL OR y.data_fim IS NULL OR p_fim NOT BETWEEN date_trunc('month',y.data_inicio)::date AND date_trunc('month',y.data_fim)::date
 THEN RAISE EXCEPTION 'HISTORICO_ANO_INVALIDO' USING ERRCODE='22023'; END IF;

 -- Validate shape before any cast; reject extra/unrecognised row types and non-finite values.
 IF EXISTS (SELECT 1 FROM jsonb_array_elements(p_linhas) x
   WHERE jsonb_typeof(x)<>'object' OR coalesce(x->>'processo','') !~ '^[0-9A-Za-z._/-]{1,60}$'
    OR coalesce(x->>'competencia','') !~ '^20[0-9]{2}-(0[1-9]|1[0-2])-01$'
    OR coalesce(x->>'valor','') !~ '^[0-9]{1,12}(\.[0-9]{1,2})?$'
    OR coalesce(x->>'linha','') !~ '^[1-9][0-9]{0,6}$')
 THEN RAISE EXCEPTION 'HISTORICO_LINHA_INVALIDA' USING ERRCODE='22023'; END IF;
 IF EXISTS (SELECT 1 FROM jsonb_array_elements(p_linhas) x WHERE (x->>'valor')::numeric<=0
    OR (x->>'competencia')::date NOT BETWEEN date_trunc('month',y.data_inicio)::date AND p_fim)
 THEN RAISE EXCEPTION 'HISTORICO_COMPETENCIA_VALOR_INVALIDO' USING ERRCODE='22023'; END IF;
 IF EXISTS (SELECT 1 FROM jsonb_array_elements(p_linhas) x GROUP BY x->>'processo',x->>'competencia' HAVING count(*)>1)
 OR EXISTS (SELECT 1 FROM jsonb_array_elements(p_linhas) x GROUP BY x->>'linha',x->>'competencia' HAVING count(*)>1)
 THEN RAISE EXCEPTION 'HISTORICO_LINHAS_DUPLICADAS' USING ERRCODE='23505'; END IF;

 SELECT count(*),sum((x->>'valor')::numeric),
   md5(jsonb_agg(jsonb_build_array(x->>'processo',(x->>'competencia')::date,round((x->>'valor')::numeric,2),(x->>'linha')::int)
      ORDER BY x->>'processo',x->>'competencia')::text)
 INTO v_count,v_total,v_fingerprint FROM jsonb_array_elements(p_linhas) x;
 IF p_confirmar THEN
   PERFORM pg_advisory_xact_lock(hashtextextended('inicio-cobranca:'||p_escola::text,0));
   PERFORM pg_advisory_xact_lock(hashtextextended('recebimentos-historicos:'||p_escola::text,0));
 END IF;
 SELECT * INTO v_lote FROM public.financeiro_recebimentos_historicos_lotes
 WHERE escola_id=p_escola AND ano_letivo_id=p_ano AND fonte_sha256=v_sha AND competencia_final=p_fim;
 IF FOUND THEN
   IF v_lote.lote_fingerprint<>v_fingerprint OR v_lote.total_itens<>v_count OR v_lote.total_valor<>v_total
   THEN RAISE EXCEPTION 'HISTORICO_FONTE_DIVERGENTE' USING ERRCODE='23505'; END IF;
   RETURN jsonb_build_object('ok',true,'idempotente',true,'lote_id',v_lote.id,'itens',v_count,'total',v_total);
 END IF;
 SELECT inicio INTO v_inicio FROM public.financeiro_inicio_cobranca WHERE escola_id=p_escola AND ano_letivo_id=p_ano;
 IF v_inicio IS NULL OR v_inicio<=p_fim THEN RAISE EXCEPTION 'HISTORICO_INICIO_COBRANCA_INCOMPATIVEL' USING ERRCODE='23514'; END IF;

 WITH input AS MATERIALIZED (
   SELECT x->>'processo' processo,(x->>'competencia')::date competencia,(x->>'valor')::numeric valor,(x->>'linha')::int linha
   FROM jsonb_array_elements(p_linhas) x
 ), resolvido AS (
   SELECT i.*,a.aluno_id,a.matricula_id,a.n
   FROM input i CROSS JOIN LATERAL (
      SELECT count(*) n, (array_agg(a.id))[1] aluno_id,(array_agg(m.id))[1] matricula_id
      FROM public.alunos a JOIN public.matriculas m ON m.aluno_id=a.id AND m.escola_id=a.escola_id
      WHERE a.escola_id=p_escola AND a.deleted_at IS NULL AND a.status='ativo'
       AND a.numero_processo_legado=i.processo AND m.session_id=p_ano AND m.ano_letivo=y.ano AND m.ativo
       AND lower(m.status) IN ('ativo','ativa','active')
   ) a
 ), revisao AS (
   SELECT r.*,CASE WHEN n<>1 THEN 'PROCESSO_SEM_MATRICULA_UNICA'
      WHEN EXISTS (SELECT 1 FROM public.financeiro_recebimentos_historicos h WHERE h.escola_id=p_escola AND h.aluno_id=r.aluno_id AND h.competencia=r.competencia) THEN 'HISTORICO_EXISTENTE'
      WHEN EXISTS (SELECT 1 FROM public.mensalidades m WHERE m.escola_id=p_escola AND m.aluno_id=r.aluno_id
         AND m.ano_referencia=extract(year from r.competencia)::integer AND m.mes_referencia=extract(month from r.competencia)::integer
         AND (coalesce(m.valor_pago_total,0)>0 OR coalesce(m.valor_previsto,m.valor,0)>0 OR m.status NOT IN ('isento','cancelado'))) THEN 'MENSALIDADE_OPERACIONAL_EXISTENTE'
      ELSE NULL END erro FROM resolvido r
 )
 SELECT coalesce(jsonb_agg(jsonb_build_object('processo',processo,'competencia',competencia,'linha',linha,'erro',erro)) FILTER(WHERE erro IS NOT NULL),'[]'::jsonb),
        jsonb_agg(jsonb_build_object('processo',processo,'competencia',competencia,'valor',valor,'linha',linha,'aluno_id',aluno_id,'matricula_id',matricula_id)) FILTER(WHERE erro IS NULL)
 INTO v_erros,v_rows FROM revisao;
 IF jsonb_array_length(v_erros)>0 THEN
   RETURN jsonb_build_object('ok',false,'itens',v_count,'total',v_total,'erros',v_erros);
 END IF;
 IF p_confirmar IS DISTINCT FROM true THEN RETURN jsonb_build_object('ok',true,'idempotente',false,'itens',v_count,'total',v_total,'preview',true); END IF;

 -- Serialize against the existing per-student checkout writer before inserting history.
 PERFORM pg_advisory_xact_lock(hashtextextended('financeiro:student:'||p_escola::text||':'||q.aluno_id::text,0))
 FROM (SELECT DISTINCT (x->>'aluno_id')::uuid aluno_id FROM jsonb_array_elements(v_rows) x ORDER BY 1) q;
 -- Recheck payable or paid competitors after locking. Ordinary writes remain guarded.
 IF EXISTS (SELECT 1 FROM jsonb_array_elements(v_rows) x JOIN public.mensalidades m
      ON m.escola_id=p_escola AND m.aluno_id=(x->>'aluno_id')::uuid
       AND m.ano_referencia=extract(year from (x->>'competencia')::date)::int
       AND m.mes_referencia=extract(month from (x->>'competencia')::date)::int
     WHERE coalesce(m.valor_pago_total,0)>0 OR coalesce(m.valor_previsto,m.valor,0)>0 OR m.status NOT IN ('isento','cancelado'))
 THEN RAISE EXCEPTION 'HISTORICO_REVALIDAR_LOTE' USING ERRCODE='23514'; END IF;
 INSERT INTO public.financeiro_recebimentos_historicos_lotes(escola_id,ano_letivo_id,competencia_final,fonte,fonte_sha256,lote_fingerprint,total_itens,total_valor,importado_por)
 VALUES(p_escola,p_ano,p_fim,v_source,v_sha,v_fingerprint,v_count,v_total,auth.uid()) RETURNING id INTO v_id;
 INSERT INTO public.financeiro_recebimentos_historicos(lote_id,escola_id,ano_letivo_id,aluno_id,matricula_id,competencia,valor,linha_origem,numero_processo_origem)
 SELECT v_id,p_escola,p_ano,(x->>'aluno_id')::uuid,(x->>'matricula_id')::uuid,(x->>'competencia')::date,(x->>'valor')::numeric,(x->>'linha')::int,x->>'processo'
 FROM jsonb_array_elements(v_rows) x;
 INSERT INTO public.audit_logs(escola_id,actor_id,action,entity,entity_id,portal,details)
 VALUES(p_escola,auth.uid(),'FINANCEIRO_HISTORICO_IMPORTADO','financeiro_recebimentos_historicos_lotes',v_id::text,'financeiro',
 jsonb_build_object('fonte_sha256',v_sha,'competencia_final',p_fim,'itens',v_count,'total',v_total));
 RETURN jsonb_build_object('ok',true,'idempotente',false,'lote_id',v_id,'itens',v_count,'total',v_total);
END $$;
REVOKE ALL ON FUNCTION internal.financeiro_importar_historico_v1(uuid,uuid,date,text,text,jsonb,boolean) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION internal.financeiro_importar_historico_v1(uuid,uuid,date,text,text,jsonb,boolean) TO authenticated;

CREATE OR REPLACE FUNCTION public.financeiro_importar_historico_v1(p_escola uuid,p_ano uuid,p_fim date,p_fonte text,p_sha text,p_linhas jsonb,p_confirmar boolean DEFAULT false)
RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path='' AS $$
 SELECT internal.financeiro_importar_historico_v1(p_escola,p_ano,p_fim,p_fonte,p_sha,p_linhas,p_confirmar)
$$;
REVOKE ALL ON FUNCTION public.financeiro_importar_historico_v1(uuid,uuid,date,text,text,jsonb,boolean) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.financeiro_importar_historico_v1(uuid,uuid,date,text,text,jsonb,boolean) TO authenticated;

CREATE OR REPLACE FUNCTION internal.financeiro_ler_historico_v1(p_escola uuid,p_mes date DEFAULT NULL,p_q text DEFAULT NULL,p_offset integer DEFAULT 0,p_limit integer DEFAULT 50)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE v_q text:=nullif(btrim(p_q),''); v_total int; v_soma numeric; v_rows jsonb; v_meses jsonb; v_anos jsonb;
BEGIN
 PERFORM internal.financeiro_historico_authority_v1(p_escola,false);
 IF p_offset IS NULL OR p_offset<0 OR p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 200 OR length(coalesce(v_q,''))>100
 OR (p_mes IS NOT NULL AND (NOT isfinite(p_mes) OR p_mes<>date_trunc('month',p_mes)::date))
 THEN RAISE EXCEPTION 'HISTORICO_FILTRO_INVALIDO' USING ERRCODE='22023'; END IF;
 SELECT coalesce(jsonb_agg(jsonb_build_object('id',y.id,'ano',y.ano) ORDER BY y.ano DESC),'[]'::jsonb) INTO v_anos
 FROM public.anos_letivos y WHERE y.escola_id=p_escola AND y.ativo;
 SELECT coalesce(jsonb_agg(to_jsonb(s) ORDER BY s.competencia DESC),'[]'::jsonb) INTO v_meses
 FROM (SELECT competencia,count(*) itens,sum(valor) total FROM public.financeiro_recebimentos_historicos WHERE escola_id=p_escola GROUP BY 1) s;
 WITH filtrado AS MATERIALIZED (
   SELECT h.id,h.competencia,h.valor,h.numero_processo_origem processo,coalesce(a.nome_completo,a.nome) aluno,
     t.nome turma,h.linha_origem,l.fonte,l.importado_em
   FROM public.financeiro_recebimentos_historicos h JOIN public.alunos a ON a.id=h.aluno_id AND a.escola_id=h.escola_id
   JOIN public.matriculas m ON m.id=h.matricula_id AND m.escola_id=h.escola_id AND m.aluno_id=h.aluno_id
   JOIN public.turmas t ON t.id=m.turma_id AND t.escola_id=h.escola_id
   JOIN public.financeiro_recebimentos_historicos_lotes l ON l.id=h.lote_id AND l.escola_id=h.escola_id
   WHERE h.escola_id=p_escola AND (p_mes IS NULL OR h.competencia=p_mes)
    AND (v_q IS NULL OR strpos(lower(coalesce(a.nome_completo,a.nome,'')),lower(v_q))>0 OR strpos(lower(h.numero_processo_origem),lower(v_q))>0)
 )
 SELECT count(*),coalesce(sum(valor),0),(SELECT coalesce(jsonb_agg(to_jsonb(p)),'[]'::jsonb)
    FROM (SELECT * FROM filtrado ORDER BY competencia DESC,aluno,id OFFSET p_offset LIMIT p_limit) p)
 INTO v_total,v_soma,v_rows FROM filtrado;
 RETURN jsonb_build_object('itens',v_total,'total',v_soma,'linhas',v_rows,'meses',v_meses,'anos',v_anos,'pode_importar', coalesce(public.is_super_admin(),false) OR coalesce(public.user_has_role_in_school(p_escola,ARRAY['financeiro','secretaria_financeiro','admin_financeiro','admin','admin_escola','staff_admin']),false));
END $$;
REVOKE ALL ON FUNCTION internal.financeiro_ler_historico_v1(uuid,date,text,integer,integer) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION internal.financeiro_ler_historico_v1(uuid,date,text,integer,integer) TO authenticated;
CREATE OR REPLACE FUNCTION public.financeiro_ler_historico_v1(p_escola uuid,p_mes date DEFAULT NULL,p_q text DEFAULT NULL,p_offset integer DEFAULT 0,p_limit integer DEFAULT 50)
RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $$
 SELECT internal.financeiro_ler_historico_v1(p_escola,p_mes,p_q,p_offset,p_limit)
$$;
REVOKE ALL ON FUNCTION public.financeiro_ler_historico_v1(uuid,date,text,integer,integer) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.financeiro_ler_historico_v1(uuid,date,text,integer,integer) TO authenticated;
COMMIT;
