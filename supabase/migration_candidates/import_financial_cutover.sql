-- Candidate: preserve import cutover and align existing tuition writers.
-- Review direct historical writers and authorization before production promotion.
BEGIN;

CREATE OR REPLACE FUNCTION financeiro.gerar_carnet_anual(p_matricula_id uuid)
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
  v_dia_vencimento integer;
  v_total integer := 0;
begin
  select
    m.id, m.escola_id, m.aluno_id, m.turma_id, m.ano_letivo, m.status,
    m.data_inicio_financeiro, m.data_matricula, m.created_at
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
  where t.id = v_matricula.turma_id;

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
                            date_trunc('month', v_matricula.data_inicio_financeiro)::date);
  v_mes_final := date_trunc('month', v_data_fim)::date;

  with regras as (
    select ft.valor_mensalidade, ft.dia_vencimento, 1 as prioridade
    from public.financeiro_tabelas ft
    where ft.escola_id = v_matricula.escola_id
      and ft.ano_letivo = v_matricula.ano_letivo
      and ft.curso_id = v_turma.curso_id
      and ft.classe_id = v_turma.classe_id
    union all
    select ft.valor_mensalidade, ft.dia_vencimento, 2
    from public.financeiro_tabelas ft
    where ft.escola_id = v_matricula.escola_id
      and ft.ano_letivo = v_matricula.ano_letivo
      and ft.curso_id = v_turma.curso_id
      and ft.classe_id is null
    union all
    select ft.valor_mensalidade, ft.dia_vencimento, 3
    from public.financeiro_tabelas ft
    where ft.escola_id = v_matricula.escola_id
      and ft.ano_letivo = v_matricula.ano_letivo
      and ft.curso_id is null
      and ft.classe_id is null
  ), escolhida as (
    select valor_mensalidade, dia_vencimento
    from regras
    order by prioridade
    limit 1
  )
  select coalesce(valor_mensalidade, 0), coalesce(dia_vencimento, 10)
    into v_valor, v_dia_vencimento
  from escolhida;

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
      valor, valor_previsto, valor_pago_total,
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

CREATE OR REPLACE FUNCTION klasse_private.execute_student_staging(p_import_id uuid, p_escola_id uuid, p_expected_revision uuid, p_modo text, p_data_inicio_financeiro date)
 RETURNS TABLE(ok boolean, imported integer, turmas_created integer, matriculas_pendentes integer, errors integer)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE m public.import_migrations%ROWTYPE; r record; v_plan text; v_max integer;
BEGIN
 IF auth.uid() IS NULL OR NOT coalesce(public.user_has_role_in_school(p_escola_id,ARRAY['secretaria','secretaria_financeiro','admin_financeiro','admin','admin_escola','staff_admin']::text[]),false)
 THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE='42501'; END IF;
 SELECT * INTO m FROM public.import_migrations WHERE id=p_import_id AND escola_id=p_escola_id FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE='42501'; END IF;
 IF m.crm_source_upload_id IS NOT NULL OR m.status IS DISTINCT FROM 'validado' OR m.processed_at IS NOT NULL OR m.staging_revision IS NULL OR m.staging_revision IS DISTINCT FROM p_expected_revision
 OR p_modo IS NULL OR p_modo NOT IN ('migracao','onboarding')
 THEN RAISE EXCEPTION 'STAGING_CONFLICT' USING ERRCODE='40001'; END IF;
 IF m.total_rows IS NULL OR m.total_rows<1 OR m.total_rows<>(SELECT count(*) FROM public.staging_alunos WHERE import_id=p_import_id AND escola_id=p_escola_id)
 THEN RAISE EXCEPTION 'STAGING_CONFLICT' USING ERRCODE='40001'; END IF;
 -- The HTTP preflight is not a security boundary; serialize plan verification
 -- with the existing canonical identity writers (same lock order as v4).
 PERFORM internal.archived_identity_fence(p_escola_id);
 SELECT plano_atual::text INTO v_plan FROM public.escolas WHERE id=p_escola_id;
 IF NOT FOUND THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE='42501'; END IF;
 SELECT max_alunos INTO v_max FROM public.app_plan_limits WHERE plan::text=v_plan;
 IF NOT FOUND THEN RAISE EXCEPTION 'PLAN_NOT_CONFIRMED' USING ERRCODE='23514'; END IF;
 IF v_max IS NOT NULL AND (SELECT count(*) FROM public.alunos WHERE escola_id=p_escola_id AND deleted_at IS NULL)+m.total_rows>v_max
 THEN RAISE EXCEPTION 'PLAN_LIMIT' USING ERRCODE='23514'; END IF;
 IF p_modo='migracao' AND EXISTS(
 SELECT 1 FROM public.staging_alunos sa WHERE sa.import_id=p_import_id AND sa.escola_id=p_escola_id AND NOT EXISTS(
 SELECT 1 FROM public.turmas t JOIN public.cursos c ON c.id=t.curso_id AND c.escola_id=t.escola_id
 JOIN public.classes cl ON cl.id=t.classe_id AND cl.escola_id=t.escola_id AND cl.curso_id=c.id
 JOIN public.anos_letivos y ON y.id=t.session_id AND y.escola_id=t.escola_id AND y.ano=t.ano_letivo
 WHERE t.escola_id=p_escola_id AND t.ano_letivo=sa.ano_letivo AND t.turma_codigo=sa.turma_codigo AND t.ano_letivo_id=y.id
 AND t.status_validacao='ativo' AND t.status_fecho='ABERTO' AND y.ativo
 AND c.status_aprovacao='aprovado' AND c.course_code=sa.curso_codigo AND cl.numero=sa.classe_numero AND t.turno=sa.turno_codigo AND t.letra=sa.turma_letra
 AND EXISTS(SELECT 1 FROM public.curso_curriculos cc JOIN public.curso_matriz cm ON cm.curso_curriculo_id=cc.id AND cm.escola_id=cc.escola_id AND cm.classe_id=cl.id
 WHERE cc.escola_id=p_escola_id AND cc.curso_id=c.id AND cc.ano_letivo_id=y.id AND cc.status='published' AND (cc.classe_id IS NULL OR cc.classe_id=cl.id))
 )) THEN RAISE EXCEPTION 'ACADEMIC_STRUCTURE_REVIEW_REQUIRED' USING ERRCODE='23514'; END IF;
 IF p_modo='migracao' AND p_data_inicio_financeiro IS NULL THEN
   RAISE EXCEPTION 'FINANCIAL_START_REQUIRED' USING ERRCODE='23514';
 END IF;
 IF p_modo='migracao' AND EXISTS (
   SELECT 1 FROM public.staging_alunos sa
   JOIN public.anos_letivos y ON y.escola_id=sa.escola_id AND y.ano=sa.ano_letivo AND y.ativo
   WHERE sa.import_id=p_import_id AND sa.escola_id=p_escola_id
     AND date_trunc('month',p_data_inicio_financeiro)::date NOT BETWEEN
         date_trunc('month',y.data_inicio)::date AND date_trunc('month',y.data_fim)::date
 ) THEN RAISE EXCEPTION 'FINANCIAL_START_OUTSIDE_ACADEMIC_YEAR' USING ERRCODE='23514'; END IF;
 SELECT * INTO STRICT r FROM public.importar_alunos_v4(p_import_id,p_escola_id,p_modo,p_data_inicio_financeiro);
 UPDATE public.import_migrations SET status=CASE WHEN r.ok AND r.errors=0 THEN 'imported' ELSE 'error' END,
 imported_rows=r.imported,error_rows=r.errors,processed_at=now() WHERE id=p_import_id AND escola_id=p_escola_id;
 RETURN QUERY SELECT r.ok,r.imported,r.turmas_created,r.matriculas_pendentes,r.errors;
END; $function$;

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

CREATE OR REPLACE FUNCTION public.set_matricula_financial_start()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_calendario_inicio date;
begin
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

REVOKE EXECUTE ON FUNCTION financeiro.gerar_carnet_anual(uuid) FROM PUBLIC, anon, authenticated;
COMMIT;
