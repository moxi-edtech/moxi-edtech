BEGIN;
SET LOCAL lock_timeout='5s';
-- Último mês que as classes de exame pagam em cada ano lectivo. Sem linha: o último mês do ano.
CREATE TABLE public.financeiro_ultimo_mes_exame (
 ano_letivo_id uuid PRIMARY KEY REFERENCES public.anos_letivos(id) ON DELETE CASCADE,
 escola_id uuid NOT NULL REFERENCES public.escolas(id) ON DELETE CASCADE,
 ultimo date NOT NULL CHECK(isfinite(ultimo) AND ultimo=date_trunc('month',ultimo)::date),
 definido_por uuid NOT NULL,
 definido_em timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX financeiro_ultimo_mes_exame_escola_idx ON public.financeiro_ultimo_mes_exame(escola_id);
ALTER TABLE public.financeiro_ultimo_mes_exame ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.financeiro_ultimo_mes_exame FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT ON public.financeiro_ultimo_mes_exame TO authenticated;
CREATE POLICY financeiro_ultimo_mes_exame_select ON public.financeiro_ultimo_mes_exame FOR SELECT TO authenticated USING(
 (SELECT public.klasse_auth_session_live()) AND escola_id=(SELECT public.current_tenant_escola_id())
 AND public.user_has_role_in_school(escola_id,ARRAY['secretaria','financeiro','secretaria_financeiro','admin_financeiro','admin','admin_escola','staff_admin','diretor'])
);
COMMENT ON COLUMN public.mensalidades.antes_do_inicio IS 'Não se cobra por estar fora do período que a escola escolheu: antes do início das cobranças ou depois do último mês das classes de exame. Volta a cobrar-se se a escola mudar o período.';

-- O período por turma deixa de se editar: a escola decide uma vez, para todas as classes de exame.
REVOKE INSERT,UPDATE,DELETE ON public.turma_janelas_cobranca FROM authenticated,anon;

-- Igual à versão instalada, mais o último mês.
CREATE OR REPLACE FUNCTION internal.mensalidade_inicio_cobranca_v1()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=''
AS $$
DECLARE v_inicio date; v_ultimo date; v_mes date; v_fora boolean; m public.matriculas%ROWTYPE; p public.financeiro_tabelas%ROWTYPE; v_taxa numeric; v_base numeric;
BEGIN
 IF TG_OP='UPDATE' AND NEW.antes_do_inicio=OLD.antes_do_inicio THEN RETURN NEW; END IF;
 IF NEW.ano_referencia IS NOT NULL AND NEW.mes_referencia BETWEEN 1 AND 12 THEN v_mes:=make_date(NEW.ano_referencia,NEW.mes_referencia,1); END IF;
 SELECT i.inicio INTO v_inicio FROM public.financeiro_inicio_cobranca i JOIN public.anos_letivos y ON y.id=i.ano_letivo_id AND y.escola_id=i.escola_id
  WHERE i.escola_id=NEW.escola_id AND y.ano::text=NEW.ano_letivo;

 SELECT u.ultimo INTO v_ultimo FROM public.financeiro_ultimo_mes_exame u JOIN public.anos_letivos y ON y.id=u.ano_letivo_id AND y.escola_id=u.escola_id
  WHERE u.escola_id=NEW.escola_id AND y.ano::text=NEW.ano_letivo;
 v_fora:=coalesce(v_mes<v_inicio,false) OR coalesce(v_mes>v_ultimo,false);

 IF TG_OP='INSERT' THEN
  NEW.antes_do_inicio:=false;
  IF NOT v_fora OR NEW.status<>'pendente' OR coalesce(NEW.valor_pago_total,0)<>0 OR NEW.fiscal_documento_id IS NOT NULL
   -- Uma dívida antiga confirmada por alguém da escola continua a cobrar-se.
   OR EXISTS(SELECT 1 FROM public.financeiro_reconciliacoes_mensalidades r WHERE r.escola_id=NEW.escola_id AND r.mensalidade_id=NEW.id AND r.problema='DIVIDA_LEGADA_CONFIRMADA')
  THEN RETURN NEW; END IF;
  NEW.antes_do_inicio:=true;
 END IF;

 IF NEW.antes_do_inicio THEN
  IF NOT v_fora OR NEW.status<>'pendente' OR coalesce(NEW.valor_pago_total,0)<>0 OR NEW.fiscal_documento_id IS NOT NULL
  THEN RAISE EXCEPTION 'INICIO_COBRANCA_NAO_ABRANGE' USING ERRCODE='23514'; END IF;
  IF NEW.valor_original IS NULL OR NEW.valor_original-coalesce(NEW.desconto_aplicado,0) IS DISTINCT FROM NEW.valor THEN
   NEW.valor_original:=NEW.valor+coalesce(NEW.desconto_aplicado,0);
  END IF;
  NEW.status:='isento'; NEW.valor:=0; NEW.valor_previsto:=0;
  RETURN NEW;
 END IF;

 -- Volta a cobrar-se, como se fosse gerada hoje: turma, preço e bolsa actuais.
 IF OLD.status<>'isento' OR v_fora THEN RAISE EXCEPTION 'INICIO_COBRANCA_NAO_ABRANGE' USING ERRCODE='23514'; END IF;
 SELECT * INTO STRICT m FROM public.matriculas WHERE id=OLD.matricula_id AND escola_id=OLD.escola_id;
 SELECT f.* INTO p FROM public.turmas t, LATERAL public.financeiro_resolver_preco_v1(m.escola_id,m.ano_letivo,t.curso_id,t.classe_id) f WHERE t.id=m.turma_id AND t.escola_id=m.escola_id;
 -- A escola tornou esta propina gratuita: não há nada a repor.
 IF p.valor_mensalidade=0 AND p.propina_zero_confirmada THEN
  NEW.turma_id:=m.turma_id; NEW.tabela_id:=p.id; NEW.status:='isento'; NEW.valor:=0; NEW.valor_previsto:=0; NEW.valor_original:=0; NEW.desconto_aplicado:=0;
  RETURN NEW;
 END IF;
 v_base:=CASE WHEN coalesce(p.valor_mensalidade,0)>0 THEN p.valor_mensalidade ELSE OLD.valor_original END;
 NEW.turma_id:=m.turma_id; NEW.valor_original:=v_base;
 IF p.id IS NOT NULL THEN
  NEW.tabela_id:=p.id;
  IF p.dia_vencimento IS NOT NULL THEN NEW.data_vencimento:=make_date(NEW.ano_referencia,NEW.mes_referencia,least(greatest(p.dia_vencimento,1),28)); END IF;
 END IF;
 IF (m.bolsa_integral AND v_mes>=coalesce(date_trunc('month',m.bolsa_integral_inicio)::date,v_mes)) OR coalesce(m.percentagem_desconto,0)>=100 THEN
  NEW.status:='isento'; NEW.valor:=0; NEW.valor_previsto:=0; NEW.desconto_aplicado:=v_base; NEW.bolsa_isencao_integral:=coalesce(m.bolsa_integral,false);
  RETURN NEW;
 END IF;
 v_taxa:=public.klasse_percentagem_bolsa_parcial(coalesce(m.bolsa_parcial_periodos,'[]'::jsonb),NEW.data_vencimento);
 NEW.valor:=CASE WHEN v_taxa<>0 THEN greatest(0.01,round(v_base*(1-v_taxa/100),2)) ELSE round(v_base*(1-coalesce(m.percentagem_desconto,0)/100),2) END;
 NEW.valor_previsto:=NEW.valor; NEW.desconto_aplicado:=v_base-NEW.valor; NEW.status:='pendente';
 RETURN NEW;
END; $$;

-- O que acontece a cada propina do ano com este período. A pré-visualização e a gravação usam a mesma conta.
CREATE FUNCTION internal.periodo_cobranca_plano_v1(p_escola_id uuid,p_ano_letivo_id uuid,p_inicio date,p_ultimo date)
RETURNS TABLE(mensalidade_id uuid,accao text,valor numeric,mes date) LANGUAGE sql STABLE SECURITY DEFINER SET search_path=''
AS $$
 SELECT b.id,
  CASE WHEN b.antes_do_inicio AND b.status='isento' THEN 'repor'
   WHEN b.status<>'pendente' OR coalesce(b.valor_pago_total,0)<>0 OR b.fiscal_documento_id IS NOT NULL OR coalesce(b.status_fiscal,'pending')<>'pending'
    OR EXISTS(SELECT 1 FROM public.pagamentos p WHERE p.escola_id=b.escola_id AND p.mensalidade_id=b.id AND p.status NOT IN ('voided','estornado','cancelado','rejeitado','rejected'))
    OR EXISTS(SELECT 1 FROM public.payment_references r WHERE r.school_id=b.escola_id AND r.obligation_id=b.id AND r.status::text IN ('pending','active'))
    OR EXISTS(SELECT 1 FROM public.finance_payment_intents i WHERE i.escola_id=b.escola_id AND i.mensalidade_id=b.id AND i.status::text='pending')
    OR EXISTS(SELECT 1 FROM public.financeiro_reconciliacoes_mensalidades r WHERE r.escola_id=b.escola_id AND r.mensalidade_id=b.id AND r.problema='DIVIDA_LEGADA_CONFIRMADA')
   THEN 'manter' ELSE 'isentar' END,
  coalesce(b.valor_previsto,b.valor,0),
  c.mes
 FROM public.mensalidades b
 JOIN public.anos_letivos y ON y.id=p_ano_letivo_id AND y.escola_id=p_escola_id
 JOIN public.matriculas m ON m.id=b.matricula_id AND m.escola_id=b.escola_id
 JOIN public.alunos a ON a.id=b.aluno_id AND a.escola_id=b.escola_id
 CROSS JOIN LATERAL(SELECT CASE WHEN b.mes_referencia BETWEEN 1 AND 12 THEN make_date(b.ano_referencia,b.mes_referencia,1) END AS mes) c
 WHERE b.escola_id=p_escola_id AND b.ano_letivo=y.ano::text AND b.mes_referencia BETWEEN 1 AND 12 AND b.ano_referencia IS NOT NULL
  AND CASE WHEN b.antes_do_inicio AND b.status='isento'
   THEN c.mes BETWEEN p_inicio AND p_ultimo AND m.ativo AND lower(m.status) IN ('ativo','ativa') AND a.deleted_at IS NULL
    -- O último mês do ano só se cobra às classes de exame.
    AND CASE WHEN c.mes>=date_trunc('month',y.data_fim) THEN public.is_turma_classe_exame(m.turma_id) ELSE true END
   ELSE (c.mes<p_inicio OR c.mes>p_ultimo) AND b.status IN ('pendente','pago_parcial') END;
$$;
REVOKE ALL ON FUNCTION internal.periodo_cobranca_plano_v1(uuid,uuid,date,date) FROM PUBLIC,anon,authenticated,service_role;

-- Só o que muda por causa do início; o último mês é o que está definido.
CREATE OR REPLACE FUNCTION internal.inicio_cobranca_plano_v1(p_escola_id uuid,p_ano_letivo_id uuid,p_inicio date)
RETURNS TABLE(mensalidade_id uuid,accao text,valor numeric) LANGUAGE sql STABLE SECURITY DEFINER SET search_path=''
AS $$
 SELECT p.mensalidade_id,p.accao,p.valor FROM internal.periodo_cobranca_plano_v1(p_escola_id,p_ano_letivo_id,p_inicio,
  coalesce((SELECT u.ultimo FROM public.financeiro_ultimo_mes_exame u WHERE u.ano_letivo_id=p_ano_letivo_id AND u.escola_id=p_escola_id),'infinity')) p
 WHERE p.accao='repor' OR p.mes<p_inicio;
$$;

-- A escola decide numa só janela desde quando cobra e em que dia vence. Sem aplicar, conta; com aplicar, grava tudo ou nada.
DROP FUNCTION public.financeiro_cobranca_escola(uuid,date,integer,boolean);
CREATE FUNCTION public.financeiro_cobranca_escola(p_escola_id uuid,p_inicio date DEFAULT NULL,p_dia integer DEFAULT NULL,p_aplicar boolean DEFAULT false,p_ultimo date DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' SET statement_timeout='50s' SET lock_timeout='5s'
AS $$
DECLARE y public.anos_letivos%ROWTYPE; r jsonb; v_pode boolean:=true; v_dias jsonb; v_comum integer; v_regras jsonb; v_mudar uuid[]; v_manter integer;
 v_inicio date; v_fim date; v_ultimo date; v_exame boolean; v_parar uuid[]; v_repor uuid[]; v_u_manter integer; v_u_valor numeric; v_voltam integer;
BEGIN
 -- Confirma também a sessão, a escola e o papel.
 r:=public.financeiro_inicio_cobranca(p_escola_id);
 BEGIN PERFORM klasse_private.tuition_due_authority(p_escola_id,true); EXCEPTION WHEN insufficient_privilege THEN v_pode:=false; END;
 IF p_dia IS NOT NULL AND NOT v_pode THEN RAISE EXCEPTION 'not_allowed' USING ERRCODE='42501'; END IF;
 IF p_dia NOT BETWEEN 1 AND 28 THEN RAISE EXCEPTION 'INVALID_DAY' USING ERRCODE='22003'; END IF;
 IF p_aplicar AND p_inicio IS NULL AND p_dia IS NULL AND p_ultimo IS NULL THEN RAISE EXCEPTION 'INVALID_START' USING ERRCODE='22023'; END IF;
 IF p_aplicar THEN PERFORM pg_advisory_xact_lock(hashtextextended('inicio-cobranca:'||p_escola_id::text,0)); END IF;
 SELECT * INTO STRICT y FROM public.anos_letivos WHERE escola_id=p_escola_id AND ativo ORDER BY ano DESC,id LIMIT 1;
 v_fim:=date_trunc('month',y.data_fim)::date;
 v_inicio:=coalesce(p_inicio,(r->>'inicio')::date,'-infinity');
 SELECT coalesce((SELECT u.ultimo FROM public.financeiro_ultimo_mes_exame u WHERE u.ano_letivo_id=y.id AND u.escola_id=p_escola_id),v_fim) INTO v_ultimo;
 IF p_ultimo IS NOT NULL AND (p_ultimo NOT IN(v_fim,(v_fim-interval '1 month')::date) OR p_ultimo<date_trunc('month',y.data_inicio)) THEN RAISE EXCEPTION 'INVALID_LAST_MONTH' USING ERRCODE='22008'; END IF;
 IF (p_inicio IS NOT NULL OR p_ultimo IS NOT NULL) AND isfinite(v_inicio) AND v_inicio>coalesce(p_ultimo,v_ultimo) THEN RAISE EXCEPTION 'START_AFTER_LAST_MONTH' USING ERRCODE='22008'; END IF;

 IF p_dia IS NOT NULL THEN
  IF p_aplicar THEN
   SELECT coalesce(jsonb_agg(jsonb_build_object('id',f.id,'updated_at',f.updated_at)),'[]') INTO v_regras FROM public.financeiro_tabelas f WHERE f.escola_id=p_escola_id AND f.ano_letivo=y.ano;
   SELECT p.dia INTO v_comum FROM klasse_private.school_tuition_due_policy p WHERE p.escola_id=p_escola_id AND p.ano_letivo=y.ano;
   -- 40001 faria o pedido repetir-se sozinho sem fim.
   BEGIN PERFORM internal.apply_school_tuition_due_policy_v1(p_escola_id,y.id,y.ano,p_dia,v_comum,v_regras,NULL);
   EXCEPTION WHEN serialization_failure THEN RAISE EXCEPTION 'VENCIMENTO_OCUPADO' USING ERRCODE='55000'; END;
   PERFORM 1 FROM public.mensalidades WHERE escola_id=p_escola_id AND ano_letivo=y.ano::text AND (antes_do_inicio OR status IN ('pendente','pago_parcial')) ORDER BY id FOR UPDATE;
  END IF;
  SELECT coalesce(array_agg(mensalidade_id) FILTER(WHERE accao='mudar'),'{}'),count(*) FILTER(WHERE accao='manter') INTO v_mudar,v_manter
   FROM internal.vencimento_plano_v1(p_escola_id,y.id,p_dia,p_inicio,(now() AT TIME ZONE 'Africa/Luanda')::date) v
   JOIN public.mensalidades b ON b.id=v.mensalidade_id AND b.escola_id=p_escola_id
   WHERE p_ultimo IS NULL OR make_date(b.ano_referencia,b.mes_referencia,1)<=p_ultimo;
  IF p_aplicar THEN
   UPDATE public.mensalidades SET data_vencimento=date_trunc('month',data_vencimento)::date+p_dia-1 WHERE escola_id=p_escola_id AND id=ANY(v_mudar);
   INSERT INTO public.audit_logs(escola_id,actor_id,action,entity,entity_id,portal,details)
   VALUES(p_escola_id,auth.uid(),'DIA_VENCIMENTO_DEFINIDO','anos_letivos',y.id::text,'financeiro',jsonb_build_object('dia',p_dia,'mudam',cardinality(v_mudar),'mantidas',v_manter));
  END IF;
 END IF;

 IF p_ultimo IS NOT NULL THEN
  IF p_aplicar THEN
   PERFORM 1 FROM public.mensalidades WHERE escola_id=p_escola_id AND ano_letivo=y.ano::text AND (antes_do_inicio OR status IN ('pendente','pago_parcial')) ORDER BY id FOR UPDATE;
  END IF;
  -- Cada propina conta-se uma vez: ou por causa do início, ou por causa do último mês.
  SELECT coalesce(array_agg(mensalidade_id) FILTER(WHERE accao='isentar' AND mes>p_ultimo AND mes>=v_inicio),'{}'),
   coalesce(sum(valor) FILTER(WHERE accao='isentar' AND mes>p_ultimo AND mes>=v_inicio),0),
   count(*) FILTER(WHERE accao='manter' AND mes>p_ultimo AND mes>=v_inicio),
   coalesce(array_agg(mensalidade_id) FILTER(WHERE accao='repor' AND mes>v_ultimo),'{}'),
   count(*) FILTER(WHERE accao='repor' AND mes<=v_ultimo)
  INTO v_parar,v_u_valor,v_u_manter,v_repor,v_voltam FROM internal.periodo_cobranca_plano_v1(p_escola_id,y.id,v_inicio,p_ultimo);
  IF p_aplicar THEN
   INSERT INTO public.financeiro_ultimo_mes_exame(ano_letivo_id,escola_id,ultimo,definido_por) VALUES(y.id,p_escola_id,p_ultimo,auth.uid())
   ON CONFLICT(ano_letivo_id) DO UPDATE SET ultimo=EXCLUDED.ultimo,definido_por=EXCLUDED.definido_por,definido_em=clock_timestamp();
   UPDATE public.mensalidades SET antes_do_inicio=true WHERE escola_id=p_escola_id AND id=ANY(v_parar);
   -- Com um início novo, é ele que repõe, já até ao último mês escolhido.
   IF p_inicio IS NULL THEN UPDATE public.mensalidades SET antes_do_inicio=false WHERE escola_id=p_escola_id AND id=ANY(v_repor); END IF;
   INSERT INTO public.audit_logs(escola_id,actor_id,action,entity,entity_id,portal,details)
   VALUES(p_escola_id,auth.uid(),'ULTIMO_MES_EXAME_DEFINIDO','financeiro_ultimo_mes_exame',y.id::text,'financeiro',
    jsonb_build_object('ultimo',p_ultimo,'antes',v_ultimo,'deixam',cardinality(v_parar),'deixam_valor',v_u_valor,'voltam',cardinality(v_repor),'mantidas',v_u_manter));
   v_ultimo:=p_ultimo;
  END IF;
 END IF;

 -- Depois do dia: as propinas que voltam a cobrar-se já nascem com ele.
 IF p_inicio IS NOT NULL THEN r:=public.financeiro_inicio_cobranca(p_escola_id,p_inicio,p_aplicar);
 ELSIF p_aplicar THEN
  BEGIN
   PERFORM public.refresh_financeiro_read_models_ano();
   PERFORM public.refresh_mv_financeiro_carteira_alunos();
  EXCEPTION WHEN OTHERS THEN RAISE LOG 'VENCIMENTO_REFRESH %',SQLSTATE; END;
 END IF;
 SELECT coalesce(jsonb_agg(d ORDER BY d),'[]') INTO v_dias FROM(
  SELECT DISTINCT f.dia_vencimento d FROM public.financeiro_tabelas f WHERE f.escola_id=p_escola_id AND f.ano_letivo=y.ano AND f.dia_vencimento IS NOT NULL) x;
 r:=r||jsonb_build_object('dias',v_dias,'pode_mudar_dia',v_pode);
 IF p_dia IS NOT NULL THEN r:=r||jsonb_build_object('dia_escolhido',p_dia,'dia_mudam',cardinality(v_mudar),'dia_mantidas',v_manter); END IF;
 SELECT EXISTS(SELECT 1 FROM public.turmas t WHERE t.escola_id=p_escola_id AND t.ano_letivo_id=y.id AND t.status_validacao='ativo' AND public.is_turma_classe_exame(t.id)) INTO v_exame;
 r:=r||jsonb_build_object('ultimo',v_ultimo,'ultimos',CASE WHEN v_exame AND v_fim>date_trunc('month',y.data_inicio) THEN jsonb_build_array((v_fim-interval '1 month')::date,v_fim) ELSE '[]' END);
 IF p_ultimo IS NOT NULL THEN
  r:=r||jsonb_build_object('ultimo_escolhido',p_ultimo,'ultimo_deixam',cardinality(v_parar),'ultimo_deixam_valor',v_u_valor,'ultimo_voltam',cardinality(v_repor),'ultimo_mantidas',v_u_manter);
  IF p_inicio IS NOT NULL THEN r:=r||jsonb_build_object('voltam',v_voltam); END IF;
 END IF;
 RETURN r;
END; $$;
REVOKE ALL ON FUNCTION public.financeiro_cobranca_escola(uuid,date,integer,boolean,date) FROM PUBLIC,anon,service_role;
GRANT EXECUTE ON FUNCTION public.financeiro_cobranca_escola(uuid,date,integer,boolean,date) TO authenticated;
COMMIT;
