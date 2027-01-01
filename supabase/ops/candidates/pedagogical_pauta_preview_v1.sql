-- Incremental candidate only: scoped read-only projections for academic PDF
-- previews/models. Reuses the installed pedagogical document class fence;
-- never grants raw access to matriculas/alunos, nor issues official artifacts.
CREATE OR REPLACE FUNCTION public.klasse_pedagogical_pauta_preview_v1(
  p_school uuid,p_year uuid,p_turma uuid,p_mode text,p_term integer DEFAULT NULL,p_offering uuid DEFAULT NULL
) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO '' AS $$
DECLARE y public.anos_letivos%ROWTYPE; actor jsonb; ids uuid[]; offers uuid[]; marked uuid[];
  roster jsonb:='[]'; notes jsonb:='[]'; terms jsonb:='[]'; boletim jsonb:='[]';
  pair_rows jsonb; i int; j int; term_count int; n int;
BEGIN
 IF p_mode NOT IN ('scope','trimestral','anual','mini') OR p_mode IS NULL
   OR (p_term IS NOT NULL AND p_term NOT BETWEEN 1 AND 3)
   OR (p_mode='trimestral' AND p_term IS NULL)
   OR (p_mode='mini' AND p_offering IS NULL)
   OR (p_mode<>'mini' AND p_offering IS NOT NULL)
 THEN RAISE EXCEPTION 'DOCUMENT_PREVIEW_INVALID' USING ERRCODE='22023'; END IF;
 IF NOT coalesce(klasse_private.pedagogical_document_turma_scope(
  p_school,p_year,p_turma,'documents.academic.read',p_mode<>'scope'),false)
 THEN RAISE EXCEPTION 'DOCUMENT_SCOPE_FORBIDDEN' USING ERRCODE='42501'; END IF;
 SELECT * INTO y FROM public.anos_letivos WHERE id=p_year AND escola_id=p_school;
 IF p_mode='scope' THEN
  RETURN jsonb_build_object('school_id',p_school,'year_id',p_year,'turma_id',p_turma,'mode',p_mode);
 END IF;
 actor:=public.klasse_institutional_membership_authority(p_school);
 IF NOT coalesce(actor->'capabilities' ? 'grades.read',false)
 THEN RAISE EXCEPTION 'DOCUMENT_SCOPE_FORBIDDEN' USING ERRCODE='42501'; END IF;
 IF p_term IS NOT NULL THEN
  SELECT count(*) INTO term_count FROM public.periodos_letivos p WHERE p.escola_id=p_school
   AND p.ano_letivo_id=p_year AND p.tipo='TRIMESTRE' AND p.numero=p_term AND p.offering_id IS NULL;
  IF term_count<>1 THEN RAISE EXCEPTION 'DOCUMENT_PERIOD_INVALID' USING ERRCODE='23514'; END IF;
 END IF;
 SELECT coalesce(array_agg(td.id ORDER BY td.id),ARRAY[]::uuid[]),
   coalesce(array_agg(td.id ORDER BY td.id) FILTER(WHERE td.avaliacao_modelo_snapshot->'formula' ? 'raa_106_26_periods'),ARRAY[]::uuid[])
 INTO offers,marked
 FROM public.turma_disciplinas td WHERE td.escola_id=p_school AND td.turma_id=p_turma
   AND (p_offering IS NULL OR td.id=p_offering);
 IF cardinality(offers)=0 OR cardinality(offers)>80
 THEN RAISE EXCEPTION 'DOCUMENT_OFFERING_INVALID' USING ERRCODE='23514'; END IF;
 SELECT coalesce(array_agg(m.id ORDER BY m.numero_chamada NULLS LAST,m.id),ARRAY[]::uuid[]) INTO ids
 FROM public.matriculas m WHERE m.escola_id=p_school AND m.turma_id=p_turma AND m.session_id=p_year
   AND m.ano_letivo=y.ano AND m.ativo IS TRUE AND lower(btrim(coalesce(m.status,''))) IN ('ativo','ativa','active');
 IF cardinality(ids)=0 THEN RAISE EXCEPTION 'DOCUMENT_NO_ACTIVE_ENROLLMENTS' USING ERRCODE='23514'; END IF;
 IF cardinality(ids)>500 THEN RAISE EXCEPTION 'DOCUMENT_PREVIEW_TOO_LARGE' USING ERRCODE='23514'; END IF;
 SELECT coalesce(jsonb_agg(jsonb_build_object('id',m.id,'numero_chamada',m.numero_chamada,
  'alunos',jsonb_build_object('id',a.id,'nome',a.nome,'idade',
      CASE WHEN a.data_nascimento IS NOT NULL AND a.data_nascimento<=current_date THEN extract(year from age(current_date,a.data_nascimento))::int END,
      'sexo',a.sexo),
  'eligible_subjects',(SELECT coalesce(jsonb_agg(DISTINCT cm.disciplina_id),'[]') FROM public.turma_disciplinas td
   JOIN public.curso_matriz cm ON cm.id=td.curso_matriz_id AND cm.escola_id=td.escola_id
   WHERE td.escola_id=p_school AND td.turma_id=p_turma AND td.id=ANY(offers)
    AND internal.matricula_curricular_eligible_v1(p_school,m.id,td.id)))
  ORDER BY m.numero_chamada NULLS LAST,m.id),'[]') INTO roster
 FROM public.matriculas m JOIN public.alunos a ON a.id=m.aluno_id AND a.escola_id=m.escola_id
 WHERE m.escola_id=p_school AND m.turma_id=p_turma AND m.session_id=p_year AND m.id=ANY(ids);
 IF jsonb_array_length(roster)<>cardinality(ids) OR EXISTS(
    SELECT 1 FROM jsonb_array_elements(roster) item WHERE jsonb_array_length(item->'eligible_subjects')=0 AND p_mode<>'mini')
 THEN RAISE EXCEPTION 'DOCUMENT_ROSTER_INCOMPLETE' USING ERRCODE='23514'; END IF;
 IF p_mode='anual' THEN
  -- Preserve the existing annual freshness and marked-model barriers.
  IF cardinality(marked)>0 THEN RAISE EXCEPTION 'RAA_DOCUMENT_CONTRACT_PENDING' USING ERRCODE='23514'; END IF;
  IF internal.matricula_curricular_enabled_v1()
    AND EXISTS(SELECT 1 FROM internal.matricula_curricular_opcoes o WHERE o.matricula_id=ANY(ids))
    AND NOT coalesce((SELECT refreshed_version=dirty_version FROM internal.boletim_refresh_state WHERE singleton),false)
  THEN RAISE EXCEPTION 'DOCUMENT_BOLETIM_REFRESH_PENDING' USING ERRCODE='23514'; END IF;
  SELECT coalesce(jsonb_agg(jsonb_build_object('matricula_id',b.matricula_id,'disciplina_id',b.disciplina_id,
    'trimestre',b.trimestre,'nota_final',b.nota_final) ORDER BY b.matricula_id,b.disciplina_id,b.trimestre),'[]') INTO boletim
  FROM public.vw_boletim_por_matricula b WHERE b.escola_id=p_school AND b.turma_id=p_turma AND b.ano_letivo=y.ano
   AND b.matricula_id=ANY(ids) AND b.trimestre BETWEEN 1 AND 3 AND b.disciplina_id IN
    (SELECT cm.disciplina_id FROM public.turma_disciplinas td JOIN public.curso_matriz cm
      ON cm.id=td.curso_matriz_id AND cm.escola_id=td.escola_id WHERE td.id=ANY(offers) AND td.escola_id=p_school);
  IF jsonb_array_length(boletim)>30000 THEN RAISE EXCEPTION 'DOCUMENT_PREVIEW_TOO_LARGE' USING ERRCODE='23514'; END IF;
 ELSE
  SELECT count(*) INTO n FROM public.notas n JOIN public.avaliacoes a
   ON a.id=n.avaliacao_id AND a.escola_id=n.escola_id
   WHERE n.escola_id=p_school AND n.matricula_id=ANY(ids) AND a.turma_disciplina_id=ANY(offers)
    AND NOT a.turma_disciplina_id=ANY(marked) AND a.ano_letivo=y.ano
    AND (p_mode='mini' OR a.trimestre=p_term);
  IF n>30000 THEN RAISE EXCEPTION 'DOCUMENT_PREVIEW_TOO_LARGE' USING ERRCODE='23514'; END IF;
  SELECT coalesce(jsonb_agg(jsonb_build_object('id',n.id,'matricula_id',n.matricula_id,'valor',n.valor,'is_isento',n.is_isento,
     'avaliacoes',jsonb_build_object('trimestre',a.trimestre,'tipo',a.tipo,'nome',a.nome,'peso',a.peso,
       'turma_disciplina_id',a.turma_disciplina_id,'ano_letivo',a.ano_letivo)) ORDER BY n.id),'[]') INTO notes
  FROM public.notas n JOIN public.avaliacoes a ON a.id=n.avaliacao_id AND a.escola_id=n.escola_id
  WHERE n.escola_id=p_school AND n.matricula_id=ANY(ids) AND a.turma_disciplina_id=ANY(offers)
   AND NOT a.turma_disciplina_id=ANY(marked) AND a.ano_letivo=y.ano
   AND (p_mode='mini' OR a.trimestre=p_term)
   AND ((p_mode='mini' AND (a.trimestre IS NULL OR a.trimestre=0)) OR EXISTS(SELECT 1 FROM public.periodos_letivos p WHERE p.id=a.periodo_letivo_id
      AND p.escola_id=p_school AND p.ano_letivo_id=p_year AND p.numero=a.trimestre AND p.tipo='TRIMESTRE'));
  IF n<>jsonb_array_length(notes) THEN RAISE EXCEPTION 'DOCUMENT_GRADE_PERIOD_MISMATCH' USING ERRCODE='23514'; END IF;
  -- Call the existing exact RAA reader in bounded pairs; the authorized
  -- definer avoids the DP raw-matricula RLS fence without exposing raw tables.
  IF cardinality(marked)>0 THEN
    IF cardinality(ids)*cardinality(marked)*3>30000 THEN RAISE EXCEPTION 'DOCUMENT_PREVIEW_TOO_LARGE' USING ERRCODE='23514'; END IF;
    FOR i IN 1..cardinality(marked) BY 8 LOOP
      FOR j IN 1..cardinality(ids) BY 25 LOOP
        SELECT coalesce(jsonb_agg(to_jsonb(r)),'[]') INTO pair_rows
        FROM public.raa_document_period_rows_v1(p_school,p_turma,marked[i:i+7],ids[j:j+24]) r;
        IF jsonb_array_length(pair_rows)<>cardinality(marked[i:i+7])*cardinality(ids[j:j+24])*3
        THEN RAISE EXCEPTION 'RAA_DOCUMENT_SCOPE_INCOMPLETE' USING ERRCODE='23514'; END IF;
        terms:=terms||pair_rows;
      END LOOP;
    END LOOP;
  END IF;
 END IF;
 RETURN jsonb_build_object('school_id',p_school,'year_id',p_year,'turma_id',p_turma,'mode',p_mode,
   'roster',roster,'notes',notes,'terms',terms,'boletim',boletim,'has_curricular_choices',EXISTS(SELECT 1 FROM internal.matricula_curricular_opcoes o WHERE o.matricula_id=ANY(ids)),'offering_ids',to_jsonb(offers),'marked_ids',to_jsonb(marked));
END $$;
REVOKE ALL ON FUNCTION public.klasse_pedagogical_pauta_preview_v1(uuid,uuid,uuid,text,integer,uuid) FROM PUBLIC,anon,service_role;
GRANT EXECUTE ON FUNCTION public.klasse_pedagogical_pauta_preview_v1(uuid,uuid,uuid,text,integer,uuid) TO authenticated;
