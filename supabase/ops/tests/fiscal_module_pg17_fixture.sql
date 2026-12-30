-- Disposable PostgreSQL 17 only, in its OWN empty database. Unlike the provider fixture, the
-- fiscal foundation, payment writers and reversal here are the published migrations, byte for
-- byte; only the surrounding school tables they depend on are minimal models.
\set ON_ERROR_STOP 1
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='anon') THEN CREATE ROLE anon NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='authenticated') THEN CREATE ROLE authenticated NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='service_role') THEN CREATE ROLE service_role NOLOGIN BYPASSRLS; END IF;
END $$;
CREATE SCHEMA auth; CREATE SCHEMA extensions;
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
GRANT USAGE ON SCHEMA auth TO anon,authenticated,service_role;
CREATE FUNCTION public.safe_auth_uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT auth.uid() $$;
-- Model Supabase's permissive default privileges, so explicit revocation is what is tested.
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON TABLES TO anon,authenticated,service_role;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT EXECUTE ON FUNCTIONS TO anon,authenticated,service_role;

CREATE TABLE public.escolas(id uuid PRIMARY KEY);
CREATE TABLE public.test_roles(user_id uuid,escola_id uuid,papel text,email text);
CREATE FUNCTION public.is_super_admin() RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
  SELECT EXISTS(SELECT 1 FROM public.test_roles r WHERE r.user_id=auth.uid() AND r.papel='super_admin') $$;
CREATE FUNCTION public.check_super_admin_role() RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT public.is_super_admin() $$;
CREATE FUNCTION public.user_has_role_in_school(p_escola uuid,p_roles text[]) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
  SELECT EXISTS(SELECT 1 FROM public.test_roles r WHERE r.user_id=auth.uid() AND r.escola_id=p_escola AND r.papel=ANY(p_roles)) $$;
CREATE FUNCTION public.current_tenant_escola_id() RETURNS uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
  SELECT r.escola_id FROM public.test_roles r WHERE r.user_id=auth.uid() AND r.escola_id IS NOT NULL LIMIT 1 $$;
CREATE TABLE public.alunos(id uuid PRIMARY KEY,escola_id uuid NOT NULL,profile_id uuid,usuario_auth_id uuid);
CREATE TABLE public.encarregados(id uuid PRIMARY KEY,escola_id uuid NOT NULL,email text);
CREATE TABLE public.aluno_encarregados(escola_id uuid,aluno_id uuid,encarregado_id uuid);
CREATE TABLE public.matriculas(id uuid PRIMARY KEY,escola_id uuid,aluno_id uuid,ano_letivo int,turma_id uuid);
CREATE TABLE public.anos_letivos(id uuid PRIMARY KEY,escola_id uuid,ano int,ativo bool,data_inicio date);
CREATE TABLE public.mensalidades(id uuid PRIMARY KEY,escola_id uuid,aluno_id uuid,matricula_id uuid,ano_letivo text,
  ano_referencia int,mes_referencia int,turma_id uuid,data_vencimento date,valor numeric(14,2),valor_previsto numeric(14,2),
  valor_pago_total numeric(14,2) DEFAULT 0,status text DEFAULT 'pendente',data_pagamento_efetiva date,metodo_pagamento text,
  observacao text,created_at timestamptz NOT NULL DEFAULT now(),updated_at timestamptz,updated_by uuid);
CREATE TYPE public.pagamento_metodo AS ENUM ('cash','tpa','transfer','mcx','kwik');
CREATE TYPE public.pagamento_status AS ENUM ('pending','settled','rejected','voided');
-- Column names and types as published (status is text, valor_pago numeric(10,2)).
CREATE TABLE public.pagamentos(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),created_at timestamptz NOT NULL DEFAULT now(),
  mensalidade_id uuid,valor_pago numeric(10,2) NOT NULL,data_pagamento date DEFAULT CURRENT_DATE,metodo_pagamento text,
  status text NOT NULL DEFAULT 'settled',metodo text NOT NULL DEFAULT 'cash',escola_id uuid NOT NULL,aluno_id uuid,reference text,
  evidence_url text,gateway_ref text,updated_at timestamptz DEFAULT now(),settled_at timestamptz,settled_by uuid,created_by uuid,
  day_key date NOT NULL DEFAULT (now() at time zone 'Africa/Luanda')::date,meta jsonb NOT NULL DEFAULT '{}'::jsonb,idempotency_key text,
  CONSTRAINT pagamentos_settled_fields CHECK (status<>'settled' OR settled_at IS NOT NULL));
CREATE UNIQUE INDEX fixture_payment_key ON public.pagamentos(escola_id,idempotency_key) WHERE idempotency_key IS NOT NULL;
CREATE INDEX idx_pagamentos_escola_status ON public.pagamentos(escola_id,status);
CREATE TABLE public.financeiro_estornos(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),escola_id uuid NOT NULL,mensalidade_id uuid NOT NULL,
  valor numeric(14,2) NOT NULL,motivo text,created_by uuid,created_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE public.documentos_emitidos(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),escola_id uuid NOT NULL,aluno_id uuid NOT NULL,
  mensalidade_id uuid,tipo text NOT NULL,dados_snapshot jsonb NOT NULL);
CREATE TABLE public.audit_logs(id bigint GENERATED ALWAYS AS IDENTITY,escola_id uuid,actor_id uuid,action text,entity text,entity_id text,
  portal text,details jsonb,before jsonb,after jsonb);
CREATE FUNCTION public.financeiro_validar_ordem_pagamento_mensalidade(uuid,uuid,uuid) RETURNS jsonb LANGUAGE sql AS $$ SELECT '{"ok":true}'::jsonb $$;
CREATE FUNCTION public.financeiro_aplicar_pagamento_existente(uuid,uuid) RETURNS void LANGUAGE sql AS $$
  UPDATE public.mensalidades m SET valor_pago_total=coalesce(m.valor_pago_total,0)+p.valor_pago,status='pago' FROM public.pagamentos p WHERE p.id=$1 AND m.id=p.mensalidade_id $$;
CREATE FUNCTION public.resolve_turma_janela_cobranca(uuid,uuid) RETURNS TABLE(data_inicio date,data_fim date,is_classe_exame bool)
  LANGUAGE sql AS $$ SELECT '2027-01-01'::date,'2027-12-31'::date,true $$;

\ir ../../migrations/20260319000000_create_fiscal_foundation.sql
\ir ../../migrations/20260326032000_fiscal_exemption_and_consumidor_final.sql
\ir ../../migrations/20270324113000_financeiro_fiscal_links_and_status.sql
\ir ../../migrations/20261007113531_serialize_secretaria_payments_per_student.sql
\ir ../../migrations/20261007193000_fix_batch_payment_academic_year_type.sql
\ir ../../migrations/20261207124700_payment_batch_scoped_sort_hotfix.sql
\ir ../../migrations/20270611120000_reverter_pagamento_realizado.sql
-- Extracted verbatim from its migration by the runner (the rest of that file is unrelated).
\ir :portal_auth_sql

\ir ../candidates/20280326000100_fiscal_provider_persistence_sandbox.sql
\ir ../candidates/20280326000200_fiscal_provider_worker_leases_sandbox.sql
\ir ../candidates/20280326000300_fiscal_provider_dead_resolution_sandbox.sql
\ir ../candidates/20280326000400_fiscal_provider_payment_outbox_sandbox.sql
\ir ../candidates/fiscal_acquirer_selection_sandbox.sql
\ir ../candidates/fiscal_acquirer_checkout_sandbox.sql
\ir ../candidates/fiscal_provider_admin_sandbox.sql
\ir ../candidates/fiscal_module_authority_sandbox.sql
\ir ../candidates/fiscal_module_lifecycle_sandbox.sql
