-- CANDIDATE ONLY. Apply atomically with typed readers and web cutover.
-- Do not install in isolation: legacy untyped grade joins would fan out.
BEGIN;
-- No automatic winner selection for ambiguous legacy data.
CREATE UNIQUE INDEX modelos_avaliacao_escola_tipo_default_v1
 ON public.modelos_avaliacao(escola_id,tipo) WHERE curso_id IS NULL AND is_default IS TRUE;
CREATE UNIQUE INDEX modelos_avaliacao_curso_tipo_default_v1
 ON public.modelos_avaliacao(escola_id,curso_id,tipo) WHERE curso_id IS NOT NULL AND is_default IS TRUE;
DROP INDEX public.modelos_avaliacao_curso_default_ux;
-- Do not let a legacy or direct PostgREST writer clear defaults of other types.
-- Definer RPC runs as the trusted table owner; ordinary edits of components
-- remain available through the existing model settings.
CREATE FUNCTION internal.raa_model_default_write_guard_v1() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
BEGIN
 IF TG_OP='INSERT' THEN
  IF current_user IN ('anon','authenticated','service_role') AND NEW.is_default IS TRUE THEN
   RAISE EXCEPTION 'RAA_MODEL_USE_DEFAULT_RPC' USING ERRCODE='42501'; END IF;
 ELSE
  IF current_user IN ('anon','authenticated','service_role')
   AND (NEW.escola_id,NEW.curso_id,NEW.tipo,NEW.is_default)
   IS DISTINCT FROM (OLD.escola_id,OLD.curso_id,OLD.tipo,OLD.is_default)
  THEN RAISE EXCEPTION 'RAA_MODEL_USE_DEFAULT_RPC' USING ERRCODE='42501'; END IF;
  -- Existing course FK uses ON DELETE SET NULL: a removed course must not
  -- silently turn its selected model into the default for the whole school.
  IF OLD.curso_id IS NOT NULL AND NEW.curso_id IS NULL THEN NEW.is_default:=false; END IF;
 END IF;
 IF NEW.curso_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM public.cursos cu
 WHERE cu.id=NEW.curso_id AND cu.escola_id=NEW.escola_id)
 THEN RAISE EXCEPTION 'RAA_MODEL_COURSE_INVALID' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION internal.raa_model_default_write_guard_v1() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER raa_model_default_write_guard_v1 BEFORE INSERT OR UPDATE ON public.modelos_avaliacao
 FOR EACH ROW EXECUTE FUNCTION internal.raa_model_default_write_guard_v1();
-- Keep new defaults disabled until the real materialized view and consumers
-- have been homologated. Only the disposable fixture removes this gate.
ALTER TABLE public.modelos_avaliacao ADD CONSTRAINT raa_typed_model_default_activation_gate_v1
 CHECK (is_default IS NOT TRUE OR tipo='trimestral');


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
  -- Preserve definitions already referenced by the curriculum. Reuse an
  -- identical course copy, or create a new readable copy if the source changed.
  SELECT id INTO chosen FROM public.modelos_avaliacao WHERE escola_id=p_escola AND curso_id=p_curso AND tipo=p_tipo
   AND componentes=m.componentes AND regras=m.regras AND formula=m.formula
   ORDER BY is_default DESC NULLS LAST,id LIMIT 1;
  IF NOT FOUND THEN
   SELECT left(m.nome,120)||' ('||left(coalesce(cu.nome,'Curso'),50)||')' INTO clone_name
    FROM public.cursos cu WHERE cu.id=p_curso AND cu.escola_id=p_escola;
   IF EXISTS(SELECT 1 FROM public.modelos_avaliacao WHERE escola_id=p_escola AND nome=clone_name) THEN
    clone_name:=left(clone_name,175)||' · '||left(gen_random_uuid()::text,12);
   END IF;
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
