-- Run only on a newly created disposable PostgreSQL database.
\set ON_ERROR_STOP on
CREATE ROLE authenticated;
CREATE ROLE anon;
CREATE ROLE service_role;
CREATE SCHEMA auth;
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS
$$ SELECT nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
CREATE TABLE public.profiles(user_id uuid PRIMARY KEY, role text, deleted_at timestamptz);
CREATE TABLE public.escolas(id uuid PRIMARY KEY,nome text);
CREATE TABLE public.assinaturas(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),escola_id uuid,valor_kz numeric,ciclo text,status text,data_inicio timestamptz DEFAULT now(),data_renovacao timestamptz DEFAULT now()+interval '1 month');
CREATE TABLE public.pagamentos_saas(valor_kz numeric,status text,confirmado_em timestamptz,assinatura_id uuid,escola_id uuid);
CREATE TABLE public.audit_logs(action text,actor_id uuid,escola_id uuid,portal text,entity text,created_at timestamptz DEFAULT now());
CREATE TABLE public.servico_pedidos(escola_id uuid,servico_codigo text,status text,reason_code text,created_at timestamptz DEFAULT now());
CREATE TABLE public.atendimentos_balcao(status text,iniciado_em timestamptz DEFAULT now());
GRANT INSERT ON public.audit_logs TO authenticated,service_role;
