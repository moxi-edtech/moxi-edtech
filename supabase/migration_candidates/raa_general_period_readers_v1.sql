-- CANDIDATE ONLY: coordinated RAA period readers, not a production migration.
-- Full Annex III, exam-target policy, document freshness and PG17/JWT gates remain.
-- Exact installed catalog digests as inspected 2026-12-14.
BEGIN;
SET LOCAL lock_timeout='2s';
-- Pure internal summary for the frozen period contract. No tenant data access.
-- Prerequisite: raa_general_period_contract_v1.sql.
CREATE FUNCTION internal.raa_general_period_summary_v1(p_formula jsonb,p_term integer,p_notes jsonb)
RETURNS jsonb LANGUAGE plpgsql IMMUTABLE SET search_path='' AS $$
DECLARE s jsonb; codes text[]; code text; item jsonb; v jsonb; legacy_pt jsonb;
  total integer:=0; recorded integer:=0; sum_grade numeric:=0; sum_weight numeric:=0;
  w numeric; note_value numeric; selected jsonb:='{}'::jsonb;
BEGIN
 IF NOT coalesce(p_formula ? 'raa_106_26_periods',false) THEN RETURN NULL; END IF;
 -- A LEFT JOIN placeholder for an offering without instruments is not a term.
 -- Keep the existing missing-grade row, never fail the global refresh.
 IF p_term IS NULL THEN RETURN NULL; END IF;
 s:=jsonb_build_object('tipo','trimestral','estado','resolvido',
   'regras',jsonb_build_object('raa_profile',p_formula->>'raa_profile'),'formula',p_formula);
 codes:=internal.raa_general_period_components_v1(s,p_term);
 IF codes IS NULL OR cardinality(codes)=0 THEN RAISE EXCEPTION 'RAA_PERIOD_CONTRACT_INVALID' USING ERRCODE='23514'; END IF;
 total:=cardinality(codes);
 FOREACH code IN ARRAY codes LOOP
   SELECT value INTO STRICT item FROM jsonb_array_elements(p_formula->'raa_106_26_periods'->p_term::text)
    WHERE value->>'code'=code;
   w:=(item->>'peso')::numeric;
   v:=p_notes->code;
   IF code='NPT' THEN
     legacy_pt:=p_notes->'PT';
     IF jsonb_typeof(v)='number' AND jsonb_typeof(legacy_pt)='number' AND v IS DISTINCT FROM legacy_pt
       THEN RAISE EXCEPTION 'RAA_PERIOD_ALIAS_CONFLICT' USING ERRCODE='23514'; END IF;
     IF v IS NULL OR v='null'::jsonb THEN v:=legacy_pt; END IF;
   END IF;
   selected:=selected||jsonb_build_object(code,v);
   IF v IS NULL OR v='null'::jsonb THEN CONTINUE; END IF;
   IF jsonb_typeof(v) IS DISTINCT FROM 'number' THEN RAISE EXCEPTION 'RAA_PERIOD_NOTE_INVALID' USING ERRCODE='23514'; END IF;
   note_value:=(v#>>'{}')::numeric;
   IF note_value<0 OR note_value>20 THEN RAISE EXCEPTION 'RAA_PERIOD_NOTE_INVALID' USING ERRCODE='23514'; END IF;
   recorded:=recorded+1; sum_grade:=sum_grade+note_value*w; sum_weight:=sum_weight+w;
 END LOOP;
 RETURN jsonb_build_object('notes',selected,'expected',total,'recorded',recorded,
   'missing',total-recorded,'score',CASE WHEN recorded=total THEN CASE WHEN p_term=3 AND p_formula->>'raa_profile'='exam_class' THEN sum_grade/nullif(sum_weight,0) ELSE round(sum_grade/nullif(sum_weight,0),0) END END);
END $$;
REVOKE ALL ON FUNCTION internal.raa_general_period_summary_v1(jsonb,integer,jsonb) FROM PUBLIC,anon,authenticated,service_role;

DO $patch$
DECLARE d text; v_old text; v_new text; mv text; exposed text; q text;
  completion_hash text; original_progress text;
BEGIN
 -- The predecessor replaces the completion body; do not disable its dependent
 -- progress digest guard. Rebind only to the known reviewed predecessor body.
 SELECT pg_get_functiondef('klasse_private.school_grade_progress_v1(uuid,uuid,uuid,text,text,integer,uuid)'::regprocedure) INTO original_progress;
 IF md5(original_progress) IS DISTINCT FROM '35fa27924d71b23cb96f0a054ba45e53'
 THEN RAISE EXCEPTION 'RAA_PROGRESS_BASELINE_CHANGED'; END IF;
 SELECT md5(btrim(prosrc)) INTO completion_hash FROM pg_proc
 WHERE oid='public.concluir_pauta_trimestral(uuid,uuid,uuid)'::regprocedure
   AND prosrc LIKE '%internal.raa_general_period_components_v1(td.avaliacao_modelo_snapshot,v_trimestre)%'
   AND prosrc LIKE '%internal.matricula_curricular_eligible_v1%';
 IF completion_hash IS DISTINCT FROM 'faec644fca446ffb7cd52edc49165304' THEN RAISE EXCEPTION 'RAA_COMPLETION_PREDECESSOR_REQUIRED'; END IF;
 v_old:='klasse_private.school_grade_required_components(p_school,td.id)';
 v_new:='coalesce(internal.raa_general_period_components_v1(td.avaliacao_modelo_snapshot,term),klasse_private.school_grade_required_components(p_school,td.id))';
 IF strpos(original_progress,v_old)=0 OR strpos(original_progress,'ad7b3c46843a1bd7cbebfbdf39a3ee4c')=0
 THEN RAISE EXCEPTION 'RAA_PROGRESS_PATCH_MISSING'; END IF;
 EXECUTE replace(replace(original_progress,v_old,v_new),'ad7b3c46843a1bd7cbebfbdf39a3ee4c',completion_hash);

 -- Keep existing authorization and roster eligibility in percurso. For marked
 -- offers, only a complete set of all three raw period scores is admissible.
 SELECT pg_get_functiondef('public.raa_nota_percurso_atual(uuid,uuid,uuid)'::regprocedure) INTO d;
 IF md5(d) IS DISTINCT FROM 'c851c48c3732ec4b94535f108e3d7040' THEN RAISE EXCEPTION 'RAA_PERCURSO_BASELINE_CHANGED'; END IF;
 v_old:=$s$WHEN n.avaliacao_modelo_snapshot IS NOT NULL THEN n.avaliacao_modelo_snapshot->'formula'$s$;
 v_new:=$s$WHEN n.avaliacao_modelo_snapshot IS NOT NULL THEN
   CASE WHEN n.avaliacao_modelo_snapshot->'formula' ? 'raa_106_26_periods'
   THEN n.avaliacao_modelo_snapshot->'formula'||jsonb_build_object('raa_profile',n.avaliacao_modelo_snapshot->'regras'->>'raa_profile')
   ELSE n.avaliacao_modelo_snapshot->'formula' END$s$;
 IF strpos(d,v_old)=0 THEN RAISE EXCEPTION 'RAA_PERCURSO_PATCH_MISSING'; END IF;
 d:=replace(d,v_old,v_new);
 v_old:='SELECT avg(q.nota_final) INTO result';
 v_new:=$s$SELECT CASE WHEN bool_or(q.formula_avaliacao ? 'raa_106_26_periods') THEN
   CASE WHEN bool_and(q.formula_avaliacao ? 'raa_106_26_periods') AND count(*)=3
     AND count(DISTINCT q.trimestre)=3 AND min(q.trimestre)=1 AND max(q.trimestre)=3
     AND count(q.period_score)=3 THEN round(avg(q.period_score),0) END
   ELSE avg(q.nota_final) END INTO result$s$;
 IF strpos(d,v_old)=0 THEN RAISE EXCEPTION 'RAA_PERCURSO_PATCH_MISSING'; END IF;
 d:=replace(d,v_old,v_new);
 v_old:='END AS nota_final,';
 v_new:=$s$END AS nota_final,
    formula_avaliacao,
    CASE WHEN conta_para_media_med IS TRUE AND NOT bool_or(is_isento)
      AND formula_avaliacao ? 'raa_106_26_periods' THEN
      (internal.raa_general_period_summary_v1(formula_avaliacao,trimestre,
       jsonb_object_agg(COALESCE(avaliacao_tipo,avaliacao_nome),nota)
         FILTER (WHERE COALESCE(avaliacao_tipo,avaliacao_nome) IS NOT NULL))->>'score')::numeric
    END AS period_score,$s$;
 IF strpos(d,v_old)=0 THEN RAISE EXCEPTION 'RAA_PERCURSO_PATCH_MISSING'; END IF;
 EXECUTE replace(d,v_old,v_new);

 -- The MV and its guarded public projection have known definitions, a single
 -- unique index and one dependent view. RESTRICT refuses unknown dependencies.
 SELECT definition INTO mv FROM pg_matviews WHERE schemaname='internal' AND matviewname='mv_boletim_por_matricula';
 SELECT pg_get_viewdef('public.vw_boletim_por_matricula'::regclass,true) INTO exposed;
 IF md5(mv) IS DISTINCT FROM '01fb635ed7c2c8e38a9ffa2d9b71b345'
   OR md5(exposed) IS DISTINCT FROM '91d5e3e05ded19ed2017134324c56ac1'
   OR (SELECT count(*) FROM pg_indexes WHERE schemaname='internal' AND tablename='mv_boletim_por_matricula')<>1
 THEN RAISE EXCEPTION 'RAA_BOLETIM_BASELINE_CHANGED'; END IF;
 v_old:=$s$WHEN (n.avaliacao_modelo_snapshot IS NOT NULL) THEN (n.avaliacao_modelo_snapshot -> 'formula'::text)$s$;
 v_new:=$s$WHEN (n.avaliacao_modelo_snapshot IS NOT NULL) THEN
   CASE WHEN n.avaliacao_modelo_snapshot->'formula' ? 'raa_106_26_periods'
     THEN n.avaliacao_modelo_snapshot->'formula'||jsonb_build_object('raa_profile',n.avaliacao_modelo_snapshot->'regras'->>'raa_profile')
     ELSE n.avaliacao_modelo_snapshot->'formula' END$s$;
 IF strpos(mv,v_old)=0 OR strpos(mv,'END AS nota_final,')=0 THEN RAISE EXCEPTION 'RAA_BOLETIM_PATCH_MISSING'; END IF;
 mv:=replace(replace(mv,v_old,v_new),'END AS nota_final,','END AS nota_final, formula_avaliacao,');
 q:='WITH raw AS ('||rtrim(mv,E';\n ')||'), summarized AS (
 SELECT r.*,internal.raa_general_period_summary_v1(r.formula_avaliacao,r.trimestre,r.notas_por_tipo) AS period_summary
 FROM raw r
 ), scored AS (
 SELECT s.*, CASE WHEN period_summary IS NOT NULL AND conta_para_media_med IS TRUE
 AND status IS DISTINCT FROM ''ISENTO'' THEN (period_summary->>''score'')::numeric END AS raw_period_score
 FROM summarized s
 ), projected AS (
 SELECT s.*, count(raw_period_score) OVER w AS complete_periods,
 count(*) OVER w AS period_rows, avg(raw_period_score) OVER w AS year_score
 FROM scored s WINDOW w AS (PARTITION BY escola_id,matricula_id,disciplina_id)
 )
 SELECT escola_id,matricula_id,aluno_id,turma_id,ano_letivo,disciplina_id,disciplina_nome,disciplina_sigla,trimestre,conta_para_media_med,
 CASE WHEN period_summary IS NULL THEN notas_por_tipo ELSE period_summary->''notes'' END AS notas_por_tipo,
 CASE WHEN period_summary IS NULL THEN nota_final
   WHEN conta_para_media_med IS FALSE OR status=''ISENTO'' THEN NULL::numeric
   WHEN trimestre=3 AND formula_avaliacao->>''raa_profile''=''exam_class''
     THEN CASE WHEN complete_periods=3 AND period_rows=3 THEN round(year_score,0) END
   ELSE raw_period_score END AS nota_final,
 status,needs_config,
 CASE WHEN period_summary IS NULL OR conta_para_media_med IS FALSE OR status=''ISENTO'' THEN total_avaliacoes ELSE (period_summary->>''expected'')::bigint END AS total_avaliacoes,
 CASE WHEN period_summary IS NULL OR conta_para_media_med IS FALSE OR status=''ISENTO'' THEN total_notas ELSE (period_summary->>''recorded'')::bigint END AS total_notas,
 CASE WHEN period_summary IS NULL OR conta_para_media_med IS FALSE OR status=''ISENTO'' THEN missing_count ELSE (period_summary->>''missing'')::bigint END AS missing_count,
 CASE WHEN period_summary IS NULL OR conta_para_media_med IS FALSE OR status=''ISENTO'' THEN has_missing ELSE (period_summary->>''missing'')::integer>0 END AS has_missing
 FROM projected';
 ALTER MATERIALIZED VIEW internal.mv_boletim_por_matricula RENAME TO mv_boletim_por_matricula_before_raa_period;
 ALTER INDEX internal.ux_mv_boletim_por_matricula RENAME TO ux_mv_boletim_before_raa_period;
 EXECUTE 'CREATE MATERIALIZED VIEW internal.mv_boletim_por_matricula AS '||q;
 CREATE UNIQUE INDEX ux_mv_boletim_por_matricula ON internal.mv_boletim_por_matricula(escola_id,matricula_id,disciplina_id,trimestre);
 REVOKE ALL ON internal.mv_boletim_por_matricula FROM PUBLIC,anon,authenticated,service_role;
 GRANT SELECT ON internal.mv_boletim_por_matricula TO service_role;
 EXECUTE 'CREATE OR REPLACE VIEW public.vw_boletim_por_matricula WITH (security_invoker=false,security_barrier=true) AS '||exposed;
 DROP MATERIALIZED VIEW internal.mv_boletim_por_matricula_before_raa_period RESTRICT;
END $patch$;
COMMIT;