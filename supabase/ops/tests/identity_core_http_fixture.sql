-- Academic relation shape only; Auth/session/rotation are real local
-- Supabase + the incremental school staff migrations, not mock helpers.
ALTER TABLE public.professores ADD COLUMN id uuid PRIMARY KEY DEFAULT gen_random_uuid(), ADD COLUMN escola_id uuid;
CREATE TABLE public.anos_letivos(id uuid PRIMARY KEY,escola_id uuid,ativo boolean,arquivado_em timestamptz);
CREATE TABLE public.turmas(id uuid PRIMARY KEY,escola_id uuid,diretor_turma_id uuid,ano_letivo_id uuid,curso_id uuid,classe_id uuid,session_id uuid,nome text DEFAULT '10.ª A');
CREATE TABLE public.curso_curriculos(id uuid PRIMARY KEY,escola_id uuid,status text,ano_letivo_id uuid);
CREATE TABLE public.curso_matriz(id uuid PRIMARY KEY,escola_id uuid,curso_curriculo_id uuid,ativo boolean,curso_id uuid,classe_id uuid,disciplina_id uuid);
CREATE TABLE public.turma_disciplinas(id uuid PRIMARY KEY,escola_id uuid,turma_id uuid,professor_id uuid,curso_matriz_id uuid);

-- Mirrors the school-access helper inspected on hosted Supabase; fixture only.
CREATE FUNCTION public.has_access_to_escola_fast(p_escola_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='public' AS $$
 SELECT EXISTS(SELECT 1 FROM public.escola_users eu WHERE eu.escola_id=p_escola_id AND eu.user_id=auth.uid() LIMIT 1)
 OR EXISTS(SELECT 1 FROM public.profiles p WHERE p.user_id=auth.uid() AND (p.current_escola_id=p_escola_id OR p.escola_id=p_escola_id) LIMIT 1);
$$;
CREATE TABLE public.identity_test_legacy_records(escola_id uuid PRIMARY KEY);
ALTER TABLE public.identity_test_legacy_records ENABLE ROW LEVEL SECURITY;
CREATE POLICY legacy_read ON public.identity_test_legacy_records FOR SELECT TO authenticated
 USING(public.user_has_role_in_school(escola_id,ARRAY['professor']));
GRANT SELECT ON public.identity_test_legacy_records TO authenticated;

-- Shared disposable audit fixture: column types, defaults and constraints
-- checked against public.audit_logs on 2026-12-14. Create once, before all
-- consumers; IF NOT EXISTS would silently accept an incomplete table.
CREATE TABLE public.audit_logs (
  id bigserial PRIMARY KEY,
  user_id uuid DEFAULT auth.uid() REFERENCES public.profiles(user_id),
  acao text,
  tabela text,
  registro_id text,
  meta jsonb,
  created_at timestamptz DEFAULT now(),
  escola_id uuid REFERENCES public.escolas(id) ON DELETE SET NULL,
  portal text,
  action text,
  entity text,
  entity_id text,
  details jsonb,
  actor_id uuid DEFAULT auth.uid(),
  before jsonb,
  after jsonb,
  ip text,
  user_agent text,
  actor_role text,
  command_center_source text CONSTRAINT audit_logs_command_center_source_check
    CHECK (command_center_source IN ('portal_report','server_operation'))
);
ALTER TABLE public.audit_logs ENABLE ROW LEVEL SECURITY;
-- No new client grants or synthetic permissive policies. This fixture
-- models the schema, not the full deployed audit authorization policies.

ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS email_real text;
