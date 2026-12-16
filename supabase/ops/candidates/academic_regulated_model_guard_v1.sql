-- Candidate only: regulatory policy guard. No data updates, no historical replay.
-- Existing marked active offerings are affirmative evidence of applicability.
-- This is NOT a classifier for an unmarked school/year or a new official model.
BEGIN;
SET LOCAL lock_timeout='3s';
CREATE FUNCTION internal.academic_regulated_scope_v1(p_school uuid,p_course uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $scope$
 SELECT EXISTS (
  SELECT 1 FROM public.turmas t
  JOIN public.anos_letivos y ON y.id=t.session_id AND y.escola_id=t.escola_id
  JOIN public.turma_disciplinas td ON td.turma_id=t.id AND td.escola_id=t.escola_id
  WHERE t.escola_id=p_school AND (p_course IS NULL OR t.curso_id=p_course)
    AND t.ano_letivo_id=y.id AND t.ano_letivo=y.ano
    AND y.ativo IS TRUE AND y.arquivado_em IS NULL
    AND coalesce(td.avaliacao_modelo_snapshot->'formula' ? 'raa_106_26_periods',false)
 )
$scope$;
REVOKE ALL ON FUNCTION internal.academic_regulated_scope_v1(uuid,uuid)
 FROM PUBLIC,anon,authenticated,service_role,klasse_curriculum_writer;

-- A marked model is not a school-editable template. A school-wide quarterly
-- default also cannot be changed where it could override a regulated scope.
-- Triggers cover the existing preference/default RPCs and direct table DML.
CREATE FUNCTION internal.academic_regulated_model_guard_v1()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $guard$
DECLARE old_marked boolean:=false; new_marked boolean:=false;
BEGIN
 IF TG_OP<>'INSERT' THEN
  old_marked:=coalesce(OLD.formula ? 'raa_106_26_periods',false) OR coalesce(OLD.regras ? 'raa_profile',false);
 END IF;
 IF TG_OP<>'DELETE' THEN
  new_marked:=coalesce(NEW.formula ? 'raa_106_26_periods',false) OR coalesce(NEW.regras ? 'raa_profile',false);
 END IF;
 IF TG_OP='UPDATE' AND
   (NEW.escola_id,NEW.curso_id,NEW.tipo,NEW.nome,NEW.is_default,NEW.componentes,NEW.formula,NEW.regras)
    IS NOT DISTINCT FROM
   (OLD.escola_id,OLD.curso_id,OLD.tipo,OLD.nome,OLD.is_default,OLD.componentes,OLD.formula,OLD.regras)
 THEN RETURN NEW; END IF;
 IF old_marked OR new_marked THEN
  RAISE EXCEPTION 'ACADEMIC_REGULATED_MODEL_IMMUTABLE' USING ERRCODE='42501';
 END IF;
 IF TG_OP<>'INSERT' THEN
  IF OLD.tipo='trimestral' AND OLD.escola_id IS NOT NULL
    AND internal.academic_regulated_scope_v1(OLD.escola_id,OLD.curso_id)
  THEN RAISE EXCEPTION 'ACADEMIC_REGULATED_MODEL_IMMUTABLE' USING ERRCODE='42501'; END IF;
 END IF;
 IF TG_OP<>'DELETE' THEN
  IF NEW.tipo='trimestral' AND NEW.escola_id IS NOT NULL
    AND internal.academic_regulated_scope_v1(NEW.escola_id,NEW.curso_id)
  THEN RAISE EXCEPTION 'ACADEMIC_REGULATED_MODEL_IMMUTABLE' USING ERRCODE='42501'; END IF;
 END IF;
 IF TG_OP='DELETE' THEN RETURN OLD; END IF;
 RETURN NEW;
END $guard$;
REVOKE ALL ON FUNCTION internal.academic_regulated_model_guard_v1()
 FROM PUBLIC,anon,authenticated,service_role,klasse_curriculum_writer;
CREATE TRIGGER academic_regulated_model_guard_v1
 BEFORE INSERT OR UPDATE OR DELETE ON public.modelos_avaliacao
 FOR EACH ROW EXECUTE FUNCTION internal.academic_regulated_model_guard_v1();

CREATE FUNCTION internal.academic_regulated_preferences_guard_v1()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $guard$
BEGIN
 -- INSERT ... ON CONFLICT invokes BEFORE INSERT even for an unchanged
 -- model. Permit only a matching existing config; BEFORE UPDATE still
 -- checks the actual proposed update.
 IF TG_OP='INSERT' AND EXISTS(SELECT 1 FROM public.configuracoes_escola c
   WHERE c.escola_id=NEW.escola_id AND (c.modelo_avaliacao,c.avaliacao_config)
   IS NOT DISTINCT FROM (NEW.modelo_avaliacao,NEW.avaliacao_config))
 THEN RETURN NEW; END IF;
 -- Ordinary attendance/progression saves must not require a model mutation.
 IF TG_OP='UPDATE' AND (NEW.escola_id,NEW.modelo_avaliacao,NEW.avaliacao_config)
   IS NOT DISTINCT FROM (OLD.escola_id,OLD.modelo_avaliacao,OLD.avaliacao_config)
 THEN RETURN NEW; END IF;
 IF TG_OP<>'INSERT' THEN
  IF internal.academic_regulated_scope_v1(OLD.escola_id,NULL) THEN
   RAISE EXCEPTION 'ACADEMIC_REGULATED_MODEL_IMMUTABLE' USING ERRCODE='42501'; END IF;
 END IF;
 IF TG_OP<>'DELETE' THEN
  IF internal.academic_regulated_scope_v1(NEW.escola_id,NULL) THEN
   RAISE EXCEPTION 'ACADEMIC_REGULATED_MODEL_IMMUTABLE' USING ERRCODE='42501'; END IF;
 END IF;
 IF TG_OP='DELETE' THEN RETURN OLD; END IF;
 RETURN NEW;
END $guard$;
REVOKE ALL ON FUNCTION internal.academic_regulated_preferences_guard_v1()
 FROM PUBLIC,anon,authenticated,service_role,klasse_curriculum_writer;
CREATE TRIGGER academic_regulated_preferences_guard_v1
 BEFORE INSERT OR UPDATE OR DELETE ON public.configuracoes_escola
 FOR EACH ROW EXECUTE FUNCTION internal.academic_regulated_preferences_guard_v1();
COMMIT;
