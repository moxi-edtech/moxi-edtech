CREATE OR REPLACE FUNCTION public.assign_teacher_regime_atomic(p_escola_id uuid, p_turma_id uuid, p_regime text, p_professor_id uuid DEFAULT NULL::uuid, p_matriz_ids uuid[] DEFAULT NULL::uuid[])
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE v_actor uuid:=(SELECT auth.uid()); v_ano uuid; v_item uuid; v_ids uuid[]; v_total integer:=0;
 v_regime_actual text; v_titular_actual uuid;
BEGIN
 IF v_actor IS NULL OR NOT EXISTS (SELECT 1 FROM public.escola_users eu WHERE eu.escola_id=p_escola_id
    AND eu.user_id=v_actor AND COALESCE(eu.papel,eu.role) IN ('admin','admin_escola','admin_secretaria','admin_secretario','admin_financeiro','diretor','staff_admin','secretaria','secretaria_financeiro'))
 THEN RAISE EXCEPTION 'TEACHER_REGIME_FORBIDDEN'; END IF;
 IF p_regime IS NULL OR p_regime NOT IN ('monodocencia','pluridocencia','misto') THEN RAISE EXCEPTION 'TEACHER_REGIME_INVALID'; END IF;
 PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('klasse:teacher-assign:'||p_escola_id::text,0));
 SELECT a.id INTO v_ano FROM public.anos_letivos a WHERE a.escola_id=p_escola_id AND a.ativo
 ORDER BY a.data_inicio DESC NULLS LAST,a.ano DESC,a.id LIMIT 1;
 SELECT tu.regime_docencia,tu.professor_titular_id INTO v_regime_actual,v_titular_actual
 FROM public.turmas tu WHERE tu.id=p_turma_id AND tu.escola_id=p_escola_id AND tu.session_id=v_ano FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'TEACHER_REGIME_TURMA_INVALID'; END IF;
 IF p_regime='monodocencia' AND v_titular_actual IS NOT NULL AND v_titular_actual IS DISTINCT FROM p_professor_id
 THEN RAISE EXCEPTION 'TEACHER_REGIME_TITULAR_CONFLICT'; END IF;
 -- A partial specialist assignment may extend monodocência into mixed; existing owners still cannot be overwritten.
 IF p_regime='pluridocencia' THEN
   IF p_professor_id IS NOT NULL OR p_matriz_ids IS NOT NULL THEN RAISE EXCEPTION 'TEACHER_REGIME_INVALID'; END IF;
   UPDATE public.turmas SET regime_docencia=p_regime,professor_titular_id=NULL WHERE id=p_turma_id AND escola_id=p_escola_id;
   RETURN 0;
 END IF;
 IF NOT EXISTS(SELECT 1 FROM public.professores pr JOIN public.teachers t ON t.escola_id=pr.escola_id AND t.profile_id=pr.profile_id
   WHERE pr.id=p_professor_id AND pr.escola_id=p_escola_id) THEN RAISE EXCEPTION 'TEACHER_REGIME_PROFESSOR_INVALID'; END IF;
 SELECT array_agg(td.curso_matriz_id ORDER BY td.curso_matriz_id) INTO v_ids
 FROM public.turma_disciplinas td
 JOIN public.turmas tu ON tu.id=td.turma_id AND tu.escola_id=td.escola_id
 JOIN public.curso_matriz cm ON cm.id=td.curso_matriz_id AND cm.escola_id=td.escola_id
   AND cm.curso_id=tu.curso_id AND cm.classe_id=tu.classe_id AND cm.ativo
 JOIN public.curso_curriculos cc ON cc.id=cm.curso_curriculo_id AND cc.escola_id=td.escola_id
   AND cc.ano_letivo_id=v_ano AND cc.status='published'
 WHERE td.escola_id=p_escola_id AND td.turma_id=p_turma_id;
 IF COALESCE(cardinality(v_ids),0)=0 THEN RAISE EXCEPTION 'TEACHER_REGIME_NO_OFFERINGS'; END IF;
 IF p_regime='misto' THEN
   IF COALESCE(cardinality(p_matriz_ids),0)=0 OR cardinality(p_matriz_ids)>100 OR array_position(p_matriz_ids,NULL) IS NOT NULL
       OR NOT p_matriz_ids <@ v_ids THEN RAISE EXCEPTION 'TEACHER_REGIME_INVALID_SUBSET'; END IF;
   v_ids:=ARRAY(SELECT DISTINCT x FROM unnest(p_matriz_ids) x ORDER BY x);
 ELSIF p_matriz_ids IS NOT NULL THEN RAISE EXCEPTION 'TEACHER_REGIME_INVALID_SUBSET'; END IF;
 -- Configure within the same transaction so the single-RPC mono guard is effective.
 -- Subset assignment must not silently downgrade monodocência or replace the titular.
 IF NOT (p_regime='misto' AND v_regime_actual='monodocencia' AND v_titular_actual=p_professor_id) THEN
   UPDATE public.turmas SET regime_docencia=p_regime,
     professor_titular_id=COALESCE(v_titular_actual,p_professor_id)
   WHERE id=p_turma_id AND escola_id=p_escola_id;
 END IF;
 FOREACH v_item IN ARRAY v_ids LOOP
   PERFORM public.assign_professor_turma_disciplina_atomic(p_escola_id,p_turma_id,v_item,p_professor_id,NULL,NULL);
   v_total:=v_total+1;
 END LOOP;
 RETURN v_total;
END
$function$;

CREATE OR REPLACE FUNCTION public.configure_teacher_workload_atomic(p_escola_id uuid, p_professor_id uuid, p_unidade text, p_limite integer, p_contratual_minutos integer DEFAULT NULL::integer)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE v_profile uuid;
BEGIN
 IF (SELECT auth.uid()) IS NULL OR NOT EXISTS (SELECT 1 FROM public.escola_users eu WHERE eu.escola_id=p_escola_id
 AND eu.user_id=(SELECT auth.uid()) AND COALESCE(eu.papel,eu.role) IN ('admin','admin_escola','admin_secretaria','admin_secretario','admin_financeiro','diretor','staff_admin','secretaria','secretaria_financeiro'))
 THEN RAISE EXCEPTION 'TEACHER_LOAD_FORBIDDEN'; END IF;
 SELECT pr.profile_id INTO v_profile FROM public.professores pr WHERE pr.escola_id=p_escola_id AND pr.id=p_professor_id;
 IF NOT FOUND THEN RAISE EXCEPTION 'TEACHER_LOAD_NOT_FOUND'; END IF;
 PERFORM public.apply_teacher_workload_internal(p_escola_id,v_profile,p_unidade,p_limite,p_contratual_minutos);
END $function$;

CREATE OR REPLACE FUNCTION public.gerar_mapa_aproveitamento_turma(p_escola_id uuid, p_turma_id uuid, p_periodo_letivo_id uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_user_escola_id uuid := public.current_tenant_escola_id();
  v_periodo_numero smallint;
  v_colunas jsonb;
  v_linhas jsonb;
BEGIN
  IF v_user_escola_id IS NULL OR v_user_escola_id <> p_escola_id THEN
    RAISE EXCEPTION 'AUTH: Acesso negado. Violação de isolamento de Tenant.';
  END IF;

  IF NOT public.user_has_role_in_school(p_escola_id, ARRAY['admin_escola', 'secretaria', 'diretor_pedagogico']) THEN
    RAISE EXCEPTION 'AUTH: Permissão insuficiente para gerar mapas estatísticos.';
  END IF;

  IF p_periodo_letivo_id IS NOT NULL THEN
    SELECT pl.numero
    INTO v_periodo_numero
    FROM public.periodos_letivos pl
    WHERE pl.id = p_periodo_letivo_id
      AND pl.escola_id = p_escola_id;

    IF v_periodo_numero IS NULL THEN
      RAISE EXCEPTION 'VALIDATION: Período letivo não encontrado para a escola.';
    END IF;
  END IF;

  CREATE TEMP TABLE tmp_base_notas ON COMMIT DROP AS
  WITH base_raw AS (
    SELECT
      m.id AS matricula_id,
      al.numero_processo,
      al.nome_completo AS nome_aluno,
      vbm.disciplina_id,
      ('d_' || vbm.disciplina_id::text) AS disciplina_key,
      vbm.disciplina_sigla,
      vbm.disciplina_nome,
      vbm.trimestre,
      vbm.nota_final
    FROM public.matriculas m
    JOIN public.alunos al ON al.id = m.aluno_id
    JOIN public.vw_boletim_por_matricula vbm ON vbm.matricula_id = m.id
    WHERE m.escola_id = p_escola_id
      AND m.turma_id = p_turma_id
      AND m.status = 'ativo'
      AND vbm.conta_para_media_med IS TRUE
      AND (v_periodo_numero IS NULL OR vbm.trimestre = v_periodo_numero)
  ),
  base_ranked AS (
    SELECT
      base_raw.*,
      row_number() OVER (
        PARTITION BY base_raw.matricula_id, base_raw.disciplina_id
        ORDER BY base_raw.trimestre DESC NULLS LAST, base_raw.nota_final DESC NULLS LAST
      ) AS rn
    FROM base_raw
  )
  SELECT
    matricula_id,
    numero_processo,
    nome_aluno,
    disciplina_id,
    disciplina_key,
    disciplina_sigla,
    disciplina_nome,
    nota_final
  FROM base_ranked
  WHERE rn = 1;

  SELECT jsonb_agg(
    jsonb_build_object(
      'id', disciplina_id,
      'key', disciplina_key,
      'sigla', COALESCE(NULLIF(TRIM(disciplina_sigla), ''), 'N/A'),
      'nome', disciplina_nome
    )
    ORDER BY disciplina_nome
  )
  INTO v_colunas
  FROM (
    SELECT DISTINCT disciplina_id, disciplina_key, disciplina_sigla, disciplina_nome
    FROM tmp_base_notas
  ) colunas_src;

  SELECT jsonb_agg(
    jsonb_build_object(
      'matricula_id', matricula_id,
      'numero_processo', numero_processo,
      'nome_aluno', nome_aluno,
      'notas', notas_disciplinas,
      'estatisticas', jsonb_build_object(
        'media_geral', media_geral,
        'qtd_negativas', qtd_negativas,
        'status', public.calcular_status_pedagogico(qtd_negativas::int, media_geral, p_escola_id)
      )
    )
    ORDER BY nome_aluno
  )
  INTO v_linhas
  FROM (
    SELECT
      matricula_id,
      numero_processo,
      nome_aluno,
      jsonb_object_agg(disciplina_key, nota_final) AS notas_disciplinas,
      ROUND(AVG(nota_final)::numeric, 1) AS media_geral,
      COUNT(nota_final) FILTER (WHERE nota_final < 10) AS qtd_negativas
    FROM tmp_base_notas
    GROUP BY matricula_id, numero_processo, nome_aluno
  ) linhas_src;

  RETURN jsonb_build_object(
    'colunas', COALESCE(v_colunas, '[]'::jsonb),
    'linhas', COALESCE(v_linhas, '[]'::jsonb)
  );
END;
$function$;

CREATE OR REPLACE FUNCTION public.get_teacher_workload_config(p_escola_id uuid, p_professor_id uuid)
 RETURNS TABLE(unidade text, limite integer, contratual_minutos integer, tempos_atribuidos integer, minutos_atribuidos bigint)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE v_actor uuid:=(SELECT auth.uid()); v_ano uuid;
BEGIN
 IF v_actor IS NULL OR NOT EXISTS (SELECT 1 FROM public.escola_users eu WHERE eu.escola_id=p_escola_id AND eu.user_id=v_actor
 AND COALESCE(eu.papel,eu.role) IN ('admin','admin_escola','admin_secretaria','admin_secretario','admin_financeiro','diretor','staff_admin','secretaria','secretaria_financeiro'))
 THEN RAISE EXCEPTION 'TEACHER_LOAD_FORBIDDEN'; END IF;
 SELECT a.id INTO v_ano FROM public.anos_letivos a WHERE a.escola_id=p_escola_id AND a.ativo
 ORDER BY a.data_inicio DESC NULLS LAST,a.ano DESC,a.id LIMIT 1;
 RETURN QUERY SELECT CASE WHEN t.carga_lectiva_limite_minutos IS NULL THEN 'tempos' ELSE 'minutos' END,
   COALESCE(t.carga_lectiva_limite_minutos,t.carga_horaria_maxima),t.carga_contratual_minutos,
   CASE WHEN v_ano IS NULL THEN NULL ELSE w.tempos END,CASE WHEN v_ano IS NULL THEN NULL ELSE w.minutos END
 FROM public.teachers t JOIN public.professores pr ON pr.escola_id=t.escola_id AND pr.profile_id=t.profile_id
 CROSS JOIN LATERAL public.teacher_weekly_load_internal(p_escola_id,v_ano,p_professor_id) w
 WHERE t.escola_id=p_escola_id AND pr.id=p_professor_id;
END
$function$;

CREATE OR REPLACE FUNCTION public.replace_teacher_subjects_atomic(p_escola_id uuid, p_turma_id uuid, p_professor_novo_id uuid, p_scope text, p_expected jsonb)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE v_ano uuid; v_regime text; v_titular uuid; v_ids uuid[]; v_all uuid[];
 v_item record; v_seen integer:=0; v_total integer:=0; v_titular_outside boolean:=false;
BEGIN
 IF (SELECT auth.uid()) IS NULL OR NOT EXISTS (
  SELECT 1 FROM public.escola_users eu WHERE eu.escola_id=p_escola_id AND eu.user_id=(SELECT auth.uid())
  AND COALESCE(eu.papel,eu.role) IN ('admin','admin_escola','admin_secretaria','admin_secretario','admin_financeiro','diretor','staff_admin','secretaria','secretaria_financeiro'))
 THEN RAISE EXCEPTION 'TEACHER_REPLACE_FORBIDDEN'; END IF;
 IF p_scope IS NULL OR p_scope NOT IN ('all','some') OR p_expected IS NULL OR jsonb_typeof(p_expected)<>'array'
 THEN RAISE EXCEPTION 'TEACHER_REPLACE_INVALID_INPUT'; END IF;
 IF jsonb_array_length(p_expected) NOT BETWEEN 1 AND 100 THEN RAISE EXCEPTION 'TEACHER_REPLACE_INVALID_INPUT'; END IF;
 SELECT array_agg(x.matriz_id ORDER BY x.matriz_id) INTO v_ids FROM jsonb_to_recordset(p_expected) AS x(matriz_id uuid,professor_id uuid);
 IF array_position(v_ids,NULL) IS NOT NULL OR cardinality(v_ids)<>(SELECT count(DISTINCT x) FROM unnest(v_ids) x)
 OR EXISTS(SELECT 1 FROM jsonb_array_elements(p_expected) e WHERE NOT (e ? 'professor_id'))
 THEN RAISE EXCEPTION 'TEACHER_REPLACE_INVALID_INPUT'; END IF;
 PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('klasse:teacher-assign:'||p_escola_id::text,0));
 SELECT a.id INTO v_ano FROM public.anos_letivos a WHERE a.escola_id=p_escola_id AND a.ativo ORDER BY a.data_inicio DESC NULLS LAST,a.ano DESC,a.id LIMIT 1;
 SELECT t.regime_docencia,t.professor_titular_id INTO v_regime,v_titular FROM public.turmas t
 WHERE t.id=p_turma_id AND t.escola_id=p_escola_id AND t.session_id=v_ano FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'TEACHER_REGIME_TURMA_INVALID'; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.professores pr JOIN public.teachers t ON t.escola_id=pr.escola_id AND t.profile_id=pr.profile_id
 WHERE pr.escola_id=p_escola_id AND pr.id=p_professor_novo_id) THEN RAISE EXCEPTION 'TEACHER_REPLACE_NEW_TEACHER_NOT_FOUND'; END IF;
 FOR v_item IN
  SELECT td.curso_matriz_id,td.professor_id AS owner,tdp.professor_id AS shared_owner,x.matriz_id AS selected_id,x.professor_id AS expected_owner
  FROM public.turma_disciplinas td
  JOIN public.turmas tu ON tu.id=td.turma_id AND tu.escola_id=td.escola_id
  JOIN public.curso_matriz cm ON cm.id=td.curso_matriz_id AND cm.escola_id=td.escola_id
   AND cm.curso_id=tu.curso_id AND cm.classe_id=tu.classe_id AND cm.ativo
  JOIN public.curso_curriculos cc ON cc.id=cm.curso_curriculo_id AND cc.escola_id=td.escola_id AND cc.ano_letivo_id=v_ano AND cc.status='published'
  LEFT JOIN public.turma_disciplinas_professores tdp ON tdp.escola_id=td.escola_id AND tdp.turma_id=td.turma_id AND tdp.disciplina_id=cm.disciplina_id
  LEFT JOIN jsonb_to_recordset(p_expected) AS x(matriz_id uuid,professor_id uuid) ON x.matriz_id=td.curso_matriz_id
  WHERE td.escola_id=p_escola_id AND td.turma_id=p_turma_id
  ORDER BY td.curso_matriz_id FOR UPDATE OF td
 LOOP
  v_all:=array_append(v_all,v_item.curso_matriz_id);
  IF v_item.selected_id IS NULL THEN
   IF v_titular IS NOT NULL AND COALESCE(v_item.owner,v_item.shared_owner)=v_titular THEN v_titular_outside:=true; END IF;
   CONTINUE;
  END IF;
  IF (v_item.owner IS NOT NULL AND v_item.shared_owner IS NOT NULL AND v_item.owner<>v_item.shared_owner)
   OR COALESCE(v_item.owner,v_item.shared_owner) IS DISTINCT FROM v_item.expected_owner
  THEN RAISE EXCEPTION 'TEACHER_REPLACE_PREVIOUS_MISMATCH'; END IF;
  v_seen:=v_seen+1;
 END LOOP;
 IF v_seen<>cardinality(v_ids) OR (p_scope='all' AND cardinality(v_all)<>cardinality(v_ids))
 THEN RAISE EXCEPTION 'TEACHER_REPLACE_OFFERING_NOT_PUBLISHED'; END IF;
 IF p_scope='all' THEN
  UPDATE public.turmas SET regime_docencia='monodocencia',professor_titular_id=p_professor_novo_id WHERE id=p_turma_id AND escola_id=p_escola_id;
 ELSIF v_titular IS NOT NULL AND v_titular<>p_professor_novo_id AND EXISTS (
  SELECT 1 FROM jsonb_to_recordset(p_expected) AS x(matriz_id uuid,professor_id uuid) WHERE x.professor_id=v_titular
 ) THEN
  UPDATE public.turmas SET regime_docencia='misto',
   professor_titular_id=CASE WHEN v_titular_outside THEN v_titular ELSE p_professor_novo_id END
   WHERE id=p_turma_id AND escola_id=p_escola_id;
 END IF;
 FOR v_item IN SELECT * FROM jsonb_to_recordset(p_expected) AS x(matriz_id uuid,professor_id uuid) ORDER BY x.matriz_id LOOP
  IF v_item.professor_id IS NULL THEN
   PERFORM public.assign_professor_turma_disciplina_atomic(p_escola_id,p_turma_id,v_item.matriz_id,p_professor_novo_id,NULL,NULL);
  ELSIF v_item.professor_id<>p_professor_novo_id THEN
   PERFORM public.trocar_professor_turma_disciplina_atomic(p_escola_id,p_turma_id,v_item.matriz_id,v_item.professor_id,p_professor_novo_id);
  END IF;
  v_total:=v_total+1;
 END LOOP;
 RETURN v_total;
END $function$;

CREATE OR REPLACE FUNCTION public.replace_teacher_titular_atomic(p_escola_id uuid, p_turma_id uuid, p_professor_anterior_id uuid, p_professor_novo_id uuid)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE v_actor uuid:=(SELECT auth.uid()); v_ano uuid; v_regime text; v_titular uuid;
 v_item record; v_total integer:=0;
BEGIN
 IF v_actor IS NULL OR NOT EXISTS (SELECT 1 FROM public.escola_users eu WHERE eu.escola_id=p_escola_id AND eu.user_id=v_actor
 AND COALESCE(eu.papel,eu.role) IN ('admin','admin_escola','admin_secretaria','admin_secretario','admin_financeiro','diretor','staff_admin','secretaria','secretaria_financeiro'))
 THEN RAISE EXCEPTION 'TEACHER_REGIME_FORBIDDEN'; END IF;
 IF p_professor_anterior_id IS NULL OR p_professor_novo_id IS NULL OR p_professor_anterior_id=p_professor_novo_id THEN RAISE EXCEPTION 'TEACHER_REPLACE_INVALID_INPUT'; END IF;
 PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('klasse:teacher-assign:'||p_escola_id::text,0));
 SELECT a.id INTO v_ano FROM public.anos_letivos a WHERE a.escola_id=p_escola_id AND a.ativo
 ORDER BY a.data_inicio DESC NULLS LAST,a.ano DESC,a.id LIMIT 1;
 SELECT t.regime_docencia,t.professor_titular_id INTO v_regime,v_titular FROM public.turmas t
 WHERE t.id=p_turma_id AND t.escola_id=p_escola_id AND t.session_id=v_ano FOR UPDATE;
 IF NOT FOUND OR v_regime='pluridocencia' OR v_titular IS DISTINCT FROM p_professor_anterior_id THEN RAISE EXCEPTION 'TEACHER_REGIME_TITULAR_CONFLICT'; END IF;
 IF NOT EXISTS (SELECT 1 FROM public.professores pr JOIN public.teachers t ON t.escola_id=pr.escola_id AND t.profile_id=pr.profile_id
 WHERE pr.id=p_professor_novo_id AND pr.escola_id=p_escola_id) THEN RAISE EXCEPTION 'TEACHER_REGIME_PROFESSOR_INVALID'; END IF;
 UPDATE public.turmas SET professor_titular_id=p_professor_novo_id WHERE id=p_turma_id AND escola_id=p_escola_id;
 FOR v_item IN
   SELECT td.curso_matriz_id,td.professor_id AS owner,tdp.professor_id AS shared_owner
   FROM public.turma_disciplinas td
   JOIN public.turmas tu ON tu.id=td.turma_id AND tu.escola_id=td.escola_id
   JOIN public.curso_matriz cm ON cm.id=td.curso_matriz_id AND cm.escola_id=td.escola_id
     AND cm.curso_id=tu.curso_id AND cm.classe_id=tu.classe_id AND cm.ativo
   JOIN public.curso_curriculos cc ON cc.id=cm.curso_curriculo_id AND cc.escola_id=td.escola_id AND cc.ano_letivo_id=v_ano AND cc.status='published'
   LEFT JOIN public.turma_disciplinas_professores tdp ON tdp.escola_id=td.escola_id AND tdp.turma_id=td.turma_id AND tdp.disciplina_id=cm.disciplina_id
   WHERE td.escola_id=p_escola_id AND td.turma_id=p_turma_id
     AND (v_regime='monodocencia' OR td.professor_id=p_professor_anterior_id OR tdp.professor_id=p_professor_anterior_id)
   ORDER BY td.curso_matriz_id
 LOOP
   IF v_item.owner=p_professor_anterior_id OR v_item.shared_owner=p_professor_anterior_id THEN
     PERFORM public.trocar_professor_turma_disciplina_atomic(p_escola_id,p_turma_id,v_item.curso_matriz_id,p_professor_anterior_id,p_professor_novo_id);
   ELSIF v_item.owner IS NULL AND v_item.shared_owner IS NULL AND v_regime='monodocencia' THEN
     PERFORM public.assign_professor_turma_disciplina_atomic(p_escola_id,p_turma_id,v_item.curso_matriz_id,p_professor_novo_id,NULL,NULL);
   ELSE
     RAISE EXCEPTION 'TEACHER_REGIME_TITULAR_CONFLICT';
   END IF;
   v_total:=v_total+1;
 END LOOP;
 IF v_total=0 THEN RAISE EXCEPTION 'TEACHER_REGIME_NO_OFFERINGS'; END IF;
 RETURN v_total;
END $function$;

CREATE OR REPLACE FUNCTION public.apply_teacher_workload_internal(p_escola_id uuid, p_profile_id uuid, p_unidade text, p_limite integer, p_contratual_minutos integer)
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
DECLARE v_ano uuid; v_prof uuid; v_periods integer; v_minutes integer; v_contract integer; v_load integer; v_actual bigint;
BEGIN
 IF p_unidade IS NULL OR p_unidade NOT IN ('tempos','minutos') OR p_limite IS NULL OR p_limite<=0
  OR (p_unidade='tempos' AND p_limite>100) OR (p_unidade='minutos' AND p_limite>10080)
  OR (p_contratual_minutos IS NOT NULL AND p_contratual_minutos NOT BETWEEN 1 AND 10080)
  OR (p_unidade='minutos' AND p_contratual_minutos IS NOT NULL AND p_limite>p_contratual_minutos)
 THEN RAISE EXCEPTION 'TEACHER_LOAD_INVALID'; END IF;
 PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('klasse:teacher-assign:'||p_escola_id::text,0));
 SELECT t.carga_horaria_maxima,t.carga_lectiva_limite_minutos,t.carga_contratual_minutos INTO v_periods,v_minutes,v_contract
 FROM public.teachers t WHERE t.escola_id=p_escola_id AND t.profile_id=p_profile_id FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'TEACHER_LOAD_NOT_FOUND'; END IF;
 -- Existing overloads or unknown historical durations do not block unrelated edits.
 IF v_contract IS NOT DISTINCT FROM p_contratual_minutos AND
    ((p_unidade='tempos' AND v_minutes IS NULL AND v_periods=p_limite) OR (p_unidade='minutos' AND v_minutes=p_limite))
 THEN RETURN; END IF;
 -- A planning target may be below the current assigned load.
 UPDATE public.teachers SET carga_horaria_maxima=CASE WHEN p_unidade='tempos' THEN p_limite ELSE carga_horaria_maxima END,
 carga_lectiva_limite_minutos=CASE WHEN p_unidade='minutos' THEN p_limite ELSE NULL END,
 carga_contratual_minutos=p_contratual_minutos
 WHERE escola_id=p_escola_id AND profile_id=p_profile_id;
END $function$;

CREATE OR REPLACE FUNCTION public.assign_professor_turma_disciplina_atomic(p_escola_id uuid, p_turma_id uuid, p_curso_matriz_id uuid, p_professor_id uuid, p_horarios jsonb DEFAULT NULL::jsonb, p_planejamento jsonb DEFAULT NULL::jsonb)
 RETURNS TABLE(mode text, disciplina_id uuid, professor_profile_id uuid, carga_atual integer, carga_maxima integer)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_disciplina_id uuid;
  v_prof_profile_id uuid;
  v_teacher_id uuid;
  v_carga_maxima integer;
  v_carga_atual integer;
  v_carga_nova integer;
  v_limite_minutos integer;
  v_carga_minutos bigint;
  v_ano_id uuid;
  v_owner uuid;
  v_shared_owner uuid;
  v_exists boolean;
  v_rows integer;
  v_dp boolean:=false;
  v_plan jsonb;
BEGIN
  IF p_escola_id IS NULL OR p_turma_id IS NULL
     OR p_curso_matriz_id IS NULL OR p_professor_id IS NULL THEN
    RAISE EXCEPTION 'ASSIGN_PROF_INVALID_INPUT';
  END IF;

  -- DP is an independent, narrowly scoped branch. Never inherit legacy admin.
  v_dp:=current_setting('role',true) IS DISTINCT FROM 'service_role'
    AND klasse_private.pedagogical_domain_restricted(p_escola_id);
  IF v_dp AND (p_horarios IS NOT NULL OR p_planejamento IS NOT NULL
      OR p_escola_id IS DISTINCT FROM public.current_tenant_escola_id()
      OR NOT coalesce((public.klasse_institutional_membership_authority(p_escola_id)->'capabilities') ? 'teachers.assign',false)) THEN
    RAISE EXCEPTION 'PEDAGOGICAL_ASSIGNMENT_ONLY' USING ERRCODE='42501';
  END IF;
  -- Protect direct RPC callers as well as the Next.js API.
  IF NOT v_dp AND COALESCE(pg_catalog.current_setting('request.jwt.claim.role', true), '') <> 'service_role'
     AND ((SELECT auth.uid()) IS NULL OR NOT EXISTS (
       SELECT 1 FROM public.escola_users eu
       WHERE eu.escola_id = p_escola_id AND eu.user_id = (SELECT auth.uid())
         AND COALESCE(eu.papel, eu.role) IN ('admin', 'admin_escola', 'admin_secretaria', 'admin_secretario', 'admin_financeiro', 'diretor', 'staff_admin', 'secretaria', 'secretaria_financeiro')
     )) THEN
    RAISE EXCEPTION 'ASSIGN_PROF_FORBIDDEN';
  END IF;

  -- Use the exact same lock as the batch RPC, BEFORE reading workload.
  IF v_dp THEN
    IF NOT pg_catalog.pg_try_advisory_xact_lock(pg_catalog.hashtextextended('klasse:teacher-assign:' || p_escola_id::text,0)) THEN
      RAISE EXCEPTION 'TEACHER_PROPOSAL_CHANGED' USING ERRCODE='PT409';
    END IF;
    BEGIN
      PERFORM public.horario_guard_row_lock(p_escola_id);
    EXCEPTION WHEN serialization_failure THEN
      IF SQLERRM LIKE 'HORARIO_RETRY:%' THEN RAISE EXCEPTION 'TEACHER_PROPOSAL_CHANGED' USING ERRCODE='PT409'; END IF;
      RAISE;
    END;
  ELSE
  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('klasse:teacher-assign:' || p_escola_id::text, 0)
  );
  END IF;

  SELECT a.id INTO v_ano_id
  FROM public.anos_letivos a
  WHERE a.escola_id = p_escola_id AND a.ativo = true
  ORDER BY a.data_inicio DESC NULLS LAST, a.ano DESC, a.id
  LIMIT 1;
  IF v_ano_id IS NULL THEN
    RAISE EXCEPTION 'ASSIGN_PROF_ANO_INATIVO';
  END IF;
  IF v_dp THEN
    IF NOT klasse_private.pedagogical_assignment_allowed(p_escola_id,p_turma_id,v_ano_id) THEN
      RAISE EXCEPTION 'PEDAGOGICAL_ASSIGNMENT_FORBIDDEN' USING ERRCODE='42501';
    END IF;
    -- Same lock order and eligibility as proposal confirmation. Lock the
    -- canonical year/class/teacher and live membership/skill evidence before
    -- re-reading the proposal. No mutable GUC or caller-controlled bypass.
    PERFORM 1 FROM public.anos_letivos y WHERE y.id=v_ano_id AND y.escola_id=p_escola_id AND y.ativo AND y.arquivado_em IS NULL FOR SHARE;
    IF NOT FOUND THEN RAISE EXCEPTION 'TEACHER_PROPOSAL_CHANGED' USING ERRCODE='PT409'; END IF;
    PERFORM 1 FROM public.turmas t WHERE t.id=p_turma_id AND t.escola_id=p_escola_id AND t.session_id=v_ano_id AND t.ano_letivo_id=v_ano_id
      AND t.status_validacao='ativo' AND t.status_fecho='ABERTO' FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'TEACHER_PROPOSAL_CHANGED' USING ERRCODE='PT409'; END IF;
    PERFORM 1 FROM public.teachers te JOIN public.professores pr ON pr.escola_id=te.escola_id AND pr.profile_id=te.profile_id
      JOIN public.profiles p ON p.user_id=pr.profile_id AND p.deleted_at IS NULL
      JOIN public.escola_users eu ON eu.escola_id=pr.escola_id AND eu.user_id=pr.profile_id AND eu.papel='professor' AND eu.tenant_type='k12'
      JOIN public.teacher_skills sk ON sk.escola_id=te.escola_id AND sk.teacher_id=te.id
      JOIN public.curso_matriz cm ON cm.id=p_curso_matriz_id AND cm.escola_id=te.escola_id AND cm.disciplina_id=sk.disciplina_id
      WHERE pr.escola_id=p_escola_id AND pr.id=p_professor_id
      AND NOT EXISTS(SELECT 1 FROM klasse_presence_private.school_staff_suspensions x WHERE x.school_id=p_escola_id AND x.user_id=pr.profile_id)
      FOR SHARE OF te,pr,p,eu,sk,cm;
    IF NOT FOUND THEN RAISE EXCEPTION 'TEACHER_PROPOSAL_CHANGED' USING ERRCODE='PT409'; END IF;
    v_plan:=public.school_teacher_proposals_v1(p_escola_id,v_ano_id,p_turma_id);
    IF NOT EXISTS(SELECT 1 FROM jsonb_array_elements(v_plan->'items') item
      CROSS JOIN LATERAL jsonb_array_elements(item->'candidates') c
      WHERE item->>'matrixId'=p_curso_matriz_id::text AND c->>'professorId'=p_professor_id::text)
    THEN RAISE EXCEPTION 'TEACHER_PROPOSAL_CHANGED' USING ERRCODE='PT409'; END IF;
  END IF;



  -- Verify the actual offering in the active academic year. No draft or
  -- archived matrices, and never use a matrix of another class/course.
  SELECT cm.disciplina_id,
         COALESCE(td.carga_horaria_semanal, cm.carga_horaria_semanal, 0),
         td.professor_id
    INTO v_disciplina_id, v_carga_nova, v_owner
  FROM public.turma_disciplinas td
  JOIN public.turmas tu
    ON tu.id = td.turma_id AND tu.escola_id = td.escola_id
  JOIN public.curso_matriz cm
    ON cm.id = td.curso_matriz_id AND cm.escola_id = td.escola_id
   AND cm.curso_id = tu.curso_id AND cm.classe_id = tu.classe_id
   AND cm.ativo = true
  JOIN public.curso_curriculos cc
    ON cc.id = cm.curso_curriculo_id AND cc.escola_id = td.escola_id
   AND cc.ano_letivo_id = v_ano_id AND cc.status = 'published'
  WHERE td.escola_id = p_escola_id
    AND td.turma_id = p_turma_id
    AND td.curso_matriz_id = p_curso_matriz_id
    AND tu.session_id = v_ano_id
  FOR UPDATE OF td;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'ASSIGN_PROF_MATRIZ_ANO_INCOMPATIVEL';
  END IF;

  SELECT pr.profile_id, t.id, t.carga_horaria_maxima, t.carga_lectiva_limite_minutos
    INTO v_prof_profile_id, v_teacher_id, v_carga_maxima, v_limite_minutos
  FROM public.professores pr
  JOIN public.teachers t
    ON t.escola_id = pr.escola_id AND t.profile_id = pr.profile_id
  WHERE pr.id = p_professor_id AND pr.escola_id = p_escola_id
  LIMIT 1;
  IF v_teacher_id IS NULL THEN
    RAISE EXCEPTION 'ASSIGN_PROF_PROFESSOR_NOT_FOUND';
  END IF;

  -- Refuse an existing owner from ANY matrix version for the same
  -- turma + subject; never rewrite another teacher's link.
  IF EXISTS (
    SELECT 1 FROM public.turma_disciplinas td
    JOIN public.curso_matriz cm ON cm.id = td.curso_matriz_id
    WHERE td.escola_id = p_escola_id AND td.turma_id = p_turma_id
      AND cm.escola_id = p_escola_id AND cm.disciplina_id = v_disciplina_id
      AND td.professor_id IS NOT NULL AND td.professor_id <> p_professor_id
  ) THEN
    RAISE EXCEPTION 'ASSIGN_PROF_ALREADY_ASSIGNED';
  END IF;

  v_shared_owner := NULL;
  SELECT tdp.professor_id INTO v_shared_owner
  FROM public.turma_disciplinas_professores tdp
  WHERE tdp.escola_id = p_escola_id
    AND tdp.turma_id = p_turma_id AND tdp.disciplina_id = v_disciplina_id
  FOR UPDATE;

  IF (v_owner IS NOT NULL AND v_owner <> p_professor_id)
     OR (v_shared_owner IS NOT NULL AND v_shared_owner <> p_professor_id) THEN
    RAISE EXCEPTION 'ASSIGN_PROF_ALREADY_ASSIGNED';
  END IF;
  v_exists := v_owner = p_professor_id OR v_shared_owner = p_professor_id;

  -- Count weekly timetable periods ONLY in the active academic year,
  -- deduplicated by turma + subject across canonical and shared links.
  SELECT w.tempos,w.minutos INTO v_carga_atual,v_carga_minutos
  FROM public.teacher_weekly_load_internal(p_escola_id,v_ano_id,p_professor_id) w;
  -- Workload is planning information, never an assignment gate.
  IF EXISTS (SELECT 1 FROM public.turmas tu WHERE tu.id=p_turma_id AND tu.escola_id=p_escola_id
    AND tu.regime_docencia='monodocencia' AND tu.professor_titular_id IS DISTINCT FROM p_professor_id) THEN
    RAISE EXCEPTION 'TEACHER_MONODOCENCIA_TITULAR_MISMATCH';
  END IF;

  INSERT INTO public.turma_disciplinas_professores (
    escola_id, turma_id, disciplina_id, professor_id, horarios, planejamento
  ) VALUES (
    p_escola_id, p_turma_id, v_disciplina_id, p_professor_id,
    p_horarios, p_planejamento
  )
  ON CONFLICT ON CONSTRAINT uq_tdp_unique_escola
  DO UPDATE SET
    horarios = COALESCE(EXCLUDED.horarios, public.turma_disciplinas_professores.horarios),
    planejamento = COALESCE(EXCLUDED.planejamento, public.turma_disciplinas_professores.planejamento),
    updated_at = pg_catalog.now()
  WHERE public.turma_disciplinas_professores.professor_id = EXCLUDED.professor_id;

  GET DIAGNOSTICS v_rows = ROW_COUNT;
  IF v_rows <> 1 THEN
    RAISE EXCEPTION 'ASSIGN_PROF_ALREADY_ASSIGNED';
  END IF;

  IF v_dp THEN
    INSERT INTO internal.pedagogical_curricular_execution_context(transaction_id,actor_id,escola_id,turma_id,year_id,capability,matrix_id,old_professor,new_professor)
    VALUES(pg_catalog.txid_current(),auth.uid(),p_escola_id,p_turma_id,v_ano_id,'teachers.assign',p_curso_matriz_id,v_owner,p_professor_id);
  END IF;
  UPDATE public.turma_disciplinas
  SET professor_id = p_professor_id
  WHERE escola_id = p_escola_id AND turma_id = p_turma_id
    AND curso_matriz_id = p_curso_matriz_id
    AND (professor_id IS NULL OR professor_id = p_professor_id);

  GET DIAGNOSTICS v_rows = ROW_COUNT;
  IF v_rows <> 1 THEN
    RAISE EXCEPTION 'ASSIGN_PROF_ALREADY_ASSIGNED';
  END IF;

  IF v_dp THEN
    DELETE FROM internal.pedagogical_curricular_execution_context
    WHERE transaction_id=pg_catalog.txid_current() AND capability='teachers.assign';
    -- Audit in the same transaction as both canonical links.
    INSERT INTO public.audit_logs(escola_id,actor_id,action,entity,entity_id,portal,details,before,after)
    VALUES(p_escola_id,auth.uid(),'TEACHER_ASSIGNMENT_CONFIRMED','teacher_assignment',p_curso_matriz_id::text,'admin',
      jsonb_build_object('turma_id',p_turma_id,'year_id',v_ano_id,'membership_role','diretor_pedagogico'),
      jsonb_build_object('professor_id',v_owner),jsonb_build_object('professor_id',p_professor_id));
  END IF;

  RETURN QUERY SELECT
    CASE WHEN v_exists THEN 'updated' ELSE 'created' END::text,
    v_disciplina_id, v_prof_profile_id, v_carga_atual, v_carga_maxima;
END;
$function$;

CREATE OR REPLACE FUNCTION public.teacher_weekly_load_internal(p_escola_id uuid, p_ano_id uuid, p_professor_id uuid, p_exclude_turma uuid DEFAULT NULL::uuid, p_exclude_disciplina uuid DEFAULT NULL::uuid)
 RETURNS TABLE(tempos integer, minutos bigint)
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
 WITH per_subject AS (
   SELECT td.turma_id,cm.disciplina_id,
     MAX(COALESCE(td.carga_horaria_semanal,cm.carga_horaria_semanal,0)) AS tempos
   FROM public.turma_disciplinas td
   JOIN public.turmas tu ON tu.id=td.turma_id AND tu.escola_id=td.escola_id AND tu.session_id=p_ano_id
   JOIN public.curso_matriz cm ON cm.id=td.curso_matriz_id AND cm.escola_id=td.escola_id
     AND cm.curso_id=tu.curso_id AND cm.classe_id=tu.classe_id AND cm.ativo
   JOIN public.curso_curriculos cc ON cc.id=cm.curso_curriculo_id AND cc.escola_id=td.escola_id
     AND cc.ano_letivo_id=p_ano_id AND cc.status='published'
   WHERE td.escola_id=p_escola_id
     AND NOT (td.turma_id IS NOT DISTINCT FROM p_exclude_turma AND cm.disciplina_id IS NOT DISTINCT FROM p_exclude_disciplina)
     AND (td.professor_id=p_professor_id OR EXISTS (
       SELECT 1 FROM public.turma_disciplinas_professores tdp
       WHERE tdp.escola_id=p_escola_id AND tdp.turma_id=td.turma_id
         AND tdp.disciplina_id=cm.disciplina_id AND tdp.professor_id=p_professor_id))
   GROUP BY td.turma_id,cm.disciplina_id
 ), loads AS (
   SELECT ps.tempos,public.teacher_period_minutes(p_escola_id,ps.turma_id) AS duracao
   FROM per_subject ps
 )
 SELECT COALESCE(sum(loads.tempos),0)::integer,
   CASE WHEN count(*) FILTER (WHERE loads.tempos>0 AND loads.duracao IS NULL)>0 THEN NULL
        ELSE COALESCE(sum(loads.tempos::bigint*loads.duracao),0)::bigint END
 FROM loads
$function$;

CREATE OR REPLACE FUNCTION public.trocar_professor_turma_disciplina_atomic(p_escola_id uuid, p_turma_id uuid, p_curso_matriz_id uuid, p_professor_anterior_id uuid, p_professor_novo_id uuid)
 RETURNS TABLE(professor_novo_profile_id uuid, disciplina_id uuid, carga_atual integer, carga_maxima integer)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_ano_id uuid;
  v_disciplina_id uuid;
  v_owner uuid;
  v_shared_owner uuid;
  v_prof_profile_id uuid;
  v_carga_maxima integer;
  v_carga_atual integer;
  v_carga_nova integer;
  v_limite_minutos integer;
  v_carga_minutos bigint;
  v_updated integer;
  v_quadro_count integer := 0;
  v_actor uuid := (SELECT auth.uid());
  v_dp boolean;
BEGIN
  IF p_escola_id IS NULL OR p_turma_id IS NULL OR p_curso_matriz_id IS NULL
     OR p_professor_anterior_id IS NULL OR p_professor_novo_id IS NULL
     OR p_professor_anterior_id = p_professor_novo_id
  THEN
    RAISE EXCEPTION 'TEACHER_REPLACE_INVALID_INPUT';
  END IF;

  v_dp:=current_setting('role',true) IS DISTINCT FROM 'service_role' AND klasse_private.pedagogical_domain_restricted(p_escola_id);
  IF v_dp THEN
    PERFORM klasse_private.assert_pedagogical_assignment_change(p_escola_id,p_turma_id,NULL,'teachers.replace');
  END IF;
  -- SECURITY DEFINER must authorize every direct RPC caller against school membership.
  IF NOT v_dp AND (v_actor IS NULL OR NOT EXISTS (
    SELECT 1 FROM public.escola_users eu
    WHERE eu.escola_id = p_escola_id AND eu.user_id = v_actor
      AND COALESCE(eu.papel, eu.role) IN
        ('admin', 'admin_escola', 'admin_secretaria', 'admin_secretario',
         'admin_financeiro', 'diretor', 'staff_admin', 'secretaria', 'secretaria_financeiro')
  )) THEN
    RAISE EXCEPTION 'TEACHER_REPLACE_FORBIDDEN';
  END IF;

  -- Serialize with BOTH existing single and batch assignment RPCs.
  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('klasse:teacher-assign:' || p_escola_id::text, 0)
  );

  SELECT ano.id INTO v_ano_id
  FROM public.anos_letivos ano
  WHERE ano.escola_id = p_escola_id AND ano.ativo = true
  ORDER BY ano.data_inicio DESC NULLS LAST, ano.ano DESC, ano.id
  LIMIT 1;
  IF v_ano_id IS NULL THEN RAISE EXCEPTION 'TEACHER_REPLACE_YEAR_NOT_ACTIVE'; END IF;

  -- Exact published current-year offering; never edit an archived year or draft.
  SELECT cm.disciplina_id,
         td.professor_id,
         COALESCE(td.carga_horaria_semanal, cm.carga_horaria_semanal, 0)
  INTO v_disciplina_id, v_owner, v_carga_nova
  FROM public.turma_disciplinas td
  JOIN public.turmas tu ON tu.id = td.turma_id AND tu.escola_id = p_escola_id
  JOIN public.curso_matriz cm
    ON cm.id = td.curso_matriz_id AND cm.escola_id = p_escola_id
   AND cm.curso_id = tu.curso_id AND cm.classe_id = tu.classe_id AND cm.ativo = true
  JOIN public.curso_curriculos cc
    ON cc.id = cm.curso_curriculo_id AND cc.escola_id = p_escola_id
   AND cc.ano_letivo_id = v_ano_id AND cc.status = 'published'
  WHERE td.escola_id = p_escola_id AND td.turma_id = p_turma_id
    AND tu.session_id = v_ano_id AND td.curso_matriz_id = p_curso_matriz_id
  FOR UPDATE OF td;

  IF NOT FOUND THEN RAISE EXCEPTION 'TEACHER_REPLACE_OFFERING_NOT_PUBLISHED'; END IF;
  IF v_dp THEN
    PERFORM klasse_private.assert_pedagogical_assignment_change(p_escola_id,p_turma_id,v_disciplina_id,'teachers.replace');
    -- Only an intact pair may be delegated; no implicit legacy repair.
    IF v_owner IS DISTINCT FROM p_professor_anterior_id OR NOT EXISTS(
      SELECT 1 FROM public.turma_disciplinas_professores x WHERE x.escola_id=p_escola_id AND x.turma_id=p_turma_id
        AND x.disciplina_id=v_disciplina_id AND x.professor_id=p_professor_anterior_id)
    THEN RAISE EXCEPTION 'TEACHER_REPLACE_PREVIOUS_MISMATCH' USING ERRCODE='PT409'; END IF;
    PERFORM 1 FROM public.professores pr JOIN public.teachers te ON te.escola_id=pr.escola_id AND te.profile_id=pr.profile_id
    JOIN public.profiles p ON p.user_id=pr.profile_id AND p.deleted_at IS NULL
    JOIN public.escola_users eu ON eu.escola_id=pr.escola_id AND eu.user_id=pr.profile_id AND eu.papel='professor' AND eu.tenant_type='k12'
    JOIN public.teacher_skills sk ON sk.escola_id=te.escola_id AND sk.teacher_id=te.id AND sk.disciplina_id=v_disciplina_id
    JOIN public.turmas t ON t.id=p_turma_id AND t.escola_id=p_escola_id
    WHERE pr.escola_id=p_escola_id AND pr.id=p_professor_novo_id
    AND NOT EXISTS(SELECT 1 FROM klasse_presence_private.school_staff_suspensions z WHERE z.school_id=p_escola_id AND z.user_id=pr.profile_id)
    AND EXISTS(SELECT 1 FROM unnest(te.turnos_disponiveis) shift WHERE lower(btrim(shift))=ANY(
       CASE upper(t.turno) WHEN 'M' THEN ARRAY['m','manhã','manha','matinal'] WHEN 'T' THEN ARRAY['t','tarde','vespertino'] WHEN 'N' THEN ARRAY['n','noite','noturno','nocturno'] ELSE ARRAY[]::text[] END))
    FOR SHARE OF pr,te,p,eu,sk;
    IF NOT FOUND THEN RAISE EXCEPTION 'TEACHER_REPLACE_INELIGIBLE' USING ERRCODE='PT409'; END IF;
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.professores p
    WHERE p.id = p_professor_anterior_id AND p.escola_id = p_escola_id
  ) THEN RAISE EXCEPTION 'TEACHER_REPLACE_PREVIOUS_MISMATCH'; END IF;

  SELECT p.profile_id, t.carga_horaria_maxima,t.carga_lectiva_limite_minutos
  INTO v_prof_profile_id, v_carga_maxima,v_limite_minutos
  FROM public.professores p
  JOIN public.teachers t ON t.escola_id = p.escola_id AND t.profile_id = p.profile_id
  WHERE p.id = p_professor_novo_id AND p.escola_id = p_escola_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'TEACHER_REPLACE_NEW_TEACHER_NOT_FOUND'; END IF;

  SELECT tdp.professor_id INTO v_shared_owner
  FROM public.turma_disciplinas_professores tdp
  WHERE tdp.escola_id = p_escola_id AND tdp.turma_id = p_turma_id
    AND tdp.disciplina_id = v_disciplina_id
  FOR UPDATE;

  -- CAS: the previous professor must still own the exact subject at commit time.
  IF (v_owner IS DISTINCT FROM p_professor_anterior_id
      AND v_shared_owner IS DISTINCT FROM p_professor_anterior_id)
     OR (v_owner IS NOT NULL AND v_owner <> p_professor_anterior_id)
     OR (v_shared_owner IS NOT NULL AND v_shared_owner <> p_professor_anterior_id)
  THEN
    RAISE EXCEPTION 'TEACHER_REPLACE_PREVIOUS_MISMATCH';
  END IF;

  IF v_dp AND EXISTS(SELECT 1 FROM public.turmas t WHERE t.id=p_turma_id AND t.escola_id=p_escola_id
      AND (t.regime_docencia='monodocencia' OR t.professor_titular_id=p_professor_anterior_id))
  THEN RAISE EXCEPTION 'TEACHER_REGIME_TITULAR_LAST_SUBJECT' USING ERRCODE='PT409'; END IF;

  -- Another curricular version or an old timetable link with a THIRD owner
  -- is ambiguous. Never silently flatten inconsistent historical data.
  IF EXISTS (
    SELECT 1
    FROM public.turma_disciplinas td
    JOIN public.curso_matriz cm ON cm.id = td.curso_matriz_id AND cm.escola_id = p_escola_id
    WHERE td.escola_id = p_escola_id AND td.turma_id = p_turma_id
      AND cm.disciplina_id = v_disciplina_id
      AND td.professor_id IS NOT NULL AND td.professor_id <> p_professor_anterior_id
  ) OR EXISTS (
    -- Multiple published offerings for the SAME turma/subject would make
    -- historical teacher attribution ambiguous. Require data reconciliation
    -- rather than rewrite another published curricular version.
    SELECT 1 FROM public.turma_disciplinas td
    JOIN public.curso_matriz cm
      ON cm.id=td.curso_matriz_id AND cm.escola_id=p_escola_id
    JOIN public.curso_curriculos cc
      ON cc.id=cm.curso_curriculo_id AND cc.escola_id=p_escola_id
     AND cc.ano_letivo_id=v_ano_id AND cc.status='published'
    WHERE td.escola_id=p_escola_id AND td.turma_id=p_turma_id
      AND cm.disciplina_id=v_disciplina_id
      AND td.curso_matriz_id<>p_curso_matriz_id
  ) THEN
    RAISE EXCEPTION 'TEACHER_REPLACE_CONFLICTING_LINKS';
  END IF;

  -- The incoming teacher's weekly load, counting only published current-year
  -- turma/subject pairs and excluding the target being replaced.
  SELECT w.tempos,w.minutos INTO v_carga_atual,v_carga_minutos
  FROM public.teacher_weekly_load_internal(p_escola_id,v_ano_id,p_professor_novo_id,p_turma_id,v_disciplina_id) w;
  -- Workload is planning information, never a replacement gate.
  -- The confirmed per-subject CAS is an explicit specialist assignment, not a
  -- titular replacement. Preserve the titular and require another live subject.
  IF EXISTS (SELECT 1 FROM public.turmas tu WHERE tu.id=p_turma_id AND tu.escola_id=p_escola_id
    AND tu.professor_titular_id=p_professor_anterior_id AND tu.professor_titular_id IS DISTINCT FROM p_professor_novo_id) THEN
    IF NOT EXISTS (
      SELECT 1 FROM public.turma_disciplinas td
      JOIN public.curso_matriz cm ON cm.id=td.curso_matriz_id AND cm.escola_id=td.escola_id AND cm.ativo
      JOIN public.curso_curriculos cc ON cc.id=cm.curso_curriculo_id AND cc.escola_id=td.escola_id
        AND cc.ano_letivo_id=v_ano_id AND cc.status='published'
      JOIN public.turmas tu ON tu.id=td.turma_id AND tu.escola_id=td.escola_id
        AND tu.curso_id=cm.curso_id AND tu.classe_id=cm.classe_id
      WHERE td.escola_id=p_escola_id AND td.turma_id=p_turma_id AND cm.disciplina_id<>v_disciplina_id
        AND (td.professor_id=p_professor_anterior_id OR EXISTS (
          SELECT 1 FROM public.turma_disciplinas_professores tdp WHERE tdp.escola_id=p_escola_id
           AND tdp.turma_id=p_turma_id AND tdp.disciplina_id=cm.disciplina_id AND tdp.professor_id=p_professor_anterior_id))
    ) THEN RAISE EXCEPTION 'TEACHER_REGIME_TITULAR_LAST_SUBJECT'; END IF;
    UPDATE public.turmas SET regime_docencia='misto'
      WHERE id=p_turma_id AND escola_id=p_escola_id AND regime_docencia='monodocencia';
  END IF;

  -- Update the canonical and shared live links without deleting rows:
  -- keep IDs, syllabus, planning, grade and attendance references untouched.
  -- Change only the current published offering, never archived/draft versions.
  IF v_dp THEN
    INSERT INTO internal.pedagogical_curricular_execution_context(transaction_id,actor_id,escola_id,turma_id,year_id,capability,matrix_id,old_professor,new_professor)
    VALUES(pg_catalog.txid_current(),v_actor,p_escola_id,p_turma_id,v_ano_id,'teachers.replace',p_curso_matriz_id,p_professor_anterior_id,p_professor_novo_id);
  END IF;
  UPDATE public.turma_disciplinas td SET professor_id=p_professor_novo_id
  WHERE td.escola_id=p_escola_id AND td.turma_id=p_turma_id
    AND td.curso_matriz_id=p_curso_matriz_id
    AND (td.professor_id=p_professor_anterior_id OR td.professor_id IS NULL);

  IF v_dp THEN
    DELETE FROM internal.pedagogical_curricular_execution_context
    WHERE transaction_id=pg_catalog.txid_current() AND capability='teachers.replace';
  END IF;
  UPDATE public.turma_disciplinas_professores tdp
  SET professor_id=p_professor_novo_id, updated_at=pg_catalog.now()
  WHERE tdp.escola_id=p_escola_id AND tdp.turma_id=p_turma_id
    AND tdp.disciplina_id=v_disciplina_id AND tdp.professor_id=p_professor_anterior_id;
  GET DIAGNOSTICS v_updated = ROW_COUNT;
  IF v_updated = 0 THEN
    INSERT INTO public.turma_disciplinas_professores
      (escola_id,turma_id,disciplina_id,professor_id)
    VALUES (p_escola_id,p_turma_id,v_disciplina_id,p_professor_novo_id);
  END IF;

  -- One audit entry in the SAME transaction. Failure of the audit aborts the swap.
  INSERT INTO public.audit_logs (
    escola_id,user_id,actor_id,acao,tabela,registro_id,portal,details,before,after
  ) VALUES (
    p_escola_id,v_actor,v_actor,'PROFESSOR_ATRIBUICAO_TROCA',
    'turma_disciplinas',p_turma_id::text,'secretaria',
    pg_catalog.jsonb_build_object(
      'turma_id',p_turma_id,'curso_matriz_id',p_curso_matriz_id,
      'disciplina_id',v_disciplina_id,'quadro_horarios_atualizados',v_quadro_count,
      'ano_letivo_id',v_ano_id
    ),
    pg_catalog.jsonb_build_object('professor_id',p_professor_anterior_id),
    pg_catalog.jsonb_build_object('professor_id',p_professor_novo_id)
  );
  RETURN QUERY SELECT v_prof_profile_id,v_disciplina_id,
    (v_carga_atual+v_carga_nova)::integer,v_carga_maxima;
END
$function$;
