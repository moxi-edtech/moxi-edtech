-- Canonical domain writers. No policy, role alias, public signature or owner changes.
BEGIN;
SET LOCAL lock_timeout='5s';
DO $preflight$
BEGIN
 IF to_regprocedure('klasse_private.pedagogical_operation_turma_scope(uuid,text,uuid,uuid)') IS NULL
 OR to_regprocedure('klasse_private.pedagogical_writer_capability(uuid,text)') IS NOT NULL
 OR (SELECT md5(btrim(prosrc)) FROM pg_proc WHERE oid=to_regprocedure('public.apply_teacher_workload_internal(uuid,uuid,text,integer,integer)')) IS DISTINCT FROM '77f328d034ac47ab276d62865314e632'
 OR (SELECT md5(btrim(prosrc)) FROM pg_proc WHERE oid=to_regprocedure('public.teacher_weekly_load_internal(uuid,uuid,uuid,uuid,uuid)')) IS DISTINCT FROM '967c46731067551c0e2812d49eb1a380'
 OR (SELECT md5(btrim(prosrc)) FROM pg_proc WHERE oid=to_regprocedure('public.assign_professor_turma_disciplina_atomic(uuid,uuid,uuid,uuid,jsonb,jsonb)')) IS DISTINCT FROM '89dc4a383430fe6053e750914040b658'
 OR (SELECT md5(btrim(prosrc)) FROM pg_proc WHERE oid=to_regprocedure('public.trocar_professor_turma_disciplina_atomic(uuid,uuid,uuid,uuid,uuid)')) IS DISTINCT FROM '821a47f3fc31c3396d5fbbb5daf73e6d'
 OR (SELECT md5(btrim(prosrc)) FROM pg_proc WHERE oid=to_regprocedure('public.assign_teacher_regime_atomic(uuid,uuid,text,uuid,uuid[])')) IS DISTINCT FROM '483e5bbdb02bb215f5807e54467c213b'
 OR (SELECT md5(btrim(prosrc)) FROM pg_proc WHERE oid=to_regprocedure('public.configure_teacher_workload_atomic(uuid,uuid,text,integer,integer)')) IS DISTINCT FROM '1d4b04161bc298d5beeb5e1644ff6e11'
 OR (SELECT md5(btrim(prosrc)) FROM pg_proc WHERE oid=to_regprocedure('public.gerar_mapa_aproveitamento_turma(uuid,uuid,uuid)')) IS DISTINCT FROM '72aa08f3dcd58f88f32ffdf6a006c86e'
 OR (SELECT md5(btrim(prosrc)) FROM pg_proc WHERE oid=to_regprocedure('public.get_teacher_workload_config(uuid,uuid)')) IS DISTINCT FROM '1181d18deddd79df533202fc1a8d57b0'
 OR (SELECT md5(btrim(prosrc)) FROM pg_proc WHERE oid=to_regprocedure('public.replace_teacher_subjects_atomic(uuid,uuid,uuid,text,jsonb)')) IS DISTINCT FROM '932f3083bc8768fa3355cfac286ee320'
 OR (SELECT md5(btrim(prosrc)) FROM pg_proc WHERE oid=to_regprocedure('public.replace_teacher_titular_atomic(uuid,uuid,uuid,uuid)')) IS DISTINCT FROM 'b4b4c3d484a09072bb1b3d1b2d8ed09d'
 THEN RAISE EXCEPTION 'PEDAGOGICAL_WRITERS_BASELINE_CHANGED'; END IF;
END $preflight$;

-- Private internal assertions consumed only by the existing definer writers.
CREATE FUNCTION klasse_private.pedagogical_writer_capability(p_school uuid,p_cap text)
RETURNS boolean LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $cap$
 SELECT coalesce(p_school=public.current_tenant_escola_id()
  AND p_cap IN ('reports.academic','teachers.workload.manage','teachers.regime.manage')
  AND a->>'user_id'=auth.uid()::text AND a->>'school_id'=p_school::text
  AND a->>'membership_role'='diretor_pedagogico' AND (a->'capabilities' ? p_cap),false)
 FROM (SELECT public.klasse_institutional_membership_authority(p_school) a) q
$cap$;
REVOKE ALL ON FUNCTION klasse_private.pedagogical_writer_capability(uuid,text) FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION klasse_private.assert_pedagogical_writer_turma(p_school uuid,p_cap text,p_turma uuid,p_write boolean)
RETURNS uuid LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $scope$
DECLARE v_year uuid;
BEGIN
 IF NOT klasse_private.pedagogical_writer_capability(p_school,p_cap) THEN
  RAISE EXCEPTION 'PEDAGOGICAL_WRITER_FORBIDDEN' USING ERRCODE='42501'; END IF;
 SELECT y.id INTO v_year FROM public.turmas t JOIN public.anos_letivos y ON y.id=t.session_id AND y.escola_id=t.escola_id
 WHERE t.id=p_turma AND t.escola_id=p_school AND t.ano_letivo_id=y.id AND t.ano_letivo=y.ano
  AND cc_security.allowed_turma(t.escola_id,t.id,t.ano_letivo)
  AND (NOT p_write OR (y.ativo AND y.arquivado_em IS NULL AND t.status_validacao='ativo' AND t.status_fecho='ABERTO'))
;
 IF v_year IS NOT NULL AND p_write THEN
  PERFORM 1 FROM public.anos_letivos y WHERE y.id=v_year AND y.escola_id=p_school FOR SHARE;
  PERFORM 1 FROM public.turmas t WHERE t.id=p_turma AND t.escola_id=p_school FOR UPDATE;
  -- Revalidate after locks; a concurrent closure may have won the first read.
  IF NOT EXISTS(SELECT 1 FROM public.turmas t JOIN public.anos_letivos y ON y.id=t.session_id AND y.escola_id=t.escola_id
    WHERE t.id=p_turma AND t.escola_id=p_school AND y.id=v_year AND t.ano_letivo_id=y.id AND t.ano_letivo=y.ano
     AND y.ativo AND y.arquivado_em IS NULL AND t.status_validacao='ativo' AND t.status_fecho='ABERTO'
     AND cc_security.allowed_turma(t.escola_id,t.id,t.ano_letivo)) THEN v_year:=NULL; END IF;
 END IF;
 IF v_year IS NULL THEN RAISE EXCEPTION 'PEDAGOGICAL_WRITER_SCOPE_FORBIDDEN' USING ERRCODE='42501'; END IF;
 RETURN v_year;
END $scope$;
REVOKE ALL ON FUNCTION klasse_private.assert_pedagogical_writer_turma(uuid,text,uuid,boolean) FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION klasse_private.assert_pedagogical_workload_teacher(p_school uuid,p_prof uuid,p_write boolean DEFAULT true)
RETURNS void LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $scope$
DECLARE v_year uuid; v_class record; v_seen integer:=0;
BEGIN
 IF NOT klasse_private.pedagogical_writer_capability(p_school,'teachers.workload.manage') THEN
  RAISE EXCEPTION 'PEDAGOGICAL_WRITER_FORBIDDEN' USING ERRCODE='42501'; END IF;
 IF p_write THEN PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('klasse:teacher-assign:'||p_school::text,0)); END IF;
 SELECT a.id INTO v_year FROM public.anos_letivos a WHERE a.escola_id=p_school AND a.ativo AND a.arquivado_em IS NULL
 ORDER BY a.data_inicio DESC NULLS LAST,a.ano DESC,a.id LIMIT 1;
 IF p_write AND v_year IS NOT NULL THEN PERFORM 1 FROM public.anos_letivos y WHERE y.id=v_year AND y.escola_id=p_school FOR SHARE; END IF;
 IF v_year IS NULL OR NOT EXISTS(SELECT 1 FROM public.professores p JOIN public.teachers te
  ON te.escola_id=p.escola_id AND te.profile_id=p.profile_id
  WHERE p.id=p_prof AND p.escola_id=p_school) THEN
  RAISE EXCEPTION 'PEDAGOGICAL_WORKLOAD_TEACHER_FORBIDDEN' USING ERRCODE='42501'; END IF;
 -- The school-wide workload limit may change only if every current assignment
 -- belongs to the authorised scope. Empty or partially visible ownership fails closed.
 FOR v_class IN
  SELECT DISTINCT t.id FROM public.turmas t
  WHERE t.escola_id=p_school AND t.session_id=v_year AND (
   t.professor_titular_id=p_prof OR EXISTS(SELECT 1 FROM public.turma_disciplinas td
    WHERE td.escola_id=t.escola_id AND td.turma_id=t.id AND td.professor_id=p_prof)
   OR EXISTS(SELECT 1 FROM public.turma_disciplinas_professores td
    WHERE td.escola_id=t.escola_id AND td.turma_id=t.id AND td.professor_id=p_prof))
  ORDER BY t.id
 LOOP
  PERFORM klasse_private.assert_pedagogical_writer_turma(p_school,'teachers.workload.manage',v_class.id,p_write);
  v_seen:=v_seen+1;
 END LOOP;
 IF v_seen=0 THEN RAISE EXCEPTION 'PEDAGOGICAL_WORKLOAD_TEACHER_FORBIDDEN' USING ERRCODE='42501'; END IF;
END $scope$;
REVOKE ALL ON FUNCTION klasse_private.assert_pedagogical_workload_teacher(uuid,uuid,boolean) FROM PUBLIC,anon,authenticated,service_role;

CREATE OR REPLACE FUNCTION public.assign_teacher_regime_atomic(p_escola_id uuid, p_turma_id uuid, p_regime text, p_professor_id uuid DEFAULT NULL::uuid, p_matriz_ids uuid[] DEFAULT NULL::uuid[])
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE v_dp boolean; v_actor uuid:=(SELECT auth.uid()); v_ano uuid; v_item uuid; v_ids uuid[]; v_total integer:=0;
 v_regime_actual text; v_titular_actual uuid;
BEGIN
 v_dp:=(SELECT klasse_private.is_pedagogical_principal()) AND klasse_private.pedagogical_domain_restricted(p_escola_id);
 IF NOT coalesce(public.klasse_auth_session_live(),false) THEN RAISE EXCEPTION 'PEDAGOGICAL_WRITER_FORBIDDEN' USING ERRCODE='42501'; END IF;
 IF v_dp THEN
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('klasse:teacher-assign:'||p_escola_id::text,0));
  PERFORM klasse_private.assert_pedagogical_writer_turma(p_escola_id,'teachers.regime.manage',p_turma_id,true);
 ELSIF v_actor IS NULL OR NOT EXISTS (SELECT 1 FROM public.escola_users eu WHERE eu.escola_id=p_escola_id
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
DECLARE v_dp boolean; v_profile uuid; v_contract integer;
BEGIN
 v_dp:=(SELECT klasse_private.is_pedagogical_principal()) AND klasse_private.pedagogical_domain_restricted(p_escola_id);
 IF NOT coalesce(public.klasse_auth_session_live(),false) THEN RAISE EXCEPTION 'PEDAGOGICAL_WRITER_FORBIDDEN' USING ERRCODE='42501'; END IF;
 IF v_dp THEN
  PERFORM klasse_private.assert_pedagogical_workload_teacher(p_escola_id,p_professor_id);
 ELSIF (SELECT auth.uid()) IS NULL OR NOT EXISTS (SELECT 1 FROM public.escola_users eu WHERE eu.escola_id=p_escola_id
 AND eu.user_id=(SELECT auth.uid()) AND COALESCE(eu.papel,eu.role) IN ('admin','admin_escola','admin_secretaria','admin_secretario','admin_financeiro','diretor','staff_admin','secretaria','secretaria_financeiro'))
 THEN RAISE EXCEPTION 'TEACHER_LOAD_FORBIDDEN'; END IF;
 SELECT pr.profile_id INTO v_profile FROM public.professores pr WHERE pr.escola_id=p_escola_id AND pr.id=p_professor_id;
 IF NOT FOUND THEN RAISE EXCEPTION 'TEACHER_LOAD_NOT_FOUND'; END IF;
 IF v_dp THEN
  IF p_contratual_minutos IS NOT NULL THEN RAISE EXCEPTION 'PEDAGOGICAL_CONTRACT_FORBIDDEN' USING ERRCODE='42501'; END IF;
  SELECT te.carga_contratual_minutos INTO v_contract FROM public.teachers te
   WHERE te.escola_id=p_escola_id AND te.profile_id=v_profile FOR UPDATE;
  PERFORM public.apply_teacher_workload_internal(p_escola_id,v_profile,p_unidade,p_limite,v_contract);
 ELSE
  PERFORM public.apply_teacher_workload_internal(p_escola_id,v_profile,p_unidade,p_limite,p_contratual_minutos);
 END IF;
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
  v_year uuid;
  v_dp boolean;
  v_colunas jsonb;
  v_linhas jsonb;
BEGIN
  IF auth.uid() IS NULL OR NOT coalesce(public.klasse_auth_session_live(),false) THEN RAISE EXCEPTION 'REPORT_FORBIDDEN' USING ERRCODE='42501'; END IF;
  v_dp:=(SELECT klasse_private.is_pedagogical_principal()) AND klasse_private.pedagogical_domain_restricted(p_escola_id);
  IF v_user_escola_id IS NULL OR v_user_escola_id <> p_escola_id THEN
    RAISE EXCEPTION 'AUTH: Acesso negado. Violação de isolamento de Tenant.';
  END IF;

  IF v_dp THEN
    v_year:=klasse_private.assert_pedagogical_writer_turma(p_escola_id,'reports.academic',p_turma_id,false);
  ELSIF NOT public.user_has_role_in_school(p_escola_id, ARRAY['admin_escola', 'secretaria']) THEN
    RAISE EXCEPTION 'AUTH: Permissão insuficiente para gerar mapas estatísticos.';
  END IF;

  IF p_periodo_letivo_id IS NOT NULL THEN
    SELECT pl.numero
    INTO v_periodo_numero
    FROM public.periodos_letivos pl
    WHERE pl.id = p_periodo_letivo_id
      AND pl.escola_id = p_escola_id
      AND (NOT v_dp OR pl.ano_letivo_id=v_year);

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
    JOIN public.alunos al ON al.id = m.aluno_id AND al.escola_id=m.escola_id
    JOIN public.vw_boletim_por_matricula vbm ON vbm.matricula_id = m.id
    WHERE m.escola_id = p_escola_id
      AND m.turma_id = p_turma_id
      AND (NOT v_dp OR m.session_id=v_year)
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
DECLARE v_dp boolean; v_actor uuid:=(SELECT auth.uid()); v_ano uuid;
BEGIN
 v_dp:=(SELECT klasse_private.is_pedagogical_principal()) AND klasse_private.pedagogical_domain_restricted(p_escola_id);
 IF NOT coalesce(public.klasse_auth_session_live(),false) THEN RAISE EXCEPTION 'PEDAGOGICAL_WRITER_FORBIDDEN' USING ERRCODE='42501'; END IF;
 IF v_dp THEN
  PERFORM klasse_private.assert_pedagogical_workload_teacher(p_escola_id,p_professor_id,false);
 ELSIF v_actor IS NULL OR NOT EXISTS (SELECT 1 FROM public.escola_users eu WHERE eu.escola_id=p_escola_id AND eu.user_id=v_actor
 AND COALESCE(eu.papel,eu.role) IN ('admin','admin_escola','admin_secretaria','admin_secretario','admin_financeiro','diretor','staff_admin','secretaria','secretaria_financeiro'))
 THEN RAISE EXCEPTION 'TEACHER_LOAD_FORBIDDEN'; END IF;
 SELECT a.id INTO v_ano FROM public.anos_letivos a WHERE a.escola_id=p_escola_id AND a.ativo
 ORDER BY a.data_inicio DESC NULLS LAST,a.ano DESC,a.id LIMIT 1;
 IF v_dp THEN
  RETURN QUERY SELECT CASE WHEN t.carga_lectiva_limite_minutos IS NULL THEN 'tempos' ELSE 'minutos' END,
   COALESCE(t.carga_lectiva_limite_minutos,t.carga_horaria_maxima),NULL::integer,
   CASE WHEN v_ano IS NULL THEN NULL ELSE w.tempos END,CASE WHEN v_ano IS NULL THEN NULL ELSE w.minutos END
  FROM public.teachers t JOIN public.professores pr ON pr.escola_id=t.escola_id AND pr.profile_id=t.profile_id
  CROSS JOIN LATERAL public.teacher_weekly_load_internal(p_escola_id,v_ano,p_professor_id) w
  WHERE t.escola_id=p_escola_id AND pr.id=p_professor_id;
  RETURN;
 END IF;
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
DECLARE v_dp boolean; v_ano uuid; v_regime text; v_titular uuid; v_ids uuid[]; v_all uuid[];
 v_item record; v_seen integer:=0; v_total integer:=0; v_titular_outside boolean:=false;
BEGIN
 v_dp:=(SELECT klasse_private.is_pedagogical_principal()) AND klasse_private.pedagogical_domain_restricted(p_escola_id);
 IF NOT coalesce(public.klasse_auth_session_live(),false) THEN RAISE EXCEPTION 'PEDAGOGICAL_WRITER_FORBIDDEN' USING ERRCODE='42501'; END IF;
 IF v_dp THEN
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('klasse:teacher-assign:'||p_escola_id::text,0));
  PERFORM klasse_private.assert_pedagogical_writer_turma(p_escola_id,'teachers.regime.manage',p_turma_id,true);
 ELSIF (SELECT auth.uid()) IS NULL OR NOT EXISTS (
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
DECLARE v_dp boolean; v_actor uuid:=(SELECT auth.uid()); v_ano uuid; v_regime text; v_titular uuid;
 v_item record; v_total integer:=0;
BEGIN
 v_dp:=(SELECT klasse_private.is_pedagogical_principal()) AND klasse_private.pedagogical_domain_restricted(p_escola_id);
 IF NOT coalesce(public.klasse_auth_session_live(),false) THEN RAISE EXCEPTION 'PEDAGOGICAL_WRITER_FORBIDDEN' USING ERRCODE='42501'; END IF;
 IF v_dp THEN
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('klasse:teacher-assign:'||p_escola_id::text,0));
  PERFORM klasse_private.assert_pedagogical_writer_turma(p_escola_id,'teachers.regime.manage',p_turma_id,true);
 ELSIF v_actor IS NULL OR NOT EXISTS (SELECT 1 FROM public.escola_users eu WHERE eu.escola_id=p_escola_id AND eu.user_id=v_actor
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
NOTIFY pgrst,'reload schema';
COMMIT;
