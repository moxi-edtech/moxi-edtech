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

-- Existing audit contract, reduced fixture; no new production audit table.
CREATE TABLE IF NOT EXISTS public.audit_logs(entity text,entity_id text,portal text,action text,acao text,created_at timestamptz DEFAULT now(),before jsonb,after jsonb);

ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS email_real text;

ALTER TABLE public.audit_logs ADD COLUMN IF NOT EXISTS escola_id uuid, ADD COLUMN IF NOT EXISTS actor_id uuid, ADD COLUMN IF NOT EXISTS user_id uuid, ADD COLUMN IF NOT EXISTS actor_role text, ADD COLUMN IF NOT EXISTS tabela text, ADD COLUMN IF NOT EXISTS registro_id text, ADD COLUMN IF NOT EXISTS details jsonb, ADD COLUMN IF NOT EXISTS meta jsonb;
