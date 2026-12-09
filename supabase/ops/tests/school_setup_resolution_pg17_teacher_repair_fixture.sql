CREATE TABLE public.teachers(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),escola_id uuid,profile_id uuid,nome_completo text,carga_horaria_maxima int,carga_lectiva_limite_minutos int);
ALTER TABLE public.professores ALTER COLUMN id SET DEFAULT gen_random_uuid();

CREATE TABLE public.disciplinas_catalogo(id uuid PRIMARY KEY,escola_id uuid,nome text);
CREATE TABLE public.teacher_skills(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),escola_id uuid,teacher_id uuid,disciplina_id uuid,UNIQUE(teacher_id,disciplina_id));
ALTER TABLE public.turma_disciplinas_professores ADD COLUMN id uuid DEFAULT gen_random_uuid(),ADD COLUMN horarios jsonb,ADD COLUMN planejamento jsonb,ADD COLUMN syllabus_id uuid,ADD COLUMN updated_at timestamptz;
ALTER TABLE public.turma_disciplinas_professores ADD CONSTRAINT uq_tdp_unique_escola UNIQUE(escola_id,turma_id,disciplina_id);
ALTER TABLE public.turmas ADD COLUMN regime_docencia text DEFAULT 'pluridocencia',ADD COLUMN professor_titular_id uuid;


ALTER TABLE public.teachers ADD COLUMN turnos_disponiveis text[] DEFAULT ARRAY[]::text[];
CREATE TABLE public.professor_disponibilidade(escola_id uuid,professor_id uuid,dia_semana int,periodo_inicio time,periodo_fim time,tipo text);
ALTER TABLE public.turmas ADD COLUMN tempo_lectivo_minutos int;

ALTER TABLE public.horario_slots ADD COLUMN id uuid DEFAULT gen_random_uuid(),ADD COLUMN ordem int;
CREATE TABLE public.salas(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),escola_id uuid,nome text);
