-- Exact candidate must be staged inside an isolated transaction. Any seeded policy is synthetic.
DO $probe$
DECLARE full_key text:='raa.pauta.trimestral.formacao_media_tecnica_regular'; result jsonb;
BEGIN
 IF internal.raa_technical_pauta_policy_source_v1('2026-01-01','2026-03-31')->>'state' IS DISTINCT FROM 'source_missing'
 OR internal.raa_technical_pauta_context_v1(NULL,NULL,NULL,NULL)->>'state' IS DISTINCT FROM 'invalid_context'
 OR internal.raa_technical_pauta_policy_source_v1('2026-03-31','2026-01-01')->>'state' IS DISTINCT FROM 'invalid_context'
 OR has_function_privilege('authenticated','internal.raa_technical_pauta_context_v1(uuid,uuid,uuid,uuid)','EXECUTE')
 OR has_function_privilege('service_role','internal.raa_technical_pauta_policy_source_v1(date,date)','EXECUTE')
 THEN RAISE EXCEPTION 'TECH_PAUTA_NEGATIVE_SCOPE_FAILED'; END IF;

 IF EXISTS(SELECT 1 FROM public.assessment_policy_versions WHERE key=full_key) THEN
   RAISE EXCEPTION 'TECH_PAUTA_FIXTURE_NEEDS_ISOLATED_EMPTY_POLICY_SCOPE'; END IF;

 INSERT INTO public.assessment_policy_versions(key,version,title,education_level,regulatory_profile,source_reference,source_document_id,effective_from,effective_until,status)
 VALUES('raa.pauta.trimestral.tec_saude_analises','synthetic-wrong-key','Fixture only','secundario','formacao_media_tecnica_regular','Synthetic scope test','00000000-0000-4000-8000-000000000015','2026-01-01','2026-03-31','approved');
 IF internal.raa_technical_pauta_policy_source_v1('2026-01-01','2026-03-31')->>'state' IS DISTINCT FROM 'source_missing'
 THEN RAISE EXCEPTION 'TECH_PAUTA_COURSE_SPECIFIC_KEY_BYPASS'; END IF;

 INSERT INTO public.assessment_policy_versions(key,version,title,education_level,regulatory_profile,status)
 VALUES(full_key,'synthetic-draft','Fixture only','secundario','formacao_media_tecnica_regular','draft');
 IF internal.raa_technical_pauta_policy_source_v1('2026-01-01','2026-03-31')->>'state' IS DISTINCT FROM 'source_missing' THEN
   RAISE EXCEPTION 'TECH_PAUTA_DRAFT_ESCAPED'; END IF;

 INSERT INTO public.assessment_policy_versions(key,version,title,education_level,regulatory_profile,source_reference,source_document_id,effective_from,effective_until,status)
 VALUES(full_key,'synthetic-short','Fixture only','secundario','formacao_media_tecnica_regular','Synthetic evidence','00000000-0000-4000-8000-000000000013','2026-01-15','2026-03-31','approved');
 IF internal.raa_technical_pauta_policy_source_v1('2026-01-01','2026-03-31')->>'state' IS DISTINCT FROM 'source_period_uncovered'

 THEN RAISE EXCEPTION 'TECH_PAUTA_PERIOD_FENCE_FAILED'; END IF;

 result:=internal.raa_technical_pauta_policy_source_v1('2026-01-15','2026-03-31');
 IF result->>'state' IS DISTINCT FROM 'source_confirmed' OR result->'source'->>'version' IS DISTINCT FROM 'synthetic-short'
 THEN RAISE EXCEPTION 'TECH_PAUTA_EXACT_SOURCE_FAILED'; END IF;
 INSERT INTO public.assessment_policy_versions(key,version,title,education_level,regulatory_profile,source_reference,source_document_id,effective_from,effective_until,status)
 VALUES(full_key,'synthetic-overlap','Fixture only','secundario','formacao_media_tecnica_regular','Synthetic evidence 2','00000000-0000-4000-8000-000000000014','2026-03-01','2026-05-31','approved');
 IF internal.raa_technical_pauta_policy_source_v1('2026-01-15','2026-03-31')->>'state' IS DISTINCT FROM 'source_ambiguous' THEN
   RAISE EXCEPTION 'TECH_PAUTA_OVERLAP_FAILED'; END IF;
END
$probe$;
