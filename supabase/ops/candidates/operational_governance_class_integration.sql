-- Integrate the saved next-year plan into the existing structure-clone authority.
-- Never copy source-year curriculum/teacher links when a reviewed plan exists.
BEGIN;
SET LOCAL lock_timeout='5s';
ALTER TABLE public.school_next_year_class_plans
 ADD COLUMN applied_rev integer,
 ADD COLUMN applied_at timestamptz,
 ADD CONSTRAINT school_class_plan_applied_revision CHECK (
   (applied_rev IS NULL AND applied_at IS NULL) OR
   (applied_rev=rev AND applied_at IS NOT NULL)
 );
REVOKE ALL ON public.school_next_year_class_plans FROM PUBLIC,anon,authenticated,service_role;

-- The draft writer and clone now share the school lock; an applied plan is immutable.
DO $patch_plan$
DECLARE v text; n text; b text;
BEGIN
 SELECT pg_get_functiondef(oid),prosrc INTO STRICT v,b FROM pg_proc WHERE oid='public.school_next_year_class_plan(uuid,integer,integer,jsonb)'::regprocedure;
 IF md5(b)<>'987c8452d8f0ee7ff8f1de398e75a5e6' THEN RAISE EXCEPTION 'PLAN_SOURCE_DRIFT'; END IF;
 n:=replace(v,'  -- This draft may exist before the new academic year is configured.',
 '  IF p_rev IS NOT NULL OR p_turmas IS NOT NULL THEN
    PERFORM 1 FROM public.escolas WHERE id=p_escola_id FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION ''PLAN_FORBIDDEN'' USING ERRCODE=''42501''; END IF;
  END IF;
  -- This draft may exist before the new academic year is configured.');
 IF n=v THEN RAISE EXCEPTION 'PLAN_WRITER_SOURCE_DRIFT'; END IF;
 v:=n;
 n:=replace(v,'''turmas'', coalesce(v_plan.turmas,''[]''::jsonb))','''turmas'', coalesce(v_plan.turmas,''[]''::jsonb), ''applied_rev'',v_plan.applied_rev)');
 IF n=v THEN RAISE EXCEPTION 'PLAN_READER_SOURCE_DRIFT'; END IF;
 v:=n;
 n:=replace(v,'AND rev = p_rev','AND rev = p_rev AND applied_rev IS NULL');
 IF n=v THEN RAISE EXCEPTION 'PLAN_REVISION_SOURCE_DRIFT'; END IF;
 EXECUTE n;
END $patch_plan$;

CREATE FUNCTION public.klasse_materialize_next_year_class_plan_v1(
 p_escola_id uuid,p_source uuid,p_target uuid,p_target_year integer
) RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
DECLARE
 v_plan public.school_next_year_class_plans%ROWTYPE;
 v_class public.classes%ROWTYPE; v_dest public.classes%ROWTYPE;
 v_turma public.turmas%ROWTYPE; v_row jsonb; v_shift text;
 v_curriculum uuid; v_name text; v_room text; v_capacity integer;
 v_created integer:=0; v_reused integer:=0; v_subjects integer:=0;
 v_seen uuid[]:=ARRAY[]::uuid[];
BEGIN
 SELECT * INTO STRICT v_plan FROM public.school_next_year_class_plans
 WHERE escola_id=p_escola_id AND ano_letivo=p_target_year FOR UPDATE;
 IF jsonb_array_length(v_plan.turmas)=0 THEN RAISE EXCEPTION 'PLAN_EMPTY' USING ERRCODE='PT409'; END IF;
 FOR v_row IN SELECT value FROM jsonb_array_elements(v_plan.turmas) LOOP
  SELECT * INTO STRICT v_class FROM public.classes WHERE id=(v_row->>'classe_id')::uuid AND escola_id=p_escola_id FOR SHARE;
  IF v_class.ano_letivo_id IS NULL OR v_class.ano_letivo_id=p_target THEN
   v_dest:=v_class;
  ELSIF v_class.ano_letivo_id=p_source THEN
   -- Match only an exact course/class identity in the destination; never guess.
   SELECT * INTO STRICT v_dest FROM public.classes WHERE escola_id=p_escola_id AND ano_letivo_id=p_target
   AND curso_id=v_class.curso_id AND numero IS NOT DISTINCT FROM v_class.numero
   AND lower(btrim(nome))=lower(btrim(v_class.nome)) FOR SHARE;
  ELSE RAISE EXCEPTION 'PLAN_CLASS_SCOPE_CHANGED' USING ERRCODE='PT409';
  END IF;
  SELECT cc.id INTO STRICT v_curriculum FROM public.curso_curriculos cc
  WHERE cc.escola_id=p_escola_id AND cc.ano_letivo_id=p_target AND cc.curso_id=v_dest.curso_id
  AND cc.classe_id=v_dest.id AND cc.status='published' FOR SHARE;
  IF NOT EXISTS(SELECT 1 FROM public.curso_matriz cm WHERE cm.escola_id=p_escola_id AND cm.curso_curriculo_id=v_curriculum
   AND cm.curso_id=v_dest.curso_id AND cm.classe_id=v_dest.id AND cm.ativo)
  THEN RAISE EXCEPTION 'PLAN_CURRICULUM_REQUIRED' USING ERRCODE='PT409'; END IF;
  v_shift:=CASE v_row->>'turno' WHEN 'Manhã' THEN 'M' WHEN 'Tarde' THEN 'T' WHEN 'Noite' THEN 'N' END;
  v_name:=btrim(v_row->>'nome'); v_room:=nullif(btrim(v_row->>'sala'),''); v_capacity:=(v_row->>'vagas')::int;
  IF (SELECT count(*) FROM public.turmas t WHERE t.escola_id=p_escola_id AND t.session_id=p_target
       AND t.classe_id=v_dest.id AND t.turno=v_shift AND lower(btrim(t.nome))=lower(v_name))>1
  THEN RAISE EXCEPTION 'PLAN_TURMA_AMBIGUOUS' USING ERRCODE='PT409'; END IF;
  SELECT * INTO v_turma FROM public.turmas t WHERE t.escola_id=p_escola_id AND t.session_id=p_target
    AND t.classe_id=v_dest.id AND t.turno=v_shift AND lower(btrim(t.nome))=lower(v_name) FOR UPDATE;
  IF FOUND THEN
   IF v_turma.ano_letivo_id IS DISTINCT FROM p_target OR v_turma.ano_letivo IS DISTINCT FROM p_target_year
   OR v_turma.curso_id IS DISTINCT FROM v_dest.curso_id OR v_turma.status_validacao IS DISTINCT FROM 'ativo'
   OR v_turma.capacidade_maxima IS DISTINCT FROM v_capacity OR nullif(btrim(v_turma.sala),'') IS DISTINCT FROM v_room
   THEN RAISE EXCEPTION 'PLAN_EXISTING_TURMA_DIVERGENCE' USING ERRCODE='PT409'; END IF;
   v_reused:=v_reused+1;
  ELSE
   -- Same canonical table and installed class/curriculum hydration triggers as the existing clone.
   INSERT INTO public.turmas(escola_id,curso_id,classe_id,ano_letivo,session_id,ano_letivo_id,nome,turno,capacidade_maxima,status_validacao,sala)
   VALUES(p_escola_id,v_dest.curso_id,v_dest.id,p_target_year,p_target,p_target,v_name,v_shift,v_capacity,'ativo',v_room)
   RETURNING * INTO v_turma;
   v_created:=v_created+1;
  END IF;
  IF v_turma.id=ANY(v_seen) THEN RAISE EXCEPTION 'PLAN_DUPLICATE_DESTINATION' USING ERRCODE='PT409'; END IF;
  v_seen:=array_append(v_seen,v_turma.id);
  -- Fail closed if the installed hydration did not produce the target curriculum.
  IF EXISTS(SELECT 1 FROM public.turma_disciplinas td LEFT JOIN public.curso_matriz cm ON cm.id=td.curso_matriz_id
   WHERE td.escola_id=p_escola_id AND td.turma_id=v_turma.id
   AND (cm.escola_id IS DISTINCT FROM p_escola_id OR cm.curso_curriculo_id IS DISTINCT FROM v_curriculum))
  OR EXISTS(SELECT 1 FROM public.curso_matriz cm WHERE cm.escola_id=p_escola_id AND cm.curso_curriculo_id=v_curriculum
    AND cm.ativo AND NOT EXISTS(SELECT 1 FROM public.turma_disciplinas td WHERE td.escola_id=p_escola_id
      AND td.turma_id=v_turma.id AND td.curso_matriz_id=cm.id))
  THEN RAISE EXCEPTION 'PLAN_TARGET_HYDRATION_INCOMPLETE' USING ERRCODE='PT409'; END IF;
  v_subjects:=v_subjects+(SELECT count(*) FROM public.turma_disciplinas WHERE escola_id=p_escola_id AND turma_id=v_turma.id);
 END LOOP;
 IF EXISTS(SELECT 1 FROM public.turmas t WHERE t.escola_id=p_escola_id AND t.session_id=p_target
   AND t.status_validacao='ativo' AND NOT(t.id=ANY(v_seen)))
 THEN RAISE EXCEPTION 'PLAN_UNREVIEWED_EXISTING_TURMAS' USING ERRCODE='PT409'; END IF;
 IF v_plan.applied_rev IS NULL THEN
  UPDATE public.school_next_year_class_plans SET applied_rev=rev,applied_at=now()
  WHERE escola_id=p_escola_id AND ano_letivo=p_target_year AND rev=v_plan.rev;
  INSERT INTO public.audit_logs(escola_id,actor_id,action,entity,entity_id,portal,details)
  VALUES(p_escola_id,auth.uid(),'NEXT_YEAR_CLASS_PLAN_APPLIED','anos_letivos',p_target::text,'admin',
    jsonb_build_object('revision',v_plan.rev,'created',v_created,'reused',v_reused,'turma_ids',to_jsonb(v_seen)));
 END IF;
 RETURN jsonb_build_object('created',v_created,'reused',v_reused,'subjects',v_subjects,'revision',v_plan.rev);
EXCEPTION WHEN no_data_found OR too_many_rows THEN
 RAISE EXCEPTION 'PLAN_CLASS_OR_CURRICULUM_REVIEW_REQUIRED' USING ERRCODE='PT409';
END $$;
REVOKE ALL ON FUNCTION public.klasse_materialize_next_year_class_plan_v1(uuid,uuid,uuid,integer) FROM PUBLIC,anon,authenticated,service_role;

-- Byte-check the actually installed clone body; retain existing period and price writers.
DO $clone_patch$
DECLARE v text; b text; a integer; z integer; old_block text; new_block text;
BEGIN
 SELECT pg_get_functiondef(p.oid),p.prosrc INTO STRICT v,b
 FROM pg_proc p WHERE p.oid='public.clone_academic_structure_v1(uuid,uuid,uuid,numeric)'::regprocedure;
 IF md5(b)<>'b2f805e610999e5b744a17c5474cbf9c' THEN RAISE EXCEPTION 'CLONE_STRUCTURE_SOURCE_DRIFT'; END IF;
 a:=strpos(v,'    -- 5. Clonar Turmas'); z:=strpos(v,'    -- 7. Auditoria');
 IF a=0 OR z<=a THEN RAISE EXCEPTION 'CLONE_STRUCTURE_ANCHOR_DRIFT'; END IF;
 old_block:=substring(v from a for z-a);
 new_block:='    IF EXISTS(SELECT 1 FROM public.school_next_year_class_plans p WHERE p.escola_id=p_escola_id AND p.ano_letivo=v_to_ano) THEN
      v_plan_result:=public.klasse_materialize_next_year_class_plan_v1(p_escola_id,p_from_session_id,p_to_session_id,v_to_ano);
      v_count_turmas:=(v_plan_result->>''created'')::int;
      v_count_disciplinas:=(v_plan_result->>''subjects'')::int;
    ELSE
'||old_block||'    END IF;
';
 v:=replace(v,old_block,new_block);
 a:=strpos(v,'    -- 3. Clonar Períodos Letivos'); z:=strpos(v,'    -- 4. Clonar Tabela de Preços');
 IF a=0 OR z<=a THEN RAISE EXCEPTION 'CLONE_PERIOD_ANCHOR_DRIFT'; END IF;
 old_block:=substring(v from a for z-a);
 v:=replace(v,old_block,'    IF v_to_ano<2026 THEN
'||old_block||'    END IF;
');

 v:=replace(v,'    v_to_ano int;','    v_plan_result jsonb;
    v_to_ano int;');
 v:=replace(v,'ARRAY[''admin'', ''admin_escola'']','ARRAY[''admin'', ''admin_escola'', ''diretor'']');
 EXECUTE v;
END $clone_patch$;

CREATE FUNCTION public.klasse_clone_academic_structure_v3(
 p_escola_id uuid,p_from_session_id uuid,p_to_session_id uuid,p_readjust_percent numeric,p_expected_plan_rev integer
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE v_source public.anos_letivos%ROWTYPE; v_target public.anos_letivos%ROWTYPE; v_plan public.school_next_year_class_plans%ROWTYPE; v_result jsonb;
BEGIN
 IF auth.uid() IS NULL OR p_escola_id IS NULL OR public.klasse_auth_session_live() IS DISTINCT FROM true
 OR p_escola_id IS DISTINCT FROM public.current_tenant_escola_id()
 OR NOT EXISTS(SELECT 1 FROM public.escola_users e JOIN public.profiles p ON p.user_id=e.user_id
   WHERE e.escola_id=p_escola_id AND e.user_id=auth.uid() AND e.tenant_type='k12' AND p.deleted_at IS NULL
   AND lower(trim(coalesce(e.papel::text,e.role::text))) IN ('admin','admin_escola','staff_admin','admin_financeiro','diretor'))
 THEN RAISE EXCEPTION 'PLAN_FORBIDDEN' USING ERRCODE='42501'; END IF;
 IF p_expected_plan_rev IS NULL OR p_expected_plan_rev<0 OR p_readjust_percent IS NULL OR p_readjust_percent NOT BETWEEN 0 AND 500
 THEN RAISE EXCEPTION 'PLAN_INPUT_INVALID' USING ERRCODE='22023'; END IF;
 PERFORM 1 FROM public.escolas WHERE id=p_escola_id FOR UPDATE;
 SELECT * INTO STRICT v_source FROM public.anos_letivos WHERE escola_id=p_escola_id AND id=p_from_session_id AND ativo FOR SHARE;
 SELECT * INTO STRICT v_target FROM public.anos_letivos WHERE escola_id=p_escola_id AND id=p_to_session_id AND NOT ativo AND ano=v_source.ano+1 FOR SHARE;
 SELECT * INTO v_plan FROM public.school_next_year_class_plans WHERE escola_id=p_escola_id AND ano_letivo=v_target.ano FOR UPDATE;
 IF v_target.ano>=2026 AND internal.med_year_readiness(p_escola_id,p_to_session_id)->>'ok' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'PLAN_CALENDAR_NOT_READY' USING ERRCODE='PT409'; END IF;
 IF coalesce(v_plan.rev,0)<>p_expected_plan_rev THEN RAISE EXCEPTION 'PLAN_STALE' USING ERRCODE='PT409'; END IF;
 IF v_target.ano>=2026 AND v_plan.rev IS NULL THEN RAISE EXCEPTION 'PLAN_REQUIRED' USING ERRCODE='PT409'; END IF;
 IF v_plan.rev IS NOT NULL THEN
  -- The canonical target curriculum must already be published; do not clone legacy model metadata.
  v_result:=public.clone_academic_structure_v1(p_escola_id,p_from_session_id,p_to_session_id,p_readjust_percent);
 ELSE
  v_result:=public.clone_academic_structure_v2(p_escola_id,p_from_session_id,p_to_session_id,p_readjust_percent);
 END IF;
 IF v_result->>'ok' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'PLAN_PREPARATION_FAILED' USING ERRCODE='PT409'; END IF;
 RETURN v_result||jsonb_build_object('class_plan_revision',v_plan.rev);
EXCEPTION WHEN no_data_found OR too_many_rows THEN
 RAISE EXCEPTION 'PLAN_YEAR_CHANGED' USING ERRCODE='PT409';
END $$;
REVOKE ALL ON FUNCTION public.klasse_clone_academic_structure_v3(uuid,uuid,uuid,numeric,integer) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.klasse_clone_academic_structure_v3(uuid,uuid,uuid,numeric,integer) TO authenticated;
REVOKE ALL ON FUNCTION public.clone_academic_structure_v1(uuid,uuid,uuid,numeric),public.clone_academic_structure_v2(uuid,uuid,uuid,numeric) FROM PUBLIC,anon,authenticated,service_role;
COMMIT;
