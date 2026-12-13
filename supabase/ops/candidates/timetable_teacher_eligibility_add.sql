-- Incremental candidate only. No historical replay or new grants.
BEGIN;
DO $patch$
DECLARE
  v_def text;
  v_input text := $old$  IF p_details IS NULL OR jsonb_typeof(p_details) <> 'object'$old$;
  v_mode text := $new$  IF p_details ? 'eligibility_add' THEN
    IF current_setting('role',true) IS DISTINCT FROM 'authenticated'
       OR public.klasse_auth_session_live() IS DISTINCT FROM true
       OR p_escola_id IS DISTINCT FROM public.current_tenant_escola_id()
       OR jsonb_typeof(p_details) <> 'object'
       OR (SELECT count(*) FROM jsonb_object_keys(p_details)) <> 4
       OR p_details->>'eligibility_add' IS DISTINCT FROM 'true'
       OR cardinality(v_skill_ids) <> 0
       OR NOT (p_details ?& ARRAY['eligibility_add','turma_id','year_id','matrix_id']) THEN
      RAISE EXCEPTION 'UPDATE_TEACHER_INVALID_INPUT';
    END IF;
    PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('klasse:teacher-assign:'||p_escola_id::text,0));
    SELECT t.id INTO v_teacher_id FROM public.teachers t
     WHERE t.escola_id=p_escola_id AND t.profile_id=p_profile_id
     AND EXISTS(SELECT 1 FROM public.escola_users eu WHERE eu.escola_id=p_escola_id AND eu.user_id=p_profile_id AND eu.papel='professor' AND eu.tenant_type='k12')
     AND EXISTS(SELECT 1 FROM public.professores pr WHERE pr.escola_id=p_escola_id AND pr.profile_id=p_profile_id)
     FOR UPDATE OF t;
    IF v_teacher_id IS NULL THEN RAISE EXCEPTION 'UPDATE_TEACHER_NOT_FOUND'; END IF;
    DECLARE v_catalog uuid; v_shift text;
    BEGIN
      SELECT cm.disciplina_id, CASE upper(tu.turno) WHEN 'M' THEN 'Manhã' WHEN 'T' THEN 'Tarde' WHEN 'N' THEN 'Noite' END
       INTO STRICT v_catalog,v_shift
      FROM public.turmas tu
      JOIN public.anos_letivos a ON a.id=tu.session_id AND a.escola_id=tu.escola_id AND a.ativo
      JOIN public.turma_disciplinas td ON td.escola_id=tu.escola_id AND td.turma_id=tu.id
      JOIN public.curso_matriz cm ON cm.id=td.curso_matriz_id AND cm.escola_id=tu.escola_id
      JOIN public.curso_curriculos cc ON cc.id=cm.curso_curriculo_id AND cc.escola_id=tu.escola_id AND cc.status='published' AND cc.ano_letivo_id=a.id
      JOIN public.disciplinas_catalogo dc ON dc.id=cm.disciplina_id AND dc.escola_id=tu.escola_id
      WHERE tu.escola_id=p_escola_id AND tu.id=(p_details->>'turma_id')::uuid
       AND a.id=(p_details->>'year_id')::uuid AND cm.id=(p_details->>'matrix_id')::uuid
       AND tu.ano_letivo_id=a.id AND tu.ano_letivo=a.ano AND a.arquivado_em IS NULL
       AND tu.status_validacao='ativo' AND tu.status_fecho='ABERTO'
       AND cc_security.allowed_turma(p_escola_id,tu.id,tu.ano_letivo)
       AND cm.ativo IS TRUE AND cm.entra_no_horario IS TRUE
      FOR SHARE OF tu,td,cm,cc,a;
      IF v_shift IS NULL OR v_catalog IS NULL THEN RAISE EXCEPTION 'UPDATE_TEACHER_INVALID_INPUT'; END IF;
      -- Add only the confirmed academic competency and shift. No identity,
      -- workload, contract, other skills or availability are removed.
      UPDATE public.teachers t SET turnos_disponiveis=ARRAY(
        SELECT DISTINCT x FROM unnest(coalesce(t.turnos_disponiveis,ARRAY[]::text[])||ARRAY[v_shift]) x ORDER BY x
      ),updated_by=auth.uid() WHERE t.id=v_teacher_id AND t.escola_id=p_escola_id;
      INSERT INTO public.teacher_skills(escola_id,teacher_id,disciplina_id)
      SELECT p_escola_id,v_teacher_id,v_catalog
      WHERE NOT EXISTS(SELECT 1 FROM public.teacher_skills sk WHERE sk.escola_id=p_escola_id AND sk.teacher_id=v_teacher_id AND sk.disciplina_id=v_catalog);
    END;
    RETURN;
  END IF;
  IF p_details IS NULL OR jsonb_typeof(p_details) <> 'object'$new$;
BEGIN
 SELECT pg_get_functiondef('public.update_teacher_details_atomic(uuid,uuid,jsonb,uuid[])'::regprocedure) INTO v_def;
 IF md5(v_def) <> '011dd7e88f5263ba95bfdd74194c42ea' THEN RAISE EXCEPTION 'TEACHER_ELIGIBILITY_BASELINE_MISMATCH'; END IF;
 IF strpos(v_def,v_input)=0 THEN RAISE EXCEPTION 'TEACHER_ELIGIBILITY_ANCHOR_MISSING'; END IF;
 EXECUTE replace(v_def,v_input,v_mode);
END $patch$;
COMMIT;
