-- Extend the disposable existing queue contract fixture, not hosted data.
\set ON_ERROR_STOP on
CREATE SCHEMA extensions;
CREATE EXTENSION pgcrypto WITH SCHEMA extensions;
ALTER TABLE public.crm_leads ALTER COLUMN id SET DEFAULT gen_random_uuid(),
 ADD COLUMN afiliado_codigo text, ADD COLUMN nome_escola text, ADD COLUMN nome_contacto text,
 ADD COLUMN telefone text, ADD COLUMN email text, ADD COLUMN alunos_estimados integer,
 ADD COLUMN etapa text, ADD COLUMN proxima_acao text, ADD COLUMN segmento text,
 ADD COLUMN plano_estimado text, ADD COLUMN provincia text, ADD COLUMN contacto_cargo text,
 ADD COLUMN alunos_faixa text, ADD COLUMN origem_canal text, ADD COLUMN origem_campanha text;
CREATE TABLE public.afiliados(codigo text,ativo bool);
CREATE TABLE public.marketing_leads(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), submission_id uuid UNIQUE,
 nome text, escola text, whatsapp text, email text, score int, respostas_json jsonb,
 afiliado_codigo text, origem text, metadata_json jsonb, crm_lead_id uuid REFERENCES public.crm_leads(id),
 converted_at timestamptz
);
