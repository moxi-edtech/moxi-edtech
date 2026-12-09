-- Dependencies of the installed, fingerprinted generator; disposable only.
ALTER TABLE public.anos_letivos ADD COLUMN data_inicio date,ADD COLUMN data_fim date;
ALTER TABLE public.turmas ADD COLUMN status_fecho text DEFAULT 'ABERTO';
ALTER TABLE public.matriculas ADD COLUMN import_id uuid,ADD COLUMN bolsa_integral_inicio date,
 ADD COLUMN data_matricula date,ADD COLUMN created_at timestamptz DEFAULT now();
ALTER TABLE public.financeiro_tabelas ADD COLUMN dia_vencimento integer DEFAULT 10,ADD COLUMN propina_zero_confirmada boolean DEFAULT false;
ALTER TABLE public.mensalidades ADD UNIQUE(escola_id,matricula_id,ano_referencia,mes_referencia);
CREATE TABLE public.cursos(id uuid PRIMARY KEY,escola_id uuid);
CREATE TABLE public.turma_janelas_cobranca(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),escola_id uuid,turma_id uuid,ano_letivo_id uuid,data_fim date);
CREATE SCHEMA financeiro;
CREATE FUNCTION public.is_turma_classe_exame(uuid) RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT false $$;
CREATE FUNCTION public.klasse_auth_session_live() RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT coalesce(current_setting('klasse.fixture_live',true),'on')='on' $$;
INSERT INTO public.cursos VALUES('57400000-0000-4000-8000-000000000040','57400000-0000-4000-8000-000000000010');
UPDATE public.anos_letivos SET data_inicio=(date_trunc('month',now() AT TIME ZONE 'Africa/Luanda')-interval '2 months')::date,data_fim=(date_trunc('month',now() AT TIME ZONE 'Africa/Luanda')+interval '5 months')::date;
