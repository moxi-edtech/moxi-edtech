BEGIN;
SET LOCAL lock_timeout='5s';
-- A escola pode usar o KLASSE antes de começar a cobrar: inicio='infinity' deixa o ano inteiro sem propinas a cobrar,
-- incluindo as de quem se matricular entretanto. Ao escolher o mês, voltam com o preço, o dia e a bolsa desse momento.
COMMENT ON COLUMN public.financeiro_inicio_cobranca.inicio IS 'Primeiro mês cobrado. infinity = a escola ainda não começou a cobrar.';

-- A Secretaria matricula: precisa de saber que meses já se cobram.
ALTER POLICY financeiro_inicio_cobranca_select ON public.financeiro_inicio_cobranca USING(
 (SELECT public.klasse_auth_session_live()) AND escola_id=(SELECT public.current_tenant_escola_id())
 AND public.user_has_role_in_school(escola_id,ARRAY['secretaria','financeiro','secretaria_financeiro','admin_financeiro','admin','admin_escola','staff_admin','diretor'])
);

CREATE OR REPLACE FUNCTION public.financeiro_inicio_cobranca(p_escola_id uuid,p_inicio date DEFAULT NULL,p_aplicar boolean DEFAULT false)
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
 v_resumo:=jsonb_build_object('inicio',v_actual,'de',v_de,'ate',v_ate,'pode_esperar',v_pago IS NULL);
 IF p_inicio IS NULL THEN
  IF p_aplicar THEN RAISE EXCEPTION 'INVALID_START' USING ERRCODE='22023'; END IF;
  RETURN v_resumo;
 END IF;
 -- 'infinity' = a escola ainda não começou a cobrar. Deixa de ser possível depois da primeira propina recebida.
 IF p_inicio='infinity'::date THEN
  IF v_pago IS NOT NULL THEN RAISE EXCEPTION 'INVALID_START' USING ERRCODE='22023'; END IF;
 ELSIF NOT isfinite(p_inicio) OR p_inicio<>date_trunc('month',p_inicio)::date OR p_inicio NOT BETWEEN v_de AND v_ate THEN RAISE EXCEPTION 'INVALID_START' USING ERRCODE='22023'; END IF;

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
COMMIT;
