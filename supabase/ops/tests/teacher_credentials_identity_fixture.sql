-- Only for disposable HTTP tests; model the existing production columns.
ALTER TABLE public.profiles ADD COLUMN bi_numero text;
ALTER TABLE public.professores ADD COLUMN escola_id uuid;
ALTER TABLE public.alunos ADD COLUMN encarregado_email text, ADD COLUMN encarregado_telefone text;
CREATE TABLE public.escola_usuarios(user_id uuid,escola_id uuid,papel text);
CREATE TABLE public.encarregados(email text,telefone text,bi_numero text);
CREATE TABLE IF NOT EXISTS klasse_presence_private.school_staff_suspensions(user_id uuid);
GRANT SELECT ON public.professores,public.alunos,public.escola_usuarios,public.encarregados,public.escola_user_polos,public.fiscal_empresa_users TO service_role;
