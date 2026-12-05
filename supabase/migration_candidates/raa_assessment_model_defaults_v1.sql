-- CANDIDATE ONLY. Apply atomically with typed readers and web cutover.
-- Do not install in isolation: legacy untyped grade joins would fan out.
BEGIN;
-- No automatic winner selection for ambiguous legacy data.
CREATE UNIQUE INDEX modelos_avaliacao_escola_tipo_default_v1
 ON public.modelos_avaliacao(escola_id,tipo) WHERE curso_id IS NULL AND is_default IS TRUE;
CREATE UNIQUE INDEX modelos_avaliacao_curso_tipo_default_v1
 ON public.modelos_avaliacao(escola_id,curso_id,tipo) WHERE curso_id IS NOT NULL AND is_default IS TRUE;
DROP INDEX public.modelos_avaliacao_curso_default_ux;

-- The school row is the shared serialization point for all default writers.
-- Existing row/tenant identities are rechecked; no cross-tenant model can be cloned.
CREATE FUNCTION internal.raa_model_default_actor_v1(p_escola uuid,p_tipo text,p_curso uuid)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE a uuid:=auth.uid();
BEGIN
 IF a IS NULL OR p_escola IS NULL OR public.current_tenant_escola_id() IS DISTINCT FROM p_escola
 OR NOT coalesce(public.raa_has_exact_school_role(p_escola,ARRAY['diretor','admin','admin_escola','staff_admin','admin_secretaria']),false)
 THEN RAISE EXCEPTION 'RAA_MODEL_FORBIDDEN' USING ERRCODE='42501'; END IF;
 IF p_tipo IS NULL OR p_tipo NOT IN ('trimestral','estagio','pap','isencao','final_unica') THEN
 RAISE EXCEPTION 'RAA_MODEL_TYPE_INVALID' USING ERRCODE='22023'; END IF;
 PERFORM 1 FROM public.escolas WHERE id=p_escola FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'RAA_MODEL_FORBIDDEN' USING ERRCODE='42501'; END IF;
 IF p_curso IS NOT NULL AND NOT EXISTS(SELECT 1 FROM public.cursos WHERE id=p_curso AND escola_id=p_escola) THEN
 RAISE EXCEPTION 'RAA_MODEL_COURSE_INVALID' USING ERRCODE='23514'; END IF;
 RETURN a;
END $$;
REVOKE ALL ON FUNCTION internal.raa_model_default_actor_v1(uuid,text,uuid) FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION internal.raa_set_model_default_v1(p_escola uuid,p_curso uuid,p_tipo text,p_modelo uuid)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE a uuid; m public.modelos_avaliacao%ROWTYPE; chosen uuid; clone_name text;
BEGIN
 a:=internal.raa_model_default_actor_v1(p_escola,p_tipo,p_curso);
 IF p_modelo IS NOT NULL THEN
 SELECT * INTO m FROM public.modelos_avaliacao WHERE id=p_modelo AND escola_id=p_escola AND tipo=p_tipo FOR SHARE;
 IF NOT FOUND OR (m.curso_id IS NOT NULL AND m.curso_id IS DISTINCT FROM p_curso)
 THEN RAISE EXCEPTION 'RAA_MODEL_TARGET_INVALID' USING ERRCODE='23514'; END IF;
 chosen:=m.id;
 IF p_curso IS NOT NULL AND m.curso_id IS NULL THEN
  -- Reuse an identical prior clone; deterministic identity avoids collisions
  -- across courses and preserves type/formula/rules.
  clone_name:=m.nome||' (Curso '||p_curso::text||'; Modelo '||m.id::text||')';
  SELECT id INTO chosen FROM public.modelos_avaliacao WHERE escola_id=p_escola AND curso_id=p_curso AND tipo=p_tipo
   AND nome=clone_name AND componentes=m.componentes AND regras=m.regras AND formula=m.formula;
  IF NOT FOUND THEN
   INSERT INTO public.modelos_avaliacao(escola_id,curso_id,nome,tipo,componentes,regras,formula,is_default,updated_by)
   VALUES(p_escola,p_curso,clone_name,p_tipo,m.componentes,m.regras,m.formula,false,a) RETURNING id INTO chosen;
  END IF;
 END IF;
 END IF;
 UPDATE public.modelos_avaliacao SET is_default=false,updated_at=now(),updated_by=a
 WHERE escola_id=p_escola AND curso_id IS NOT DISTINCT FROM p_curso AND tipo=p_tipo AND is_default
 AND id IS DISTINCT FROM chosen;
 IF chosen IS NOT NULL THEN
 UPDATE public.modelos_avaliacao SET is_default=true,updated_at=now(),updated_by=a
 WHERE id=chosen AND escola_id=p_escola AND curso_id IS NOT DISTINCT FROM p_curso AND tipo=p_tipo AND is_default IS DISTINCT FROM true;
 END IF;
 RETURN chosen;
END $$;

CREATE FUNCTION internal.raa_create_model_v1(p_escola uuid,p_nome text,p_tipo text,p_componentes jsonb,p_regras jsonb,p_formula jsonb,p_default boolean)
RETURNS public.modelos_avaliacao LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE a uuid; m public.modelos_avaliacao%ROWTYPE;
BEGIN
 a:=internal.raa_model_default_actor_v1(p_escola,p_tipo,NULL);
 IF length(btrim(coalesce(p_nome,''))) NOT BETWEEN 1 AND 200 OR p_default IS NULL
 OR jsonb_typeof(p_componentes) NOT IN ('object','array') OR jsonb_typeof(p_regras) IS DISTINCT FROM 'object'
 OR jsonb_typeof(p_formula) IS DISTINCT FROM 'object' OR p_componentes IS NULL
 THEN RAISE EXCEPTION 'RAA_MODEL_INVALID' USING ERRCODE='22023'; END IF;
 INSERT INTO public.modelos_avaliacao(escola_id,nome,tipo,componentes,regras,formula,is_default,updated_by)
 VALUES(p_escola,btrim(p_nome),p_tipo,p_componentes,p_regras,p_formula,false,a) RETURNING * INTO m;
 IF p_default THEN
 PERFORM internal.raa_set_model_default_v1(p_escola,NULL,p_tipo,m.id);
 SELECT * INTO m FROM public.modelos_avaliacao WHERE id=m.id;
 END IF;
 RETURN m;
END $$;
REVOKE ALL ON FUNCTION internal.raa_set_model_default_v1(uuid,uuid,text,uuid),internal.raa_create_model_v1(uuid,text,text,jsonb,jsonb,jsonb,boolean)
 FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION internal.raa_set_model_default_v1(uuid,uuid,text,uuid),internal.raa_create_model_v1(uuid,text,text,jsonb,jsonb,jsonb,boolean) TO authenticated;
CREATE FUNCTION public.raa_set_model_default_v1(p_escola uuid,p_curso uuid,p_tipo text,p_modelo uuid)
RETURNS uuid LANGUAGE sql SECURITY INVOKER SET search_path='' AS $$
 SELECT internal.raa_set_model_default_v1(p_escola,p_curso,p_tipo,p_modelo)
$$;
CREATE FUNCTION public.raa_create_model_v1(p_escola uuid,p_nome text,p_tipo text,p_componentes jsonb,p_regras jsonb,p_formula jsonb,p_default boolean)
RETURNS public.modelos_avaliacao LANGUAGE sql SECURITY INVOKER SET search_path='' AS $$
 SELECT internal.raa_create_model_v1(p_escola,p_nome,p_tipo,p_componentes,p_regras,p_formula,p_default)
$$;
REVOKE ALL ON FUNCTION public.raa_set_model_default_v1(uuid,uuid,text,uuid),public.raa_create_model_v1(uuid,text,text,jsonb,jsonb,jsonb,boolean) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.raa_set_model_default_v1(uuid,uuid,text,uuid),public.raa_create_model_v1(uuid,text,text,jsonb,jsonb,jsonb,boolean) TO authenticated;
COMMIT;
