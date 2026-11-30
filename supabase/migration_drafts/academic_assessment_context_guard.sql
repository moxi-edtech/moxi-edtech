-- Candidate: promote to a CLI-created migration only after full-schema
-- verification and review of historical grade consumers. No data rewrites here.
BEGIN;
SET LOCAL lock_timeout='5s';
CREATE SCHEMA IF NOT EXISTS internal;

-- Integrity checks only, not an API or authorization bypass. The existing
-- invoker consistency trigger, FK constraints and RLS remain in force.
CREATE FUNCTION internal.guard_assessment_academic_context()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE v_year uuid; v_number integer; v_session uuid;
  v_period_year uuid; v_period_number integer; v_period_type text;
BEGIN
  IF current_setting('role',true)='authenticated'
    AND (auth.uid() IS NULL OR NOT coalesce(public.has_access_to_escola(NEW.escola_id),false))
  THEN RAISE EXCEPTION 'ACADEMIC_CONTEXT_FORBIDDEN' USING ERRCODE='42501'; END IF;
  -- A shared lock conflicts with a parent's identity update, not with another
  -- assessment writer. Lock both FK parents and the academic-year identity.
  SELECT t.ano_letivo_id,y.ano,t.session_id INTO v_year,v_number,v_session
  FROM public.turma_disciplinas td
  JOIN public.turmas t ON t.id=td.turma_id AND t.escola_id=td.escola_id
  JOIN public.anos_letivos y ON y.id=t.ano_letivo_id AND y.escola_id=t.escola_id AND y.ano=t.ano_letivo
  WHERE td.id=NEW.turma_disciplina_id AND td.escola_id=NEW.escola_id
  FOR SHARE OF td,t,y;
  IF NOT FOUND OR v_year IS NULL OR v_session IS DISTINCT FROM v_year THEN
    RAISE EXCEPTION 'ASSESSMENT_ACADEMIC_CONTEXT_INVALID' USING ERRCODE='23514';
  END IF;
  SELECT p.ano_letivo_id,p.numero,p.tipo::text INTO v_period_year,v_period_number,v_period_type
  FROM public.periodos_letivos p WHERE p.id=NEW.periodo_letivo_id AND p.escola_id=NEW.escola_id FOR SHARE;
  IF NOT FOUND OR v_period_year IS DISTINCT FROM v_year OR NEW.ano_letivo IS DISTINCT FROM v_number
    OR (v_period_type='TRIMESTRE' AND NEW.trimestre IS DISTINCT FROM v_period_number)
  THEN RAISE EXCEPTION 'ASSESSMENT_ACADEMIC_CONTEXT_INVALID' USING ERRCODE='23514'; END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION internal.guard_assessment_academic_context() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER trg_00_assessment_academic_context
BEFORE INSERT OR UPDATE OF escola_id,turma_disciplina_id,periodo_letivo_id,ano_letivo,trimestre
ON public.avaliacoes FOR EACH ROW EXECUTE FUNCTION internal.guard_assessment_academic_context();

-- Protect the reverse direction too. A previously validated assessment must
-- not become inconsistent when somebody changes its parent identity.
-- At read committed a VOLATILE trigger sees a child that committed while
-- the row update waited. Higher isolation is rejected on identity changes;
-- ordinary edits (dates, labels, status) remain permitted.
CREATE FUNCTION internal.guard_assessment_parent_identity()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE v_changed boolean := false; v_referenced boolean := false;
BEGIN
  IF TG_TABLE_NAME='turmas' THEN
    v_changed:=(NEW.escola_id,NEW.ano_letivo_id,NEW.session_id,NEW.ano_letivo)
      IS DISTINCT FROM (OLD.escola_id,OLD.ano_letivo_id,OLD.session_id,OLD.ano_letivo);
  ELSIF TG_TABLE_NAME='turma_disciplinas' THEN
    v_changed:=(NEW.escola_id,NEW.turma_id) IS DISTINCT FROM (OLD.escola_id,OLD.turma_id);
  ELSIF TG_TABLE_NAME='periodos_letivos' THEN
    v_changed:=(NEW.escola_id,NEW.ano_letivo_id,NEW.tipo,NEW.numero)
      IS DISTINCT FROM (OLD.escola_id,OLD.ano_letivo_id,OLD.tipo,OLD.numero);
  ELSIF TG_TABLE_NAME='anos_letivos' THEN
    v_changed:=(NEW.escola_id,NEW.ano) IS DISTINCT FROM (OLD.escola_id,OLD.ano);
  ELSE RAISE EXCEPTION 'ACADEMIC_PARENT_INVALID';
  END IF;
  IF NOT v_changed THEN RETURN NEW; END IF;
  IF current_setting('role',true)='authenticated'
    AND (auth.uid() IS NULL OR NOT coalesce(public.has_access_to_escola(OLD.escola_id),false)
      OR NOT coalesce(public.has_access_to_escola(NEW.escola_id),false))
  THEN RAISE EXCEPTION 'ACADEMIC_CONTEXT_FORBIDDEN' USING ERRCODE='42501'; END IF;
  IF current_setting('transaction_isolation')<>'read committed' THEN
    RAISE EXCEPTION 'ACADEMIC_CONTEXT_RETRY' USING ERRCODE='40001'; END IF;
  IF TG_TABLE_NAME='turmas' THEN
    SELECT EXISTS(SELECT 1 FROM public.turma_disciplinas td JOIN public.avaliacoes a
      ON a.turma_disciplina_id=td.id AND a.escola_id=td.escola_id
      WHERE td.escola_id=OLD.escola_id AND td.turma_id=OLD.id) INTO v_referenced;
  ELSIF TG_TABLE_NAME='turma_disciplinas' THEN
    SELECT EXISTS(SELECT 1 FROM public.avaliacoes a WHERE a.escola_id=OLD.escola_id AND a.turma_disciplina_id=OLD.id) INTO v_referenced;
  ELSIF TG_TABLE_NAME='periodos_letivos' THEN
    SELECT EXISTS(SELECT 1 FROM public.avaliacoes a WHERE a.periodo_letivo_id=OLD.id) INTO v_referenced;
  ELSE
    SELECT EXISTS(SELECT 1 FROM public.turmas t WHERE t.escola_id=OLD.escola_id AND t.ano_letivo_id=OLD.id)
      OR EXISTS(SELECT 1 FROM public.periodos_letivos p WHERE p.escola_id=OLD.escola_id AND p.ano_letivo_id=OLD.id) INTO v_referenced;
  END IF;
  IF v_referenced THEN RAISE EXCEPTION 'ASSESSMENT_PARENT_IDENTITY_IN_USE' USING ERRCODE='23514'; END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION internal.guard_assessment_parent_identity() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER trg_assessment_parent_class BEFORE UPDATE OF escola_id,ano_letivo_id,session_id,ano_letivo ON public.turmas
FOR EACH ROW EXECUTE FUNCTION internal.guard_assessment_parent_identity();
CREATE TRIGGER trg_assessment_parent_offering BEFORE UPDATE OF escola_id,turma_id ON public.turma_disciplinas
FOR EACH ROW EXECUTE FUNCTION internal.guard_assessment_parent_identity();
CREATE TRIGGER trg_assessment_parent_period BEFORE UPDATE OF escola_id,ano_letivo_id,tipo,numero ON public.periodos_letivos
FOR EACH ROW EXECUTE FUNCTION internal.guard_assessment_parent_identity();
CREATE TRIGGER trg_assessment_parent_year BEFORE UPDATE OF escola_id,ano ON public.anos_letivos
FOR EACH ROW EXECUTE FUNCTION internal.guard_assessment_parent_identity();

-- Preserve the existing RPC signature/privileges and the existing MAC/NPP/NPT
-- generator contract; narrow the source to the exact published offering.
CREATE OR REPLACE FUNCTION public.curriculo_create_avaliacoes_for_turmas(
  p_escola_id uuid,p_curso_id uuid,p_ano_letivo_id uuid,p_classe_id uuid DEFAULT NULL)
RETURNS integer LANGUAGE plpgsql SECURITY INVOKER SET search_path='pg_catalog','public','extensions' AS $$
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
  ), periodos AS (
    SELECT id,numero FROM public.periodos_letivos WHERE escola_id=v_school AND ano_letivo_id=p_ano_letivo_id AND tipo='TRIMESTRE'
  ), tipos AS (SELECT unnest(ARRAY['MAC','NPP','NPT']) tipo)
  INSERT INTO public.avaliacoes(escola_id,turma_disciplina_id,periodo_letivo_id,ano_letivo,trimestre,nome,tipo,peso,nota_max)
  SELECT v_school,base.turma_disciplina_id,p.id,base.ano,base.trimestre,k.tipo,k.tipo,1,20
  FROM base JOIN periodos p ON p.numero=base.trimestre CROSS JOIN tipos k
  ON CONFLICT(escola_id,turma_disciplina_id,ano_letivo,trimestre,tipo) DO NOTHING;
  GET DIAGNOSTICS v_rows=ROW_COUNT;
  RETURN v_rows;
END $$;
COMMIT;
