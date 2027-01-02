\set ON_ERROR_STOP on
-- Completa a base descartável do início das cobranças: a turma 2 é de exame e paga também Agosto.
DO $$ BEGIN IF current_database()<>'assist_domain_fixture' THEN RAISE EXCEPTION 'Só numa base descartável'; END IF; END $$;
CREATE FUNCTION public.is_turma_classe_exame(p_turma_id uuid) RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT p_turma_id='60000000-0000-4000-8000-000000000002' $$;
CREATE TABLE public.turma_janelas_cobranca(turma_id uuid,data_fim date);
GRANT ALL ON public.turma_janelas_cobranca TO authenticated;
UPDATE public.matriculas SET turma_id='60000000-0000-4000-8000-000000000002' WHERE right(id::text,1) IN ('1','2','3','4');
UPDATE public.mensalidades b SET turma_id=m.turma_id FROM public.matriculas m WHERE m.id=b.matricula_id;
SELECT public.gerar(id,'2027-08-01') FROM public.matriculas WHERE turma_id='60000000-0000-4000-8000-000000000002';
