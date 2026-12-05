-- CANDIDATE ONLY. Install after typed default, reader and technical catalog
-- candidates as one coordinated cutover. Existing rows remain unmodified.
BEGIN;
ALTER TABLE public.turma_disciplinas ADD COLUMN IF NOT EXISTS avaliacao_modelo_snapshot jsonb;
-- New offering contracts are immutable. NULL identifies a legacy offering;
-- do not retroactively resolve it against a new model or a mutable preset.
CREATE FUNCTION internal.raa_offering_assessment_type_v1(p_school uuid,p_matrix uuid)
RETURNS text LANGUAGE plpgsql STABLE SET search_path='' AS $$
DECLARE cm public.curso_matriz%ROWTYPE; cu public.cursos%ROWTYPE; ps public.curriculum_preset_subjects%ROWTYPE;
 class_number integer; profile jsonb; target text:='trimestral';
BEGIN
 SELECT * INTO cm FROM public.curso_matriz WHERE id=p_matrix AND escola_id=p_school;
 IF NOT FOUND THEN RAISE EXCEPTION 'RAA_MODEL_MATRIX_INVALID' USING ERRCODE='23514'; END IF;
 SELECT * INTO cu FROM public.cursos WHERE id=cm.curso_id AND escola_id=p_school;
 IF NOT FOUND THEN RAISE EXCEPTION 'RAA_MODEL_COURSE_INVALID' USING ERRCODE='23514'; END IF;
 SELECT numero INTO class_number FROM public.classes WHERE id=cm.classe_id AND escola_id=p_school;
 profile:=internal.raa_technical_preset_descriptor_v1(
   CASE WHEN left(coalesce(cu.curriculum_key,''),4)='tec_' THEN cu.curriculum_key
    WHEN lower(coalesce(cu.tipo,'')) IN ('tecnico','tecnico_ind','tecnico_saude') THEN 'tec__legado_sem_preset'
    ELSE cu.curriculum_key END,'secundario',class_number);
 SELECT * INTO ps FROM public.curriculum_preset_subjects WHERE id=cm.preset_subject_id AND preset_id=cu.curriculum_key;
 IF profile IS NOT NULL THEN
   IF profile->>'modalidade_tecnica' IS DISTINCT FROM 'formacao_media_tecnica_regular'
    OR ps.id IS NULL OR ps.is_active IS NOT TRUE OR ps.grade_level IS DISTINCT FROM class_number::text||'ª Classe' THEN
     RETURN 'por_confirmar';
   ELSIF ps.subject_type='estagio' THEN target:='estagio';
   ELSIF ps.subject_type IS NULL OR ps.subject_type NOT IN ('core','projeto','eletivo') THEN
     RETURN 'por_confirmar';
   END IF;
 END IF;

 RETURN target;
END $$;
REVOKE ALL ON FUNCTION internal.raa_offering_assessment_type_v1(uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION internal.raa_offering_assessment_type_v1(uuid,uuid) TO authenticated,service_role;

CREATE FUNCTION internal.raa_offering_model_contract_v1(p_school uuid,p_matrix uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SET search_path='' AS $$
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
END $$;
REVOKE ALL ON FUNCTION internal.raa_offering_model_contract_v1(uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;
-- Invoker helper uses the same table RLS as the existing curriculum writer.
GRANT EXECUTE ON FUNCTION internal.raa_offering_model_contract_v1(uuid,uuid) TO authenticated,service_role;

CREATE OR REPLACE FUNCTION public.klasse_resolver_avaliacao_turma_disciplina_v1()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_escola_id uuid;
  v_disciplina_id uuid;
  v_disciplina_escola_id uuid;
BEGIN
  IF NEW.curso_matriz_id IS NULL OR NEW.escola_id IS NULL THEN
    RAISE EXCEPTION 'Vínculo curricular sem matriz ou escola'
      USING ERRCODE = '23514';
  END IF;

  SELECT cm.escola_id,
         COALESCE(cm.avaliacao_disciplina_id, cm.disciplina_id),
         dc.escola_id
    INTO v_escola_id, v_disciplina_id, v_disciplina_escola_id
    FROM public.curso_matriz cm
    LEFT JOIN public.disciplinas_catalogo dc
      ON dc.id = COALESCE(cm.avaliacao_disciplina_id, cm.disciplina_id)
   WHERE cm.id = NEW.curso_matriz_id;

  IF v_escola_id IS NULL
     OR v_disciplina_id IS NULL
     OR v_escola_id IS DISTINCT FROM NEW.escola_id
     OR v_disciplina_escola_id IS DISTINCT FROM NEW.escola_id THEN
    RAISE EXCEPTION 'Matriz ou disciplina de avaliação fora da escola'
      USING ERRCODE = '23514';
  END IF;

  -- A troca explícita de matriz invalida a identidade anterior. Recalcular
  -- somente quando o chamador manteve o ID anterior, sem mexer nas notas.
  IF TG_OP = 'UPDATE'
     AND NEW.curso_matriz_id IS DISTINCT FROM OLD.curso_matriz_id
     AND NEW.avaliacao_disciplina_id IS NOT DISTINCT FROM OLD.avaliacao_disciplina_id THEN
    NEW.avaliacao_disciplina_id := v_disciplina_id;
  END IF;

  IF NEW.avaliacao_disciplina_id IS NULL THEN
    NEW.avaliacao_disciplina_id := v_disciplina_id;
  ELSIF NEW.avaliacao_disciplina_id IS DISTINCT FROM v_disciplina_id THEN
    RAISE EXCEPTION 'Disciplina de avaliação não corresponde à matriz curricular'
      USING ERRCODE = '23514';
  END IF;

  IF TG_OP='INSERT' THEN
    NEW.avaliacao_modelo_snapshot:=internal.raa_offering_model_contract_v1(NEW.escola_id,NEW.curso_matriz_id);
    NEW.modelo_avaliacao_id:=(NEW.avaliacao_modelo_snapshot->>'modelo_id')::uuid;
  END IF;
  RETURN NEW;
END;
$function$
;
-- All existing INSERT paths (install/publish, trigger fill, generation,
-- cloning, manual materialization) already call the identity trigger.
-- No retrofit or UPDATE of legacy offerings.
CREATE FUNCTION internal.raa_offering_snapshot_guard_v1() RETURNS trigger
LANGUAGE plpgsql SET search_path='' AS $$
BEGIN
 IF OLD.avaliacao_modelo_snapshot IS NOT NULL AND
    (NEW.escola_id,NEW.turma_id) IS DISTINCT FROM (OLD.escola_id,OLD.turma_id)
 THEN RAISE EXCEPTION 'RAA_OFFERING_MODEL_IMMUTABLE' USING ERRCODE='23514'; END IF;
 IF OLD.avaliacao_modelo_snapshot IS NOT NULL AND NEW.curso_matriz_id IS DISTINCT FROM OLD.curso_matriz_id
 AND NOT EXISTS(SELECT 1 FROM public.curso_matriz om JOIN public.curso_matriz nm ON nm.id=NEW.curso_matriz_id AND nm.escola_id=om.escola_id
   WHERE om.id=OLD.curso_matriz_id AND om.escola_id=OLD.escola_id
   AND (to_jsonb(om)-ARRAY['id','curso_curriculo_id','created_at','ordem'])
     IS NOT DISTINCT FROM (to_jsonb(nm)-ARRAY['id','curso_curriculo_id','created_at','ordem']))
 THEN RAISE EXCEPTION 'RAA_OFFERING_MODEL_IMMUTABLE' USING ERRCODE='23514'; END IF;
 IF NEW.avaliacao_modelo_snapshot IS DISTINCT FROM OLD.avaliacao_modelo_snapshot
 OR (OLD.avaliacao_modelo_snapshot IS NOT NULL AND NEW.modelo_avaliacao_id IS DISTINCT FROM OLD.modelo_avaliacao_id)
 THEN RAISE EXCEPTION 'RAA_OFFERING_MODEL_IMMUTABLE' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION internal.raa_offering_snapshot_guard_v1() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER raa_offering_snapshot_guard_v1 BEFORE UPDATE ON public.turma_disciplinas
 FOR EACH ROW EXECUTE FUNCTION internal.raa_offering_snapshot_guard_v1();

-- Publication calls this existing generator after synchronization. Only the
-- quarterly generator is modified; never create MAC/NPP/NPT for a new stage
-- or an unclassified technical offering. Existing assessments are untouched.
CREATE OR REPLACE FUNCTION public.curriculo_create_avaliacoes_for_turmas(p_escola_id uuid, p_curso_id uuid, p_ano_letivo_id uuid, p_classe_id uuid DEFAULT NULL::uuid)
 RETURNS integer
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'public', 'extensions'
AS $function$
DECLARE v_school uuid:=public.current_tenant_escola_id(); v_rows integer;
BEGIN
  IF v_school IS NULL OR p_escola_id IS DISTINCT FROM v_school OR NOT coalesce(
    public.user_has_role_in_school(v_school,ARRAY['admin_escola','admin','admin_financeiro','admin_secretaria','diretor','super_admin','global_admin']),false)
  THEN RAISE EXCEPTION 'ACADEMIC_CONTEXT_FORBIDDEN' USING ERRCODE='42501'; END IF;
  IF NOT EXISTS(SELECT 1 FROM public.anos_letivos y WHERE y.id=p_ano_letivo_id AND y.escola_id=v_school)
  THEN RAISE EXCEPTION 'ASSESSMENT_ACADEMIC_CONTEXT_INVALID' USING ERRCODE='23514'; END IF;
  IF EXISTS(
    SELECT 1 FROM public.turma_disciplinas td
    JOIN public.turmas t ON t.id=td.turma_id AND t.escola_id=td.escola_id
    JOIN public.curso_matriz cm ON cm.id=td.curso_matriz_id AND cm.escola_id=td.escola_id AND cm.ativo
    JOIN public.curso_curriculos cc ON cc.id=cm.curso_curriculo_id AND cc.escola_id=cm.escola_id AND cc.status='published'
      AND cc.ano_letivo_id=p_ano_letivo_id
    WHERE t.escola_id=v_school AND t.curso_id=p_curso_id AND t.ano_letivo_id=p_ano_letivo_id
      AND (p_classe_id IS NULL OR t.classe_id=p_classe_id)
    GROUP BY td.turma_id,cm.disciplina_id HAVING count(*)>1
  ) THEN RAISE EXCEPTION 'ASSESSMENT_OFFERING_AMBIGUOUS' USING ERRCODE='23514'; END IF;
  WITH base AS (
    SELECT td.id AS turma_disciplina_id,y.ano,unnest(coalesce(td.periodos_ativos,ARRAY[1,2,3])) AS trimestre
    FROM public.turma_disciplinas td
    JOIN public.turmas t ON t.id=td.turma_id AND t.escola_id=td.escola_id AND t.session_id=t.ano_letivo_id
    JOIN public.anos_letivos y ON y.id=t.ano_letivo_id AND y.escola_id=t.escola_id AND y.ano=t.ano_letivo
    JOIN public.curso_matriz cm ON cm.id=td.curso_matriz_id AND cm.escola_id=td.escola_id
      AND cm.curso_id=t.curso_id AND cm.classe_id=t.classe_id AND cm.ativo
    JOIN public.curso_curriculos cc ON cc.id=cm.curso_curriculo_id AND cc.escola_id=td.escola_id AND cc.curso_id=t.curso_id
      AND (cc.classe_id IS NULL OR cc.classe_id=t.classe_id) AND cc.ano_letivo_id=y.id AND cc.status='published'
    WHERE td.escola_id=v_school AND t.curso_id=p_curso_id AND y.id=p_ano_letivo_id
      AND (p_classe_id IS NULL OR t.classe_id=p_classe_id)
      AND CASE WHEN td.avaliacao_modelo_snapshot IS NOT NULL THEN td.avaliacao_modelo_snapshot->>'tipo'='trimestral'
        ELSE internal.raa_offering_assessment_type_v1(v_school,cm.id)='trimestral' END
  ), periodos AS (
    SELECT id,numero FROM public.periodos_letivos WHERE escola_id=v_school AND ano_letivo_id=p_ano_letivo_id AND tipo='TRIMESTRE'
  ), tipos AS (SELECT unnest(ARRAY['MAC','NPP','NPT']) tipo)
  INSERT INTO public.avaliacoes(escola_id,turma_disciplina_id,periodo_letivo_id,ano_letivo,trimestre,nome,tipo,peso,nota_max)
  SELECT v_school,base.turma_disciplina_id,p.id,base.ano,base.trimestre,k.tipo,k.tipo,1,20
  FROM base JOIN periodos p ON p.numero=base.trimestre CROSS JOIN tipos k
  ON CONFLICT(escola_id,turma_disciplina_id,ano_letivo,trimestre,tipo) DO NOTHING;
  GET DIAGNOSTICS v_rows=ROW_COUNT;
  RETURN v_rows;
END $function$
;
COMMIT;
