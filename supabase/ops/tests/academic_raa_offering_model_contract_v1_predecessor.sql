-- Exact deployed definition captured for disposable regression fixture.
CREATE OR REPLACE FUNCTION internal.raa_offering_model_contract_v1(p_school uuid, p_matrix uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
DECLARE cm public.curso_matriz%ROWTYPE; cu public.cursos%ROWTYPE;
 chosen public.modelos_avaliacao%ROWTYPE; candidate_id uuid; source text; target text:='trimestral'; config public.configuracoes_escola%ROWTYPE;
 inherited_count integer;
BEGIN
 SELECT * INTO cm FROM public.curso_matriz WHERE id=p_matrix AND escola_id=p_school;
 IF NOT FOUND THEN RAISE EXCEPTION 'RAA_MODEL_MATRIX_INVALID' USING ERRCODE='23514'; END IF;
 SELECT * INTO cu FROM public.cursos WHERE id=cm.curso_id AND escola_id=p_school;
 IF NOT FOUND THEN RAISE EXCEPTION 'RAA_MODEL_COURSE_INVALID' USING ERRCODE='23514'; END IF;
 target:=internal.raa_offering_assessment_type_v1(p_school,p_matrix);
 IF target='por_confirmar' THEN
   RETURN jsonb_build_object('version',1,'tipo','por_confirmar','estado','pendente_vinculo','modelo_id',NULL);
 END IF;
 IF cm.avaliacao_mode='custom' THEN
   candidate_id:=cm.avaliacao_modelo_id; source:='disciplina';
 ELSIF cm.avaliacao_mode='inherit_disciplina' THEN
   SELECT count(*)::integer INTO inherited_count FROM public.curso_matriz base
   WHERE base.escola_id=p_school AND base.curso_id=cm.curso_id AND base.classe_id=cm.classe_id
    AND base.curso_curriculo_id=cm.curso_curriculo_id AND base.ativo AND base.disciplina_id=cm.avaliacao_disciplina_id;
   IF inherited_count<>1 THEN RAISE EXCEPTION 'RAA_MODEL_INHERITANCE_AMBIGUOUS' USING ERRCODE='23514'; END IF;
   SELECT base.avaliacao_modelo_id INTO candidate_id FROM public.curso_matriz base
   WHERE base.escola_id=p_school AND base.curso_id=cm.curso_id AND base.classe_id=cm.classe_id
    AND base.curso_curriculo_id=cm.curso_curriculo_id AND base.ativo AND base.disciplina_id=cm.avaliacao_disciplina_id;
   IF candidate_id IS NOT NULL THEN source:='disciplina_herdada'; END IF;
 END IF;
 IF source IS NOT NULL THEN
   SELECT * INTO chosen FROM public.modelos_avaliacao m WHERE m.id=candidate_id AND m.escola_id=p_school
    AND (m.curso_id IS NULL OR m.curso_id=cm.curso_id)
    AND (m.tipo=target OR (target='trimestral' AND m.tipo IN ('isencao','final_unica')));
   IF NOT FOUND THEN RAISE EXCEPTION 'RAA_MODEL_EXPLICIT_TARGET_INVALID' USING ERRCODE='23514'; END IF;
 ELSE
   SELECT * INTO chosen FROM public.modelos_avaliacao m WHERE m.escola_id=p_school AND m.curso_id=cm.curso_id
     AND m.tipo=target AND m.is_default;
   IF FOUND THEN source:='curso';
   ELSE
     IF target='trimestral' THEN
       SELECT * INTO config FROM public.configuracoes_escola WHERE escola_id=p_school;
       SELECT * INTO chosen FROM public.modelos_avaliacao m WHERE m.escola_id=p_school AND m.curso_id IS NULL AND m.tipo=target
       AND (m.id::text=config.modelo_avaliacao OR m.nome=config.modelo_avaliacao)
       ORDER BY (m.id::text=config.modelo_avaliacao) DESC,m.id LIMIT 1;
       IF FOUND THEN source:='configuracao_escola'; END IF;
     END IF;
     IF chosen.id IS NULL THEN
       SELECT * INTO chosen FROM public.modelos_avaliacao m WHERE m.escola_id=p_school AND m.curso_id IS NULL
        AND m.tipo=target AND m.is_default;
       IF FOUND THEN source:='escola'; END IF;
     END IF;
   END IF;
 END IF;
 IF chosen.id IS NOT NULL THEN
   RETURN jsonb_build_object('version',1,'tipo',chosen.tipo,'estado','resolvido','origem',source,
     'modelo_id',chosen.id,'componentes',chosen.componentes,'regras',chosen.regras,'formula',chosen.formula);
 END IF;
 IF target='trimestral' THEN
   -- Preserve the existing school configuration fallback. Never use it for stage.
   RETURN jsonb_build_object('version',1,'tipo','trimestral','estado','configuracao_legada','modelo_id',NULL,
     'modelo_legado',coalesce(config.modelo_avaliacao,'SIMPLIFICADO'),
     'componentes',coalesce(config.avaliacao_config,'{}'::jsonb),'regras','{}'::jsonb,
     'formula','{"tipo":"aritmetica_simples","mt_formula":["MAC","NPP","PT"]}'::jsonb);
 END IF;
 RETURN jsonb_build_object('version',1,'tipo',target,'estado','pendente_modelo','modelo_id',NULL);
END $function$;
