-- Incremental recovery using the existing annual generator. No automatic data backfill.
BEGIN;
DO $drift$ BEGIN
 IF (SELECT md5(prosrc) FROM pg_proc WHERE oid='public.financeiro_reaplicar_preco_v1(uuid,uuid,uuid,numeric,text,text,text)'::regprocedure) IS DISTINCT FROM '80bebc99329289262099b1e5e29faccc'
 OR (SELECT md5(prosrc) FROM pg_proc WHERE oid='financeiro.gerar_carnet_anual(uuid)'::regprocedure) IS DISTINCT FROM '0b9cf2f03457aa75429838de9f64f36e'
 OR (SELECT md5(prosrc) FROM pg_proc WHERE oid='public.gerar_mensalidades_nova_matricula()'::regprocedure) IS DISTINCT FROM 'a1145ddff4519fd1826fd86164c7ce3e'
 THEN RAISE EXCEPTION 'TUITION_RECOVERY_SOURCE_DRIFT'; END IF;
END $drift$;
CREATE OR REPLACE FUNCTION financeiro.gerar_carnet_anual(p_matricula_id uuid, p_inicio_minimo date)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_matricula record;
  v_turma record;
  v_data_inicio date;
  v_data_fim date;
  v_mes_final date;
  v_valor numeric;
  v_base numeric;
  v_tabela_id uuid;
  v_dia_vencimento integer;
  v_total integer := 0;
begin
  select
    m.id, m.escola_id, m.aluno_id, m.turma_id, m.ano_letivo, m.status,
    m.data_inicio_financeiro, m.data_matricula, m.created_at, m.percentagem_desconto
  into v_matricula
  from public.matriculas m
  where m.id = p_matricula_id;

  if v_matricula.id is null then
    raise exception 'Matrícula não encontrada.';
  end if;

  select
    t.curso_id,
    t.classe_id,
    t.ano_letivo_id,
    public.is_turma_classe_exame(t.id) as is_classe_exame
  into v_turma
  from public.turmas t
  where t.id = v_matricula.turma_id and t.escola_id = v_matricula.escola_id;

  if v_turma.curso_id is null and v_turma.classe_id is null then
    raise exception 'Turma não encontrada para matrícula.';
  end if;

  select al.data_inicio, coalesce(j.data_fim, al.data_fim)
    into v_data_inicio, v_data_fim
  from public.anos_letivos al
  left join public.turma_janelas_cobranca j
    on j.ano_letivo_id = al.id
   and j.turma_id = v_matricula.turma_id
   and public.is_turma_classe_exame(v_matricula.turma_id)
  where al.id = v_turma.ano_letivo_id
    and al.escola_id = v_matricula.escola_id
  limit 1;

  if v_turma.ano_letivo_id is null or v_data_inicio is null or v_data_fim is null then
    raise exception 'Calendário académico não configurado para a turma do ano letivo %',
      v_matricula.ano_letivo;
  end if;

  if exists (
    select 1
    from public.anos_letivos al
    where al.id = v_turma.ano_letivo_id
      and al.ano is distinct from v_matricula.ano_letivo
  ) then
    raise exception 'Calendário académico da turma não corresponde ao ano letivo da matrícula (%)',
      v_matricula.ano_letivo;
  end if;

  -- Do not automatically create obligations before the enrollment cutover.
  v_data_inicio := greatest(date_trunc('month', v_data_inicio)::date,
                            date_trunc('month', v_matricula.data_inicio_financeiro)::date,
                            date_trunc('month', p_inicio_minimo)::date);
  v_mes_final := date_trunc('month', v_data_fim)::date;

  with regras as (
    select ft.id, ft.valor_mensalidade, ft.dia_vencimento, ft.session_id, 1 as prioridade
    from public.financeiro_tabelas ft
    where ft.escola_id = v_matricula.escola_id
      and ft.ano_letivo = v_matricula.ano_letivo
      and (ft.session_id = v_turma.ano_letivo_id or ft.session_id is null)
      and ft.curso_id = v_turma.curso_id
      and ft.classe_id = v_turma.classe_id
    union all
    select ft.id, ft.valor_mensalidade, ft.dia_vencimento, ft.session_id, 2
    from public.financeiro_tabelas ft
    where ft.escola_id = v_matricula.escola_id
      and ft.ano_letivo = v_matricula.ano_letivo
      and (ft.session_id = v_turma.ano_letivo_id or ft.session_id is null)
      and ft.curso_id = v_turma.curso_id
      and ft.classe_id is null
    union all
    select ft.id, ft.valor_mensalidade, ft.dia_vencimento, ft.session_id, 3
    from public.financeiro_tabelas ft
    where ft.escola_id = v_matricula.escola_id
      and ft.ano_letivo = v_matricula.ano_letivo
      and (ft.session_id = v_turma.ano_letivo_id or ft.session_id is null)
      and ft.curso_id is null
      and ft.classe_id is null
  ), escolhida as (
    select id, valor_mensalidade, dia_vencimento
    from regras
    order by prioridade, (session_id is not null) desc, id
    limit 1
  )
  select id, coalesce(valor_mensalidade, 0), coalesce(dia_vencimento, 10)
    into v_tabela_id, v_base, v_dia_vencimento
  from escolhida;

  v_valor := round(v_base * (1 - coalesce(v_matricula.percentagem_desconto,0)/100),2);
  with meses as (
    select
      extract(month from gs)::int as mes_referencia,
      extract(year from gs)::int as ano_referencia
    from generate_series(v_data_inicio, v_mes_final, interval '1 month') gs
    where v_turma.is_classe_exame or date_trunc('month', gs)::date < v_mes_final
  ), inseridos as (
    insert into public.mensalidades (
      escola_id, aluno_id, turma_id, ano_letivo,
      mes_referencia, ano_referencia,
      valor, valor_previsto, valor_original, desconto_aplicado, tabela_id, valor_pago_total,
      status, data_vencimento, matricula_id
    )
    select
      v_matricula.escola_id,
      v_matricula.aluno_id,
      v_matricula.turma_id,
      v_matricula.ano_letivo::text,
      m.mes_referencia,
      m.ano_referencia,
      v_valor,
      v_valor,
      v_base,
      v_base-v_valor,
      v_tabela_id,
      0,
      'pendente',
      make_date(
        m.ano_referencia,
        m.mes_referencia,
        least(greatest(coalesce(v_dia_vencimento, 10), 1), 28)
      ),
      v_matricula.id
    from meses m
    where v_valor > 0
      and not exists(select 1 from public.mensalidades b where b.escola_id=v_matricula.escola_id and b.aluno_id=v_matricula.aluno_id and b.ano_referencia=m.ano_referencia and b.mes_referencia=m.mes_referencia)
    on conflict (escola_id, matricula_id, ano_referencia, mes_referencia) do nothing
    returning id
  )
  select count(*) into v_total from inseridos;

  return jsonb_build_object(
    'ok', true,
    'mensalidades', v_total,
    'mes_inicio_cobrado', v_data_inicio,
    'mes_final_cobrado', v_mes_final,
    'is_classe_exame', v_turma.is_classe_exame,
    'retroativo_ao_inicio_periodo', false
  );
end;
$function$;
REVOKE ALL ON FUNCTION financeiro.gerar_carnet_anual(uuid,date) FROM PUBLIC,anon,authenticated,service_role;
CREATE OR REPLACE FUNCTION financeiro.gerar_carnet_anual(p_matricula_id uuid)
RETURNS jsonb LANGUAGE sql SECURITY DEFINER SET search_path='' AS $wrapper$
 SELECT financeiro.gerar_carnet_anual(p_matricula_id,NULL::date)
$wrapper$;
CREATE OR REPLACE FUNCTION public.gerar_mensalidades_nova_matricula()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_matricula record;
  v_ano_letivo_config record;
  v_tabela_preco record;
  v_valor_base numeric;
  v_valor_final numeric;
  v_desconto_kz numeric;
  v_dia_vencimento int;
  v_mes date;
  v_mes_final date;
  v_inserted_count int := 0;
  v_inserted_id uuid;

BEGIN
  IF TG_NAME='trg_crm_generate_reviewed_tuition' THEN
    IF NOT klasse_private.crm_batch_authorized(NEW.escola_id,NEW.aluno_id,NEW.id,'bolsa') THEN RETURN NEW; END IF;
    UPDATE klasse_private.crm_batch_capability SET billing_phase='generated'
    WHERE transaction_id=pg_current_xact_id() AND billing_phase='generate' AND matricula_id=NEW.id;
    IF NOT FOUND THEN RETURN NEW; END IF;
  ELSIF TG_OP='INSERT' AND klasse_private.crm_batch_authorized(NEW.escola_id,NEW.aluno_id,NULL,'matricula')
    AND EXISTS(SELECT 1 FROM klasse_private.crm_batch_capability WHERE transaction_id=pg_current_xact_id() AND billing_phase='defer') THEN
    RETURN NEW;
  END IF;
  SELECT m.id,
    m.aluno_id,
    m.turma_id,
    m.ano_letivo,
    m.escola_id,
    m.percentagem_desconto,
    m.data_inicio_financeiro,
    t.curso_id,
    t.classe_id,
    public.is_turma_classe_exame(t.id) as is_classe_exame
  into v_matricula
  from public.matriculas m
  join public.turmas t on m.turma_id = t.id
  where m.id = new.id;

  select al.data_inicio, al.data_fim
    into v_ano_letivo_config
  from public.anos_letivos al
  where al.escola_id = v_matricula.escola_id
    and al.ano = v_matricula.ano_letivo;

  if v_ano_letivo_config is null then
    return new;
  end if;

  select valor_mensalidade, dia_vencimento
    into v_tabela_preco
  from public.financeiro_tabelas
  where escola_id = v_matricula.escola_id
    and ano_letivo = v_matricula.ano_letivo
    and curso_id = v_matricula.curso_id
    and classe_id = v_matricula.classe_id
  limit 1;

  if v_tabela_preco is null then
    select valor_mensalidade, dia_vencimento
      into v_tabela_preco
    from public.financeiro_tabelas
    where escola_id = v_matricula.escola_id
      and ano_letivo = v_matricula.ano_letivo
      and curso_id = v_matricula.curso_id
      and classe_id is null
    limit 1;
  end if;

  if v_tabela_preco is null then
    select valor_mensalidade, dia_vencimento
      into v_tabela_preco
    from public.financeiro_tabelas
    where escola_id = v_matricula.escola_id
      and ano_letivo = v_matricula.ano_letivo
      and curso_id is null
      and classe_id is null
    limit 1;
  end if;

  if v_tabela_preco is null then
    -- No configured tuition: leave generation to the existing batch path after configuration.
    RETURN NEW;
  else
    v_valor_base := v_tabela_preco.valor_mensalidade;
    v_dia_vencimento := coalesce(v_tabela_preco.dia_vencimento, 10);
  end if;

  IF v_valor_base IS NULL OR v_valor_base <= 0 THEN RETURN NEW; END IF;
  v_valor_final := v_valor_base * (1 - (coalesce(v_matricula.percentagem_desconto, 0) / 100));
  v_desconto_kz := v_valor_base - v_valor_final;
  v_mes_final := date_trunc('month', v_ano_letivo_config.data_fim)::date;

  for v_mes in
    select date_trunc('month', d)::date
    from generate_series(
      greatest(date_trunc('month', v_ano_letivo_config.data_inicio)::date,
               date_trunc('month', v_matricula.data_inicio_financeiro)::date),
      v_ano_letivo_config.data_fim,
      '1 month'::interval
    ) d
  loop
    if v_matricula.is_classe_exame or v_mes < v_mes_final then
      v_inserted_id := null;

      insert into public.mensalidades (
        aluno_id, matricula_id, escola_id,
        ano_letivo, mes_referencia, ano_referencia,
        valor, valor_previsto, valor_original, desconto_aplicado,
        data_vencimento, status
      ) values (
        new.aluno_id, new.id, v_matricula.escola_id,
        v_matricula.ano_letivo::text,
        extract(month from v_mes)::int,
        extract(year from v_mes)::int,
        v_valor_final, v_valor_final, v_valor_base, v_desconto_kz,
        make_date(
          extract(year from v_mes)::int,
          extract(month from v_mes)::int,
          least(greatest(v_dia_vencimento, 1), 28)
        ),
        'pendente'
      )
      on conflict (escola_id, matricula_id, ano_referencia, mes_referencia) do nothing
      returning id into v_inserted_id;

      if v_inserted_id is not null then
        v_inserted_count := v_inserted_count + 1;
      end if;
    end if;
  end loop;

  if v_inserted_count > 0 then
    insert into public.audit_logs (
      escola_id, actor_id, action, entity, entity_id, portal, details
    ) values (
      v_matricula.escola_id,
      auth.uid(),
      'MENSALIDADES_GERADAS',
      'matriculas',
      new.id::text,
      'system',
      jsonb_build_object(
        'mensalidades_criadas', v_inserted_count,
        'valor_base', v_valor_base,
        'valor_final', v_valor_final,
        'percentagem_desconto', v_matricula.percentagem_desconto,
        'is_classe_exame', v_matricula.is_classe_exame,
        'inicio_financeiro', greatest(date_trunc('month', v_ano_letivo_config.data_inicio)::date,
                                     date_trunc('month', v_matricula.data_inicio_financeiro)::date),
        'retroativo_ao_inicio_periodo', false
      )
    );
  end if;

  return new;
end;
$function$;
CREATE OR REPLACE FUNCTION public.financeiro_reaplicar_preco_v1(p_escola_id uuid, p_session_id uuid, p_tabela_id uuid, p_valor numeric, p_scope text, p_confirmacao text DEFAULT NULL::text, p_motivo text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
 v_year public.anos_letivos%ROWTYPE;
 v_price public.financeiro_tabelas%ROWTYPE;
 v_ids uuid[]; v_count int; v_total int; v_token text; v_student uuid;
 v_changed int; v_month date := date_trunc('month',now() AT TIME ZONE 'Africa/Luanda')::date;
 v_delta numeric;
 v_generate jsonb; v_pending int; v_item jsonb; v_generated int:=0; v_generation jsonb;
BEGIN
 IF auth.uid() IS NULL OR NOT coalesce(public.klasse_auth_session_live(),false) OR p_escola_id IS NULL OR p_session_id IS NULL OR p_tabela_id IS NULL
  OR public.current_tenant_escola_id() IS DISTINCT FROM p_escola_id
  OR NOT coalesce(public.user_has_role_in_school(p_escola_id,ARRAY['admin','admin_escola','staff_admin','admin_financeiro','financeiro']),false)
 THEN RAISE EXCEPTION 'Sem permissão.' USING ERRCODE='42501'; END IF;
 IF p_scope IS NULL OR p_scope NOT IN ('future','all') OR p_valor IS NULL OR p_valor::text IN ('NaN','Infinity','-Infinity')
  OR p_valor<0.01 OR p_valor>99999999999.99 OR p_valor<>round(p_valor,2)
 THEN RAISE EXCEPTION 'Valor ou âmbito inválido.' USING ERRCODE='22023'; END IF;
 IF p_confirmacao IS NOT NULL AND p_scope='all' AND length(btrim(coalesce(p_motivo,''))) NOT BETWEEN 10 AND 300
 THEN RAISE EXCEPTION 'Indique o motivo para incluir competências vencidas.' USING ERRCODE='22023'; END IF;

 SELECT * INTO STRICT v_year FROM public.anos_letivos WHERE id=p_session_id AND escola_id=p_escola_id AND ativo=true;
 SELECT * INTO STRICT v_price FROM public.financeiro_tabelas WHERE id=p_tabela_id AND escola_id=p_escola_id
  AND ano_letivo=v_year.ano AND (session_id=p_session_id OR session_id IS NULL)
  AND curso_id IS NOT NULL AND classe_id IS NOT NULL;
 IF NOT EXISTS(SELECT 1 FROM public.classes c WHERE c.id=v_price.classe_id AND c.escola_id=p_escola_id
  AND c.curso_id=v_price.curso_id AND (c.ano_letivo_id IS NULL OR c.ano_letivo_id=p_session_id))
 THEN RAISE EXCEPTION 'Classe fora do ano seleccionado.'; END IF;
 IF EXISTS(SELECT 1 FROM public.financeiro_tabelas f WHERE f.escola_id=p_escola_id AND f.ano_letivo=v_year.ano
   AND f.classe_id=v_price.classe_id AND f.curso_id=v_price.curso_id AND f.id<>v_price.id
   AND (f.session_id IS NULL OR f.session_id=p_session_id))
 THEN RAISE EXCEPTION 'Preço ambíguo. Reveja a configuração.'; END IF;
 IF (SELECT count(*) FROM public.anos_letivos y WHERE y.escola_id=p_escola_id AND y.ano=v_year.ano)<>1
 THEN RAISE EXCEPTION 'Ano lectivo ambíguo.'; END IF;

 -- Serialize with the canonical student payment/transfer guard. Lock enrollments
 -- before billing rows; try-lock aborts rather than waiting on a payment.
 IF p_confirmacao IS NOT NULL THEN
   FOR v_student IN SELECT DISTINCT m.aluno_id FROM public.matriculas m
    JOIN public.turmas t ON t.id=m.turma_id AND t.escola_id=m.escola_id
    WHERE m.escola_id=p_escola_id AND m.session_id=p_session_id AND m.ano_letivo=v_year.ano
      AND t.session_id=p_session_id AND t.curso_id=v_price.curso_id AND t.classe_id=v_price.classe_id
    ORDER BY m.aluno_id
   LOOP
     IF NOT pg_try_advisory_xact_lock(hashtextextended('financeiro:student:'||p_escola_id::text||':'||v_student::text,0))
     THEN RAISE EXCEPTION 'Existe uma operação financeira concorrente. Actualize a pré-visualização.' USING ERRCODE='40001'; END IF;
   END LOOP;
   PERFORM 1 FROM public.matriculas m JOIN public.turmas t ON t.id=m.turma_id AND t.escola_id=m.escola_id
    WHERE m.escola_id=p_escola_id AND m.session_id=p_session_id AND m.ano_letivo=v_year.ano
    AND t.session_id=p_session_id AND t.curso_id=v_price.curso_id AND t.classe_id=v_price.classe_id
    ORDER BY m.id FOR UPDATE OF m NOWAIT;
   PERFORM 1 FROM public.mensalidades b JOIN public.matriculas m ON m.id=b.matricula_id AND m.escola_id=b.escola_id AND m.aluno_id=b.aluno_id
     JOIN public.turmas t ON t.id=m.turma_id AND t.escola_id=m.escola_id
    WHERE b.escola_id=p_escola_id AND b.ano_letivo=v_year.ano::text AND m.session_id=p_session_id
    AND t.session_id=p_session_id AND t.curso_id=v_price.curso_id AND t.classe_id=v_price.classe_id
    AND b.status IN ('pendente','atrasado') ORDER BY b.id FOR UPDATE OF b NOWAIT;
   PERFORM 1 FROM public.anos_letivos WHERE id=p_session_id AND escola_id=p_escola_id AND ativo=true FOR SHARE NOWAIT;
   IF NOT FOUND THEN RAISE EXCEPTION 'O ano lectivo foi alterado.'; END IF;
   PERFORM 1 FROM public.financeiro_tabelas f WHERE f.id=v_price.id AND f.escola_id=p_escola_id
    AND f.updated_at IS NOT DISTINCT FROM v_price.updated_at AND f.valor_mensalidade IS NOT DISTINCT FROM v_price.valor_mensalidade FOR UPDATE NOWAIT;
   IF NOT FOUND THEN RAISE EXCEPTION 'O preço foi alterado. Reveja a pré-visualização.'; END IF;
 END IF;

 WITH scoped AS MATERIALIZED (
  SELECT b.*,m.ativo AS enrollment_active,m.percentagem_desconto,m.bolsa_integral,m.bolsa_parcial_percentagem,m.bolsa_parcial_periodos,
    m.turma_id AS enrollment_turma
  FROM public.mensalidades b
  JOIN public.matriculas m ON m.id=b.matricula_id AND m.escola_id=b.escola_id AND m.aluno_id=b.aluno_id
  JOIN public.turmas t ON t.id=m.turma_id AND t.escola_id=m.escola_id
  WHERE b.escola_id=p_escola_id AND b.ano_letivo=v_year.ano::text AND m.ano_letivo=v_year.ano AND m.session_id=p_session_id
   AND t.session_id=p_session_id AND t.curso_id=v_price.curso_id AND t.classe_id=v_price.classe_id
   AND b.status IN ('pendente','atrasado')
   AND (p_scope='all' OR (b.ano_referencia*100+b.mes_referencia)>=extract(year from v_month)::int*100+extract(month from v_month)::int)
 ), eligible AS MATERIALIZED (
  SELECT b.id,b.valor,b.aluno_id FROM scoped b
  WHERE b.enrollment_active IS TRUE AND b.turma_id=b.enrollment_turma AND b.tabela_id=v_price.id
   AND b.valor_pago_total=0 AND b.valor>0 AND b.valor=v_price.valor_mensalidade AND b.valor_previsto=b.valor
   AND b.valor_original=b.valor AND coalesce(b.desconto_aplicado,0)=0
   AND b.data_vencimento IS NOT NULL
   AND coalesce(b.percentagem_desconto,0)=0 AND NOT coalesce(b.bolsa_integral,false)
   AND coalesce(b.bolsa_parcial_percentagem,0)=0 AND coalesce(b.bolsa_parcial_periodos,'[]'::jsonb)='[]'::jsonb
   AND NOT coalesce(b.bolsa_isencao_integral,false)
   AND b.fiscal_documento_id IS NULL AND coalesce(b.status_fiscal,'pending')='pending'
   AND b.valor<>p_valor
   AND NOT EXISTS(SELECT 1 FROM internal.mensalidade_transfer_holds h WHERE h.escola_id=p_escola_id AND h.mensalidade_id=b.id)
   AND NOT EXISTS(SELECT 1 FROM public.financeiro_contratos c WHERE c.escola_id=p_escola_id AND c.matricula_id=b.matricula_id AND coalesce(c.desconto_percentual,0)<>0)
   AND NOT EXISTS(SELECT 1 FROM public.pagamentos p WHERE p.escola_id=p_escola_id AND p.mensalidade_id=b.id)
   AND NOT EXISTS(SELECT 1 FROM public.financeiro_pagamento_alocacoes p WHERE p.escola_id=p_escola_id AND p.mensalidade_id=b.id)
   AND NOT EXISTS(SELECT 1 FROM public.financeiro_cobrancas p WHERE p.escola_id=p_escola_id AND p.mensalidade_id=b.id)
   AND NOT EXISTS(SELECT 1 FROM public.documentos_emitidos p WHERE p.escola_id=p_escola_id AND p.mensalidade_id=b.id)
   AND NOT EXISTS(SELECT 1 FROM public.payment_references p WHERE p.school_id=p_escola_id AND p.obligation_id=b.id)
   AND NOT EXISTS(SELECT 1 FROM public.finance_payment_intents p WHERE p.escola_id=p_escola_id AND p.mensalidade_id=b.id)
   AND NOT EXISTS(SELECT 1 FROM public.pagamento_intents p WHERE p.escola_id=p_escola_id AND p.aluno_id=b.aluno_id
     AND (p.meta->>'mensalidade_id'=b.id::text OR coalesce(p.status,'') NOT IN ('settled','canceled','cancelado','cancelled','failed','expired')))
   AND NOT EXISTS(SELECT 1 FROM public.financeiro_lancamentos l WHERE l.escola_id=p_escola_id AND l.aluno_id=b.aluno_id
     AND l.origem='mensalidade' AND l.ano_referencia IS NOT DISTINCT FROM b.ano_referencia AND l.mes_referencia IS NOT DISTINCT FROM b.mes_referencia)
 )
 SELECT coalesce(array_agg(e.id ORDER BY e.id),'{}'::uuid[]),count(*)::int,
    (SELECT count(*)::int FROM scoped),coalesce(sum(p_valor-e.valor),0)
 INTO v_ids,v_count,v_total,v_delta FROM eligible e;
 IF v_count>2000 THEN RAISE EXCEPTION 'A operação excede 2000 títulos; solicite uma revisão de lote.'; END IF;

 -- Recovery is limited to active enrollments with no existing obligations in
 -- this academic year. Existing titles continue through the protected update path.
 WITH missing AS MATERIALIZED (
   SELECT m.id,m.aluno_id,m.data_inicio_financeiro,m.percentagem_desconto,m.bolsa_integral,
          m.bolsa_integral_inicio,m.bolsa_parcial_periodos,t.id turma_id,
          public.is_turma_classe_exame(t.id) is_exame,
          (SELECT jsonb_agg(to_jsonb(j) ORDER BY j.id) FROM public.turma_janelas_cobranca j WHERE j.escola_id=m.escola_id AND j.turma_id=t.id AND j.ano_letivo_id=p_session_id) janelas,
          greatest(date_trunc('month',m.data_inicio_financeiro)::date,
            CASE WHEN p_scope='future' THEN v_month ELSE date_trunc('month',v_year.data_inicio)::date END) inicio
   FROM public.matriculas m
   JOIN public.turmas t ON t.id=m.turma_id AND t.escola_id=m.escola_id
   WHERE m.escola_id=p_escola_id AND m.session_id=p_session_id AND m.ano_letivo=v_year.ano
     AND m.ativo IS TRUE AND m.status IN ('ativo','ativa')
     AND t.session_id=p_session_id AND t.ano_letivo_id=p_session_id
     AND t.status_validacao='ativo' AND t.status_fecho='ABERTO'
     AND t.curso_id=v_price.curso_id AND t.classe_id=v_price.classe_id
     AND NOT EXISTS (SELECT 1 FROM public.mensalidades b WHERE b.escola_id=p_escola_id AND b.aluno_id=m.aluno_id
       AND (b.matricula_id=m.id OR b.ano_letivo=v_year.ano::text OR make_date(b.ano_referencia,b.mes_referencia,1)
       BETWEEN date_trunc('month',v_year.data_inicio)::date AND date_trunc('month',v_year.data_fim)::date))
 ), eligible_missing AS (
   SELECT x.* FROM missing x WHERE x.data_inicio_financeiro IS NOT NULL
     AND x.inicio BETWEEN date_trunc('month',v_year.data_inicio)::date AND date_trunc('month',v_year.data_fim)::date
     AND (x.is_exame OR x.inicio < date_trunc('month',v_year.data_fim)::date)
     AND coalesce(x.percentagem_desconto,0) BETWEEN 0 AND 100
     AND NOT EXISTS (SELECT 1 FROM public.financeiro_contratos c WHERE c.escola_id=p_escola_id AND c.matricula_id=x.id AND coalesce(c.desconto_percentual,0)<>0)
     AND NOT EXISTS (SELECT 1 FROM public.financeiro_lancamentos l WHERE l.escola_id=p_escola_id AND l.aluno_id=x.aluno_id
       AND l.origem='mensalidade' AND (l.ano_referencia*100+l.mes_referencia)
         BETWEEN extract(year from v_year.data_inicio)::int*100+extract(month from v_year.data_inicio)::int
             AND extract(year from v_year.data_fim)::int*100+extract(month from v_year.data_fim)::int)
     AND NOT EXISTS (SELECT 1 FROM public.pagamento_intents p WHERE p.escola_id=p_escola_id AND p.aluno_id=x.aluno_id
       AND coalesce(p.status,'') NOT IN ('settled','canceled','cancelado','cancelled','failed','expired'))
 )
 SELECT coalesce(jsonb_agg(to_jsonb(x) ORDER BY x.id),'[]'::jsonb),
   (SELECT count(*) FROM missing)-count(*) INTO v_generate,v_pending FROM eligible_missing x;
 IF jsonb_array_length(v_generate)>500 THEN RAISE EXCEPTION 'A geração excede 500 matrículas; solicite uma revisão de lote.'; END IF;
 v_token:=md5(jsonb_build_array(auth.uid(),p_escola_id,p_session_id,p_tabela_id,v_price.updated_at,v_price.valor_mensalidade,p_valor,p_scope,v_ids,v_total,v_delta,v_generate,v_pending,v_year.data_inicio,v_year.data_fim,v_month,v_price.dia_vencimento)::text);
 IF p_confirmacao IS NULL THEN RETURN jsonb_build_object('ok',true,'token',v_token,'matched',v_count,'protected',v_total-v_count,'old_price',coalesce(v_price.valor_mensalidade,0),'new_price',p_valor,'delta',v_delta,'generation_enrollments',jsonb_array_length(v_generate),'generation_protected',v_pending); END IF;
 IF p_confirmacao IS DISTINCT FROM v_token THEN RAISE EXCEPTION 'As condições mudaram. Faça nova pré-visualização.' USING ERRCODE='40001'; END IF;
 UPDATE public.financeiro_tabelas SET valor_mensalidade=p_valor,updated_at=now() WHERE id=v_price.id AND escola_id=p_escola_id;
 UPDATE public.mensalidades SET valor=p_valor,valor_previsto=p_valor,valor_original=p_valor,desconto_aplicado=0
 WHERE escola_id=p_escola_id AND id=ANY(v_ids) AND status IN ('pendente','atrasado') AND valor_pago_total=0;
 GET DIAGNOSTICS v_changed=ROW_COUNT;
 IF v_changed<>v_count OR EXISTS(SELECT 1 FROM public.mensalidades b WHERE b.escola_id=p_escola_id AND b.id=ANY(v_ids)
   AND (b.valor IS DISTINCT FROM p_valor OR b.valor_previsto IS DISTINCT FROM p_valor OR b.valor_original IS DISTINCT FROM p_valor
    OR b.valor_pago_total IS DISTINCT FROM 0 OR b.status NOT IN ('pendente','atrasado')))
 THEN RAISE EXCEPTION 'A integridade dos títulos mudou; operação revertida.'; END IF;
 FOR v_item IN SELECT value FROM jsonb_array_elements(v_generate) LOOP
   v_generation:=financeiro.gerar_carnet_anual((v_item->>'id')::uuid,(v_item->>'inicio')::date);
   v_generated:=v_generated+coalesce((v_generation->>'mensalidades')::int,0);
 END LOOP;
 INSERT INTO public.audit_logs(escola_id,actor_id,action,entity,entity_id,portal,details,before,after)
 VALUES(p_escola_id,auth.uid(),'PROPINA_REAPLICADA','financeiro_tabelas',v_price.id::text,'financeiro',
  jsonb_build_object('session_id',p_session_id,'scope',p_scope,'motivo',p_motivo,'titulos',v_ids,'protegidos',v_total-v_count,'delta',v_delta,'matriculas_geracao',jsonb_array_length(v_generate),'titulos_gerados',v_generated,'geracao_protegida',v_pending),
  jsonb_build_object('valor_mensalidade',v_price.valor_mensalidade),jsonb_build_object('valor_mensalidade',p_valor));
 RETURN jsonb_build_object('ok',true,'updated',v_changed,'protected',v_total-v_count,'new_price',p_valor,'delta',v_delta,'generated',v_generated,'generation_protected',v_pending);
END;
$function$;
COMMIT;
