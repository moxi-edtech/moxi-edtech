-- Minimal dependencies for the exact predecessor trigger bodies, not a replay.
CREATE SCHEMA internal;
ALTER TABLE public.turmas ADD COLUMN status_fecho text NOT NULL DEFAULT 'ABERTO';
ALTER TABLE public.matriculas ADD COLUMN id uuid PRIMARY KEY DEFAULT gen_random_uuid(),ADD COLUMN session_id uuid,ADD COLUMN turma_id uuid,ADD COLUMN status text DEFAULT 'ativo',ADD COLUMN status_fecho_origem text;
ALTER TABLE public.escola_users ADD COLUMN user_id uuid;
CREATE TABLE public.avaliacoes(id uuid PRIMARY KEY,escola_id uuid,turma_disciplina_id uuid,periodo_letivo_id uuid,ano_letivo int,trimestre int);
CREATE TABLE public.notas(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),escola_id uuid,avaliacao_id uuid,matricula_id uuid,valor numeric,metadata jsonb);
CREATE TABLE public.historico_anos(escola_id uuid,matricula_id uuid,resultado_final text);
CREATE TABLE public.pautas_oficiais(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),escola_id uuid,turma_id uuid,periodo_letivo_id uuid,status text);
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
