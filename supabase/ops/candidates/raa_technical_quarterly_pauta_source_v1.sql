-- Candidate: normative source for the technical quarterly pauta.
-- Read-only private contracts. No policy seed, formula, migration replay or activation.
BEGIN;
SET LOCAL lock_timeout='5s';

CREATE FUNCTION internal.raa_technical_pauta_policy_source_v1(p_preset text,p_from date,p_until date)
RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path TO ''
AS $source$
 WITH eligible AS (
   SELECT p.id,p.version,p.source_reference,p.source_document_id,p.effective_from,p.effective_until
   FROM public.assessment_policy_versions p
   WHERE p.key='raa.pauta.trimestral.'||p_preset
     AND p.education_level='secundario'
     AND p.regulatory_profile='formacao_media_tecnica_regular'
     AND p.status='approved' AND p.source_document_id IS NOT NULL
     AND nullif(btrim(p.source_reference),'') IS NOT NULL
     AND p.effective_from<=p_until AND (p.effective_until IS NULL OR p.effective_until>=p_from)
 ), evidence AS (
   SELECT count(*) AS n, jsonb_agg(to_jsonb(e) ORDER BY e.effective_from,e.id) AS versions,
     bool_and(e.effective_from<=p_from AND (e.effective_until IS NULL OR e.effective_until>=p_until)) AS full_period
   FROM eligible e
 )
 SELECT CASE
   WHEN p_preset IS NULL OR p_preset !~ '^tec_[a-z0-9_]+$' OR p_from IS NULL OR p_until IS NULL OR p_from>p_until
     THEN jsonb_build_object('state','invalid_context')
   WHEN n=0 THEN jsonb_build_object('state','source_missing')
   WHEN n<>1 THEN jsonb_build_object('state','source_ambiguous')
   WHEN NOT full_period THEN jsonb_build_object('state','source_period_uncovered')
   ELSE jsonb_build_object('state','source_confirmed','source',versions->0)
 END
 FROM evidence;
$source$;
REVOKE ALL ON FUNCTION internal.raa_technical_pauta_policy_source_v1(text,date,date) FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION internal.raa_technical_pauta_context_v1(p_school uuid,p_year uuid,p_turma uuid,p_period uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path TO ''
AS $context$
DECLARE ctx record; regime jsonb; version_id uuid; evidence jsonb;
BEGIN
 SELECT t.curso_id,t.classe_id,c.curriculum_key,p.numero,p.data_inicio,p.data_fim,p.source_template_id,p.source_item_id
 INTO ctx
 FROM public.turmas t
 JOIN public.anos_letivos y ON y.id=t.session_id AND y.id=t.ano_letivo_id AND y.ano=t.ano_letivo AND y.escola_id=t.escola_id
 JOIN public.cursos c ON c.id=t.curso_id AND c.escola_id=t.escola_id
 JOIN public.periodos_letivos p ON p.escola_id=t.escola_id AND p.ano_letivo_id=y.id AND p.id=p_period
   AND p.tipo='TRIMESTRE' AND p.numero BETWEEN 1 AND 3 AND p.offering_id IS NULL
 WHERE t.escola_id=p_school AND t.id=p_turma AND y.id=p_year;
 IF NOT FOUND OR ctx.data_inicio IS NULL OR ctx.data_fim IS NULL OR ctx.data_inicio>ctx.data_fim
    OR ctx.source_template_id IS NULL OR ctx.source_item_id IS NULL
 THEN RETURN jsonb_build_object('state','invalid_context'); END IF;

 regime:=public.resolve_regime_academico(p_turma);
 IF regime IS NULL OR regime->>'subsistema'='por_confirmar' THEN RETURN jsonb_build_object('state','curriculum_unresolved'); END IF;
 IF regime->>'subsistema' IS DISTINCT FROM 'tecnico_profissional' THEN RETURN jsonb_build_object('state','not_technical'); END IF;
 IF regime->>'modalidade_tecnica' IS DISTINCT FROM 'formacao_media_tecnica_regular'
    OR regime->>'curriculum_key' IS DISTINCT FROM ctx.curriculum_key
    OR regime->>'curso_curriculo_id' IS NULL
 THEN RETURN jsonb_build_object('state','curriculum_unresolved'); END IF;
 version_id:=(regime->>'curso_curriculo_id')::uuid;
 IF NOT EXISTS(SELECT 1 FROM public.curso_curriculos cv
   WHERE cv.id=version_id AND cv.escola_id=p_school AND cv.ano_letivo_id=p_year
     AND cv.curso_id=ctx.curso_id AND cv.classe_id=ctx.classe_id AND cv.status='published')
 THEN RETURN jsonb_build_object('state','curriculum_unresolved'); END IF;

 evidence:=internal.raa_technical_pauta_policy_source_v1(ctx.curriculum_key,ctx.data_inicio,ctx.data_fim);
 -- Source confirmed is not permission to issue. The approved model must still
 -- be frozen at offering/period and wired to the canonical readers and writer.
 RETURN evidence||jsonb_build_object('curso_curriculo_id',version_id,'periodo_id',p_period,'trimestre',ctx.numero);
END;
$context$;
REVOKE ALL ON FUNCTION internal.raa_technical_pauta_context_v1(uuid,uuid,uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;
COMMIT;
