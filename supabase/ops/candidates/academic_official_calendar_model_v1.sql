-- Candidate only; not a production migration.
-- Bind the EXISTING offering model resolver to the canonical annual MED
-- profile and a centrally reviewed immutable policy. No policy seeded here:
-- a calendar identifies applicability, not the legally prescribed formula.
-- Do not install until official evidence, coverage and dependent readers pass.
BEGIN;
SET LOCAL lock_timeout='3s';
DO $preflight$
BEGIN
 IF (SELECT md5(btrim(prosrc)) FROM pg_proc WHERE oid=to_regprocedure('internal.raa_offering_model_contract_v1(uuid,uuid)'))
 IS DISTINCT FROM '5a3bb8b42d300bc9fda2e3b8600271e9'
 THEN RAISE EXCEPTION 'RAA_OFFICIAL_MODEL_PREDECESSOR_CHANGED'; END IF;
 IF (SELECT md5(btrim(prosrc)) FROM pg_proc WHERE oid=to_regprocedure('internal.raa_general_period_components_v1(jsonb,integer)'))
 IS DISTINCT FROM '19d592b6ceb375e9208ee41608189ca8'
 THEN RAISE EXCEPTION 'RAA_PERIOD_HELPER_PREDECESSOR_CHANGED'; END IF;
END $preflight$;

-- This is a binding catalogue, not a new grade engine. Existing snapshot
-- consumers and formula helpers remain the sole grade calculation path.
-- Transition policies are keyed by class/preset; exam policies are keyed
-- additionally by the exact global curricular subject, never inferred from
-- the class or from the absence of exam scores.
CREATE TABLE internal.raa_official_assessment_contracts (
 calendar_profile_id uuid NOT NULL REFERENCES public.calendario_templates(id) ON DELETE RESTRICT,
 preset_id text NOT NULL,
 class_number integer NOT NULL CHECK(class_number BETWEEN 5 AND 12),
 preset_subject_id uuid,
 snapshot jsonb NOT NULL CHECK(jsonb_typeof(snapshot)='object'),
 annex_sha256 text NOT NULL CHECK(annex_sha256 ~ '^[0-9a-f]{64}$'),
 exam_scope_sha256 text CHECK(exam_scope_sha256 ~ '^[0-9a-f]{64}$'),
 CONSTRAINT raa_official_contract_key UNIQUE NULLS NOT DISTINCT
   (calendar_profile_id,preset_id,class_number,preset_subject_id),
 CONSTRAINT raa_official_contract_scope CHECK(
  (class_number IN (5,7,8,10,11) AND preset_subject_id IS NULL AND exam_scope_sha256 IS NULL)
  OR (class_number IN (6,9,12) AND preset_subject_id IS NOT NULL AND exam_scope_sha256 IS NOT NULL))
);
ALTER TABLE internal.raa_official_assessment_contracts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE internal.raa_official_assessment_contracts FROM PUBLIC,anon,authenticated,service_role,klasse_curriculum_writer;
-- No authenticated write/read grant and no browser RPC to provision evidence.
-- A separately reviewed privileged installation may insert certified rows.
CREATE FUNCTION internal.raa_official_contract_immutable_v1()
RETURNS trigger LANGUAGE plpgsql SET search_path='' AS $guard$
BEGIN
 RAISE EXCEPTION 'RAA_OFFICIAL_CONTRACT_IMMUTABLE' USING ERRCODE='23514';
END $guard$;
REVOKE ALL ON FUNCTION internal.raa_official_contract_immutable_v1() FROM PUBLIC,anon,authenticated,service_role,klasse_curriculum_writer;
CREATE TRIGGER raa_official_contract_immutable_v1 BEFORE UPDATE OR DELETE ON internal.raa_official_assessment_contracts
 FOR EACH ROW EXECUTE FUNCTION internal.raa_official_contract_immutable_v1();

CREATE FUNCTION internal.raa_official_model_for_matrix_v1(p_school uuid,p_matrix uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $fn$
DECLARE context record; med record; candidate internal.raa_official_assessment_contracts%ROWTYPE;
 regime jsonb; profile text; subject_id uuid; result jsonb; term integer; period_items jsonb;
BEGIN
 -- Private read-only bridge: the existing curriculum resolver keeps its own
 -- tenant/RLS checks. Do not let a caller use this bridge for a foreign matrix.
 IF auth.uid() IS NULL OR public.current_tenant_escola_id() IS DISTINCT FROM p_school
 OR public.klasse_auth_session_live() IS DISTINCT FROM true
 THEN RAISE EXCEPTION 'RAA_OFFICIAL_CONTEXT_FORBIDDEN' USING ERRCODE='42501'; END IF;
 SELECT cm.id,cm.preset_subject_id,cm.avaliacao_mode,cm.avaliacao_modelo_id,
        cm.avaliacao_disciplina_id,cm.disciplina_id,cm.periodos_ativos,cm.curso_id,
        c.curriculum_key,cl.numero,y.id year_id,y.ano,y.data_inicio,y.data_fim,y.arquivado_em,
        gm.education_subsystem,gm.education_level
 INTO context
 FROM public.curso_matriz cm
 JOIN public.curso_curriculos cc ON cc.id=cm.curso_curriculo_id AND cc.escola_id=cm.escola_id
   AND cc.curso_id=cm.curso_id AND (cc.classe_id IS NULL OR cc.classe_id=cm.classe_id)
 JOIN public.cursos c ON c.id=cm.curso_id AND c.escola_id=cm.escola_id
 JOIN public.classes cl ON cl.id=cm.classe_id AND cl.escola_id=cm.escola_id AND cl.curso_id=c.id
 JOIN public.anos_letivos y ON y.id=cc.ano_letivo_id AND y.escola_id=cm.escola_id
 LEFT JOIN public.curriculum_preset_calendar_contract gm ON gm.preset_id=c.curriculum_key
 WHERE cm.escola_id=p_school AND cm.id=p_matrix AND cm.ativo IS TRUE;
 IF NOT FOUND THEN RAISE EXCEPTION 'RAA_OFFICIAL_MATRIX_CONTEXT_INVALID' USING ERRCODE='23514'; END IF;
 -- Historical contracts are never reinterpreted. Other *classified* regimes
 -- keep the existing specialised resolver. Unknown is not an exemption.
 IF context.ano<2026 THEN RETURN NULL; END IF;
 IF context.education_subsystem IS NULL OR context.education_level IS NULL
 THEN RAISE EXCEPTION 'RAA_OFFICIAL_SUBSYSTEM_UNRESOLVED' USING ERRCODE='23514'; END IF;
 IF context.education_subsystem<>'REGULAR_ADULTOS' THEN RETURN NULL; END IF;
 IF context.education_level NOT IN ('PRIMARY','SECONDARY') THEN RETURN NULL; END IF;
 IF context.numero IS NULL THEN RAISE EXCEPTION 'RAA_OFFICIAL_CLASS_UNRESOLVED' USING ERRCODE='23514'; END IF;
 IF context.numero NOT BETWEEN 5 AND 12 THEN RETURN NULL; END IF;
 IF context.arquivado_em IS NOT NULL OR (context.education_level='PRIMARY') IS DISTINCT FROM (context.numero IN (5,6))
 THEN RAISE EXCEPTION 'RAA_OFFICIAL_CLASS_CONTEXT_INVALID' USING ERRCODE='23514'; END IF;
 -- The compatibility pointer calendar_profile_id on the permanent offering
 -- is intentionally ignored. Use the exact immutable year-profile relation.
 BEGIN
  SELECT o.id offering_id,ct.id template_id INTO STRICT med
  FROM public.school_education_offerings o
  JOIN public.school_offering_med_year_profiles annual
    ON annual.offering_id=o.id AND annual.escola_id=o.escola_id AND annual.ano_letivo_id=context.year_id
  JOIN public.calendario_templates ct ON ct.id=annual.calendar_profile_id
    AND ct.ano_base=context.ano AND ct.calendario_canonico_ano=context.ano
    AND ct.subsistema=o.education_subsystem AND ct.is_oficial IS TRUE AND ct.estado='PUBLICADO'
  JOIN public.calendarios_oficiais_anos official ON official.ano_base=ct.calendario_canonico_ano
    AND official.estado='PUBLICADO' AND official.data_inicio=ct.data_inicio AND official.data_fim=ct.data_fim
    AND official.versao_documento=ct.versao_documento
  WHERE o.escola_id=p_school AND o.course_id=context.curso_id AND o.status='active'
    AND o.curriculum_preset_id=context.curriculum_key
    AND o.education_subsystem=context.education_subsystem AND o.education_level=context.education_level
    AND context.data_inicio=official.data_inicio AND context.data_fim=official.data_fim;
 EXCEPTION WHEN no_data_found OR too_many_rows THEN
  RAISE EXCEPTION 'RAA_OFFICIAL_ANNUAL_PROFILE_UNRESOLVED' USING ERRCODE='23514';
 END;
 -- A canonical profile must have exactly the three official terms.
 IF (SELECT count(*) FROM public.calendario_template_items i WHERE i.template_id=med.template_id AND i.tipo::text='PERIODO_LETIVO')<>3
 OR (SELECT array_agg(i.numero::integer ORDER BY i.numero) FROM public.calendario_template_items i
     WHERE i.template_id=med.template_id AND i.tipo::text='PERIODO_LETIVO') IS DISTINCT FROM ARRAY[1,2,3]
 THEN RAISE EXCEPTION 'RAA_OFFICIAL_PERIODS_UNRESOLVED' USING ERRCODE='23514'; END IF;
 regime:=public.resolve_regime_academico_atributos(CASE WHEN context.education_level='PRIMARY' THEN 'primario' ELSE 'secundario' END,
  context.numero,NULL,NULL,NULL,NULL,context.curriculum_key);
 IF regime->>'classe_num' IS DISTINCT FROM context.numero::text
 OR regime->>'escala' IS DISTINCT FROM (CASE WHEN context.education_level='PRIMARY' THEN 'quantitativa_primario' ELSE 'quantitativa_secundario' END)
 THEN RAISE EXCEPTION 'RAA_OFFICIAL_REGIME_UNRESOLVED' USING ERRCODE='23514'; END IF;
 IF regime->>'eh_classe_exame'='false' AND regime->>'codigo_regime'='transicao' AND context.numero IN (5,7,8,10,11)
 THEN profile:='transition'; subject_id:=NULL;
 ELSIF regime->>'eh_classe_exame'='true' AND regime->>'codigo_regime'=context.numero::text||'_classe' AND context.numero IN (6,9,12)
 THEN
  profile:='exam_class'; subject_id:=context.preset_subject_id;
  -- No subject guesses, and no arbitrary custom/inherited assessment can
  -- substitute for a certified exam target.
  IF subject_id IS NULL OR (context.avaliacao_disciplina_id IS NOT NULL AND context.avaliacao_disciplina_id<>context.disciplina_id)
   OR NOT EXISTS(SELECT 1 FROM public.curriculum_preset_subjects s WHERE s.id=subject_id
     AND s.preset_id=context.curriculum_key AND s.grade_level=context.numero::text||'ª Classe'
     AND s.is_active IS TRUE)
  THEN RAISE EXCEPTION 'RAA_OFFICIAL_EXAM_SUBJECT_UNRESOLVED' USING ERRCODE='23514'; END IF;
 ELSE RAISE EXCEPTION 'RAA_OFFICIAL_REGIME_UNRESOLVED' USING ERRCODE='23514'; END IF;
 IF coalesce(context.periodos_ativos,ARRAY[1,2,3]) IS DISTINCT FROM ARRAY[1,2,3]
 THEN RAISE EXCEPTION 'RAA_OFFICIAL_NONSTANDARD_PERIODS' USING ERRCODE='23514'; END IF;
 SELECT * INTO candidate FROM internal.raa_official_assessment_contracts c
 WHERE c.calendar_profile_id=med.template_id AND c.preset_id=context.curriculum_key
 AND c.class_number=context.numero AND c.preset_subject_id IS NOT DISTINCT FROM subject_id;
 IF NOT FOUND THEN RAISE EXCEPTION 'RAA_OFFICIAL_POLICY_NOT_CERTIFIED' USING ERRCODE='23514'; END IF;
 result:=candidate.snapshot;
 IF result->>'version' IS DISTINCT FROM '1' OR result->>'tipo' IS DISTINCT FROM 'trimestral'
 OR result->>'estado' IS DISTINCT FROM 'resolvido' OR result->>'modelo_id' IS NOT NULL
 OR result->'regras'->>'raa_profile' IS DISTINCT FROM profile
 OR result->'regras'->>'raa_annex_sha256' IS DISTINCT FROM candidate.annex_sha256
 OR jsonb_typeof(result->'formula'->'raa_106_26_periods') IS DISTINCT FROM 'object'
 THEN RAISE EXCEPTION 'RAA_OFFICIAL_POLICY_INVALID' USING ERRCODE='23514'; END IF;
 IF profile='exam_class' AND (result->'regras'->>'raa_exam_scope_sha256' IS DISTINCT FROM candidate.exam_scope_sha256
  OR coalesce(result->'regras'->>'raa_exam_target','') NOT IN ('required','not_required'))
 THEN RAISE EXCEPTION 'RAA_OFFICIAL_EXAM_POLICY_INVALID' USING ERRCODE='23514'; END IF;
 IF profile='exam_class' AND result->'regras'->>'raa_exam_target'='required' THEN
  IF jsonb_typeof(result->'regras'->'raa_exam_component_codes') IS DISTINCT FROM 'array'
  THEN RAISE EXCEPTION 'RAA_OFFICIAL_EXAM_POLICY_INVALID' USING ERRCODE='23514'; END IF;
  IF jsonb_array_length(result->'regras'->'raa_exam_component_codes')=0 OR EXISTS(
   SELECT 1 FROM jsonb_array_elements(result->'regras'->'raa_exam_component_codes') v
   WHERE jsonb_typeof(v) IS DISTINCT FROM 'string' OR btrim(v#>>'{}')='')
  OR (SELECT count(DISTINCT v) FROM jsonb_array_elements(result->'regras'->'raa_exam_component_codes') v)
     <>jsonb_array_length(result->'regras'->'raa_exam_component_codes')
  THEN RAISE EXCEPTION 'RAA_OFFICIAL_EXAM_POLICY_INVALID' USING ERRCODE='23514'; END IF;
 END IF;
 FOR term IN 1..3 LOOP
  IF internal.raa_general_period_components_v1(result,term) IS NULL
  THEN RAISE EXCEPTION 'RAA_OFFICIAL_POLICY_INVALID' USING ERRCODE='23514'; END IF;
  period_items:=result->'formula'->'raa_106_26_periods'->term::text;
  IF (SELECT sum((c->>'peso')::numeric) FROM jsonb_array_elements(period_items)c) IS DISTINCT FROM 100::numeric
  THEN RAISE EXCEPTION 'RAA_OFFICIAL_POLICY_INVALID' USING ERRCODE='23514'; END IF;
 END LOOP;
 IF result->'componentes' IS DISTINCT FROM result->'formula'->'raa_106_26_periods'->'1'
 THEN RAISE EXCEPTION 'RAA_OFFICIAL_POLICY_INVALID' USING ERRCODE='23514'; END IF;
 RETURN result||jsonb_build_object('origem','raa_official_calendar','modelo_id',NULL,
  'regras',result->'regras'||jsonb_build_object('raa_calendar_profile_id',med.template_id,'raa_calendar_year',context.ano));
END $fn$;
REVOKE ALL ON FUNCTION internal.raa_official_model_for_matrix_v1(uuid,uuid) FROM PUBLIC,anon,authenticated,service_role,klasse_curriculum_writer;
-- Existing resolver roles only. A live JWT and exact tenant are still required.
GRANT EXECUTE ON FUNCTION internal.raa_official_model_for_matrix_v1(uuid,uuid) TO authenticated,service_role,klasse_curriculum_writer;

-- Preserve the installed resolver, signature, owner, ACL and professional
-- fallbacks. This also makes curriculum impact preview use the same model as
-- the existing INSERT trigger. No second offering or grade writer.
DO $patch$
DECLARE d text; old_fragment text; new_fragment text;
BEGIN
 SELECT pg_get_functiondef('internal.raa_offering_model_contract_v1(uuid,uuid)'::regprocedure) INTO STRICT d;
 old_fragment:=' inherited_count integer;';
 IF strpos(d,old_fragment)=0 THEN RAISE EXCEPTION 'RAA_OFFICIAL_RESOLVER_PATCH_MISSING'; END IF;
 d:=replace(d,old_fragment,' inherited_count integer; official_snapshot jsonb;');
 old_fragment:=' target:=internal.raa_offering_assessment_type_v1(p_school,p_matrix);';
 new_fragment:=$s$ official_snapshot:=internal.raa_official_model_for_matrix_v1(p_school,p_matrix);
 IF official_snapshot IS NOT NULL THEN RETURN official_snapshot; END IF;
 target:=internal.raa_offering_assessment_type_v1(p_school,p_matrix);$s$;
 IF strpos(d,old_fragment)=0 THEN RAISE EXCEPTION 'RAA_OFFICIAL_RESOLVER_PATCH_MISSING'; END IF;
 EXECUTE replace(d,old_fragment,new_fragment);
END $patch$;
COMMIT;
