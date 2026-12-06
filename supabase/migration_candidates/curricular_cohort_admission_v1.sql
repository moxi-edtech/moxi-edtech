-- Candidate only; install after both curricular_cohort candidates.
-- Patch the existing admission writer, not an overload or second writer.
-- Match the installed anchor verified against live PostgreSQL 2026-12-06.
-- Preserve every other line (including the finance/idempotency contract).
BEGIN;
DO $patch$
DECLARE
  v_sig regprocedure := 'public.admissao_finalizar_matricula(uuid,uuid,uuid,jsonb,text,text,boolean,text)'::regprocedure;
  v_def text := pg_get_functiondef(v_sig);
  v_anchor text := $anchor$  IF v_turma.curso_id IS NULL OR v_turma.ano_letivo IS NULL THEN$anchor$;
  v_injection text := $insert$  -- The existing turma FOR UPDATE is held. Compare the operator's explicit
  -- choice to the current turma, then use the established curriculum resolver.
  -- Ungrouped legacy callers may omit this transport metadata.
  IF EXISTS(SELECT 1 FROM public.turmas t WHERE t.id=p_turma_id AND t.escola_id=p_escola_id
      AND t.opcoes_curriculares_turma<>'{}'::jsonb)
     OR v_payment ? 'opcoes_curriculares_turma'
     OR EXISTS(SELECT 1 FROM public.turmas t
       JOIN public.curso_matriz cm ON cm.escola_id=t.escola_id AND cm.curso_id=t.curso_id
         AND cm.classe_id=t.classe_id AND cm.ativo AND cm.grupo_opcao_turma IS NOT NULL
       JOIN public.curso_curriculos cc ON cc.id=cm.curso_curriculo_id AND cc.escola_id=t.escola_id
         AND cc.curso_id=t.curso_id AND cc.ano_letivo_id=t.ano_letivo_id AND cc.status='published'
         AND (cc.classe_id IS NULL OR cc.classe_id=t.classe_id)
       WHERE t.id=p_turma_id AND t.escola_id=p_escola_id) THEN
    PERFORM internal.curricular_cohort_matrix_ids_v1(p_escola_id,p_turma_id,NULL);
    IF NOT EXISTS(SELECT 1 FROM public.turmas t WHERE t.id=p_turma_id AND t.escola_id=p_escola_id
      AND t.opcoes_curriculares_turma=coalesce(v_payment->'opcoes_curriculares_turma','{}'::jsonb)) THEN
      RAISE EXCEPTION 'CURRICULAR_COHORT_CHOICE_MISMATCH' USING ERRCODE='23514';
    END IF;
    -- Do not persist academic selection as payment metadata.
    v_payment:=v_payment-'opcoes_curriculares_turma';
  END IF;

$insert$;
BEGIN
  IF v_def IS NULL OR strpos(v_def,'CURRICULAR_COHORT_CHOICE_MISMATCH')>0
    OR array_length(string_to_array(v_def,v_anchor),1)<>2
    OR strpos(v_def,'INTO v_turma')=0
    OR strpos(v_def,'v_payment jsonb := coalesce(p_pagamento')=0
    OR strpos(substring(v_def from strpos(v_def,'INTO v_turma') for 350),'FOR UPDATE;')=0
  THEN RAISE EXCEPTION 'CURRICULAR_COHORT_ADMISSION_BASELINE_CHANGED'; END IF;
  EXECUTE replace(v_def,v_anchor,v_injection||v_anchor);
END $patch$;
COMMIT;
