-- The existing aggregate wrapper is represented by a fixed fixture table.
-- No raw enrolment counts or personal data are needed.
CREATE TABLE public.vw_ocupacao_turmas(id uuid,escola_id uuid,nome text,classe text,turno text,sala text,capacidade_maxima integer,total_matriculas_ativas bigint,ocupacao_percentual numeric,status_ocupacao text);
INSERT INTO public.vw_ocupacao_turmas SELECT id,escola_id,nome,'8ª',turno,sala,35,20,57.1,'ideal' FROM public.turmas;
