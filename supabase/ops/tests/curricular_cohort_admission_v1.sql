\set ON_ERROR_STOP on
\ir curricular_cohort_resolution_v1.sql
CREATE FUNCTION public.admissao_finalizar_matricula(
  p_escola_id uuid,p_candidatura_id uuid,p_turma_id uuid,p_pagamento jsonb DEFAULT '{}'::jsonb,
  p_idempotency_key text DEFAULT NULL,p_observacao text DEFAULT NULL,p_override_capacidade boolean DEFAULT false,p_override_motivo text DEFAULT NULL
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='public' AS $$
DECLARE
  v_turma record;
  v_payment jsonb := coalesce(p_pagamento, '{}'::jsonb);
BEGIN
  SELECT t.id,t.curso_id,t.ano_letivo
  INTO v_turma
  FROM public.turmas t
  WHERE t.id = p_turma_id
    AND t.escola_id = p_escola_id
  FOR UPDATE;

  IF v_turma.id IS NULL THEN
    RAISE EXCEPTION 'Turma não pertence à escola.';
  END IF;

  IF v_turma.curso_id IS NULL OR v_turma.ano_letivo IS NULL THEN
    RAISE EXCEPTION 'Turma incompleta.';
  END IF;

  RETURN v_payment;
END $$;
\ir ../../migration_candidates/curricular_cohort_admission_v1.sql
BEGIN;
SELECT set_config('app.school',aid(1)::text,true),set_config('app.uid',aid(1000)::text,true);
SET LOCAL ROLE authenticated;
INSERT INTO public.curso_curriculos(id,escola_id,curso_id,ano_letivo_id,classe_id,version,status)
VALUES(aid(700),aid(1),aid(701),aid(10),aid(702),1,'published');
INSERT INTO public.curso_matriz(id,escola_id,curso_id,classe_id,disciplina_id,curso_curriculo_id,grupo_opcao_turma)
VALUES(aid(720),aid(1),aid(701),aid(702),aid(710),aid(700),'lingua_estrangeira'),
(aid(721),aid(1),aid(701),aid(702),aid(711),aid(700),'lingua_estrangeira');
INSERT INTO public.turmas(id,escola_id,curso_id,classe_id,ano_letivo_id,session_id,ano_letivo,opcoes_curriculares_turma)
VALUES(aid(740),aid(1),aid(701),aid(702),aid(10),aid(10),2026,jsonb_build_object('lingua_estrangeira',aid(710)));
DO $$
DECLARE actual jsonb;
BEGIN
  BEGIN
    PERFORM public.admissao_finalizar_matricula(aid(1),aid(999),aid(740),'{"metodo_pagamento":"CASH"}');
    RAISE EXCEPTION 'OMITTED_CHOICE_ACCEPTED';
  EXCEPTION WHEN check_violation THEN
    IF SQLERRM<>'CURRICULAR_COHORT_CHOICE_MISMATCH' THEN RAISE; END IF;
  END;
  BEGIN
    PERFORM public.admissao_finalizar_matricula(aid(1),aid(999),aid(740),jsonb_build_object('opcoes_curriculares_turma',jsonb_build_object('lingua_estrangeira',aid(711))));
    RAISE EXCEPTION 'WRONG_CHOICE_ACCEPTED';
  EXCEPTION WHEN check_violation THEN
    IF SQLERRM<>'CURRICULAR_COHORT_CHOICE_MISMATCH' THEN RAISE; END IF;
  END;
  actual:=public.admissao_finalizar_matricula(aid(1),aid(999),aid(740),jsonb_build_object('metodo_pagamento','CASH','opcoes_curriculares_turma',jsonb_build_object('lingua_estrangeira',aid(710))));
  IF actual IS DISTINCT FROM '{"metodo_pagamento":"CASH"}'::jsonb THEN RAISE EXCEPTION 'PAYMENT_ENVELOPE_CHANGED %',actual; END IF;
  actual:=public.admissao_finalizar_matricula(aid(1),aid(999),aid(20),'{"metodo_pagamento":"CASH"}');
  IF actual IS DISTINCT FROM '{"metodo_pagamento":"CASH"}'::jsonb THEN RAISE EXCEPTION 'LEGACY_REGRESSION'; END IF;
END $$;
SET CONSTRAINTS ALL IMMEDIATE;
ROLLBACK;
SELECT 'CURRICULAR_COHORT_ADMISSION_PATCH_FIXTURE_PASSED' AS marker;
