BEGIN;
SET LOCAL lock_timeout='5s';
-- Mês em que a escola começa a cobrar propinas pelo KLASSE em cada ano lectivo. Sem linha: cobra-se desde o início do ano.
CREATE TABLE public.financeiro_inicio_cobranca (
 ano_letivo_id uuid PRIMARY KEY REFERENCES public.anos_letivos(id) ON DELETE CASCADE,
 escola_id uuid NOT NULL REFERENCES public.escolas(id) ON DELETE CASCADE,
 inicio date NOT NULL CHECK(inicio=date_trunc('month',inicio)::date),
 definido_por uuid NOT NULL,
 definido_em timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX financeiro_inicio_cobranca_escola_idx ON public.financeiro_inicio_cobranca(escola_id);
ALTER TABLE public.financeiro_inicio_cobranca ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.financeiro_inicio_cobranca FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT ON public.financeiro_inicio_cobranca TO authenticated;
CREATE POLICY financeiro_inicio_cobranca_select ON public.financeiro_inicio_cobranca FOR SELECT TO authenticated USING(
 (SELECT public.klasse_auth_session_live()) AND escola_id=(SELECT public.current_tenant_escola_id())
 AND public.user_has_role_in_school(escola_id,ARRAY['financeiro','secretaria_financeiro','admin_financeiro','admin','admin_escola','staff_admin','diretor'])
);

-- Marca as propinas que só estão isentas por serem anteriores ao início, para voltarem se o mês mudar.
ALTER TABLE public.mensalidades ADD COLUMN antes_do_inicio boolean NOT NULL DEFAULT false;

CREATE FUNCTION internal.mensalidade_inicio_cobranca_v1()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=''
AS $$
DECLARE v_inicio date; v_mes date; m public.matriculas%ROWTYPE; p public.financeiro_tabelas%ROWTYPE; v_taxa numeric; v_base numeric;
BEGIN
 IF TG_OP='UPDATE' AND NEW.antes_do_inicio=OLD.antes_do_inicio THEN RETURN NEW; END IF;
 IF NEW.ano_referencia IS NOT NULL AND NEW.mes_referencia BETWEEN 1 AND 12 THEN v_mes:=make_date(NEW.ano_referencia,NEW.mes_referencia,1); END IF;
 SELECT i.inicio INTO v_inicio FROM public.financeiro_inicio_cobranca i JOIN public.anos_letivos y ON y.id=i.ano_letivo_id AND y.escola_id=i.escola_id
  WHERE i.escola_id=NEW.escola_id AND y.ano::text=NEW.ano_letivo;

 IF TG_OP='INSERT' THEN
  NEW.antes_do_inicio:=false;
  IF v_inicio IS NULL OR v_mes IS NULL OR v_mes>=v_inicio OR NEW.status<>'pendente' OR coalesce(NEW.valor_pago_total,0)<>0 OR NEW.fiscal_documento_id IS NOT NULL
   -- Uma dívida antiga confirmada por alguém da escola continua a cobrar-se.
   OR EXISTS(SELECT 1 FROM public.financeiro_reconciliacoes_mensalidades r WHERE r.escola_id=NEW.escola_id AND r.mensalidade_id=NEW.id AND r.problema='DIVIDA_LEGADA_CONFIRMADA')
  THEN RETURN NEW; END IF;
  NEW.antes_do_inicio:=true;
 END IF;

 IF NEW.antes_do_inicio THEN
  IF v_mes IS NULL OR v_inicio IS NULL OR v_mes>=v_inicio OR NEW.status<>'pendente' OR coalesce(NEW.valor_pago_total,0)<>0 OR NEW.fiscal_documento_id IS NOT NULL
  THEN RAISE EXCEPTION 'INICIO_COBRANCA_NAO_ABRANGE' USING ERRCODE='23514'; END IF;
  IF NEW.valor_original IS NULL OR NEW.valor_original-coalesce(NEW.desconto_aplicado,0) IS DISTINCT FROM NEW.valor THEN
   NEW.valor_original:=NEW.valor+coalesce(NEW.desconto_aplicado,0);
  END IF;
  NEW.status:='isento'; NEW.valor:=0; NEW.valor_previsto:=0;
  RETURN NEW;
 END IF;

 -- Volta a cobrar-se, como se fosse gerada hoje: turma, preço e bolsa actuais.
 IF OLD.status<>'isento' OR (v_inicio IS NOT NULL AND v_mes<v_inicio) THEN RAISE EXCEPTION 'INICIO_COBRANCA_NAO_ABRANGE' USING ERRCODE='23514'; END IF;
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
REVOKE ALL ON FUNCTION internal.mensalidade_inicio_cobranca_v1() FROM PUBLIC,anon,authenticated,service_role;
-- Corre depois das regras de bolsa e de calendário, que calculam o valor da propina.
CREATE TRIGGER trg_zz_inicio_cobranca BEFORE INSERT OR UPDATE OF antes_do_inicio ON public.mensalidades
 FOR EACH ROW EXECUTE FUNCTION internal.mensalidade_inicio_cobranca_v1();

-- O que acontece a cada propina do ano se o início passar a ser este. A pré-visualização e a gravação usam a mesma conta.
CREATE FUNCTION internal.inicio_cobranca_plano_v1(p_escola_id uuid,p_ano_letivo_id uuid,p_inicio date)
RETURNS TABLE(mensalidade_id uuid,accao text,valor numeric) LANGUAGE sql STABLE SECURITY DEFINER SET search_path=''
AS $$
 SELECT b.id,
  CASE WHEN b.antes_do_inicio AND b.status='isento' THEN 'repor'
   WHEN b.status<>'pendente' OR coalesce(b.valor_pago_total,0)<>0 OR b.fiscal_documento_id IS NOT NULL OR coalesce(b.status_fiscal,'pending')<>'pending'
    OR EXISTS(SELECT 1 FROM public.pagamentos p WHERE p.escola_id=b.escola_id AND p.mensalidade_id=b.id AND p.status NOT IN ('voided','estornado','cancelado','rejeitado','rejected'))
    OR EXISTS(SELECT 1 FROM public.payment_references r WHERE r.school_id=b.escola_id AND r.obligation_id=b.id AND r.status::text IN ('pending','active'))
    OR EXISTS(SELECT 1 FROM public.finance_payment_intents i WHERE i.escola_id=b.escola_id AND i.mensalidade_id=b.id AND i.status::text='pending')
    OR EXISTS(SELECT 1 FROM public.financeiro_reconciliacoes_mensalidades r WHERE r.escola_id=b.escola_id AND r.mensalidade_id=b.id AND r.problema='DIVIDA_LEGADA_CONFIRMADA')
   THEN 'manter' ELSE 'isentar' END,
  coalesce(b.valor_previsto,b.valor,0)
 FROM public.mensalidades b
 JOIN public.anos_letivos y ON y.id=p_ano_letivo_id AND y.escola_id=p_escola_id
 JOIN public.matriculas m ON m.id=b.matricula_id AND m.escola_id=b.escola_id
 JOIN public.alunos a ON a.id=b.aluno_id AND a.escola_id=b.escola_id
 WHERE b.escola_id=p_escola_id AND b.ano_letivo=y.ano::text AND b.mes_referencia BETWEEN 1 AND 12 AND b.ano_referencia IS NOT NULL
  AND CASE WHEN b.antes_do_inicio AND b.status='isento'
   THEN make_date(b.ano_referencia,b.mes_referencia,1)>=p_inicio AND m.ativo AND lower(m.status) IN ('ativo','ativa') AND a.deleted_at IS NULL
   ELSE make_date(b.ano_referencia,b.mes_referencia,1)<p_inicio AND b.status IN ('pendente','pago_parcial') END;
$$;
REVOKE ALL ON FUNCTION internal.inicio_cobranca_plano_v1(uuid,uuid,date) FROM PUBLIC,anon,authenticated,service_role;

-- Sem mês: diz o que está definido. Com mês: conta. Com p_aplicar: grava.
CREATE FUNCTION public.financeiro_inicio_cobranca(p_escola_id uuid,p_inicio date DEFAULT NULL,p_aplicar boolean DEFAULT false)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' SET statement_timeout='50s' SET lock_timeout='5s'
AS $$
DECLARE y public.anos_letivos%ROWTYPE; v_actual date; v_de date; v_ate date; v_pago date; v_isentar uuid[]; v_repor uuid[]; v_manter int; v_valor numeric; v_resumo jsonb;
BEGIN
 IF auth.uid() IS NULL OR NOT coalesce(public.klasse_auth_session_live(),false) OR public.current_tenant_escola_id() IS DISTINCT FROM p_escola_id
  OR NOT coalesce(public.user_has_role_in_school(p_escola_id,ARRAY['financeiro','admin_financeiro','admin','admin_escola','staff_admin','diretor']),false)
 THEN RAISE EXCEPTION 'not_allowed' USING ERRCODE='42501'; END IF;
 IF p_aplicar THEN PERFORM pg_advisory_xact_lock(hashtextextended('inicio-cobranca:'||p_escola_id::text,0)); END IF;
 SELECT * INTO y FROM public.anos_letivos WHERE escola_id=p_escola_id AND ativo ORDER BY ano DESC,id LIMIT 1;
 IF NOT FOUND OR y.data_inicio IS NULL OR y.data_fim IS NULL THEN RAISE EXCEPTION 'ACTIVE_YEAR_REQUIRED' USING ERRCODE='P0002'; END IF;
 IF p_aplicar THEN
  -- Um pagamento em curso termina primeiro; só depois se vê o que já foi recebido.
  PERFORM 1 FROM public.mensalidades WHERE escola_id=p_escola_id AND ano_letivo=y.ano::text AND (antes_do_inicio OR status IN ('pendente','pago_parcial')) ORDER BY id FOR UPDATE;
 END IF;
 SELECT inicio INTO v_actual FROM public.financeiro_inicio_cobranca WHERE ano_letivo_id=y.id AND escola_id=p_escola_id;
 -- Depois de receber a propina de um mês, a cobrança já começou: o início não pode ser posterior.
 SELECT min(make_date(ano_referencia,mes_referencia,1)) INTO v_pago FROM public.mensalidades
  WHERE escola_id=p_escola_id AND ano_letivo=y.ano::text AND valor_pago_total>0 AND mes_referencia BETWEEN 1 AND 12 AND ano_referencia IS NOT NULL;
 v_de:=date_trunc('month',y.data_inicio)::date;
 v_ate:=greatest(v_de,least(date_trunc('month',y.data_fim)::date,coalesce(v_pago,date_trunc('month',y.data_fim)::date)));
 v_resumo:=jsonb_build_object('inicio',v_actual,'de',v_de,'ate',v_ate);
 IF p_inicio IS NULL THEN
  IF p_aplicar THEN RAISE EXCEPTION 'INVALID_START' USING ERRCODE='22023'; END IF;
  RETURN v_resumo;
 END IF;
 IF NOT isfinite(p_inicio) OR p_inicio<>date_trunc('month',p_inicio)::date OR p_inicio NOT BETWEEN v_de AND v_ate THEN RAISE EXCEPTION 'INVALID_START' USING ERRCODE='22023'; END IF;

 IF p_aplicar THEN
  INSERT INTO public.financeiro_inicio_cobranca(ano_letivo_id,escola_id,inicio,definido_por) VALUES(y.id,p_escola_id,p_inicio,auth.uid())
  ON CONFLICT(ano_letivo_id) DO UPDATE SET inicio=EXCLUDED.inicio,definido_por=EXCLUDED.definido_por,definido_em=clock_timestamp();
 END IF;
 SELECT coalesce(array_agg(mensalidade_id) FILTER(WHERE accao='isentar'),'{}'),coalesce(array_agg(mensalidade_id) FILTER(WHERE accao='repor'),'{}'),
  count(*) FILTER(WHERE accao='manter'),coalesce(sum(valor) FILTER(WHERE accao='isentar'),0)
 INTO v_isentar,v_repor,v_manter,v_valor FROM internal.inicio_cobranca_plano_v1(p_escola_id,y.id,p_inicio);
 v_resumo:=v_resumo||jsonb_build_object('escolhido',p_inicio,'deixam',cardinality(v_isentar),'deixam_valor',v_valor,'voltam',cardinality(v_repor),'mantidas',v_manter);
 IF NOT p_aplicar THEN RETURN v_resumo; END IF;

 UPDATE public.mensalidades SET antes_do_inicio=true WHERE escola_id=p_escola_id AND id=ANY(v_isentar);
 UPDATE public.mensalidades SET antes_do_inicio=false WHERE escola_id=p_escola_id AND id=ANY(v_repor);
 INSERT INTO public.audit_logs(escola_id,actor_id,action,entity,entity_id,portal,details)
 VALUES(p_escola_id,auth.uid(),'INICIO_COBRANCA_DEFINIDO','financeiro_inicio_cobranca',y.id::text,'financeiro',v_resumo);
 -- O painel mostra logo o resultado. Se isto falhar, a actualização periódica trata disso.
 BEGIN
  PERFORM public.refresh_financeiro_read_models_ano();
  PERFORM public.refresh_mv_financeiro_carteira_alunos();
 EXCEPTION WHEN OTHERS THEN RAISE LOG 'INICIO_COBRANCA_REFRESH %',SQLSTATE; END;
 RETURN v_resumo||jsonb_build_object('inicio',p_inicio);
END; $$;
REVOKE ALL ON FUNCTION public.financeiro_inicio_cobranca(uuid,date,boolean) FROM PUBLIC,anon,service_role;
GRANT EXECUTE ON FUNCTION public.financeiro_inicio_cobranca(uuid,date,boolean) TO authenticated;
COMMIT;
