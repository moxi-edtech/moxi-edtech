-- Minimal dependencies for the exact predecessor trigger bodies, not a replay.
CREATE SCHEMA internal;
ALTER TABLE public.turmas ADD COLUMN status_fecho text NOT NULL DEFAULT 'ABERTO';
ALTER TABLE public.matriculas ADD COLUMN id uuid PRIMARY KEY DEFAULT gen_random_uuid(),ADD COLUMN session_id uuid,ADD COLUMN turma_id uuid,ADD COLUMN status text DEFAULT 'ativo',ADD COLUMN status_fecho_origem text;
ALTER TABLE public.escola_users ADD COLUMN user_id uuid;
CREATE TABLE public.avaliacoes(id uuid PRIMARY KEY,escola_id uuid,turma_disciplina_id uuid,periodo_letivo_id uuid,ano_letivo int,trimestre int);
CREATE TABLE public.notas(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),escola_id uuid,avaliacao_id uuid,matricula_id uuid,valor numeric,metadata jsonb);
CREATE TABLE public.historico_anos(escola_id uuid,matricula_id uuid,resultado_final text);
CREATE TABLE public.pautas_oficiais(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),escola_id uuid,turma_id uuid,periodo_letivo_id uuid,status text,pdf_path text,generated_at timestamptz);
CREATE TABLE public.pauta_conclusoes(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),escola_id uuid,turma_disciplina_id uuid,periodo_letivo_id uuid);
ALTER TABLE public.turma_disciplinas ADD COLUMN id uuid PRIMARY KEY DEFAULT gen_random_uuid();
CREATE TABLE public.frequencia_status_periodo(escola_id uuid,turma_id uuid,periodo_letivo_id uuid,aluno_id uuid,matricula_id uuid,aulas_previstas int,presencas int,faltas int,atrasos int,percentual_presenca numeric,frequencia_min_percent numeric,abaixo_minimo bool,updated_at timestamptz,UNIQUE(escola_id,turma_id,periodo_letivo_id,aluno_id));
CREATE FUNCTION public.frequencia_resumo_periodo(uuid,uuid) RETURNS SETOF public.frequencia_status_periodo LANGUAGE sql AS $$ SELECT * FROM public.frequencia_status_periodo WHERE false $$;
CREATE FUNCTION public.can_bypass_pauta_lock(uuid,uuid,uuid,uuid) RETURNS bool LANGUAGE sql AS $$ SELECT coalesce(current_setting('fixture.reopen',true)='true',false) $$;
CREATE FUNCTION public.can_write_historical_grade(uuid,uuid,uuid) RETURNS bool LANGUAGE sql AS $$ SELECT false $$;
CREATE TRIGGER trg_block_notas_after_lock_date BEFORE INSERT OR UPDATE ON public.notas FOR EACH ROW EXECUTE FUNCTION public.block_notas_after_lock_date();
CREATE TRIGGER trg_guard_grade_period_source_and_window BEFORE INSERT OR UPDATE ON public.notas FOR EACH ROW EXECUTE FUNCTION public.guard_grade_period_source_and_window();
CREATE TRIGGER trg_guard_notas_turma_fecho BEFORE INSERT OR UPDATE ON public.notas FOR EACH ROW EXECUTE FUNCTION public.guard_notas_when_turma_fechada();
CREATE TRIGGER trg_guard_avaliacoes_turma_fecho BEFORE INSERT OR UPDATE ON public.avaliacoes FOR EACH ROW EXECUTE FUNCTION public.guard_avaliacoes_when_turma_fechada();

ALTER TABLE public.turmas ADD COLUMN ano_letivo_id uuid, ADD COLUMN diretor_turma_id uuid;
ALTER TABLE public.matriculas ADD COLUMN aluno_id uuid;
ALTER TABLE public.professores ADD COLUMN id uuid,ADD COLUMN profile_id uuid;
ALTER TABLE public.curso_matriz ADD COLUMN escola_id uuid,ADD COLUMN curso_curriculo_id uuid,ADD COLUMN curso_id uuid,ADD COLUMN classe_id uuid,ADD COLUMN ativo bool;
ALTER TABLE public.curso_curriculos ADD COLUMN id uuid;
ALTER TABLE public.turma_disciplinas ADD COLUMN professor_id uuid;
CREATE FUNCTION public.portal_user_can_access_aluno(uuid) RETURNS bool LANGUAGE sql STABLE AS $$ SELECT $1=auth.uid() $$;
ALTER TABLE public.school_offering_med_year_profiles ENABLE ROW LEVEL SECURITY;
GRANT USAGE ON SCHEMA auth TO authenticated;
GRANT SELECT ON public.school_offering_med_year_profiles,public.school_education_offerings,public.turmas,public.matriculas,public.anos_letivos,public.professores,public.turma_disciplinas,public.curso_matriz,public.curso_curriculos TO authenticated;
CREATE POLICY annual_med_school_reader ON public.school_offering_med_year_profiles FOR SELECT TO authenticated USING(public.user_has_role_in_school(escola_id,ARRAY['admin','admin_escola','staff_admin','diretor','admin_secretaria','secretaria']));

ALTER TABLE public.matriculas ADD COLUMN motivo_fecho text,ADD COLUMN data_fecho timestamptz,ADD COLUMN updated_at timestamptz;
ALTER TABLE public.historico_anos ADD COLUMN status_final text,ADD COLUMN snapshot_status text;
CREATE FUNCTION public.canonicalize_matricula_status_text(text) RETURNS text LANGUAGE sql AS $$ SELECT $1 $$;
CREATE FUNCTION public.gradeengine_calcular_situacao(uuid) RETURNS jsonb LANGUAGE sql AS $$ SELECT '{"situacao_final":"incompleto","motivos":[]}'::jsonb $$;
CREATE FUNCTION public.gerar_historico_anual(uuid) RETURNS void LANGUAGE sql AS $$ SELECT $$;

ALTER TABLE public.turmas ADD COLUMN nome text, ADD COLUMN status_validacao text DEFAULT 'ativo';
ALTER TABLE public.curso_matriz ADD COLUMN disciplina_id uuid;
CREATE TABLE public.turma_disciplinas_professores(escola_id uuid,turma_id uuid,disciplina_id uuid,professor_id uuid);

ALTER TABLE public.turmas ADD COLUMN turno text DEFAULT 'M';
ALTER TABLE public.horario_slots ADD COLUMN turno_id text,ADD COLUMN dia_semana integer,ADD COLUMN inicio time,ADD COLUMN fim time,ADD COLUMN is_intervalo boolean;
ALTER TABLE public.quadro_horarios ADD COLUMN turma_id uuid;
