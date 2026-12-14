-- CANDIDATE ONLY: after period components and period summary. No historical replay.
-- Fresh statement-consistent read of exact marked offerings. Not a privileged
-- writer, no materialized-view staleness and no bypass of existing table RLS.
BEGIN;
CREATE FUNCTION internal.raa_general_exam_final_from_percurso_v1(
 p_class integer,p_percurso numeric,p_target text,p_exam numeric,p_expected integer,p_recorded integer
) RETURNS numeric LANGUAGE plpgsql IMMUTABLE SET search_path='' AS $$
DECLARE v_max numeric; v_min numeric; v_weight numeric;
BEGIN
 IF p_class IS NULL OR p_class NOT IN (6,9,12) THEN RAISE EXCEPTION 'RAA_FINAL_REGIME_INVALID' USING ERRCODE='23514'; END IF;
 v_max:=CASE WHEN p_class=6 THEN 10 ELSE 20 END;
 v_min:=CASE WHEN p_class=6 THEN 1 ELSE 0 END;
 IF EXISTS(SELECT 1 FROM unnest(ARRAY[p_percurso,p_exam]) x(v)
   WHERE x.v IS NOT NULL AND (x.v::text IN ('NaN','Infinity','-Infinity') OR x.v<v_min OR x.v>v_max))
 THEN RAISE EXCEPTION 'RAA_FINAL_SCORE_INVALID' USING ERRCODE='23514'; END IF;
 IF p_percurso IS NULL THEN RETURN NULL; END IF;
 IF p_target='not_required' THEN RETURN round(p_percurso,0); END IF;
 IF p_target IS DISTINCT FROM 'required' OR p_expected IS NULL OR p_expected<=0 OR
   p_recorded IS DISTINCT FROM p_expected OR p_exam IS NULL THEN RETURN NULL; END IF;
 v_weight:=CASE WHEN p_class=12 THEN 0.5 ELSE 0.6 END;
 RETURN round(round(p_percurso,0)*v_weight+p_exam*(1-v_weight),0);
END $$;
REVOKE ALL ON FUNCTION internal.raa_general_exam_final_from_percurso_v1(integer,numeric,text,numeric,integer,integer) FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION internal.raa_general_final_score_v1(
 p_profile text,p_class integer,p_mt1 numeric,p_mt2 numeric,p_term3_raw numeric,
 p_exam_target text,p_exam_note numeric,p_expected integer,p_recorded integer
) RETURNS jsonb LANGUAGE plpgsql IMMUTABLE SET search_path='' AS $$
DECLARE v_mt3 numeric; v_final numeric; v_max numeric; v_min numeric; v_weight numeric;
BEGIN
 IF p_profile IS NULL OR p_class IS NULL
 OR NOT ((p_profile='transition' AND p_class IN (5,7,8,10,11))
 OR (p_profile='exam_class' AND p_class IN (6,9,12))) THEN
  RAISE EXCEPTION 'RAA_FINAL_REGIME_INVALID' USING ERRCODE='23514';
 END IF;
 v_max:=CASE WHEN p_class IN (5,6) THEN 10 ELSE 20 END;
 v_min:=CASE WHEN p_class IN (5,6) THEN 1 ELSE 0 END;
 IF EXISTS(SELECT 1 FROM unnest(ARRAY[p_mt1,p_mt2,p_term3_raw,p_exam_note]) x(v)
   WHERE x.v IS NOT NULL AND (x.v::text IN ('NaN','Infinity','-Infinity') OR x.v<v_min OR x.v>v_max))
 THEN RAISE EXCEPTION 'RAA_FINAL_SCORE_INVALID' USING ERRCODE='23514'; END IF;
 IF p_mt1 IS NULL OR p_mt2 IS NULL OR p_term3_raw IS NULL THEN
  RETURN jsonb_build_object('status','pending_percurso','mt3',NULL,'final',NULL);
 END IF;
 IF p_profile='transition' THEN
  IF p_exam_target IS DISTINCT FROM 'not_required' THEN RAISE EXCEPTION 'RAA_FINAL_TARGET_INVALID' USING ERRCODE='23514'; END IF;
  v_mt3:=round(p_term3_raw,0);
  v_final:=round((round(p_mt1,0)+round(p_mt2,0)+v_mt3)/3,0);
 ELSE
  v_mt3:=round((round(p_mt1,0)+round(p_mt2,0)+p_term3_raw)/3,0);
  -- Absence of an exam result is never evidence of a non-exam discipline.
  IF p_exam_target IS DISTINCT FROM 'required' AND p_exam_target IS DISTINCT FROM 'not_required' THEN
   RETURN jsonb_build_object('status','pending_target','mt3',v_mt3,'final',NULL);
  END IF;
  IF p_exam_target='not_required' THEN v_final:=v_mt3;
  ELSE
   IF p_expected IS NULL OR p_expected<=0 OR p_recorded IS DISTINCT FROM p_expected OR p_exam_note IS NULL THEN
    RETURN jsonb_build_object('status','pending_exam','mt3',v_mt3,'final',NULL);
   END IF;
   v_final:=internal.raa_general_exam_final_from_percurso_v1(p_class,v_mt3,p_exam_target,p_exam_note,p_expected,p_recorded);
  END IF;
 END IF;
 RETURN jsonb_build_object('status','complete','mt3',v_mt3,'final',v_final);
END $$;
REVOKE ALL ON FUNCTION internal.raa_general_final_score_v1(text,integer,numeric,numeric,numeric,text,numeric,integer,integer) FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION public.raa_document_period_rows_v1(
 p_escola_id uuid,p_turma_id uuid,p_offerings uuid[],p_matriculas uuid[]
) RETURNS TABLE(matricula_id uuid,turma_disciplina_id uuid,trimestre integer,mac numeric,npt numeric,mt numeric,mfd_percurso numeric)
 LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path='' AS $$
BEGIN
 IF NOT coalesce(internal.klasse_grade_staff(p_escola_id),false) THEN
  RAISE EXCEPTION 'RAA_DOCUMENT_FORBIDDEN' USING ERRCODE='42501';
 END IF;
 IF p_escola_id IS NULL OR p_turma_id IS NULL OR coalesce(cardinality(p_offerings),0)=0
 OR coalesce(cardinality(p_matriculas),0)=0 OR cardinality(p_offerings)::bigint*cardinality(p_matriculas)>250
 OR array_position(p_offerings,NULL) IS NOT NULL OR array_position(p_matriculas,NULL) IS NOT NULL
 THEN RAISE EXCEPTION 'RAA_DOCUMENT_SCOPE_INVALID' USING ERRCODE='23514'; END IF;
 -- Require exact visible tenant/year/cohort membership. Never silently omit
 -- an inaccessible offering, enrolment, or an unmarked legacy model.
 IF (SELECT count(*) FROM public.turma_disciplinas td JOIN public.turmas t
  ON t.id=td.turma_id AND t.escola_id=td.escola_id
  WHERE t.id=p_turma_id AND t.escola_id=p_escola_id AND td.id=ANY(p_offerings)
  AND td.avaliacao_modelo_snapshot->'formula' ? 'raa_106_26_periods')<>cardinality(p_offerings)
 OR (SELECT count(*) FROM public.matriculas m JOIN public.turmas t ON t.id=m.turma_id AND t.escola_id=m.escola_id
  WHERE t.id=p_turma_id AND t.escola_id=p_escola_id AND m.id=ANY(p_matriculas)
  AND m.session_id=t.ano_letivo_id AND m.ano_letivo=t.ano_letivo)<>cardinality(p_matriculas)
 THEN RAISE EXCEPTION 'RAA_DOCUMENT_SCOPE_MISMATCH' USING ERRCODE='42501'; END IF;
 RETURN QUERY
 WITH pairs AS MATERIALIZED (
  SELECT m.id enrollment,td.id offering,t.ano_letivo,t.ano_letivo_id,
   td.avaliacao_modelo_snapshot->'formula'||jsonb_build_object('raa_profile',td.avaliacao_modelo_snapshot->'regras'->>'raa_profile') formula,
   td.avaliacao_modelo_snapshot->'regras'->>'raa_profile' profile
  FROM public.turmas t JOIN public.turma_disciplinas td ON td.turma_id=t.id AND td.escola_id=t.escola_id
  JOIN public.matriculas m ON m.turma_id=t.id AND m.escola_id=t.escola_id AND m.session_id=t.ano_letivo_id
  WHERE t.id=p_turma_id AND t.escola_id=p_escola_id AND td.id=ANY(p_offerings) AND m.id=ANY(p_matriculas)
 ), raw AS (
  SELECT x.enrollment,x.offering,x.formula,x.profile,g.term,
   coalesce(jsonb_object_agg(a.tipo,n.valor) FILTER (WHERE a.tipo IS NOT NULL),'{}'::jsonb) notes,
   coalesce(bool_or(n.is_isento),false) exempt
  FROM pairs x CROSS JOIN generate_series(1,3) g(term)
  LEFT JOIN public.avaliacoes a ON a.escola_id=p_escola_id AND a.turma_disciplina_id=x.offering
   AND a.ano_letivo=x.ano_letivo AND a.trimestre=g.term
   AND EXISTS(SELECT 1 FROM public.periodos_letivos p WHERE p.id=a.periodo_letivo_id
     AND p.escola_id=p_escola_id AND p.ano_letivo_id=x.ano_letivo_id AND p.tipo='TRIMESTRE' AND p.numero=g.term)
  LEFT JOIN public.notas n ON n.avaliacao_id=a.id AND n.escola_id=p_escola_id AND n.matricula_id=x.enrollment
  GROUP BY x.enrollment,x.offering,x.formula,x.profile,g.term
 ), scored AS (
  SELECT r.*,internal.raa_general_period_summary_v1(r.formula,r.term,r.notes) AS s FROM raw r
 ), projected AS (
  SELECT s.*, count(*) FILTER (WHERE NOT exempt AND s.s->>'score' IS NOT NULL) OVER w complete_terms,
    avg((s.s->>'score')::numeric) OVER w year_score
  FROM scored s WINDOW w AS(PARTITION BY enrollment,offering)
 )
 SELECT q.enrollment,q.offering,q.term,
   CASE WHEN NOT q.exempt THEN (q.s->'notes'->>'MAC')::numeric END,
   CASE WHEN NOT q.exempt THEN (q.s->'notes'->>'NPT')::numeric END,
   CASE WHEN q.exempt THEN NULL
    WHEN q.term=3 AND q.profile='exam_class' THEN CASE WHEN q.complete_terms=3 THEN round(q.year_score,0) END
    ELSE (q.s->>'score')::numeric END,
   CASE WHEN q.profile='transition' AND q.complete_terms=3 THEN round(q.year_score,0) END
 FROM projected q ORDER BY q.enrollment,q.offering,q.term;
END $$;
-- Pure helpers contain no data access. Grant only execution needed for this
-- invoker query; do not expand any table privilege or existing RLS policy.
GRANT EXECUTE ON FUNCTION internal.raa_general_period_components_v1(jsonb,integer) TO authenticated;
GRANT EXECUTE ON FUNCTION internal.raa_general_period_summary_v1(jsonb,integer,jsonb) TO authenticated;
REVOKE ALL ON FUNCTION public.raa_document_period_rows_v1(uuid,uuid,uuid[],uuid[]) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.raa_document_period_rows_v1(uuid,uuid,uuid[],uuid[]) TO authenticated;
COMMIT;
