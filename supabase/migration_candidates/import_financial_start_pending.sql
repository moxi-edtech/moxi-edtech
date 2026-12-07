-- Depends on financeiro_reaplicar_propinas_em_falta.sql. Deferred finance is an explicit imported NULL; no implicit debt.
BEGIN;
DO $drift$ BEGIN
 IF (SELECT md5(prosrc) FROM pg_proc WHERE oid='financeiro_reaplicar_preco_v1(uuid,uuid,uuid,numeric,text,text,text)'::regprocedure) IS DISTINCT FROM '6c3500481f0c194617e424349b1da11b' THEN RAISE EXCEPTION 'PENDING_FINANCE_SOURCE_DRIFT: financeiro_reaplicar_preco_v1(uuid,uuid,uuid,numeric,text,text,text)'; END IF;
 IF (SELECT md5(prosrc) FROM pg_proc WHERE oid='financeiro.gerar_carnet_anual(uuid,date)'::regprocedure) IS DISTINCT FROM 'ee0fb64bf074ec666b0e94d8e1295e03' THEN RAISE EXCEPTION 'PENDING_FINANCE_SOURCE_DRIFT: financeiro.gerar_carnet_anual(uuid,date)'; END IF;
 IF (SELECT md5(prosrc) FROM pg_proc WHERE oid='enforce_mensalidade_matricula_scope()'::regprocedure) IS DISTINCT FROM 'fd477dcff516acb3e62a3b1f0090b0a0' THEN RAISE EXCEPTION 'PENDING_FINANCE_SOURCE_DRIFT: enforce_mensalidade_matricula_scope()'; END IF;
 IF (SELECT md5(prosrc) FROM pg_proc WHERE oid='gerar_mensalidades_nova_matricula()'::regprocedure) IS DISTINCT FROM '32d5c7e891e8fe7aa1c14c05b39498c8' THEN RAISE EXCEPTION 'PENDING_FINANCE_SOURCE_DRIFT: gerar_mensalidades_nova_matricula()'; END IF;
 IF (SELECT md5(prosrc) FROM pg_proc WHERE oid='garantir_vinculo_financeiro_rematricula(uuid,uuid,uuid)'::regprocedure) IS DISTINCT FROM '2c3e32a8d41ec9817df1905bd8ffcbf0' THEN RAISE EXCEPTION 'PENDING_FINANCE_SOURCE_DRIFT: garantir_vinculo_financeiro_rematricula(uuid,uuid,uuid)'; END IF;
 IF (SELECT md5(prosrc) FROM pg_proc WHERE oid='gerar_mensalidades_lote(uuid,integer,integer,integer,uuid)'::regprocedure) IS DISTINCT FROM '57cb929f4ece322acf215d54e119b128' THEN RAISE EXCEPTION 'PENDING_FINANCE_SOURCE_DRIFT: gerar_mensalidades_lote(uuid,integer,integer,integer,uuid)'; END IF;
 IF (SELECT md5(prosrc) FROM pg_proc WHERE oid='set_matricula_financial_start()'::regprocedure) IS DISTINCT FROM '45565921d6e49c85833361cd3afa3adb' THEN RAISE EXCEPTION 'PENDING_FINANCE_SOURCE_DRIFT: set_matricula_financial_start()'; END IF;
END $drift$;
CREATE OR REPLACE FUNCTION public.set_matricula_financial_start()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_calendario_inicio date;
begin
  -- Import provenance must remain immutable even while financial setup is pending.
  IF TG_OP='UPDATE' AND OLD.import_id IS NOT NULL AND NEW.import_id IS DISTINCT FROM OLD.import_id THEN
    RAISE EXCEPTION 'IMPORT_PROVENANCE_IMMUTABLE' USING ERRCODE='23514';
  END IF;
  -- NULL is an explicit deferred state for imported enrollments only.
  IF NEW.import_id IS NOT NULL AND NEW.data_inicio_financeiro IS NULL THEN
    IF TG_OP='UPDATE' AND OLD.data_inicio_financeiro IS NOT NULL THEN
      RAISE EXCEPTION 'IMPORT_FINANCIAL_START_IMMUTABLE' USING ERRCODE='23514';
    END IF;
    RETURN NEW;
  END IF;
  IF TG_OP='UPDATE' AND OLD.import_id IS NOT NULL AND OLD.data_inicio_financeiro IS NULL
      AND NEW.data_inicio_financeiro IS NOT NULL THEN
    IF auth.uid() IS NULL OR NOT coalesce(public.klasse_auth_session_live(),false)
      OR public.current_tenant_escola_id() IS DISTINCT FROM NEW.escola_id
      OR NOT coalesce(public.user_has_role_in_school(NEW.escola_id,ARRAY['admin','admin_escola','staff_admin','admin_financeiro','financeiro']),false)
      THEN RAISE EXCEPTION 'FINANCIAL_START_CONFIRMATION_FORBIDDEN' USING ERRCODE='42501'; END IF;
    IF EXISTS (SELECT 1 FROM public.mensalidades b WHERE b.escola_id=NEW.escola_id AND b.matricula_id=NEW.id)
      THEN RAISE EXCEPTION 'FINANCIAL_START_EXISTING_TITLES' USING ERRCODE='23514'; END IF;
    IF NOT EXISTS(SELECT 1 FROM public.anos_letivos y WHERE y.id=NEW.session_id AND y.escola_id=NEW.escola_id AND y.ano=NEW.ano_letivo AND y.ativo
      AND date_trunc('month',NEW.data_inicio_financeiro)::date BETWEEN date_trunc('month',y.data_inicio)::date AND date_trunc('month',y.data_fim)::date)
      THEN RAISE EXCEPTION 'FINANCIAL_START_OUTSIDE_ACADEMIC_YEAR' USING ERRCODE='23514'; END IF;
  END IF;
  -- Once an imported cutover exists it is immutable through ordinary writes.
  IF TG_OP='UPDATE' AND OLD.import_id IS NOT NULL AND OLD.data_inicio_financeiro IS NOT NULL
    AND (NEW.import_id IS DISTINCT FROM OLD.import_id OR NEW.data_inicio_financeiro IS DISTINCT FROM OLD.data_inicio_financeiro)
  THEN RAISE EXCEPTION 'IMPORT_FINANCIAL_START_IMMUTABLE' USING ERRCODE='23514'; END IF;
  -- Same-school, same-session class transfers must not rebase a student's
  -- financial start date, including an intentional legacy NULL.
  if tg_op = 'UPDATE'
     and old.turma_id is distinct from new.turma_id
     and old.escola_id is not distinct from new.escola_id
     and old.ano_letivo is not distinct from new.ano_letivo
     and old.session_id is not distinct from new.session_id
     and old.data_matricula is not distinct from new.data_matricula
     and old.data_inicio_financeiro is not distinct from new.data_inicio_financeiro
  then
    return new;
  end if;

  select al.data_inicio
    into v_calendario_inicio
    from public.turmas t
    join public.anos_letivos al
      on al.id = t.ano_letivo_id
     and al.escola_id = t.escola_id
   where t.id = new.turma_id
     and t.escola_id = new.escola_id
   limit 1;

  -- Imported enrollments carry an explicitly chosen cutover month.
  -- Existing non-imported enrollments retain the academic-start contract.
  IF NEW.import_id IS NOT NULL AND NEW.data_inicio_financeiro IS NOT NULL THEN
    IF v_calendario_inicio IS NOT NULL AND
       date_trunc('month', NEW.data_inicio_financeiro)::date < date_trunc('month', v_calendario_inicio)::date THEN
      RAISE EXCEPTION 'FINANCIAL_START_BEFORE_ACADEMIC_YEAR' USING ERRCODE='23514';
    END IF;
    NEW.data_inicio_financeiro := date_trunc('month', NEW.data_inicio_financeiro)::date;
  ELSIF v_calendario_inicio IS NOT NULL THEN
    NEW.data_inicio_financeiro := date_trunc('month', v_calendario_inicio)::date;
  END IF;

  return new;
end;
$function$;

CREATE OR REPLACE FUNCTION public.enforce_mensalidade_matricula_scope()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_matricula record;
  v_ano_letivo int;
  v_periodo_inicio date;
  v_periodo_fim date;
  v_inicio_cobranca date;
  v_competencia date;
begin
  -- Do not allow the legacy unlinked writer to circumvent the import cutover.
  IF NEW.matricula_id IS NULL AND NEW.turma_id IS NULL THEN
    IF EXISTS (SELECT 1 FROM public.matriculas m
      JOIN public.anos_letivos y ON y.id=m.session_id AND y.escola_id=m.escola_id
      WHERE m.escola_id=NEW.escola_id AND m.aluno_id=NEW.aluno_id
        AND m.import_id IS NOT NULL
        AND make_date(NEW.ano_referencia,NEW.mes_referencia,1)
          BETWEEN date_trunc('month',y.data_inicio)::date AND date_trunc('month',y.data_fim)::date)
    THEN
      IF TG_OP='UPDATE' AND (NEW.escola_id,NEW.aluno_id,NEW.matricula_id,NEW.turma_id,NEW.ano_letivo,NEW.ano_referencia,NEW.mes_referencia)
          IS NOT DISTINCT FROM (OLD.escola_id,OLD.aluno_id,OLD.matricula_id,OLD.turma_id,OLD.ano_letivo,OLD.ano_referencia,OLD.mes_referencia)
      THEN RETURN NEW; END IF;
      RAISE EXCEPTION 'IMPORT_ENROLLMENT_REQUIRED_FOR_TUITION' USING ERRCODE='23514';
    END IF;
    RETURN NEW;
  END IF;

  if new.matricula_id is null then
    if new.ano_letivo is null or new.ano_letivo !~ '^[0-9]+$' then
      raise exception 'Mensalidade sem ano letivo não pode ser associada a uma matrícula';
    end if;

    select m.*
      into v_matricula
    from public.matriculas m
    where m.escola_id = new.escola_id
      and m.aluno_id = new.aluno_id
      and m.turma_id = new.turma_id
      and m.ano_letivo = new.ano_letivo::int
      and lower(coalesce(m.status, '')) in ('ativo', 'ativa', 'active')
    order by coalesce(m.data_inicio_financeiro, m.data_matricula, m.created_at::date) desc,
             m.created_at desc
    limit 1;

    if v_matricula.id is null then
      raise exception 'Mensalidade sem matrícula activa para o aluno %, turma % e ano %',
        new.aluno_id, new.turma_id, new.ano_letivo;
    end if;
    new.matricula_id := v_matricula.id;
  else
    select m.*
      into v_matricula
    from public.matriculas m
    where m.id = new.matricula_id;

    if v_matricula.id is null then
      raise exception 'Matrícula da mensalidade não encontrada: %', new.matricula_id;
    end if;
  end if;

  if v_matricula.escola_id <> new.escola_id
     or v_matricula.aluno_id <> new.aluno_id
     or (new.turma_id is not null and v_matricula.turma_id is distinct from new.turma_id) then
    raise exception 'Mensalidade não pertence à matrícula informada';
  end if;

  IF v_matricula.import_id IS NOT NULL AND v_matricula.data_inicio_financeiro IS NULL THEN
    RAISE EXCEPTION 'IMPORT_FINANCIAL_START_PENDING' USING ERRCODE='23514';
  END IF;
  if lower(coalesce(v_matricula.status, '')) not in ('ativo', 'ativa', 'active') then
    -- Only the scoped carnet RPC may INSERT charges on a validated reservation.
    -- Ordinary writes and scope-changing UPDATEs still require an active enrollment.
    if TG_OP <> 'INSERT'
       or public.canonicalize_matricula_status_text(v_matricula.status) is distinct from 'pendente'
       or v_matricula.ativo is distinct from false
       or current_setting('klasse.rematricula_carnet_matricula_id', true) is distinct from v_matricula.id::text
       or public.current_tenant_escola_id() is distinct from v_matricula.escola_id
       or not public.user_has_role_in_school(v_matricula.escola_id,
         ARRAY['admin','admin_escola','staff_admin','admin_financeiro','admin_secretaria','admin_secretario','diretor','secretaria_financeiro','secretaria'])
       or not exists (
         select 1 from public.matriculas origem
         join public.anos_letivos destino on destino.id = v_matricula.session_id
           and destino.escola_id = v_matricula.escola_id
           and destino.ano = v_matricula.ano_letivo and destino.ativo
         join public.turmas turma on turma.id = v_matricula.turma_id
           and turma.escola_id = v_matricula.escola_id and turma.ano_letivo_id = destino.id
         where origem.id = v_matricula.origem_transicao_matricula_id
           and origem.escola_id = v_matricula.escola_id
           and origem.aluno_id = v_matricula.aluno_id
           and origem.ano_letivo < v_matricula.ano_letivo
           and origem.session_id is distinct from v_matricula.session_id
           and public.canonicalize_matricula_status_text(origem.status) in ('ativo','concluido','reprovado','transferido')
       ) then
      raise exception 'Não é permitido lançar mensalidade para matrícula não activa (%)', v_matricula.status;
    end if;
  end if;

  if new.ano_letivo is not null
     and (new.ano_letivo !~ '^[0-9]+$' or new.ano_letivo::int <> v_matricula.ano_letivo) then
    raise exception 'Ano letivo da mensalidade não corresponde à matrícula';
  end if;

  new.turma_id := coalesce(new.turma_id, v_matricula.turma_id);
  new.ano_letivo := v_matricula.ano_letivo::text;
  v_ano_letivo := v_matricula.ano_letivo;

  select al.data_inicio, al.data_fim
    into v_periodo_inicio, v_periodo_fim
  from public.anos_letivos al
  where al.escola_id = v_matricula.escola_id
    and al.ano = v_ano_letivo
  order by al.ativo desc, al.created_at desc
  limit 1;

  if new.mes_referencia is null
     or new.ano_referencia is null
     or new.mes_referencia not between 1 and 12 then
    raise exception 'Competência de mensalidade inválida';
  end if;

  v_competencia := make_date(new.ano_referencia, new.mes_referencia, 1);

  if v_periodo_inicio is not null and v_periodo_fim is not null
     and (
       v_competencia < date_trunc('month', v_periodo_inicio)::date
       or v_competencia > date_trunc('month', v_periodo_fim)::date
     ) then
    raise exception 'Competência %/% fora do calendário do ano letivo %',
      new.mes_referencia, new.ano_referencia, v_ano_letivo;
  end if;

  v_inicio_cobranca := date_trunc(
    'month',
    coalesce(v_periodo_inicio, make_date(v_ano_letivo, 1, 1))
  )::date;

  if v_competencia < v_inicio_cobranca then
    raise exception 'Mensalidade anterior ao início do período letivo (%)', v_inicio_cobranca;
  end if;

  IF v_matricula.import_id IS NOT NULL AND v_matricula.data_inicio_financeiro IS NOT NULL
     AND v_competencia < date_trunc('month',v_matricula.data_inicio_financeiro)::date THEN
    -- Existing real historical titles remain payable and transferable.
    -- Creating a new historical obligation needs a separately authorized
    -- reconciliation contract; never permit a raw insertion or scope rewrite.
    IF TG_OP='INSERT' THEN
      IF NOT EXISTS (
        SELECT 1 FROM public.financeiro_reconciliacoes_mensalidades r
        WHERE r.escola_id=NEW.escola_id AND r.mensalidade_id=NEW.id
          AND r.problema='DIVIDA_LEGADA_CONFIRMADA' AND r.acao='confirmar_divida'
          AND r.status='resolvida'
          AND r.dados_depois @> jsonb_build_object(
            'matricula_id',v_matricula.id,'competencia',v_competencia,
            'valor',NEW.valor,'vencimento',NEW.data_vencimento)
          AND NEW.status='pendente' AND NEW.valor>0
          AND NEW.valor_previsto=NEW.valor AND coalesce(NEW.valor_pago_total,0)=0
      ) THEN RAISE EXCEPTION 'TUITION_BEFORE_IMPORT_CUTOVER' USING ERRCODE='23514'; END IF;
    ELSIF (NEW.escola_id,NEW.aluno_id,NEW.matricula_id,NEW.ano_letivo,NEW.ano_referencia,NEW.mes_referencia)
          IS DISTINCT FROM (OLD.escola_id,OLD.aluno_id,OLD.matricula_id,OLD.ano_letivo,OLD.ano_referencia,OLD.mes_referencia) THEN
      RAISE EXCEPTION 'TUITION_BEFORE_IMPORT_CUTOVER' USING ERRCODE='23514';
    END IF;
  END IF;
  new.aluno_id := v_matricula.aluno_id;
  new.escola_id := v_matricula.escola_id;
  return new;
end;
$function$;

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
  IF NEW.import_id IS NOT NULL AND NEW.data_inicio_financeiro IS NULL THEN RETURN NEW; END IF;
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

CREATE OR REPLACE FUNCTION public.gerar_mensalidades_lote(p_escola_id uuid, p_ano_letivo integer, p_mes_referencia integer, p_dia_vencimento_default integer DEFAULT 10, p_turma_id uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_data_vencimento date;
  v_mes smallint;
  v_ano int;
  v_inseridas int := 0;
  v_sem_preco int := 0;
  v_periodo_inicio date;
  v_periodo_fim date;
  v_mes_final date;
  v_competencia date;
BEGIN
  IF session_user <> 'postgres'
     AND coalesce(auth.jwt()->>'role', '') <> 'service_role'
     AND (
    auth.uid() IS NULL OR NOT EXISTS (
      SELECT 1 FROM public.escola_users eu
       WHERE eu.escola_id = p_escola_id
         AND eu.user_id = auth.uid()
         AND eu.papel IN ('admin','admin_escola','admin_financeiro','admin_secretaria',
                          'admin_secretario','secretaria','financeiro','diretor','staff_admin')
    )
  ) THEN
    RAISE EXCEPTION 'FORBIDDEN: geração de propinas sem autorização' USING ERRCODE='42501';
  END IF;

  v_mes := LEAST(GREATEST(p_mes_referencia, 1), 12);

  SELECT al.data_inicio, al.data_fim
    INTO v_periodo_inicio, v_periodo_fim
  FROM public.anos_letivos al
  WHERE al.escola_id = p_escola_id
    AND al.ano = p_ano_letivo
  ORDER BY al.ativo DESC, al.created_at DESC
  LIMIT 1;

  v_ano := p_ano_letivo;
  IF v_periodo_inicio IS NOT NULL
     AND v_periodo_fim IS NOT NULL
     AND EXTRACT(YEAR FROM v_periodo_inicio) <> EXTRACT(YEAR FROM v_periodo_fim) THEN
    v_ano := CASE
      WHEN v_mes >= EXTRACT(MONTH FROM v_periodo_inicio)::int
        THEN EXTRACT(YEAR FROM v_periodo_inicio)::int
      ELSE EXTRACT(YEAR FROM v_periodo_fim)::int
    END;
  END IF;

  v_mes_final := date_trunc('month', v_periodo_fim)::date;
  v_competencia := make_date(v_ano, v_mes, 1);

  v_data_vencimento := make_date(
    v_ano,
    v_mes,
    LEAST(GREATEST(coalesce(p_dia_vencimento_default, 10), 1), 28)
  );

  WITH regras AS (
    SELECT
      ft.id AS tabela_id,
      ft.escola_id,
      ft.ano_letivo,
      ft.curso_id,
      ft.classe_id,
      ft.valor_mensalidade,
      ft.dia_vencimento,
      1 AS prioridade
    FROM public.financeiro_tabelas ft
    UNION ALL
    SELECT id, escola_id, ano_letivo, curso_id, NULL, valor_mensalidade, dia_vencimento, 2
    FROM public.financeiro_tabelas
    WHERE classe_id IS NULL
    UNION ALL
    SELECT id, escola_id, ano_letivo, NULL, classe_id, valor_mensalidade, dia_vencimento, 3
    FROM public.financeiro_tabelas
    WHERE curso_id IS NULL
    UNION ALL
    SELECT id, escola_id, ano_letivo, NULL, NULL, valor_mensalidade, dia_vencimento, 4
    FROM public.financeiro_tabelas
  ),
  precos AS (
    SELECT
      m.id AS matricula_id,
      COALESCE(m.bolsa_integral, false) AS bolsa_integral,
      m.bolsa_integral_inicio,
      COALESCE(m.percentagem_desconto, 0) AS percentagem_desconto,
      m.aluno_id,
      m.turma_id,
      t.curso_id,
      t.classe_id,
      public.is_turma_classe_exame(t.id) AS is_classe_exame,
      coalesce(
        (SELECT tabela_id FROM regras r
         WHERE r.escola_id = p_escola_id
           AND r.ano_letivo = p_ano_letivo
           AND r.curso_id = t.curso_id
           AND r.classe_id = t.classe_id
         ORDER BY prioridade LIMIT 1),
        (SELECT tabela_id FROM regras r
         WHERE r.escola_id = p_escola_id
           AND r.ano_letivo = p_ano_letivo
           AND r.curso_id = t.curso_id
           AND r.classe_id IS NULL
         ORDER BY prioridade LIMIT 1),
        (SELECT tabela_id FROM regras r
         WHERE r.escola_id = p_escola_id
           AND r.ano_letivo = p_ano_letivo
           AND r.curso_id IS NULL
           AND r.classe_id = t.classe_id
         ORDER BY prioridade LIMIT 1),
        (SELECT tabela_id FROM regras r
         WHERE r.escola_id = p_escola_id
           AND r.ano_letivo = p_ano_letivo
           AND r.curso_id IS NULL
           AND r.classe_id IS NULL
         ORDER BY prioridade LIMIT 1)
      ) AS tabela_id,
      coalesce(
        (SELECT valor_mensalidade FROM regras r
         WHERE r.escola_id = p_escola_id
           AND r.ano_letivo = p_ano_letivo
           AND r.curso_id = t.curso_id
           AND r.classe_id = t.classe_id
         ORDER BY prioridade LIMIT 1),
        (SELECT valor_mensalidade FROM regras r
         WHERE r.escola_id = p_escola_id
           AND r.ano_letivo = p_ano_letivo
           AND r.curso_id = t.curso_id
           AND r.classe_id IS NULL
         ORDER BY prioridade LIMIT 1),
        (SELECT valor_mensalidade FROM regras r
         WHERE r.escola_id = p_escola_id
           AND r.ano_letivo = p_ano_letivo
           AND r.curso_id IS NULL
           AND r.classe_id = t.classe_id
         ORDER BY prioridade LIMIT 1),
        (SELECT valor_mensalidade FROM regras r
         WHERE r.escola_id = p_escola_id
           AND r.ano_letivo = p_ano_letivo
           AND r.curso_id IS NULL
           AND r.classe_id IS NULL
         ORDER BY prioridade LIMIT 1),
        0
      ) AS valor_mensalidade,
      coalesce(
        (SELECT dia_vencimento FROM regras r
         WHERE r.escola_id = p_escola_id
           AND r.ano_letivo = p_ano_letivo
           AND r.curso_id = t.curso_id
           AND r.classe_id = t.classe_id
         ORDER BY prioridade LIMIT 1),
        (SELECT dia_vencimento FROM regras r
         WHERE r.escola_id = p_escola_id
           AND r.ano_letivo = p_ano_letivo
           AND r.curso_id = t.curso_id
           AND r.classe_id IS NULL
         ORDER BY prioridade LIMIT 1),
        (SELECT dia_vencimento FROM regras r
         WHERE r.escola_id = p_escola_id
           AND r.ano_letivo = p_ano_letivo
           AND r.curso_id IS NULL
           AND r.classe_id = t.classe_id
         ORDER BY prioridade LIMIT 1),
        (SELECT dia_vencimento FROM regras r
         WHERE r.escola_id = p_escola_id
           AND r.ano_letivo = p_ano_letivo
           AND r.curso_id IS NULL
           AND r.classe_id IS NULL
         ORDER BY prioridade LIMIT 1),
        p_dia_vencimento_default
      ) AS dia_vencimento_resolvido
    FROM public.matriculas m
    JOIN public.turmas t ON t.id = m.turma_id
    WHERE m.escola_id = p_escola_id
      AND m.ano_letivo::text = p_ano_letivo::text
      AND m.status IN ('ativo', 'ativa')
      AND (m.import_id IS NULL OR m.data_inicio_financeiro IS NOT NULL)
      AND v_competencia >= greatest(date_trunc('month', v_periodo_inicio)::date,
                                    date_trunc('month', m.data_inicio_financeiro)::date)
      AND (p_turma_id IS NULL OR m.turma_id = p_turma_id)
      AND (
        v_periodo_fim IS NULL
        OR v_competencia < v_mes_final
        OR public.is_turma_classe_exame(t.id)
      )
  ),
  inseridos AS (
    INSERT INTO public.mensalidades (
      escola_id,
      aluno_id,
      matricula_id,
      turma_id,
      ano_letivo,
      mes_referencia,
      ano_referencia,
      valor,
      valor_previsto,
      valor_original,
      desconto_aplicado,
      valor_pago_total,
      status,
      data_vencimento,
      tabela_id
    )
    SELECT
      p_escola_id,
      p.aluno_id,
      p.matricula_id,
      p.turma_id,
      p_ano_letivo::text,
      v_mes,
      v_ano,
      ROUND(p.valor_mensalidade * (1 - p.percentagem_desconto / 100), 2),
      ROUND(p.valor_mensalidade * (1 - p.percentagem_desconto / 100), 2),
      p.valor_mensalidade,
      ROUND(p.valor_mensalidade * p.percentagem_desconto / 100, 2),
      0,
      'pendente',
      make_date(v_ano, v_mes, LEAST(GREATEST(coalesce(p.dia_vencimento_resolvido, p_dia_vencimento_default), 1), 28)),
      p.tabela_id
    FROM precos p
    WHERE coalesce(p.valor_mensalidade, 0) > 0
      -- Bolsa com início em novembro não apaga a obrigação de setembro:
      -- geramos os meses ANTERIORES à sua vigência e bloqueamos só os elegíveis.
      AND NOT (p.bolsa_integral
         AND make_date(v_ano,v_mes,1) >= coalesce(
           p.bolsa_integral_inicio, make_date(p_ano_letivo,1,1)))
      AND p.percentagem_desconto < 100
      AND NOT EXISTS (
      SELECT 1 FROM public.mensalidades m2
      WHERE m2.escola_id = p_escola_id
        AND m2.aluno_id = p.aluno_id
        AND m2.ano_referencia = v_ano
        AND m2.mes_referencia = v_mes
    )
    ON CONFLICT (escola_id, matricula_id, ano_referencia, mes_referencia) DO NOTHING
    RETURNING 1
  )
  SELECT (SELECT count(*) FROM inseridos),
         (SELECT count(*) FROM precos p WHERE coalesce(p.valor_mensalidade, 0) <= 0)
    INTO v_inseridas, v_sem_preco;

  RETURN jsonb_build_object(
    'ok', true,
    'geradas', coalesce(v_inseridas, 0),
    'sem_preco', coalesce(v_sem_preco, 0),
    'ano', v_ano,
    'mes', v_mes,
    'vencimento', v_data_vencimento,
    'mes_final', v_mes_final
  );
EXCEPTION
  WHEN OTHERS THEN
    RETURN jsonb_build_object('ok', false, 'erro', SQLERRM);
END;
$function$;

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
    m.import_id, m.data_inicio_financeiro, m.data_matricula, m.created_at, m.percentagem_desconto
  into v_matricula
  from public.matriculas m
  where m.id = p_matricula_id;

  if v_matricula.id is null then
    raise exception 'Matrícula não encontrada.';
  end if;

  IF v_matricula.import_id IS NOT NULL AND v_matricula.data_inicio_financeiro IS NULL THEN
    RETURN jsonb_build_object('ok',true,'mensalidades',0,'inicio_financeiro_pendente',true);
  END IF;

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

CREATE OR REPLACE FUNCTION public.garantir_vinculo_financeiro_rematricula(p_escola_id uuid, p_matricula_id uuid, p_ano_letivo_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_matricula record;
  v_previous_scope text := current_setting('klasse.rematricula_carnet_matricula_id', true);
  v_carnet jsonb;
BEGIN
  IF auth.uid() IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'UNAUTHENTICATED');
  END IF;

  IF public.current_tenant_escola_id() IS DISTINCT FROM p_escola_id
     OR NOT coalesce(public.klasse_auth_session_live(),false)
     OR NOT coalesce(public.user_has_role_in_school(p_escola_id,ARRAY['admin','admin_escola','staff_admin','admin_financeiro','admin_secretaria','admin_secretario','diretor','secretaria_financeiro','secretaria']),false)
  THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'FORBIDDEN');
  END IF;

  SELECT m.id, m.turma_id, m.session_id, m.ano_letivo, m.status, m.import_id, m.data_inicio_financeiro, al.id AS ano_id, al.ano, al.data_inicio
    INTO v_matricula
  FROM public.matriculas m
  JOIN public.anos_letivos al ON al.id = p_ano_letivo_id AND al.escola_id = p_escola_id
  JOIN public.turmas t ON t.id = m.turma_id AND t.escola_id = p_escola_id
  WHERE m.id = p_matricula_id
    AND m.escola_id = p_escola_id
    AND m.session_id = al.id
    AND m.ano_letivo = al.ano
    AND t.ano_letivo_id = al.id
  FOR UPDATE OF m;

  IF v_matricula.id IS NULL OR v_matricula.data_inicio IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'MATRICULA_TURMA_ANO_INVALIDOS');
  END IF;

  IF v_matricula.import_id IS NOT NULL AND v_matricula.data_inicio_financeiro IS NULL THEN
    RETURN jsonb_build_object('ok',true,'matricula_id',v_matricula.id,'inicio_financeiro_pendente',true,'mensalidades_geradas',0);
  END IF;

  UPDATE public.matriculas
     SET data_inicio_financeiro = v_matricula.data_inicio,
         updated_at = now()
   WHERE id = v_matricula.id
     AND escola_id = p_escola_id
     AND v_matricula.import_id IS NULL
     AND data_inicio_financeiro IS DISTINCT FROM v_matricula.data_inicio;

  -- Transaction-local and enrollment-specific: never activate a reservation to
  -- generate its carnet. The trigger independently validates tenant, staff and
  -- the real source -> destination relationship before accepting INSERTs.
  IF public.canonicalize_matricula_status_text(v_matricula.status) = 'pendente' THEN
    PERFORM set_config('klasse.rematricula_carnet_matricula_id', v_matricula.id::text, true);
  END IF;
  SELECT financeiro.gerar_carnet_anual(v_matricula.id) INTO v_carnet;
  PERFORM set_config('klasse.rematricula_carnet_matricula_id', coalesce(v_previous_scope, ''), true);
  IF coalesce((v_carnet->>'ok')::boolean, false) IS NOT TRUE THEN
    RETURN jsonb_build_object('ok', false, 'erro', coalesce(v_carnet->>'erro', 'CARNET_NOT_GENERATED'));
  END IF;

  RETURN jsonb_build_object(
    'ok', true,
    'matricula_id', v_matricula.id,
    'inicio_financeiro', CASE WHEN v_matricula.import_id IS NOT NULL THEN v_matricula.data_inicio_financeiro ELSE v_matricula.data_inicio END,
    'mensalidades_geradas', coalesce((v_carnet->>'mensalidades')::integer, 0)
  );
END;
$function$;

CREATE OR REPLACE FUNCTION public.financeiro_reaplicar_preco_v1(p_escola_id uuid, p_session_id uuid, p_tabela_id uuid, p_valor numeric, p_scope text, p_confirmacao text, p_motivo text, p_inicio_financeiro date)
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
 IF p_inicio_financeiro IS NOT NULL AND
    (p_inicio_financeiro IS DISTINCT FROM date_trunc('month',p_inicio_financeiro)::date
      OR p_inicio_financeiro NOT BETWEEN date_trunc('month',v_year.data_inicio)::date AND date_trunc('month',v_year.data_fim)::date
      OR (p_scope='future' AND p_inicio_financeiro<v_month))
 THEN RAISE EXCEPTION 'Confirme um mês de cobrança válido no âmbito escolhido.' USING ERRCODE='22023'; END IF;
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
   SELECT m.id,m.aluno_id,m.data_inicio_financeiro,m.import_id,m.percentagem_desconto,m.bolsa_integral,
          m.bolsa_integral_inicio,m.bolsa_parcial_periodos,t.id turma_id,
          public.is_turma_classe_exame(t.id) is_exame,
          (SELECT jsonb_agg(to_jsonb(j) ORDER BY j.id) FROM public.turma_janelas_cobranca j WHERE j.escola_id=m.escola_id AND j.turma_id=t.id AND j.ano_letivo_id=p_session_id) janelas,
          greatest(date_trunc('month',coalesce(m.data_inicio_financeiro,CASE WHEN m.import_id IS NOT NULL THEN p_inicio_financeiro END))::date,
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
   SELECT x.* FROM missing x WHERE (x.data_inicio_financeiro IS NOT NULL OR (x.import_id IS NOT NULL AND p_inicio_financeiro IS NOT NULL))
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
 v_token:=md5(jsonb_build_array(auth.uid(),p_escola_id,p_session_id,p_tabela_id,v_price.updated_at,v_price.valor_mensalidade,p_valor,p_scope,v_ids,v_total,v_delta,v_generate,v_pending,v_year.data_inicio,v_year.data_fim,v_month,v_price.dia_vencimento,p_inicio_financeiro)::text);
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
   IF (v_item->>'data_inicio_financeiro') IS NULL THEN
     UPDATE public.matriculas SET data_inicio_financeiro=p_inicio_financeiro,updated_at=now()
       WHERE id=(v_item->>'id')::uuid AND escola_id=p_escola_id AND session_id=p_session_id
       AND import_id IS NOT NULL AND data_inicio_financeiro IS NULL;
     IF NOT FOUND THEN RAISE EXCEPTION 'FINANCIAL_START_CHANGED' USING ERRCODE='40001'; END IF;
   END IF;
   v_generation:=financeiro.gerar_carnet_anual((v_item->>'id')::uuid,(v_item->>'inicio')::date);
   v_generated:=v_generated+coalesce((v_generation->>'mensalidades')::int,0);
 END LOOP;
 INSERT INTO public.audit_logs(escola_id,actor_id,action,entity,entity_id,portal,details,before,after)
 VALUES(p_escola_id,auth.uid(),'PROPINA_REAPLICADA','financeiro_tabelas',v_price.id::text,'financeiro',
  jsonb_build_object('session_id',p_session_id,'scope',p_scope,'motivo',p_motivo,'titulos',v_ids,'protegidos',v_total-v_count,'delta',v_delta,'inicio_financeiro_confirmado',p_inicio_financeiro,'matriculas_geracao',jsonb_array_length(v_generate),'titulos_gerados',v_generated,'geracao_protegida',v_pending),
  jsonb_build_object('valor_mensalidade',v_price.valor_mensalidade),jsonb_build_object('valor_mensalidade',p_valor));
 RETURN jsonb_build_object('ok',true,'updated',v_changed,'protected',v_total-v_count,'new_price',p_valor,'delta',v_delta,'generated',v_generated,'generation_protected',v_pending);
END;
$function$;
CREATE OR REPLACE FUNCTION public.financeiro_reaplicar_preco_v1(p_escola_id uuid,p_session_id uuid,p_tabela_id uuid,p_valor numeric,p_scope text,p_confirmacao text DEFAULT NULL,p_motivo text DEFAULT NULL)
RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path='' AS $wrapper$
 SELECT public.financeiro_reaplicar_preco_v1(p_escola_id,p_session_id,p_tabela_id,p_valor,p_scope,p_confirmacao,p_motivo,NULL::date)
$wrapper$;
REVOKE ALL ON FUNCTION public.financeiro_reaplicar_preco_v1(uuid,uuid,uuid,numeric,text,text,text,date) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.financeiro_reaplicar_preco_v1(uuid,uuid,uuid,numeric,text,text,text,date) TO authenticated;

COMMIT;
