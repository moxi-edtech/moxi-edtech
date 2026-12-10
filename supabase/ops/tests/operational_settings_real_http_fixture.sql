\set ON_ERROR_STOP on
-- Local disposable Supabase ONLY. Real GoTrue's auth.uid(), auth.jwt() and auth.sessions are not replaced.
-- Minimal academic and financial fixture; no production schema replay or external credentials.
CREATE TABLE public.escola_users(
  escola_id uuid NOT NULL, user_id uuid NOT NULL, papel text NOT NULL,
  PRIMARY KEY (escola_id,user_id)
);
CREATE TABLE public.anos_letivos(
  id uuid PRIMARY KEY,
  escola_id uuid NOT NULL, ano integer NOT NULL,
  data_inicio date NOT NULL, data_fim date NOT NULL,
  ativo boolean DEFAULT true, created_at timestamptz DEFAULT now()
);
CREATE TABLE public.turmas(
  id uuid PRIMARY KEY,
  escola_id uuid NOT NULL,
  curso_id uuid,
  classe_id uuid
);
CREATE TABLE public.candidaturas(
  id uuid PRIMARY KEY,
  escola_id uuid NOT NULL,
  aluno_id uuid,
  ano_letivo integer,
  status text NOT NULL,
  matricula_id uuid,
  percentagem_desconto numeric DEFAULT 0,
  motivo_desconto text
);
CREATE TABLE public.matriculas(
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  escola_id uuid NOT NULL,
  aluno_id uuid NOT NULL,
  turma_id uuid,
  ano_letivo integer NOT NULL,
  status text NOT NULL DEFAULT 'ativa',
  percentagem_desconto numeric DEFAULT 0,
  motivo_desconto text,
  ativo boolean DEFAULT true,
  data_inicio_financeiro date,
  data_matricula date,
  created_at timestamptz DEFAULT now(),
  updated_at timestamptz DEFAULT now(),
  UNIQUE(escola_id,aluno_id,ano_letivo)
);
CREATE TABLE public.financeiro_tabelas(
  id uuid PRIMARY KEY,
  escola_id uuid NOT NULL, ano_letivo integer NOT NULL,
  curso_id uuid, classe_id uuid,
  valor_mensalidade numeric NOT NULL,
  dia_vencimento integer
);
CREATE OR REPLACE FUNCTION public.is_turma_classe_exame(uuid)
RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT false $$;

-- Reproduz a assinatura já instalada em produção, que tem DEFAULT no 4º e 5º parâmetro.
-- CREATE OR REPLACE sem estes defaults falha com PostgreSQL 42P13.
CREATE OR REPLACE FUNCTION public.gerar_mensalidades_lote(
  p_escola_id uuid, p_ano_letivo integer, p_mes_referencia integer,
  p_dia_vencimento_default integer DEFAULT 10, p_turma_id uuid DEFAULT NULL::uuid
) RETURNS jsonb LANGUAGE sql AS $$ SELECT '{}'::jsonb $$;

CREATE TABLE public.mensalidades(
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  escola_id uuid NOT NULL, aluno_id uuid NOT NULL,
  matricula_id uuid, turma_id uuid,
  ano_letivo text,
  mes_referencia smallint, ano_referencia integer,
  valor numeric NOT NULL, valor_previsto numeric,
  valor_original numeric,
  desconto_aplicado numeric DEFAULT 0,
  valor_pago_total numeric DEFAULT 0,
  status text DEFAULT 'pendente',
  data_vencimento date NOT NULL,
  fiscal_documento_id uuid, status_fiscal text DEFAULT 'pending',
  observacoes text,
  tabela_id uuid,
  created_at timestamptz DEFAULT now(),
  updated_at timestamptz DEFAULT now(),
  UNIQUE(escola_id,matricula_id,ano_referencia,mes_referencia)
);
CREATE TABLE public.pagamentos(
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  escola_id uuid NOT NULL,
  aluno_id uuid,
  mensalidade_id uuid NOT NULL REFERENCES public.mensalidades(id),
  valor_pago numeric NOT NULL,
  status text DEFAULT 'settled',
  fiscal_documento_id uuid,
  status_fiscal text DEFAULT 'pending'
);
CREATE TABLE public.audit_logs(
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  escola_id uuid, actor_id uuid, user_id uuid,
  action text, entity text, entity_id text,
  portal text, details jsonb,
  created_at timestamptz DEFAULT now()
);

-- Instrumentação leve para verificar créditos sem emular a ledger operacional.
CREATE TABLE public.fixture_ledger(
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  mensalidade_id uuid, tipo text, delta numeric
);
CREATE OR REPLACE FUNCTION public.fixture_ledger_on_mensalidade()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP='INSERT' THEN
    INSERT INTO public.fixture_ledger(mensalidade_id,tipo,delta)
    VALUES (NEW.id,'debito',coalesce(NEW.valor_previsto,NEW.valor));
  ELSIF TG_OP='UPDATE' AND
    coalesce(OLD.valor_previsto,OLD.valor) IS DISTINCT FROM coalesce(NEW.valor_previsto,NEW.valor) THEN
    INSERT INTO public.fixture_ledger(mensalidade_id,tipo,delta)
    VALUES (NEW.id,
      CASE WHEN coalesce(NEW.valor_previsto,NEW.valor) > coalesce(OLD.valor_previsto,OLD.valor)
           THEN 'debito' ELSE 'credito' END,
      abs(coalesce(OLD.valor_previsto,OLD.valor)-coalesce(NEW.valor_previsto,NEW.valor)));
  END IF;
  RETURN NULL;
END;
$$;
CREATE TRIGGER fixture_mensalidades_ledger
  AFTER INSERT OR UPDATE ON public.mensalidades
  FOR EACH ROW EXECUTE FUNCTION public.fixture_ledger_on_mensalidade();

-- Real family engine dependencies and a privileged test-only actor.
ALTER TABLE public.matriculas ADD COLUMN session_id uuid;
CREATE TABLE public.financeiro_agregados_familiares(id uuid PRIMARY KEY, escola_id uuid NOT NULL);
CREATE TABLE public.financeiro_agregados_membros(agregado_id uuid NOT NULL, aluno_id uuid NOT NULL);
CREATE TABLE public.financeiro_politicas_desconto_familiar(escola_id uuid, ano_letivo_id uuid, ativo boolean, minimo_filhos integer, percentagem numeric);
-- Only the local fixture owner may assign platform authority.
CREATE TABLE public.fixture_platform_admins(user_id uuid PRIMARY KEY);
ALTER TABLE public.fixture_platform_admins ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.fixture_platform_admins FROM PUBLIC,anon,authenticated,service_role;
CREATE FUNCTION public.check_super_admin_role() RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$ SELECT EXISTS(SELECT 1 FROM public.fixture_platform_admins WHERE user_id=auth.uid()) $$;

CREATE TABLE public.escolas(id uuid PRIMARY KEY,config_portal_admissao jsonb DEFAULT '{}'::jsonb);
CREATE TABLE public.alunos(id uuid PRIMARY KEY,escola_id uuid NOT NULL,deleted_at timestamptz,nome text,nome_completo text,pai_nome text,mae_nome text,encarregado_nome text,encarregado_telefone text);
ALTER TABLE public.matriculas ADD COLUMN bolsa_integral boolean NOT NULL DEFAULT false, ADD COLUMN bolsa_parcial_periodos jsonb NOT NULL DEFAULT '[]';
ALTER TABLE public.financeiro_agregados_familiares ALTER COLUMN id SET DEFAULT gen_random_uuid(), ADD COLUMN nome text, ADD COLUMN telefone text;
ALTER TABLE public.financeiro_agregados_membros ADD PRIMARY KEY(agregado_id,aluno_id), ADD UNIQUE(aluno_id);
CREATE TABLE public.documentos_emitidos(id uuid DEFAULT gen_random_uuid(),escola_id uuid,mensalidade_id uuid);
CREATE TABLE public.financeiro_pagamento_alocacoes(escola_id uuid,mensalidade_id uuid);
CREATE TABLE public.financeiro_cobrancas(escola_id uuid,mensalidade_id uuid);
CREATE TABLE public.financeiro_contratos(escola_id uuid,matricula_id uuid,desconto_percentual numeric);
CREATE TABLE public.rematricula_janelas(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),escola_id uuid,ano_letivo integer,data_inicio timestamptz,data_fim timestamptz,ativa boolean,created_by uuid,updated_by uuid,updated_at timestamptz DEFAULT now());
CREATE UNIQUE INDEX ON public.rematricula_janelas(escola_id,ano_letivo) WHERE ativa;
ALTER TABLE public.turmas ADD COLUMN ano_letivo_id uuid, ADD COLUMN ano_letivo integer, ADD COLUMN session_id uuid;
CREATE TABLE public.disciplinas_catalogo(id uuid PRIMARY KEY,escola_id uuid,nome text);
CREATE TABLE public.curso_curriculos(id uuid PRIMARY KEY,escola_id uuid,ano_letivo_id uuid,status text);
CREATE TABLE public.curso_matriz(id uuid PRIMARY KEY,escola_id uuid,curso_curriculo_id uuid,disciplina_id uuid,avaliacao_disciplina_id uuid,ativo boolean DEFAULT true,curso_id uuid,classe_id uuid);
CREATE TABLE public.professores(id uuid PRIMARY KEY,escola_id uuid,profile_id uuid);
CREATE TABLE public.turma_disciplinas(id uuid PRIMARY KEY,escola_id uuid,turma_id uuid,curso_matriz_id uuid,avaliacao_disciplina_id uuid,professor_id uuid);
CREATE TABLE public.turma_disciplinas_professores(escola_id uuid,turma_id uuid,disciplina_id uuid,professor_id uuid);
CREATE TABLE public.avaliacoes(id uuid PRIMARY KEY,escola_id uuid,turma_disciplina_id uuid,trimestre integer);
CREATE TABLE public.periodos_letivos(escola_id uuid,ano_letivo_id uuid,tipo text,numero int,data_inicio date,data_fim date,trava_notas_em timestamptz);
CREATE TABLE public.excecoes_pauta(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),escola_id uuid,turma_id uuid,disciplina_id uuid,disciplina_catalogo_id uuid,trimestre integer,user_id uuid,motivo text,expira_em timestamptz,criado_por uuid,solicitado_por uuid,aprovado_por uuid,decidido_em timestamptz,ano_letivo_id uuid,status text,decisao_motivo text,created_at timestamptz DEFAULT now());
CREATE TABLE public.notas(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),escola_id uuid,avaliacao_id uuid,nota numeric);
CREATE FUNCTION public.current_tenant_escola_id() RETURNS uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$SELECT escola_id FROM public.escola_users WHERE user_id=auth.uid()$$;
CREATE FUNCTION public.user_has_role_in_school(uuid,text[]) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$SELECT EXISTS(SELECT 1 FROM public.escola_users WHERE escola_id=$1 AND user_id=auth.uid() AND papel=ANY($2))$$;
-- Readiness and campus hierarchy are fixture dependencies; the migration is exact, not mocked.
CREATE FUNCTION public.get_school_operational_readiness(uuid,integer) RETURNS jsonb LANGUAGE sql STABLE AS $$SELECT '{"ok":true,"badges":{"curriculo_published_ok":true,"turmas_ok":true,"precos_ok":true}}'::jsonb$$;
CREATE SCHEMA cc_security;
CREATE FUNCTION cc_security.allowed_aluno(uuid,uuid) RETURNS boolean LANGUAGE sql STABLE AS $$SELECT $1=public.current_tenant_escola_id() AND $2<>'30000000-0000-0000-0000-000000000006'::uuid$$;
CREATE FUNCTION cc_security.allowed_turma(uuid,uuid,integer) RETURNS boolean LANGUAGE sql STABLE AS $$SELECT $1=public.current_tenant_escola_id()$$;
-- Reuse GoTrue's session authority. A valid signature is not an active session.
-- No password-rotation activation is implied by this migration.
CREATE OR REPLACE FUNCTION public.klasse_auth_session_live()
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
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
$$;
REVOKE ALL ON FUNCTION public.klasse_auth_session_live() FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.klasse_auth_session_live() TO authenticated;


GRANT USAGE ON SCHEMA cc_security TO authenticated;
GRANT SELECT ON public.escola_users,public.anos_letivos,public.financeiro_agregados_familiares,public.financeiro_agregados_membros TO authenticated;
GRANT SELECT,UPDATE ON public.escolas TO authenticated;
GRANT SELECT,INSERT,UPDATE ON public.rematricula_janelas TO authenticated;
GRANT INSERT ON public.audit_logs TO authenticated;
GRANT USAGE ON SEQUENCE public.audit_logs_id_seq TO authenticated;
GRANT SELECT,INSERT,UPDATE,DELETE ON public.excecoes_pauta TO authenticated;
GRANT SELECT,INSERT ON public.notas TO authenticated;
REVOKE SELECT ON public.alunos FROM PUBLIC,anon,authenticated;
GRANT SELECT(id,escola_id,deleted_at,nome,nome_completo) ON public.alunos TO authenticated;
ALTER TABLE public.alunos ENABLE ROW LEVEL SECURITY;
CREATE POLICY fixture_student_scope ON public.alunos FOR SELECT TO authenticated USING(escola_id=public.current_tenant_escola_id() AND cc_security.allowed_aluno(escola_id,id));
ALTER TABLE public.escolas ENABLE ROW LEVEL SECURITY;
CREATE POLICY fixture_school ON public.escolas TO authenticated USING(id=public.current_tenant_escola_id()) WITH CHECK(id=public.current_tenant_escola_id());
ALTER TABLE public.rematricula_janelas ENABLE ROW LEVEL SECURITY;
CREATE POLICY fixture_window ON public.rematricula_janelas TO authenticated USING(escola_id=public.current_tenant_escola_id()) WITH CHECK(escola_id=public.current_tenant_escola_id());
ALTER TABLE public.excecoes_pauta ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.financeiro_agregados_familiares ENABLE ROW LEVEL SECURITY;
CREATE POLICY fixture_family_read ON public.financeiro_agregados_familiares FOR SELECT TO authenticated USING(escola_id=public.current_tenant_escola_id());
ALTER TABLE public.financeiro_agregados_membros ENABLE ROW LEVEL SECURITY;
CREATE POLICY fixture_members_read ON public.financeiro_agregados_membros FOR SELECT TO authenticated USING(EXISTS(SELECT 1 FROM public.financeiro_agregados_familiares f WHERE f.id=agregado_id AND f.escola_id=public.current_tenant_escola_id()));
\ir ../../migrations/20280127000400_family_suggestions_indexed.sql
\ir ../../migrations/20280127000500_family_membership_atomic.sql
\ir ../../migrations/20271118101000_grade_reopen_rls_guard.sql
\ir ../../migrations/20280129000000_operational_school_settings.sql
CREATE FUNCTION public.can_bypass_pauta_lock(p_escola_id uuid,p_turma_id uuid,p_avaliacao_id uuid,p_user_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
 SELECT p_user_id=auth.uid() AND EXISTS(
   SELECT 1 FROM public.avaliacoes a JOIN public.turma_disciplinas td ON td.id=a.turma_disciplina_id
   JOIN public.excecoes_pauta e ON e.escola_id=p_escola_id AND e.turma_id=td.turma_id
   JOIN public.turmas t ON t.id=td.turma_id AND t.escola_id=p_escola_id
   JOIN public.anos_letivos y ON y.id=e.ano_letivo_id AND y.escola_id=p_escola_id AND y.ano=t.ano_letivo
   WHERE a.id=p_avaliacao_id AND a.escola_id=p_escola_id AND td.escola_id=p_escola_id
     AND td.turma_id=p_turma_id AND e.user_id=p_user_id AND e.status='APROVADO' AND e.expira_em>now()
     AND (e.trimestre IS NULL OR e.trimestre=a.trimestre)
     AND (e.disciplina_id IS NULL OR e.disciplina_id=td.avaliacao_disciplina_id));
$$;
GRANT EXECUTE ON FUNCTION public.can_bypass_pauta_lock(uuid,uuid,uuid,uuid) TO authenticated;
CREATE FUNCTION public.notas_guard_reabertura() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,public AS $$
BEGIN
 IF NOT public.can_bypass_pauta_lock(NEW.escola_id,
   (SELECT td.turma_id FROM public.avaliacoes a JOIN public.turma_disciplinas td
    ON td.id=a.turma_disciplina_id WHERE a.id=NEW.avaliacao_id),
   NEW.avaliacao_id,auth.uid()) THEN
   RAISE EXCEPTION 'pauta_bloqueada' USING ERRCODE='42501';
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER notas_guard_reabertura BEFORE INSERT ON public.notas
FOR EACH ROW EXECUTE FUNCTION public.notas_guard_reabertura();
ALTER TABLE public.notas ENABLE ROW LEVEL SECURITY;
CREATE POLICY notas_own_school ON public.notas FOR ALL TO authenticated
USING (escola_id=public.current_tenant_escola_id())
WITH CHECK (escola_id=public.current_tenant_escola_id());


DO $live$
DECLARE t text;
BEGIN
 FOR t IN SELECT unnest(ARRAY['alunos','escolas','rematricula_janelas','excecoes_pauta','notas','financeiro_agregados_familiares','financeiro_agregados_membros']) LOOP
  EXECUTE format('CREATE POLICY fixture_live_session ON public.%I AS RESTRICTIVE FOR ALL TO authenticated USING ((SELECT public.klasse_auth_session_live())) WITH CHECK ((SELECT public.klasse_auth_session_live()))',t);
 END LOOP;
END $live$;
-- Minimal dependencies for the new incremental authority migration; no historical replay.
CREATE TABLE public.historico_snapshot_locks(escola_id uuid,matricula_id uuid);
CREATE TABLE public.fechamento_academico_jobs(escola_id uuid,estado text,created_at timestamptz);
CREATE TABLE public.pautas_lote_jobs(escola_id uuid,status text,created_at timestamptz);
-- Test-only placeholders model the prior exposed signatures, not their behavior.
CREATE FUNCTION public.fix_academic_session_ids(uuid) RETURNS jsonb LANGUAGE sql AS $$ SELECT '{}'::jsonb $$;
CREATE FUNCTION public.remediate_cutover_gaps(uuid,text,boolean) RETURNS jsonb LANGUAGE sql AS $$ SELECT '{}'::jsonb $$;
GRANT EXECUTE ON FUNCTION public.fix_academic_session_ids(uuid),public.remediate_cutover_gaps(uuid,text,boolean) TO authenticated;
\ir ../../migrations/20280130000000_academic_support_authority.sql
NOTIFY pgrst,'reload schema';

-- Dependencies for the fifth and sixth incremental migrations.
ALTER TABLE public.escola_users ADD COLUMN role text, ADD COLUMN tenant_type text DEFAULT 'k12';
CREATE TABLE public.profiles(user_id uuid PRIMARY KEY,deleted_at timestamptz);
CREATE TABLE public.cursos(id uuid PRIMARY KEY,escola_id uuid);
CREATE TABLE public.classes(id uuid PRIMARY KEY,escola_id uuid,curso_id uuid,ano_letivo_id uuid);
ALTER TABLE public.escolas ADD COLUMN status text DEFAULT 'ativa';
ALTER TABLE public.rematricula_janelas ADD COLUMN observacao text, ADD COLUMN created_at timestamptz DEFAULT now();
\ir operational_governance_class_fixture.sql
