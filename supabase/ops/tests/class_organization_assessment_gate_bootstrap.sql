\set ON_ERROR_STOP on
CREATE SCHEMA internal;
DO $$ BEGIN
 IF NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname='anon') THEN CREATE ROLE anon; END IF;
 IF NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname='authenticated') THEN CREATE ROLE authenticated; END IF;
 IF NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname='service_role') THEN CREATE ROLE service_role; END IF;
END $$;
CREATE TABLE public.turmas(id uuid PRIMARY KEY,escola_id uuid,session_id uuid,ano_letivo_id uuid,ano_letivo int,curso_id uuid,classe_id uuid,status_validacao text,status_fecho text);
CREATE TABLE public.classes(id uuid PRIMARY KEY,escola_id uuid,numero int);
CREATE TABLE public.matriculas(id uuid PRIMARY KEY,escola_id uuid,turma_id uuid,session_id uuid,ano_letivo int,ativo boolean,status text);
CREATE TABLE public.curso_curriculos(id uuid PRIMARY KEY,escola_id uuid,ano_letivo_id uuid,status text);
CREATE TABLE public.curso_matriz(id uuid PRIMARY KEY,escola_id uuid,curso_curriculo_id uuid,curso_id uuid,classe_id uuid,disciplina_id uuid,ativo boolean);
CREATE TABLE public.turma_disciplinas(id uuid PRIMARY KEY,escola_id uuid,turma_id uuid,curso_matriz_id uuid,avaliacao_modelo_snapshot jsonb,periodos_ativos int[]);
CREATE TABLE public.periodos_letivos(id uuid PRIMARY KEY,escola_id uuid,ano_letivo_id uuid,tipo text,numero smallint,offering_id uuid,data_inicio date,data_fim date,trava_notas_em timestamptz);
CREATE TABLE public.avaliacoes(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),escola_id uuid,turma_disciplina_id uuid,periodo_letivo_id uuid,ano_letivo int,trimestre smallint,tipo text,peso numeric,nota_max numeric,nome text);
CREATE TABLE public.notas(id uuid PRIMARY KEY,escola_id uuid,matricula_id uuid,avaliacao_id uuid,valor numeric);
-- Reduced fixture MED/profile and window doubles, not claims of real guard
-- execution. Actual hosted definitions are checked by candidate preflight.
CREATE TABLE internal.qa_med(turma uuid,periodo uuid,profile uuid);
CREATE FUNCTION internal.med_class_profile_id(uuid,uuid,uuid,uuid) RETURNS uuid LANGUAGE sql STABLE AS $$SELECT profile FROM internal.qa_med WHERE turma=$2 AND periodo=$4$$;
CREATE FUNCTION public.academic_grade_window_state(date,date,timestamptz,timestamptz) RETURNS text LANGUAGE sql STABLE AS $$SELECT CASE WHEN $3>$4 AND $1<=$4::date THEN 'current' ELSE 'closed' END$$;
-- Minimal plan fixture: the planner below is exact candidate SQL; unrelated
-- evidence and authority helpers are explicit doubles, not real RLS.
CREATE SCHEMA klasse_private;
ALTER TABLE public.turmas ADD COLUMN classe_num int DEFAULT 11, ADD COLUMN capacidade_maxima int DEFAULT 80, ADD COLUMN turno text DEFAULT 'manha';
ALTER TABLE public.matriculas ADD COLUMN aluno_id uuid DEFAULT gen_random_uuid();
CREATE TABLE public.anos_letivos(id uuid,escola_id uuid,ano int,ativo boolean,arquivado_em timestamptz);
CREATE TABLE public.disciplinas_catalogo(id uuid,escola_id uuid,nome text);
CREATE TABLE public.exame_resultados(escola_id uuid,matricula_id uuid);
CREATE TABLE public.frequencias(escola_id uuid,matricula_id uuid);
CREATE TABLE public.frequencia_status_periodo(escola_id uuid,matricula_id uuid);
CREATE TABLE public.presencas(escola_id uuid,aluno_id uuid,turma_id uuid);
CREATE TABLE internal.matricula_curricular_opcoes(escola_id uuid,matricula_id uuid);
CREATE TABLE public.pauta_conclusoes(id uuid,escola_id uuid,turma_disciplina_id uuid,periodo_letivo_id uuid);
CREATE TABLE internal.mensalidade_transfer_holds(escola_id uuid,matricula_id uuid);
CREATE TABLE public.mensalidades(id uuid,escola_id uuid,matricula_id uuid,status text,valor_pago_total numeric,fiscal_documento_id uuid,turma_id uuid);
CREATE FUNCTION klasse_private.class_organization_assert_scope(uuid,uuid,uuid,uuid,uuid) RETURNS void LANGUAGE sql STABLE AS $$ SELECT NULL::void $$;
CREATE FUNCTION internal.class_organization_non_document_evidence_v1(uuid,uuid,uuid,uuid,integer) RETURNS boolean LANGUAGE sql STABLE AS $$SELECT false$$;
CREATE FUNCTION internal.class_organization_document_blocked_v1(uuid,uuid[]) RETURNS boolean LANGUAGE sql STABLE AS $$SELECT false$$;
