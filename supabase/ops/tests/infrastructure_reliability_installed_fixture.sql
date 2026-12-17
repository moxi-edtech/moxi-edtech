-- Read-only catalogue projection captured 2026-12-08. No real school/student rows.
-- Isolated PG17 CI fixture, not a production schema dump. Only relevant columns
-- and original reader functions/views/policies are projected. Other table
-- policies below are synthetic tenant filters; real full RLS matrix was
-- additionally exercised in homologation. Never apply on hosted PostgreSQL.
DO $$ BEGIN IF current_database() <> 'klasse_infra_fixture' OR EXISTS(SELECT 1 FROM pg_namespace WHERE nspname='auth') THEN RAISE EXCEPTION 'Disposable CI database required'; END IF; END $$;
CREATE ROLE anon NOLOGIN;
CREATE ROLE authenticated NOLOGIN;
CREATE ROLE service_role NOLOGIN BYPASSRLS;
CREATE SCHEMA auth;
CREATE SCHEMA internal;
CREATE EXTENSION pg_cron;
CREATE TYPE public.user_role AS ENUM ('super_admin','global_admin','admin','professor','aluno','secretaria','financeiro','encarregado','secretaria_financeiro','admin_financeiro','admin_escola','staff_admin','formacao_admin','formacao_secretaria','formacao_financeiro','formador','formando','guest','admin_secretaria');
CREATE TYPE public.app_plan_tier AS ENUM ('essencial','profissional','premium');
CREATE TABLE auth.users(id uuid PRIMARY KEY, deleted_at timestamptz, banned_until timestamptz);
CREATE TABLE auth.sessions(id uuid PRIMARY KEY, user_id uuid REFERENCES auth.users(id), created_at timestamptz DEFAULT now(), updated_at timestamptz DEFAULT now(), not_after timestamptz);
CREATE TABLE public.escolas(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),nome text,plano_atual public.app_plan_tier,status text);
CREATE TABLE public.profiles(user_id uuid PRIMARY KEY,role public.user_role,escola_id uuid,current_escola_id uuid,created_at timestamptz DEFAULT now(),deleted_at timestamptz);
CREATE TABLE public.escola_users(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),escola_id uuid,user_id uuid,papel text,created_at timestamptz DEFAULT now());
CREATE TABLE public.escola_usuarios(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),escola_id uuid,user_id uuid,created_at timestamptz DEFAULT now());
CREATE TABLE public.anos_letivos(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),escola_id uuid,ano int,ativo boolean);
CREATE UNIQUE INDEX qa_active_year ON public.anos_letivos(escola_id) WHERE ativo;
CREATE TABLE public.alunos(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),escola_id uuid,nome text,usuario_auth_id uuid,profile_id uuid,bi_numero text,data_nascimento date,pai_nome text,mae_nome text,telefone text,telefone_responsavel text);
CREATE TABLE public.mensalidades(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),escola_id uuid,aluno_id uuid,ano_letivo text,status text,data_vencimento date,valor numeric,valor_previsto numeric,valor_pago_total numeric,mes_referencia smallint,ano_referencia int);
CREATE INDEX qa_fee_scope ON public.mensalidades(escola_id,ano_letivo);
CREATE TABLE public.turmas(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),escola_id uuid,ano_letivo int,nome text);
CREATE TABLE public.matriculas(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),escola_id uuid,aluno_id uuid,turma_id uuid,status text,created_at timestamptz DEFAULT now());
CREATE TABLE public.notas(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),escola_id uuid,matricula_id uuid);
CREATE TABLE public.cursos(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),escola_id uuid,nome text,nivel text,descricao text,codigo text,course_code text,curriculum_key text,tipo text);
CREATE TABLE public.audit_logs(id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,escola_id uuid,actor_id uuid,entity text,entity_id text,action text,details jsonb,after jsonb,created_at timestamptz DEFAULT now());
CREATE TABLE public.candidaturas(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),escola_id uuid,nome_candidato text,status text,created_at timestamptz DEFAULT now());
CREATE TABLE public.secretaria_prioridades(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),escola_id uuid,entity text,entity_id uuid,reason text,resolved_at timestamptz);
CREATE TABLE public.secretaria_avisos_snooze(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),escola_id uuid,user_id uuid,aviso_id text,aviso_type text,snoozed_until timestamptz);
CREATE OR REPLACE FUNCTION auth.jwt()
 RETURNS jsonb
 LANGUAGE sql
 STABLE
AS $function$
  select 
    coalesce(
        nullif(current_setting('request.jwt.claim', true), ''),
        nullif(current_setting('request.jwt.claims', true), '')
    )::jsonb
$function$;

CREATE OR REPLACE FUNCTION auth.uid()
 RETURNS uuid
 LANGUAGE sql
 STABLE
AS $function$
  select 
  coalesce(
    nullif(current_setting('request.jwt.claim.sub', true), ''),
    (nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub')
  )::uuid
$function$;

CREATE OR REPLACE FUNCTION public.safe_auth_uid()
 RETURNS uuid
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_sub text;
BEGIN
  v_sub := nullif(current_setting('request.jwt.claim.sub', true), '');
  IF v_sub IS NOT NULL THEN
    BEGIN
      RETURN v_sub::uuid;
    EXCEPTION WHEN others THEN
      v_sub := NULL;
    END;
  END IF;

  BEGIN
    v_sub := nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub';
    RETURN v_sub::uuid;
  EXCEPTION WHEN others THEN
    RETURN NULL;
  END;
END;
$function$;

CREATE OR REPLACE FUNCTION public.is_super_admin()
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
 SELECT EXISTS(SELECT 1 FROM public.profiles p WHERE p.user_id=auth.uid() AND p.role='super_admin' AND p.deleted_at IS NULL)
$function$;

CREATE OR REPLACE FUNCTION public.is_global_admin()
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
 SELECT EXISTS(SELECT 1 FROM public.profiles p WHERE p.user_id=auth.uid() AND p.role='global_admin' AND p.deleted_at IS NULL)
$function$;

CREATE OR REPLACE FUNCTION public.check_super_admin_role()
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
 SELECT public.is_super_admin() OR public.is_global_admin()
$function$;

CREATE OR REPLACE FUNCTION public.current_tenant_escola_id()
 RETURNS uuid
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_claims jsonb := '{}'::jsonb;
  v_escola uuid := null;
  v_profile_escola uuid := null;
  v_uid uuid := public.safe_auth_uid();
BEGIN
  begin
    v_claims := current_setting('request.jwt.claims', true)::jsonb;
  exception when others then
    v_claims := '{}'::jsonb;
  end;

  if (v_claims ? 'escola_id') then
    begin
      v_escola := nullif(v_claims->>'escola_id', '')::uuid;
    exception when others then
      v_escola := null;
    end;
    if v_escola is not null then
      return v_escola;
    end if;
  end if;

  if (v_claims ? 'app_metadata') and ((v_claims->'app_metadata') ? 'escola_id') then
    begin
      v_escola := nullif((v_claims->'app_metadata')->>'escola_id', '')::uuid;
    exception when others then
      v_escola := null;
    end;
    if v_escola is not null then
      return v_escola;
    end if;
  end if;

  if v_uid is not null then
    begin
      select coalesce(p.current_escola_id, p.escola_id)::uuid
        into v_profile_escola
      from public.profiles p
      where p.user_id = v_uid
      order by p.created_at desc
      limit 1;
    exception when others then
      v_profile_escola := null;
    end;

    if v_profile_escola is not null then
      begin
        select eu.escola_id::uuid
          into v_escola
        from public.escola_usuarios eu
        where eu.user_id = v_uid
          and eu.escola_id = v_profile_escola
        order by eu.created_at nulls first
        limit 1;
      exception when others then
        v_escola := null;
      end;

      if v_escola is not null then
        return v_escola;
      end if;

      begin
        select eu.escola_id::uuid
          into v_escola
        from public.escola_users eu
        where eu.user_id = v_uid
          and eu.escola_id = v_profile_escola
        order by eu.created_at nulls first
        limit 1;
      exception when others then
        v_escola := null;
      end;

      if v_escola is not null then
        return v_escola;
      end if;
    end if;

    begin
      select eu.escola_id::uuid
        into v_escola
      from public.escola_usuarios eu
      where eu.user_id = v_uid
      order by eu.created_at nulls first
      limit 1;
    exception when others then
      v_escola := null;
    end;

    if v_escola is not null then
      return v_escola;
    end if;

    begin
      select eu.escola_id::uuid
        into v_escola
      from public.escola_users eu
      where eu.user_id = v_uid
      order by eu.created_at nulls first
      limit 1;
    exception when others then
      v_escola := null;
    end;

    if v_escola is not null then
      return v_escola;
    end if;
  end if;

  return null;
end;
$function$;

CREATE OR REPLACE FUNCTION public.user_has_role_in_school(p_escola_id uuid, p_roles text[])
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_uid uuid := public.safe_auth_uid();
BEGIN
  IF public.check_super_admin_role() THEN
    RETURN true;
  END IF;

  IF v_uid IS NULL THEN
    RETURN false;
  END IF;

  RETURN EXISTS (
    SELECT 1
    FROM public.escola_users eu
    WHERE eu.escola_id = p_escola_id
      AND eu.user_id = v_uid
      AND eu.papel = ANY (
        ARRAY(
          SELECT DISTINCT expanded.role_name
          FROM unnest(coalesce(p_roles, ARRAY[]::text[])) AS requested(role_name)
          CROSS JOIN LATERAL (
            VALUES
              (lower(trim(requested.role_name))),
              (CASE WHEN lower(trim(requested.role_name)) IN ('admin', 'staff_admin', 'admin_escola') THEN 'admin' END),
              (CASE WHEN lower(trim(requested.role_name)) IN ('admin', 'staff_admin', 'admin_escola') THEN 'staff_admin' END),
              (CASE WHEN lower(trim(requested.role_name)) IN ('admin', 'staff_admin', 'admin_escola') THEN 'admin_escola' END),
              (CASE WHEN lower(trim(requested.role_name)) IN ('admin', 'staff_admin', 'admin_escola') THEN 'admin_financeiro' END),
              (CASE WHEN lower(trim(requested.role_name)) = 'financeiro' THEN 'secretaria_financeiro' END),
              (CASE WHEN lower(trim(requested.role_name)) = 'financeiro' THEN 'admin_financeiro' END),
              (CASE WHEN lower(trim(requested.role_name)) = 'secretaria' THEN 'secretaria_financeiro' END),
              (CASE WHEN lower(trim(requested.role_name)) = 'secretaria' THEN 'admin_financeiro' END),
              (CASE WHEN lower(trim(requested.role_name)) = 'secretaria' THEN 'admin_secretaria' END),
              (CASE WHEN lower(trim(requested.role_name)) = 'secretaria' THEN 'admin_secretario' END)
          ) AS expanded(role_name)
          WHERE expanded.role_name IS NOT NULL
        )
      )
  );
END;
$function$;

CREATE OR REPLACE FUNCTION public.klasse_auth_session_live()
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
 SELECT EXISTS (
   SELECT 1 FROM auth.sessions s
   JOIN auth.users u ON u.id=s.user_id
   WHERE s.id=CASE WHEN auth.jwt()->>'session_id' ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
       THEN (auth.jwt()->>'session_id')::uuid ELSE NULL END
     AND s.user_id=auth.uid()
     AND u.deleted_at IS NULL
     AND (u.banned_until IS NULL OR u.banned_until<=now())
     AND (s.not_after IS NULL OR s.not_after>now())
 )
$function$;

CREATE OR REPLACE FUNCTION public.get_secretaria_produtividade_hoje(p_escola_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
DECLARE
  v_admissoes_hoje int;
  v_atividades_recentes jsonb;
  v_alertas_cadastro jsonb;
  v_aniversariantes jsonb;
  v_devedores_criticos jsonb;
  v_candidaturas_pendentes jsonb;
  v_total_fichas_incompletas int;
  v_uid uuid;
BEGIN
  -- Permite execução via service_role onde auth.uid() é nulo
  v_uid := auth.uid();

  -- 1. Minhas Admissões Hoje
  SELECT COUNT(DISTINCT entity_id) INTO v_admissoes_hoje
  FROM public.audit_logs
  WHERE escola_id = p_escola_id 
    AND (v_uid IS NULL OR actor_id = v_uid) 
    AND entity = 'matriculas' 
    AND action IN ('CREATE', 'ADMISSAO_CONCLUIDA', 'MATRICULA_VALIDADA')
    AND created_at >= (now() AT TIME ZONE 'Africa/Luanda')::date;

  -- 2. Minhas Atividades Recentes
  SELECT jsonb_agg(row_to_json(t)) INTO v_atividades_recentes
  FROM (
    WITH base_logs AS (
      SELECT id, created_at, action, entity, entity_id, details, after,
             (CASE WHEN entity = 'pagamentos' THEN (after->>'aluno_id') WHEN entity = 'documentos_emitidos' THEN (after->>'aluno_id') ELSE (details->>'aluno_id') END)::uuid as v_aluno_id,
             (CASE WHEN entity = 'pagamentos' THEN (after->>'matricula_id') WHEN entity = 'matriculas' THEN entity_id ELSE NULL END)::uuid as v_matricula_id
      FROM public.audit_logs
      WHERE escola_id = p_escola_id 
        AND (v_uid IS NULL OR actor_id = v_uid) 
        AND entity IN ('matriculas', 'pagamentos', 'candidaturas', 'frequencia', 'documentos_emitidos', 'notas')
      ORDER BY created_at DESC LIMIT 5
    )
    SELECT
      bl.id, bl.created_at, bl.action, bl.entity, bl.entity_id,
      COALESCE(al.nome, bl.details->>'aluno_nome', bl.after->>'aluno_nome', 'Sistema') as aluno_nome,
      al.bi_numero as aluno_bi, tu.nome as turma_nome,
      CASE
        WHEN bl.entity = 'candidaturas' THEN 'Candidatura'
        WHEN bl.entity = 'pagamentos' OR bl.action = 'PAGAMENTO_REGISTRADO' THEN
           (SELECT 'Propina ' || CASE WHEN m.mes_referencia IS NOT NULL THEN to_char(make_date(2000, m.mes_referencia, 1), 'TMMon') || '/' || m.ano_referencia ELSE 'Avulsa' END FROM public.mensalidades m WHERE m.id = CASE WHEN bl.entity = 'pagamentos' THEN (bl.after->>'mensalidade_id')::uuid ELSE bl.entity_id::uuid END LIMIT 1)
        WHEN bl.entity = 'matriculas' THEN 'Matrícula'
        WHEN bl.entity = 'documentos_emitidos' THEN COALESCE(bl.after->>'tipo_documento', 'Documento')
        WHEN bl.action = 'NOTA_LANCADA_BATCH' THEN 'Lançamento de Notas'
        WHEN bl.action = 'FREQUENCIA_UPSERT_BATCH' THEN 'Registo de Frequências'
        ELSE NULL
      END as contexto,
      COALESCE((bl.details->>'valor_pago')::numeric, (bl.after->>'valor_pago')::numeric) as valor_pago
    FROM base_logs bl
    LEFT JOIN public.alunos al ON al.id = bl.v_aluno_id
    LEFT JOIN public.matriculas ma ON ma.id = bl.v_matricula_id
    LEFT JOIN public.turmas tu ON tu.id = ma.turma_id
    ORDER BY bl.created_at DESC
  ) t;

  -- 3. Candidaturas Pendentes
  SELECT jsonb_agg(cand) INTO v_candidaturas_pendentes
  FROM (
    SELECT
      c.id as candidatura_id, 'Nova Candidatura' as titulo, c.nome_candidato || ' aguarda validação.' as resumo, c.created_at as data,
      'Validar Admissão' as action_label, 'CANDIDATURA_PENDENTE' as type,
      p.reason as priority_note,
      (p.id IS NOT NULL) as is_priority
    FROM public.candidaturas c
    LEFT JOIN public.secretaria_prioridades p ON p.escola_id = p_escola_id AND p.entity = 'candidaturas' AND p.entity_id = c.id AND p.resolved_at IS NULL
    WHERE c.escola_id = p_escola_id AND c.status = 'pendente'
      AND (v_uid IS NULL OR NOT EXISTS (SELECT 1 FROM public.secretaria_avisos_snooze s WHERE s.user_id = v_uid AND s.aviso_id = c.id::text AND s.aviso_type = 'CANDIDATURA_PENDENTE' AND s.snoozed_until > now()))
    ORDER BY is_priority DESC, c.created_at DESC LIMIT 10
  ) cand;

  -- 4. Fichas Incompletas
  SELECT jsonb_agg(a_list) INTO v_alertas_cadastro
  FROM (
    SELECT
      al.id as aluno_id, 'Ficha Incompleta' as titulo, al.nome || ': Dados em falta' as resumo, m.created_at as data,
      'Completar Ficha' as action_label, 'FICHA_RAPIDA' as type,
      p.reason as priority_note,
      (p.id IS NOT NULL) as is_priority
    FROM public.matriculas m
    JOIN public.alunos al ON al.id = m.aluno_id
    LEFT JOIN public.secretaria_prioridades p ON p.escola_id = p_escola_id AND p.entity = 'alunos' AND p.entity_id = al.id AND p.resolved_at IS NULL
    WHERE m.escola_id = p_escola_id AND m.status IN ('ativo', 'ativa')
      AND (al.bi_numero IS NULL OR al.bi_numero = '' OR al.data_nascimento IS NULL OR al.pai_nome IS NULL OR al.mae_nome IS NULL)
      AND (v_uid IS NULL OR NOT EXISTS (SELECT 1 FROM public.secretaria_avisos_snooze s WHERE s.user_id = v_uid AND s.aviso_id = al.id::text AND s.aviso_type = 'FICHA_RAPIDA' AND s.snoozed_until > now()))
    ORDER BY is_priority DESC, m.created_at DESC LIMIT 10
  ) a_list;

  -- 5. Aniversariantes
  SELECT jsonb_agg(ani) INTO v_aniversariantes
  FROM (
    SELECT
      a.id as aluno_id, 'Aniversário Hoje!' as titulo, 'O aluno ' || a.nome || ' completa anos hoje.' as resumo, now() as data,
      'Dar Parabéns' as action_label, 'BIRTHDAY_WHATSAPP' as type, COALESCE(a.telefone_responsavel, a.telefone) as telefone_whatsapp, a.nome as nome_aluno,
      p.reason as priority_note, (p.id IS NOT NULL) as is_priority
    FROM public.alunos a JOIN public.matriculas m ON m.aluno_id = a.id
    LEFT JOIN public.secretaria_prioridades p ON p.escola_id = p_escola_id AND p.entity = 'alunos' AND p.entity_id = a.id AND p.resolved_at IS NULL
    WHERE a.escola_id = p_escola_id AND m.status IN ('ativo', 'ativa')
      AND EXTRACT(MONTH FROM a.data_nascimento) = EXTRACT(MONTH FROM (now() AT TIME ZONE 'Africa/Luanda'))
      AND EXTRACT(DAY FROM a.data_nascimento) = EXTRACT(DAY FROM (now() AT TIME ZONE 'Africa/Luanda'))
      AND (v_uid IS NULL OR NOT EXISTS (SELECT 1 FROM public.secretaria_avisos_snooze s WHERE s.user_id = v_uid AND s.aviso_id = a.id::text AND s.aviso_type = 'BIRTHDAY_WHATSAPP' AND s.snoozed_until > now()))
    LIMIT 10
  ) ani;

  -- 6. Devedores Críticos
  SELECT jsonb_agg(dev) INTO v_devedores_criticos
  FROM (
    SELECT
      a.id as aluno_id, 'Dívida Crítica' as titulo, a.nome || ' tem ' || COUNT(*) || ' meses em atraso.' as resumo, now() as data,
      'Abrir Pagamento' as action_label, 'DEBT_PAYMENT' as type, SUM(men.valor_previsto - COALESCE(men.valor_pago_total, 0)) as total_divida,
      p.reason as priority_note, (p.id IS NOT NULL) as is_priority
    FROM public.alunos a JOIN public.mensalidades men ON men.aluno_id = a.id
    LEFT JOIN public.secretaria_prioridades p ON p.escola_id = p_escola_id AND p.entity = 'alunos' AND p.entity_id = a.id AND p.resolved_at IS NULL
    WHERE a.escola_id = p_escola_id AND men.status IN ('pendente', 'pago_parcial') AND men.data_vencimento < (now() AT TIME ZONE 'Africa/Luanda')::date
    GROUP BY a.id, a.nome, p.id, p.reason HAVING COUNT(*) >= 3
    ORDER BY is_priority DESC, a.nome ASC LIMIT 10
  ) dev;

  -- 7. Contagem Total
  SELECT COUNT(*) INTO v_total_fichas_incompletas
  FROM public.matriculas m JOIN public.alunos al ON al.id = m.aluno_id
  WHERE m.escola_id = p_escola_id AND m.status IN ('ativo', 'ativa')
    AND (al.bi_numero IS NULL OR al.bi_numero = '' OR al.data_nascimento IS NULL);

  RETURN jsonb_build_object(
    'ok', true,
    'admissoes_hoje', COALESCE(v_admissoes_hoje, 0),
    'atividades_recentes', COALESCE(v_atividades_recentes, '[]'::jsonb),
    'documentos_pendentes', COALESCE(v_total_fichas_incompletas, 0),
    'alertas_notificacoes',
       COALESCE(v_candidaturas_pendentes, '[]'::jsonb) ||
       COALESCE(v_alertas_cadastro, '[]'::jsonb) ||
       COALESCE(v_aniversariantes, '[]'::jsonb) ||
       COALESCE(v_devedores_criticos, '[]'::jsonb)
  );
END;
$function$;
CREATE OR REPLACE FUNCTION public.has_access_to_escola_fast(p_escola_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select exists (
    select 1
    from public.escola_users eu
    where eu.escola_id = p_escola_id
      and eu.user_id = auth.uid()
    limit 1
  )
  or exists (
    select 1
    from public.profiles p
    where p.user_id = auth.uid()
      and (p.current_escola_id = p_escola_id or p.escola_id = p_escola_id)
    limit 1
  );
$function$;
GRANT EXECUTE ON FUNCTION public.get_secretaria_produtividade_hoje(uuid) TO anon,authenticated,service_role;
GRANT USAGE ON SCHEMA auth TO anon,authenticated,service_role;
GRANT SELECT ON ALL TABLES IN SCHEMA public TO authenticated,anon;
ALTER TABLE public.mensalidades ENABLE ROW LEVEL SECURITY;
CREATE POLICY mensalidades_select ON public.mensalidades FOR SELECT TO public USING (((escola_id = current_tenant_escola_id()) AND (user_has_role_in_school(escola_id, ARRAY['admin_escola'::text, 'secretaria'::text, 'financeiro'::text, 'secretaria_financeiro'::text, 'admin_financeiro'::text, 'admin'::text, 'staff_admin'::text]) OR (EXISTS ( SELECT 1
   FROM alunos a
  WHERE ((a.id = mensalidades.aluno_id) AND (a.escola_id = mensalidades.escola_id) AND ((a.usuario_auth_id = ( SELECT auth.uid() AS uid)) OR (a.profile_id = ( SELECT auth.uid() AS uid)))))))) OR is_super_admin());
ALTER TABLE public.anos_letivos ENABLE ROW LEVEL SECURITY;
CREATE POLICY anos_letivos_select ON public.anos_letivos FOR SELECT TO authenticated USING (escola_id = current_tenant_escola_id());
ALTER TABLE public.alunos ENABLE ROW LEVEL SECURITY;
CREATE POLICY alunos_select_own ON public.alunos FOR SELECT TO authenticated USING ((profile_id = auth.uid()) OR (escola_id = current_tenant_escola_id()));
CREATE POLICY alunos_select_tenant ON public.alunos FOR SELECT TO authenticated USING ((escola_id = current_tenant_escola_id()) OR is_super_admin());
DO $$ DECLARE t text; BEGIN
 FOREACH t IN ARRAY ARRAY['mensalidades','anos_letivos','alunos'] LOOP
  EXECUTE format('CREATE POLICY klasse_live_session_guard ON public.%I AS RESTRICTIVE FOR ALL TO authenticated USING ((SELECT public.klasse_auth_session_live())) WITH CHECK ((SELECT public.klasse_auth_session_live()))',t);
 END LOOP;
 FOREACH t IN ARRAY ARRAY['escola_users','escola_usuarios','matriculas','turmas','notas','cursos','audit_logs','candidaturas','secretaria_prioridades','secretaria_avisos_snooze'] LOOP
  EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY',t);
  EXECUTE format('CREATE POLICY qa_tenant ON public.%I FOR SELECT TO authenticated USING (escola_id=public.current_tenant_escola_id() OR public.is_super_admin())',t);
  EXECUTE format('CREATE POLICY qa_live ON public.%I AS RESTRICTIVE FOR SELECT TO authenticated USING ((SELECT public.klasse_auth_session_live()))',t);
 END LOOP;
END $$;
ALTER TABLE public.escolas ENABLE ROW LEVEL SECURITY;
CREATE POLICY qa_school ON public.escolas FOR SELECT TO authenticated USING (id=public.current_tenant_escola_id() OR public.is_super_admin());
CREATE POLICY qa_live ON public.escolas AS RESTRICTIVE FOR SELECT TO authenticated USING ((SELECT public.klasse_auth_session_live()));
CREATE VIEW public.vw_mensalidades_operacional_status_ano_ativo WITH (security_invoker=true) AS  SELECT m.escola_id,
        CASE
            WHEN COALESCE(m.status, ''::text) = ANY (ARRAY['pago'::text, 'pago_parcial'::text]) THEN 'pago'::text
            WHEN (COALESCE(m.status, ''::text) = ANY (ARRAY['pendente'::text, 'parcial'::text, 'atrasado'::text])) AND m.data_vencimento < CURRENT_DATE THEN 'inadimplente'::text
            WHEN COALESCE(m.status, ''::text) = ANY (ARRAY['pendente'::text, 'parcial'::text, 'atrasado'::text]) THEN 'pendente'::text
            ELSE 'outros'::text
        END AS status_operacional,
    count(*)::integer AS total
   FROM mensalidades m
     JOIN anos_letivos al ON al.escola_id = m.escola_id AND al.ativo = true AND m.ano_letivo = al.ano::text
  GROUP BY m.escola_id, (
        CASE
            WHEN COALESCE(m.status, ''::text) = ANY (ARRAY['pago'::text, 'pago_parcial'::text]) THEN 'pago'::text
            WHEN (COALESCE(m.status, ''::text) = ANY (ARRAY['pendente'::text, 'parcial'::text, 'atrasado'::text])) AND m.data_vencimento < CURRENT_DATE THEN 'inadimplente'::text
            WHEN COALESCE(m.status, ''::text) = ANY (ARRAY['pendente'::text, 'parcial'::text, 'atrasado'::text]) THEN 'pendente'::text
            ELSE 'outros'::text
        END);
CREATE VIEW public.vw_admin_dashboard_counts WITH (security_invoker=true) AS  SELECT e.id AS escola_id,
    COALESCE(alunos_ativos.alunos_ativos, 0::bigint)::integer AS alunos_ativos,
    COALESCE(turmas_total.turmas_total, 0::bigint)::integer AS turmas_total,
    COALESCE(professores_total.professores_total, 0::bigint)::integer AS professores_total,
    COALESCE(avaliacoes_total.avaliacoes_total, 0::bigint)::integer AS avaliacoes_total
   FROM escolas e
     LEFT JOIN anos_letivos al ON al.escola_id = e.id AND al.ativo = true
     LEFT JOIN ( SELECT m.escola_id,
            t.ano_letivo,
            count(DISTINCT m.aluno_id) AS alunos_ativos
           FROM matriculas m
             JOIN turmas t ON t.id = m.turma_id
          WHERE m.status = ANY (ARRAY['ativa'::text, 'ativo'::text, 'active'::text])
          GROUP BY m.escola_id, t.ano_letivo) alunos_ativos ON alunos_ativos.escola_id = e.id AND alunos_ativos.ano_letivo = al.ano
     LEFT JOIN ( SELECT turmas.escola_id,
            turmas.ano_letivo,
            count(*) AS turmas_total
           FROM turmas
          GROUP BY turmas.escola_id, turmas.ano_letivo) turmas_total ON turmas_total.escola_id = e.id AND turmas_total.ano_letivo = al.ano
     LEFT JOIN ( SELECT escola_users.escola_id,
            count(*) AS professores_total
           FROM escola_users
          WHERE escola_users.papel = 'professor'::text
          GROUP BY escola_users.escola_id) professores_total ON professores_total.escola_id = e.id
     LEFT JOIN ( SELECT m.escola_id,
            t.ano_letivo,
            count(n.id) AS avaliacoes_total
           FROM notas n
             JOIN matriculas m ON m.id = n.matricula_id
             JOIN turmas t ON t.id = m.turma_id
          GROUP BY m.escola_id, t.ano_letivo) avaliacoes_total ON avaliacoes_total.escola_id = e.id AND avaliacoes_total.ano_letivo = al.ano;
GRANT SELECT ON public.vw_mensalidades_operacional_status_ano_ativo,public.vw_admin_dashboard_counts TO authenticated,anon;
CREATE MATERIALIZED VIEW internal.mv_escola_info AS  SELECT id AS escola_id,
    nome,
    plano_atual,
    status
   FROM escolas e;
CREATE UNIQUE INDEX qa_mv_school ON internal.mv_escola_info(escola_id);
CREATE MATERIALIZED VIEW internal.mv_escola_cursos_stats AS  SELECT escola_id,
    id,
    nome,
    nivel,
    descricao,
    codigo,
    course_code,
    curriculum_key,
    tipo
   FROM cursos c;
CREATE UNIQUE INDEX qa_mv_course ON internal.mv_escola_cursos_stats(id);
SELECT cron.schedule('refresh_mv_escola_info','3 * * * *','REFRESH MATERIALIZED VIEW CONCURRENTLY internal.mv_escola_info');
SELECT cron.schedule('refresh_mv_escola_cursos_stats','4 * * * *','REFRESH MATERIALIZED VIEW CONCURRENTLY internal.mv_escola_cursos_stats');
INSERT INTO public.escolas(id,nome) VALUES('10000000-0000-4000-8000-000000000001','Synthetic Alfa'),('10000000-0000-4000-8000-000000000002','Synthetic Beta');
INSERT INTO public.anos_letivos(escola_id,ano,ativo) SELECT id,2026,true FROM public.escolas;
INSERT INTO auth.users(id) VALUES('20000000-0000-4000-8000-000000000001');
INSERT INTO public.escola_users(escola_id,user_id,papel) VALUES('10000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000001','secretaria');
INSERT INTO public.candidaturas(escola_id,nome_candidato,status) VALUES('10000000-0000-4000-8000-000000000001','Synthetic candidate','pendente');
INSERT INTO public.audit_logs(escola_id,actor_id,entity,entity_id,action,details,after) VALUES('10000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000001','candidaturas',gen_random_uuid()::text,'CREATE','{}','{}');
REFRESH MATERIALIZED VIEW internal.mv_escola_info;
REFRESH MATERIALIZED VIEW internal.mv_escola_cursos_stats;
