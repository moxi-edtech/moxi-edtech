-- Candidate after import_cutover_write_guards. Extend the existing
-- reconciliation evidence, not a new billing engine. Never fabricate payments.
BEGIN;
ALTER TABLE public.financeiro_reconciliacoes_mensalidades
  ALTER CONSTRAINT financeiro_reconciliacoes_mensalidades_mensalidade_id_fkey DEFERRABLE INITIALLY IMMEDIATE;
REVOKE INSERT,UPDATE,DELETE,TRUNCATE,TRIGGER ON public.financeiro_reconciliacoes_mensalidades FROM PUBLIC,anon,authenticated;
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
        AND m.import_id IS NOT NULL AND m.data_inicio_financeiro IS NOT NULL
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

CREATE FUNCTION klasse_private.confirmar_divida_legada(
 p_escola_id uuid,p_matricula_id uuid,p_competencia date,p_valor numeric,p_vencimento date,p_justificativa text,p_confirmacao boolean
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE m public.matriculas%ROWTYPE; y public.anos_letivos%ROWTYPE; existing public.mensalidades%ROWTYPE;
 evidence public.financeiro_reconciliacoes_mensalidades%ROWTYPE; created public.mensalidades%ROWTYPE;
 v_id uuid:=gen_random_uuid(); v_actor uuid:=auth.uid(); v_expected jsonb; v_reason text:=btrim(p_justificativa);
BEGIN
 IF v_actor IS NULL OR NOT coalesce(public.klasse_auth_session_live(),false)
 OR public.current_tenant_escola_id() IS DISTINCT FROM p_escola_id
 OR NOT coalesce(public.user_has_role_in_school(p_escola_id,ARRAY['admin','admin_escola','staff_admin','admin_financeiro','financeiro','secretaria_financeiro']),false)
 THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE='42501'; END IF;
 IF p_confirmacao IS DISTINCT FROM true OR v_reason IS NULL OR length(v_reason) NOT BETWEEN 10 AND 1000
 OR p_valor IS NULL OR p_valor::text IN ('NaN','Infinity','-Infinity') OR p_valor<=0 OR p_valor>999999999.99 OR round(p_valor,2)<>p_valor
 OR p_competencia IS NULL OR NOT isfinite(p_competencia) OR p_competencia<>date_trunc('month',p_competencia)::date
 OR p_vencimento IS NULL OR NOT isfinite(p_vencimento)
 THEN RAISE EXCEPTION 'INVALID_LEGACY_DECLARATION' USING ERRCODE='22023'; END IF;
 SELECT * INTO m FROM public.matriculas WHERE id=p_matricula_id AND escola_id=p_escola_id FOR UPDATE;
 IF NOT FOUND OR m.import_id IS NULL OR m.data_inicio_financeiro IS NULL
 THEN RAISE EXCEPTION 'LEGACY_ENROLLMENT_REQUIRED' USING ERRCODE='23514'; END IF;
 SELECT * INTO y FROM public.anos_letivos WHERE id=m.session_id AND escola_id=p_escola_id AND ano=m.ano_letivo;
 IF NOT FOUND OR y.data_inicio IS NULL OR y.data_fim IS NULL
 OR p_competencia<date_trunc('month',y.data_inicio)::date OR p_competencia>date_trunc('month',y.data_fim)::date
 OR p_competencia>=date_trunc('month',m.data_inicio_financeiro)::date
 THEN RAISE EXCEPTION 'NOT_LEGACY_COMPETENCE' USING ERRCODE='23514'; END IF;
 v_expected:=jsonb_build_object('matricula_id',m.id,'competencia',p_competencia,'valor',p_valor,'vencimento',p_vencimento);
 -- Lock the enrollment and reject existing titles, including old unlinked rows.
 SELECT * INTO existing FROM public.mensalidades
 WHERE escola_id=p_escola_id AND aluno_id=m.aluno_id AND ano_referencia=extract(year from p_competencia)::integer
 AND mes_referencia=extract(month from p_competencia)::integer ORDER BY id LIMIT 1 FOR UPDATE;
 IF FOUND THEN
   SELECT * INTO evidence FROM public.financeiro_reconciliacoes_mensalidades
    WHERE escola_id=p_escola_id AND mensalidade_id=existing.id AND problema='DIVIDA_LEGADA_CONFIRMADA';
   IF FOUND AND evidence.dados_depois=v_expected AND evidence.justificativa=v_reason
   THEN RETURN jsonb_build_object('ok',true,'mensalidade_id',existing.id,'idempotent',true); END IF;
   RAISE EXCEPTION 'LEGACY_COMPETENCE_ALREADY_REGISTERED' USING ERRCODE='23505';
 END IF;
 IF m.ativo IS DISTINCT FROM true OR public.canonicalize_matricula_status_text(m.status) IS DISTINCT FROM 'ativo'
 THEN RAISE EXCEPTION 'LEGACY_ENROLLMENT_NOT_ACTIVE' USING ERRCODE='23514'; END IF;
 IF p_vencimento < (now() AT TIME ZONE 'Africa/Luanda')::date
 THEN RAISE EXCEPTION 'LEGACY_DUE_DATE_MUST_NOT_BE_RETROACTIVE' USING ERRCODE='23514'; END IF;
 -- Evidence is created first using the existing reconciliation register.
 -- The FK is validated again before return; any failure rolls everything back.
 SET CONSTRAINTS public.financeiro_reconciliacoes_mensalidades_mensalidade_id_fkey DEFERRED;
 INSERT INTO public.financeiro_reconciliacoes_mensalidades
 (escola_id,mensalidade_id,problema,status,acao,justificativa,dados_antes,dados_depois,actor_id,resolved_at)
 VALUES(p_escola_id,v_id,'DIVIDA_LEGADA_CONFIRMADA','resolvida','confirmar_divida',v_reason,'{}',v_expected,v_actor,now());
 INSERT INTO public.mensalidades(id,escola_id,aluno_id,matricula_id,turma_id,ano_letivo,ano_referencia,mes_referencia,
 valor,valor_previsto,valor_original,desconto_aplicado,valor_pago_total,status,data_vencimento)
 VALUES(v_id,p_escola_id,m.aluno_id,m.id,m.turma_id,m.ano_letivo::text,extract(year from p_competencia)::integer,
 extract(month from p_competencia)::integer,p_valor,p_valor,p_valor,0,0,'pendente',p_vencimento)
 RETURNING * INTO created;
 -- Existing scholarship/calendar triggers retain authority: do not silently
 -- accept changed amounts or zeroed/suppressed rows as confirmed debt.
 IF created.id IS NULL OR created.status IS DISTINCT FROM 'pendente'
 OR created.valor IS DISTINCT FROM p_valor OR created.valor_previsto IS DISTINCT FROM p_valor
 OR created.data_vencimento IS DISTINCT FROM p_vencimento OR coalesce(created.valor_pago_total,0)<>0
 THEN RAISE EXCEPTION 'LEGACY_DEBT_FINANCIAL_REVIEW_REQUIRED' USING ERRCODE='23514'; END IF;
 SET CONSTRAINTS public.financeiro_reconciliacoes_mensalidades_mensalidade_id_fkey IMMEDIATE;
 INSERT INTO public.audit_logs(escola_id,actor_id,action,entity,entity_id,portal,details)
 VALUES(p_escola_id,v_actor,'FINANCEIRO_DIVIDA_LEGADA_CONFIRMADA','mensalidades',v_id::text,'financeiro',v_expected);
 RETURN jsonb_build_object('ok',true,'mensalidade_id',v_id,'idempotent',false);
END $$;
REVOKE ALL ON FUNCTION klasse_private.confirmar_divida_legada(uuid,uuid,date,numeric,date,text,boolean) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION klasse_private.confirmar_divida_legada(uuid,uuid,date,numeric,date,text,boolean) TO authenticated;
CREATE FUNCTION public.confirmar_divida_legada(p_escola_id uuid,p_matricula_id uuid,p_competencia date,p_valor numeric,p_vencimento date,p_justificativa text,p_confirmacao boolean)
RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path='' AS $$
 SELECT klasse_private.confirmar_divida_legada(p_escola_id,p_matricula_id,p_competencia,p_valor,p_vencimento,p_justificativa,p_confirmacao)
$$;
REVOKE ALL ON FUNCTION public.confirmar_divida_legada(uuid,uuid,date,numeric,date,text,boolean) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.confirmar_divida_legada(uuid,uuid,date,numeric,date,text,boolean) TO authenticated;
COMMIT;
