-- Disposable PG17 only: use exact installed function bodies for the digest guard.
\set ON_ERROR_STOP on
DO $$ BEGIN IF current_database()<>'canonical_teacher_fixture' THEN RAISE EXCEPTION 'disposable fixture required'; END IF; END $$;
CREATE ROLE authenticated NOLOGIN;
CREATE ROLE anon NOLOGIN;
CREATE SCHEMA auth;
CREATE SCHEMA internal;
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('fixture.actor',true),'')::uuid $$;
CREATE FUNCTION public.safe_auth_uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT auth.uid() $$;
CREATE FUNCTION public.current_tenant_escola_id() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('fixture.tenant',true),'')::uuid $$;
CREATE FUNCTION public.klasse_auth_session_live() RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT coalesce(current_setting('fixture.live',true)='yes',false) $$;
CREATE FUNCTION public.klasse_identity_legacy_role_allowed(uuid,text) RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT public.klasse_auth_session_live() $$;
CREATE FUNCTION public.klasse_identity_teacher_role_granted(uuid) RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT false $$;
CREATE TABLE public.escola_users(escola_id uuid,user_id uuid,papel text,tenant_type text DEFAULT 'k12');
CREATE TABLE public.professores(id uuid,escola_id uuid,profile_id uuid);
CREATE TABLE public.turmas(id uuid,escola_id uuid,nome text,status_fecho text,curso_id uuid,classe_id uuid,session_id uuid,ano_letivo_id uuid,ano_letivo int DEFAULT 2026);
CREATE TABLE public.turma_disciplinas(id uuid,escola_id uuid,turma_id uuid,curso_matriz_id uuid,professor_id uuid,carga_horaria_semanal int,avaliacao_disciplina_id uuid,periodos_ativos int[]);
CREATE TABLE public.turma_disciplinas_professores(id uuid,escola_id uuid,turma_id uuid,disciplina_id uuid,professor_id uuid);
CREATE TABLE public.curso_matriz(id uuid,escola_id uuid,curso_id uuid,classe_id uuid,disciplina_id uuid,ativo boolean,curso_curriculo_id uuid,carga_horaria_semanal int,avaliacao_disciplina_id uuid);
CREATE TABLE public.curso_curriculos(id uuid,escola_id uuid,ano_letivo_id uuid,status text);
CREATE TABLE public.disciplinas_catalogo(id uuid,escola_id uuid,nome text);
CREATE TABLE public.anos_letivos(id uuid,escola_id uuid,ativo boolean,data_inicio date,ano int);
CREATE FUNCTION public.user_has_role_in_school(uuid,text[]) RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT EXISTS(SELECT 1 FROM public.escola_users WHERE escola_id=$1 AND user_id=auth.uid() AND papel=ANY($2)) $$;

-- PL/pgSQL grade writer requires the wider academic schema at runtime; actual
-- grade persistence is covered by the existing signed-JWT/concurrency suite.
SET check_function_bodies=off;
CREATE OR REPLACE FUNCTION public.get_professor_atribuicoes()
 RETURNS TABLE(turma_id uuid, turma_nome text, turma_status_fecho text, disciplina_id uuid, disciplina_nome text, curso_matriz_id uuid, turma_disciplina_id uuid)
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  WITH professor AS (
    SELECT p.id AS professor_id, p.escola_id
    FROM public.professores p
    WHERE p.profile_id = auth.uid()
      AND p.escola_id = public.current_tenant_escola_id() AND public.klasse_identity_legacy_role_allowed(p.escola_id,'teacher')
    LIMIT 1
  ),
  assignments AS (
    SELECT DISTINCT ON (tdp.turma_id, tdp.disciplina_id)
      tdp.turma_id,
      tdp.disciplina_id,
      tdp.professor_id,
      p.escola_id,
      tdp.turma_id AS assignment_turma_id
    FROM professor p
    JOIN public.turma_disciplinas_professores tdp
      ON tdp.escola_id = p.escola_id
     AND tdp.professor_id = p.professor_id
    ORDER BY tdp.turma_id, tdp.disciplina_id, tdp.id
  )
  SELECT DISTINCT ON (a.turma_id, a.disciplina_id)
    a.turma_id,
    t.nome AS turma_nome,
    t.status_fecho AS turma_status_fecho,
    a.disciplina_id,
    dc.nome AS disciplina_nome,
    cm.id AS curso_matriz_id,
    td.id AS turma_disciplina_id
  FROM assignments a
  JOIN public.turmas t
    ON t.id = a.turma_id
   AND t.escola_id = a.escola_id
  JOIN public.curso_matriz cm
    ON cm.escola_id = a.escola_id
   AND cm.curso_id = t.curso_id
   AND cm.classe_id = t.classe_id
   AND cm.disciplina_id = a.disciplina_id
   AND cm.ativo = true
  JOIN public.turma_disciplinas td
    ON td.escola_id = a.escola_id
   AND td.turma_id = a.turma_id
   AND td.curso_matriz_id = cm.id
  LEFT JOIN public.disciplinas_catalogo dc
    ON dc.id = a.disciplina_id
   AND dc.escola_id = a.escola_id
  ORDER BY a.turma_id, a.disciplina_id, td.id;
$function$
;
CREATE OR REPLACE FUNCTION public.get_teacher_assignments_by_profiles(p_escola_id uuid, p_profile_ids uuid[])
 RETURNS TABLE(profile_id uuid, turma_id uuid, turma_nome text, disciplina_nome text, carga_horaria_semanal integer)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_ano_letivo_id uuid;
BEGIN
  IF p_escola_id IS NULL THEN
    RETURN;
  END IF;

  IF p_escola_id IS DISTINCT FROM public.current_tenant_escola_id() THEN
    RAISE EXCEPTION 'AUTH: escola_id inválido.';
  END IF;

  IF NOT public.user_has_role_in_school(
    p_escola_id, ARRAY['admin_escola', 'admin', 'secretaria', 'staff_admin', 'admin_financeiro', 'secretaria_financeiro']
  ) THEN
    RAISE EXCEPTION 'AUTH: Permissão negada.';
  END IF;

  IF p_profile_ids IS NULL OR cardinality(p_profile_ids) = 0 THEN
    RETURN;
  END IF;

  SELECT a.id INTO v_ano_letivo_id
  FROM public.anos_letivos AS a
  WHERE a.escola_id = p_escola_id AND a.ativo = true
  ORDER BY a.data_inicio DESC NULLS LAST, a.ano DESC, a.id
  LIMIT 1;

  IF v_ano_letivo_id IS NULL THEN
    RETURN;
  END IF;

  RETURN QUERY
  WITH target_turmas AS (
    SELECT t.id, t.escola_id, t.session_id, t.curso_id, t.classe_id, t.nome
    FROM public.turmas AS t
    WHERE t.escola_id = p_escola_id AND t.session_id = v_ano_letivo_id
  ),
  candidates AS (
    -- The canonical link: teacher directly assigned to turma_disciplinas.
    SELECT
      pr.profile_id AS teacher_profile_id,
      t.id AS assigned_turma_id,
      t.nome AS assigned_turma_name,
      cm.disciplina_id AS assigned_disciplina_id,
      dc.nome AS assigned_disciplina_name,
      COALESCE(td.carga_horaria_semanal, cm.carga_horaria_semanal)::integer AS assigned_load,
      0 AS source_priority
    FROM public.turma_disciplinas AS td
    JOIN target_turmas AS t
      ON t.id = td.turma_id AND t.escola_id = td.escola_id
    JOIN public.curso_matriz AS cm
      ON cm.id = td.curso_matriz_id
     AND cm.escola_id = t.escola_id
     AND cm.curso_id = t.curso_id
     AND cm.classe_id = t.classe_id
     AND cm.ativo = true
    JOIN public.curso_curriculos AS cc
      ON cc.id = cm.curso_curriculo_id
     AND cc.ano_letivo_id = t.session_id
     AND cc.status = 'published'
    JOIN public.professores AS pr
      ON pr.id = td.professor_id AND pr.escola_id = t.escola_id
    LEFT JOIN public.disciplinas_catalogo AS dc
      ON dc.id = cm.disciplina_id AND dc.escola_id = t.escola_id
    WHERE pr.profile_id = ANY(p_profile_ids)

    UNION ALL

    -- Additional / shared links. Never cross-join all matrices for a subject.
    SELECT
      pr.profile_id AS teacher_profile_id,
      t.id AS assigned_turma_id,
      t.nome AS assigned_turma_name,
      tdp.disciplina_id AS assigned_disciplina_id,
      dc.nome AS assigned_disciplina_name,
      load_info.assigned_load,
      1 AS source_priority
    FROM public.turma_disciplinas_professores AS tdp
    JOIN target_turmas AS t
      ON t.id = tdp.turma_id AND t.escola_id = tdp.escola_id
    JOIN public.professores AS pr
      ON pr.id = tdp.professor_id AND pr.escola_id = t.escola_id
    JOIN public.disciplinas_catalogo AS dc
      ON dc.id = tdp.disciplina_id AND dc.escola_id = t.escola_id
    LEFT JOIN LATERAL (
      SELECT COALESCE(td.carga_horaria_semanal, cm.carga_horaria_semanal)::integer AS assigned_load
      FROM public.turma_disciplinas AS td
      JOIN public.curso_matriz AS cm
        ON cm.id = td.curso_matriz_id
       AND cm.escola_id = t.escola_id
       AND cm.curso_id = t.curso_id
       AND cm.classe_id = t.classe_id
       AND cm.disciplina_id = tdp.disciplina_id
       AND cm.ativo = true
      JOIN public.curso_curriculos AS cc
        ON cc.id = cm.curso_curriculo_id
       AND cc.ano_letivo_id = t.session_id
       AND cc.status = 'published'
      WHERE td.escola_id = t.escola_id AND td.turma_id = t.id
      ORDER BY td.id
      LIMIT 1
    ) AS load_info ON true
    WHERE pr.profile_id = ANY(p_profile_ids)
  )
  SELECT DISTINCT ON (c.teacher_profile_id, c.assigned_turma_id, c.assigned_disciplina_id)
    c.teacher_profile_id,
    c.assigned_turma_id,
    c.assigned_turma_name,
    c.assigned_disciplina_name,
    c.assigned_load
  FROM candidates AS c
  ORDER BY
    c.teacher_profile_id,
    c.assigned_turma_id,
    c.assigned_disciplina_id,
    c.source_priority;
END;
$function$
;
CREATE OR REPLACE FUNCTION internal.klasse_grade_teacher(p_escola uuid, p_td uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
 select coalesce(p_escola=public.current_tenant_escola_id(),false) and exists (
  select 1 from public.turma_disciplinas td
  join public.curso_matriz cm on cm.id=td.curso_matriz_id and cm.escola_id=td.escola_id
  join public.professores pr on pr.escola_id=td.escola_id and pr.profile_id=(select auth.uid())
  join public.escola_users eu on eu.escola_id=pr.escola_id and eu.user_id=pr.profile_id and (eu.papel::text='professor' OR public.klasse_identity_teacher_role_granted(p_escola))
  where public.klasse_identity_legacy_role_allowed(p_escola,'teacher') and td.id=p_td and td.escola_id=p_escola
    and (td.professor_id=pr.id or exists (
      select 1 from public.turma_disciplinas_professores tdp where tdp.escola_id=td.escola_id
      and tdp.turma_id=td.turma_id and tdp.disciplina_id=cm.disciplina_id and tdp.professor_id=pr.id
    ))
 );
$function$
;
CREATE OR REPLACE FUNCTION internal.klasse_grade_teacher_subjects(p_escola uuid)
 RETURNS TABLE(turma_id uuid, disciplina_id uuid)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
 select distinct td.turma_id,d.disciplina_id
 from public.professores pr join public.escola_users eu on eu.escola_id=pr.escola_id and eu.user_id=pr.profile_id and (eu.papel::text='professor' OR public.klasse_identity_teacher_role_granted(p_escola))
 join public.turma_disciplinas td on td.escola_id=pr.escola_id
 join public.curso_matriz cm on cm.id=td.curso_matriz_id and cm.escola_id=td.escola_id
 cross join lateral (values (cm.disciplina_id),(td.avaliacao_disciplina_id),(cm.avaliacao_disciplina_id)) d(disciplina_id)
 where public.klasse_identity_legacy_role_allowed(p_escola,'teacher') and pr.escola_id=p_escola and p_escola=public.current_tenant_escola_id() and pr.profile_id=(select auth.uid())
 and d.disciplina_id is not null
 and (td.professor_id=pr.id or exists (select 1 from public.turma_disciplinas_professores tdp
 where tdp.escola_id=td.escola_id and tdp.turma_id=td.turma_id and tdp.disciplina_id=cm.disciplina_id and tdp.professor_id=pr.id));
$function$
;
CREATE OR REPLACE FUNCTION public.lancar_notas_batch(p_escola_id uuid, p_turma_id uuid, p_disciplina_id uuid, p_turma_disciplina_id uuid, p_trimestre integer, p_tipo_avaliacao text, p_notas jsonb, p_is_isento boolean DEFAULT false)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'auth'
AS $function$
DECLARE
  v_actor_id uuid := public.safe_auth_uid();
  v_claims jsonb := '{}'::jsonb;
  v_is_service_role boolean := false;
  v_is_staff boolean := false;
  v_pedagogical boolean := false;
  v_pedagogical_context jsonb;
  v_can_write_pending boolean := false;
  v_professor_id uuid;
  v_turma record;
  v_turma_disciplina record;
  v_assessment_type text;
  v_stage_snapshot jsonb;
  v_disciplina_matriz_id uuid;
  v_ano_ativo boolean := false;
  v_hist_mat uuid;
  v_periodo_letivo_id uuid;
  v_regime jsonb;
  v_escala text;
  v_nota_max numeric(6,2);
  v_avaliacao_id uuid;
  v_matricula_id uuid;
  v_aluno_id uuid;
  v_valor numeric;
  v_rows_to_upsert jsonb[] := '{}';
  nota_record jsonb;
  v_inserted_count bigint := 0;
  v_updated_count bigint := 0;
  v_portal text := 'professor';
  v_guarded boolean := false;
  v_versions jsonb := '{}'::jsonb;
BEGIN
  BEGIN
    v_claims := COALESCE(NULLIF(current_setting('request.jwt.claims', true), '')::jsonb, '{}'::jsonb);
  EXCEPTION WHEN OTHERS THEN
    v_claims := '{}'::jsonb;
  END;

  v_is_service_role :=
    COALESCE(NULLIF(current_setting('request.jwt.claim.role', true), ''), '') = 'service_role'
    OR COALESCE(v_claims->>'role', '') = 'service_role';

  IF p_notas IS NULL OR jsonb_typeof(p_notas) IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'DATA: O lote de notas deve ser um array.';
  END IF;

  IF jsonb_array_length(p_notas) < 1 OR jsonb_array_length(p_notas) > 50 THEN
    RAISE EXCEPTION 'DATA: O lote de notas deve conter entre 1 e 50 alunos.';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM (
      SELECT item->>'aluno_id' AS aluno_id
      FROM jsonb_array_elements(p_notas) AS item
      GROUP BY item->>'aluno_id'
      HAVING count(*) > 1
    ) duplicated
  ) THEN
    RAISE EXCEPTION 'DATA: O lote contém aluno_id duplicado.';
  END IF;

  SELECT COALESCE(bool_or(value ? 'expected'), false) INTO v_guarded FROM jsonb_array_elements(p_notas);

  IF p_trimestre NOT BETWEEN 1 AND 3 THEN
    RAISE EXCEPTION 'DATA: Trimestre inválido.';
  END IF;

  IF NULLIF(btrim(COALESCE(p_tipo_avaliacao, '')), '') IS NULL
     OR length(btrim(p_tipo_avaliacao)) > 40 THEN
    RAISE EXCEPTION 'DATA: Tipo de avaliação inválido.';
  END IF;

  IF NOT v_is_service_role THEN
    IF v_actor_id IS NULL THEN
      RAISE EXCEPTION 'AUTH: Utilizador não autenticado.';
    END IF;

    IF public.current_tenant_escola_id() IS DISTINCT FROM p_escola_id THEN
      RAISE EXCEPTION 'AUTH: Escola fora do tenant ativo.';
    END IF;

    SELECT EXISTS(SELECT 1 FROM public.escola_users eu WHERE eu.escola_id=p_escola_id AND eu.user_id=v_actor_id AND eu.tenant_type='k12' AND eu.papel='diretor_pedagogico') INTO v_pedagogical;
    IF v_pedagogical THEN
      IF NOT klasse_private.has_academic_capability(p_escola_id,'grades.write') OR p_is_isento IS DISTINCT FROM false OR NOT v_guarded THEN
        RAISE EXCEPTION 'PEDAGOGICAL_GRADE_WRITE_FORBIDDEN' USING ERRCODE='42501'; END IF;
      v_is_staff:=true;
    ELSE
    v_is_staff := public.user_has_role_in_school(
      p_escola_id,
      ARRAY[
        'secretaria',
        'secretaria_financeiro',
        'admin_financeiro',
        'admin_secretaria',
        'admin_secretario',
        'admin',
        'admin_escola',
        'staff_admin',
        'diretor'
      ]
    );

    -- The existing staff set includes financial roles. Those roles must
    -- NOT gain new powers over a pending academic record.
    -- user_has_role_in_school expands 'secretaria' to financial roles.
    -- For an exceptional pending-grade write we intentionally use exact roles.
    v_can_write_pending := EXISTS (
      SELECT 1 FROM public.escola_users eu
      WHERE eu.escola_id = p_escola_id AND eu.user_id = v_actor_id
        AND eu.papel IN ('secretaria','admin_secretaria','admin_secretario','admin_financeiro','admin','admin_escola','staff_admin','diretor')
    );

    END IF;
    IF NOT v_is_staff THEN
      IF NOT public.klasse_identity_legacy_role_allowed(p_escola_id,'teacher') THEN
        RAISE EXCEPTION 'TEACHING_ACCESS_BLOCKED' USING ERRCODE='42501';
      END IF;
      SELECT p.id
      INTO v_professor_id
      FROM public.professores p
      WHERE p.profile_id = v_actor_id
        AND p.escola_id = p_escola_id
      LIMIT 1;

      IF v_professor_id IS NULL THEN
        RAISE EXCEPTION 'AUTH: Professor não encontrado para este utilizador.';
      END IF;
    ELSE
      v_portal := CASE WHEN v_pedagogical THEN 'admin' ELSE 'secretaria' END;
    END IF;
  ELSE
    v_portal := 'service_role';
  END IF;

  SELECT
    t.id,
    t.escola_id,
    t.session_id,
    t.ano_letivo,
    t.status_fecho
  INTO v_turma
  FROM public.turmas t
  WHERE t.id = p_turma_id
    AND t.escola_id = p_escola_id;

  IF v_turma.id IS NULL THEN
    RAISE EXCEPTION 'DATA: Turma não encontrada.';
  END IF;

  IF v_pedagogical THEN
    v_pedagogical_context:=klasse_private.pedagogical_grade_entry_context(p_escola_id,v_turma.session_id,p_turma_id,p_disciplina_id,p_turma_disciplina_id,p_trimestre,true);
    IF NOT EXISTS(SELECT 1 FROM jsonb_each_text(v_pedagogical_context->'codes') c WHERE c.value=p_tipo_avaliacao) THEN
      RAISE EXCEPTION 'PEDAGOGICAL_GRADE_COMPONENT_FORBIDDEN' USING ERRCODE='42501'; END IF;
  END IF;

  IF v_turma.session_id IS NULL THEN
    RAISE EXCEPTION 'DATA: Turma sem vínculo ao ano letivo canónico.';
  END IF;

  SELECT COALESCE(al.ativo, false)
  INTO v_ano_ativo
  FROM public.anos_letivos al
  WHERE al.id = v_turma.session_id
    AND al.escola_id = p_escola_id
    AND al.ano = v_turma.ano_letivo;

  IF NOT COALESCE(v_ano_ativo, false) THEN
    IF jsonb_array_length(p_notas) <> 1 OR v_is_service_role THEN
      RAISE EXCEPTION 'ACADEMIC_YEAR_READ_ONLY: só correção histórica individual autorizada'
        USING ERRCODE='42501';
    END IF;
    SELECT m.id INTO v_hist_mat
    FROM public.matriculas m
    WHERE m.escola_id=p_escola_id AND m.turma_id=p_turma_id
      AND m.session_id=v_turma.session_id
      AND m.aluno_id=(p_notas->0->>'aluno_id')::uuid
      AND public.can_write_historical_grade(p_escola_id,m.id,v_actor_id)
    LIMIT 1;
    IF v_hist_mat IS NULL THEN
      RAISE EXCEPTION 'ACADEMIC_YEAR_READ_ONLY: autorização histórica individual inexistente'
        USING ERRCODE='42501';
    END IF;
  END IF;

  SELECT
    td.id,
    td.professor_id,
    td.curso_matriz_id,
    td.periodos_ativos
  INTO v_turma_disciplina
  FROM public.turma_disciplinas td
  WHERE td.id = p_turma_disciplina_id
    AND td.escola_id = p_escola_id
    AND td.turma_id = p_turma_id;

  IF v_turma_disciplina.id IS NULL THEN
    RAISE EXCEPTION 'DATA: Disciplina não atribuída a esta turma.';
  END IF;
  IF COALESCE(cardinality(v_turma_disciplina.periodos_ativos),0) > 0
     AND NOT p_trimestre = ANY(v_turma_disciplina.periodos_ativos) THEN
    RAISE EXCEPTION 'DATA: Disciplina não lecionada neste trimestre.';
  END IF;

  SELECT cm.disciplina_id
  INTO v_disciplina_matriz_id
  FROM public.curso_matriz cm
  WHERE cm.id = v_turma_disciplina.curso_matriz_id
    AND cm.escola_id = p_escola_id;

  IF v_disciplina_matriz_id IS DISTINCT FROM p_disciplina_id THEN
    RAISE EXCEPTION 'DATA: A disciplina não corresponde à matriz atribuída à turma.';
  END IF;

  IF NOT v_is_service_role AND NOT v_is_staff THEN
    IF v_turma_disciplina.professor_id IS DISTINCT FROM v_professor_id THEN
      IF NOT EXISTS (
        SELECT 1
        FROM public.turma_disciplinas_professores tdp
        WHERE tdp.escola_id = p_escola_id
          AND tdp.turma_id = p_turma_id
          AND tdp.disciplina_id = p_disciplina_id
          AND tdp.professor_id = v_professor_id
      ) THEN
        RAISE EXCEPTION 'AUTH: Professor não atribuído a esta disciplina/turma.';
      END IF;
    END IF;
  END IF;

  IF NOT v_is_service_role AND NOT v_is_staff AND NOT v_guarded THEN
    RAISE EXCEPTION 'GRADE_REVISION_REQUIRED: recarregue a pauta antes de guardar.' USING ERRCODE = '40001';
  END IF;

  -- Stage is a typed curricular offering, never a caller-selected grade type.
  v_assessment_type := internal.raa_offering_assessment_type_v1(p_escola_id,v_turma_disciplina.curso_matriz_id);
  IF v_assessment_type = 'estagio' THEN
    IF EXISTS(SELECT 1 FROM pg_catalog.pg_constraint
      WHERE conrelid='public.modelos_avaliacao'::regclass
        AND conname='raa_typed_model_default_activation_gate_v1') THEN
      RAISE EXCEPTION 'RAA_STAGE_ACTIVATION_PENDING' USING ERRCODE='23514';
    END IF;
    -- Match preparation lock order: turma then offering. Recheck the context
    -- and assignment after waiting; no stale snapshot may authorize a grade.
    PERFORM 1 FROM public.turmas t JOIN public.anos_letivos y
      ON y.id=t.session_id AND y.escola_id=t.escola_id
      WHERE t.id=p_turma_id AND t.escola_id=p_escola_id
        AND t.session_id=v_turma.session_id AND t.ano_letivo=v_turma.ano_letivo
        AND t.status_fecho='ABERTO' AND y.ativo IS TRUE
      FOR SHARE OF t,y;
    IF NOT FOUND THEN RAISE EXCEPTION 'RAA_STAGE_YEAR_LOCKED' USING ERRCODE='23514'; END IF;
    SELECT td.avaliacao_modelo_snapshot INTO v_stage_snapshot
      FROM public.turma_disciplinas td
      WHERE td.id=p_turma_disciplina_id AND td.escola_id=p_escola_id AND td.turma_id=p_turma_id
        AND td.curso_matriz_id=v_turma_disciplina.curso_matriz_id
        AND td.professor_id IS NOT DISTINCT FROM v_turma_disciplina.professor_id
        AND td.periodos_ativos IS NOT DISTINCT FROM v_turma_disciplina.periodos_ativos
      FOR SHARE;
    IF NOT FOUND OR v_stage_snapshot->>'tipo' IS DISTINCT FROM 'estagio'
      OR v_stage_snapshot->>'estado' IS DISTINCT FROM 'resolvido'
      OR internal.raa_offering_assessment_type_v1(p_escola_id,v_turma_disciplina.curso_matriz_id) IS DISTINCT FROM 'estagio'
    THEN RAISE EXCEPTION 'RAA_STAGE_MODEL_REQUIRED' USING ERRCODE='23514'; END IF;
    -- Professional records are not an extension of financial permissions.
    IF v_is_service_role OR (v_is_staff AND NOT EXISTS(
      SELECT 1 FROM public.escola_users eu WHERE eu.escola_id=p_escola_id AND eu.user_id=v_actor_id
      AND eu.papel IN ('secretaria','admin_secretaria','admin_secretario','admin','admin_escola','staff_admin','diretor')
    )) THEN RAISE EXCEPTION 'RAA_STAGE_FORBIDDEN' USING ERRCODE='42501'; END IF;
    -- Stage preparation requires active enrolment; do not inherit the generic
    -- pending/historical staff exception for this new professional path.
    v_can_write_pending := false;
  ELSIF EXISTS(SELECT 1 FROM public.turma_disciplinas td WHERE td.id=p_turma_disciplina_id
    AND td.escola_id=p_escola_id AND td.avaliacao_modelo_snapshot->>'tipo'='estagio') THEN
    RAISE EXCEPTION 'RAA_STAGE_CONTEXT_INVALID' USING ERRCODE='23514';
  END IF;

  SELECT pl.id
  INTO v_periodo_letivo_id
  FROM public.periodos_letivos pl
  WHERE pl.escola_id = p_escola_id
    AND pl.ano_letivo_id = v_turma.session_id
    AND pl.tipo = 'TRIMESTRE'
    AND pl.numero = p_trimestre
    AND pl.offering_id IS NULL
  LIMIT 1;

  IF v_periodo_letivo_id IS NULL THEN
    RAISE EXCEPTION 'DATA: Período letivo não encontrado para o ano selecionado.';
  END IF;

  v_regime := public.resolve_regime_academico(p_turma_id);
  v_escala := COALESCE(v_regime->>'escala', '');

  IF v_escala = 'quantitativa_primario' THEN
    v_nota_max := 10;
  ELSIF v_escala = 'quantitativa_secundario' THEN
    v_nota_max := 20;
  ELSE
    RAISE EXCEPTION 'DATA: A escala académica % não aceita lançamento numérico neste fluxo.', NULLIF(v_escala, '');
  END IF;

  IF v_assessment_type = 'estagio' THEN
    IF v_nota_max IS DISTINCT FROM 20::numeric THEN
      RAISE EXCEPTION 'RAA_STAGE_SCALE_INVALID' USING ERRCODE='23514';
    END IF;
    -- Reject incomplete or mixed instrument sets, not just the requested code.
    IF EXISTS(SELECT 1 FROM public.avaliacoes a
      LEFT JOIN internal.raa_stage_instruments_v1(v_stage_snapshot) k ON k.code=a.tipo
      WHERE a.escola_id=p_escola_id AND a.turma_disciplina_id=p_turma_disciplina_id
        AND a.ano_letivo=v_turma.ano_letivo
        AND (a.periodo_letivo_id IS DISTINCT FROM v_periodo_letivo_id OR a.trimestre IS DISTINCT FROM p_trimestre
          OR k.code IS NULL OR a.peso IS DISTINCT FROM k.peso OR a.nota_max IS DISTINCT FROM 20::numeric))
      OR EXISTS(SELECT 1 FROM internal.raa_stage_instruments_v1(v_stage_snapshot) k
        WHERE NOT EXISTS(SELECT 1 FROM public.avaliacoes a WHERE a.escola_id=p_escola_id
          AND a.turma_disciplina_id=p_turma_disciplina_id AND a.ano_letivo=v_turma.ano_letivo
          AND a.periodo_letivo_id=v_periodo_letivo_id AND a.trimestre=p_trimestre
          AND a.tipo=k.code AND a.peso=k.peso AND a.nota_max=20))
    THEN RAISE EXCEPTION 'RAA_STAGE_INSTRUMENT_CONFLICT' USING ERRCODE='23514'; END IF;
    -- Do not upsert an instrument for a professional offering. Reuse the
    -- prepared row and its frozen weights; a caller cannot create a code.
    SELECT a.id INTO v_avaliacao_id
      FROM public.avaliacoes a
      JOIN internal.raa_stage_instruments_v1(v_stage_snapshot) k ON k.code=a.tipo AND k.peso=a.peso
      WHERE a.escola_id=p_escola_id AND a.turma_disciplina_id=p_turma_disciplina_id
        AND a.ano_letivo=v_turma.ano_letivo AND a.periodo_letivo_id=v_periodo_letivo_id
        AND a.trimestre=p_trimestre AND a.tipo=btrim(p_tipo_avaliacao) AND a.nota_max=20
      FOR SHARE OF a;
    IF NOT FOUND THEN RAISE EXCEPTION 'RAA_STAGE_INSTRUMENT_REQUIRED' USING ERRCODE='23514'; END IF;
  ELSE
  INSERT INTO public.avaliacoes (
    escola_id,
    turma_disciplina_id,
    periodo_letivo_id,
    ano_letivo,
    trimestre,
    nome,
    tipo,
    peso,
    nota_max
  )
  VALUES (
    p_escola_id,
    p_turma_disciplina_id,
    v_periodo_letivo_id,
    v_turma.ano_letivo,
    p_trimestre,
    btrim(p_tipo_avaliacao),
    btrim(p_tipo_avaliacao),
    1,
    v_nota_max
  )
  ON CONFLICT (escola_id, turma_disciplina_id, ano_letivo, trimestre, tipo)
  DO UPDATE SET
    nome = EXCLUDED.nome,
    periodo_letivo_id = EXCLUDED.periodo_letivo_id,
    nota_max = EXCLUDED.nota_max
  RETURNING id INTO v_avaliacao_id;
  END IF;

  FOR nota_record IN SELECT value FROM jsonb_array_elements(p_notas)
  LOOP
    IF jsonb_typeof(nota_record) IS DISTINCT FROM 'object'
       OR NULLIF(nota_record->>'aluno_id', '') IS NULL THEN
      RAISE EXCEPTION 'DATA: aluno_id é obrigatório em todas as notas.';
    END IF;

    BEGIN
      v_aluno_id := (nota_record->>'aluno_id')::uuid;
    EXCEPTION WHEN OTHERS THEN
      RAISE EXCEPTION 'DATA: aluno_id inválido: %.', nota_record->>'aluno_id';
    END;

    IF p_is_isento THEN
      v_valor := NULL;
    ELSIF nota_record->'valor' IS NULL OR jsonb_typeof(nota_record->'valor') = 'null' THEN
      v_valor := NULL;
    ELSE
      BEGIN
        v_valor := (nota_record->>'valor')::numeric;
      EXCEPTION WHEN OTHERS THEN
        RAISE EXCEPTION 'DATA: Nota inválida para o aluno %.', nota_record->>'aluno_id';
      END;

      IF v_valor < 0 OR v_valor > v_nota_max THEN
        RAISE EXCEPTION 'DATA: Nota deve estar entre 0 e % para esta turma.', v_nota_max;
      END IF;
    END IF;

    SELECT m.id
    INTO v_matricula_id
    FROM public.matriculas m
    WHERE m.escola_id = p_escola_id
      AND m.turma_id = p_turma_id
      AND m.aluno_id = v_aluno_id
      AND m.session_id = v_turma.session_id
      AND (
        m.ativo IS TRUE
        OR (
          v_hist_mat=m.id
          AND public.can_write_historical_grade(p_escola_id,m.id,v_actor_id)
        )
        OR (
          v_can_write_pending
          AND m.status = 'pendente'
          AND m.ativo IS FALSE
          AND m.status_fecho_origem IS NULL
          AND NOT EXISTS (
            SELECT 1 FROM public.historico_anos h
            WHERE h.escola_id = m.escola_id AND h.matricula_id = m.id
              AND h.resultado_final IS NOT NULL
          )
        )
      )
    ORDER BY m.ativo DESC, m.created_at DESC
    LIMIT 1;

    IF v_matricula_id IS NULL THEN
      RAISE EXCEPTION 'DATA: Aluno % não possui matrícula ativa nesta turma e ano letivo.', nota_record->>'aluno_id';
    END IF;

    IF v_pedagogical THEN
      IF v_valor IS NULL OR NOT EXISTS(SELECT 1 FROM public.matriculas m JOIN public.alunos al ON al.id=m.aluno_id AND al.escola_id=m.escola_id WHERE m.id=v_matricula_id AND m.escola_id=p_escola_id AND m.turma_id=p_turma_id AND m.session_id=v_turma.session_id AND m.ativo IS TRUE AND al.deleted_at IS NULL AND cc_security.allowed_aluno(p_escola_id,al.id) AND internal.matricula_curricular_eligible_v1(p_escola_id,m.id,p_turma_disciplina_id) FOR SHARE OF m) OR EXISTS(SELECT 1 FROM public.notas n JOIN public.avaliacoes av ON av.id=n.avaliacao_id AND av.escola_id=n.escola_id WHERE n.escola_id=p_escola_id AND n.matricula_id=v_matricula_id AND av.turma_disciplina_id=p_turma_disciplina_id AND av.ano_letivo=v_turma.ano_letivo AND av.trimestre=p_trimestre AND n.is_isento IS TRUE) THEN
        RAISE EXCEPTION 'PEDAGOGICAL_GRADE_ENROLLMENT_FORBIDDEN' USING ERRCODE='42501'; END IF;
    END IF;

    IF v_guarded AND (
      NOT (nota_record ? 'expected') OR
      (nota_record->>'matricula_id') IS DISTINCT FROM v_matricula_id::text OR
      (nota_record->'expected' <> 'null'::jsonb AND (
        jsonb_typeof(nota_record->'expected') IS DISTINCT FROM 'object' OR
        NOT ((nota_record->'expected') ?& ARRAY['id','updated_at','valor','is_isento']) OR
        NULLIF(nota_record->'expected'->>'id','') IS NULL
      ))
    ) THEN
      RAISE EXCEPTION 'GRADE_CONFLICT: a matrícula ou revisão da nota mudou; recarregue a pauta.' USING ERRCODE = '40001';
    END IF;

    v_rows_to_upsert := array_append(
      v_rows_to_upsert,
      jsonb_build_object(
        'escola_id', p_escola_id,
        'avaliacao_id', v_avaliacao_id,
        'matricula_id', v_matricula_id,
        'valor', v_valor,
        'is_isento', COALESCE(p_is_isento, false),
        'expected', nota_record->'expected'
      )
    );
  END LOOP;

  IF v_guarded THEN
    -- UPDATE checks the revision after acquiring the actual row lock. INSERT
    -- accepts only a previously absent row; a concurrent insert is a conflict.
    -- A mismatch rolls back every write in this component batch and its audit.
    WITH incoming AS MATERIALIZED (
      SELECT (value->>'escola_id')::uuid AS escola_id,
             (value->>'avaliacao_id')::uuid AS avaliacao_id,
             (value->>'matricula_id')::uuid AS matricula_id,
             (value->>'valor')::numeric AS valor,
             (value->>'is_isento')::boolean AS is_isento,
             value->'expected' AS expected
      FROM unnest(v_rows_to_upsert) AS value
    ), updated AS (
      UPDATE public.notas n SET valor = i.valor, is_isento = i.is_isento, updated_at = clock_timestamp()
      FROM incoming i
      WHERE i.expected <> 'null'::jsonb
        AND n.escola_id=i.escola_id AND n.avaliacao_id=i.avaliacao_id AND n.matricula_id=i.matricula_id
        AND n.id=(i.expected->>'id')::uuid
        AND n.updated_at IS NOT DISTINCT FROM (i.expected->>'updated_at')::timestamptz
        AND n.valor IS NOT DISTINCT FROM (i.expected->>'valor')::numeric
        AND n.is_isento IS NOT DISTINCT FROM (i.expected->>'is_isento')::boolean
      RETURNING n.id,n.matricula_id,n.valor,n.is_isento,n.updated_at,false AS inserted
    ), inserted AS (
      INSERT INTO public.notas(escola_id,avaliacao_id,matricula_id,valor,is_isento)
      SELECT escola_id,avaliacao_id,matricula_id,valor,is_isento FROM incoming WHERE expected = 'null'::jsonb
      ON CONFLICT (escola_id,matricula_id,avaliacao_id) DO NOTHING
      RETURNING id,matricula_id,valor,is_isento,updated_at,true AS inserted
    ), written AS (
      SELECT * FROM updated UNION ALL SELECT * FROM inserted
    )
    SELECT count(*) FILTER (WHERE inserted), count(*) FILTER (WHERE NOT inserted),
      COALESCE(jsonb_object_agg(matricula_id::text,jsonb_build_object('id',id,'updated_at',updated_at,'valor',valor,'is_isento',is_isento)), '{}'::jsonb)
    INTO v_inserted_count,v_updated_count,v_versions FROM written;
    IF v_inserted_count + v_updated_count <> cardinality(v_rows_to_upsert) THEN
      RAISE EXCEPTION 'GRADE_CONFLICT: outra sessão alterou a pauta; recarregue e reveja a nota.' USING ERRCODE = '40001';
    END IF;
  ELSE
  WITH upserted AS (
    INSERT INTO public.notas (
      escola_id,
      avaliacao_id,
      matricula_id,
      valor,
      is_isento
    )
    SELECT
      (value->>'escola_id')::uuid,
      (value->>'avaliacao_id')::uuid,
      (value->>'matricula_id')::uuid,
      (value->>'valor')::numeric,
      (value->>'is_isento')::boolean
    FROM unnest(v_rows_to_upsert) AS value
    ON CONFLICT (escola_id, matricula_id, avaliacao_id)
    DO UPDATE SET
      valor = EXCLUDED.valor,
      is_isento = EXCLUDED.is_isento,
      updated_at = now()
    RETURNING (xmax = 0) AS inserted
  )
  SELECT
    count(*) FILTER (WHERE inserted),
    count(*) FILTER (WHERE NOT inserted)
  INTO v_inserted_count, v_updated_count
  FROM upserted;
  END IF;

  INSERT INTO public.audit_logs (
    escola_id,
    actor_id,
    action,
    entity,
    entity_id,
    portal,
    details
  )
  VALUES (
    p_escola_id,
    v_actor_id,
    'NOTA_LANCADA_BATCH',
    'notas',
    v_avaliacao_id::text,
    v_portal,
    jsonb_build_object(
      'is_isento', COALESCE(p_is_isento, false),
      'trimestre', p_trimestre,
      'tipo', btrim(p_tipo_avaliacao),
      'turma_id', p_turma_id,
      'disciplina_id', p_disciplina_id,
      'session_id', v_turma.session_id,
      'escala', v_escala,
      'nota_max', v_nota_max,
      'inserted', v_inserted_count,
      'updated', v_updated_count
    ) || CASE WHEN v_pedagogical THEN jsonb_build_object('actor_role','diretor_pedagogico') ELSE '{}'::jsonb END
  );

  RETURN jsonb_build_object(
    'ok', true,
    'inserted', v_inserted_count,
    'updated', v_updated_count,
    'escala', v_escala,
    'nota_max', v_nota_max,
    'versions', v_versions
  );
END;
$function$
;
RESET check_function_bodies;
GRANT USAGE ON SCHEMA internal,auth TO authenticated;
REVOKE ALL ON FUNCTION public.get_professor_atribuicoes(),internal.klasse_grade_teacher(uuid,uuid),internal.klasse_grade_teacher_subjects(uuid),public.get_teacher_assignments_by_profiles(uuid,uuid[]),public.lancar_notas_batch(uuid,uuid,uuid,uuid,integer,text,jsonb,boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_professor_atribuicoes(),internal.klasse_grade_teacher(uuid,uuid),internal.klasse_grade_teacher_subjects(uuid),public.get_teacher_assignments_by_profiles(uuid,uuid[]),public.lancar_notas_batch(uuid,uuid,uuid,uuid,integer,text,jsonb,boolean) TO authenticated;
CREATE FUNCTION public.fid(n int) RETURNS uuid LANGUAGE sql IMMUTABLE AS $$ SELECT ('a7550000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid $$;
INSERT INTO public.escola_users(escola_id,user_id,papel) VALUES (fid(1),fid(10),'professor'),(fid(1),fid(11),'professor'),(fid(1),fid(12),'admin_escola'),(fid(2),fid(13),'professor');
INSERT INTO public.professores VALUES (fid(20),fid(1),fid(10)),(fid(21),fid(1),fid(11)),(fid(22),fid(2),fid(13));
INSERT INTO public.anos_letivos VALUES(fid(3),fid(1),true,current_date,2026),(fid(4),fid(2),true,current_date,2026);
INSERT INTO public.turmas(id,escola_id,nome,status_fecho,curso_id,classe_id,session_id,ano_letivo_id) VALUES (fid(30),fid(1),'Class A','ABERTO',fid(40),fid(41),fid(3),fid(3)),(fid(31),fid(2),'Other school','ABERTO',fid(42),fid(43),fid(4),fid(4));
INSERT INTO public.curso_curriculos VALUES(fid(50),fid(1),fid(3),'published'),(fid(51),fid(2),fid(4),'published');
INSERT INTO public.curso_matriz VALUES(fid(60),fid(1),fid(40),fid(41),fid(70),true,fid(50),3,NULL),(fid(61),fid(2),fid(42),fid(43),fid(71),true,fid(51),3,NULL);
INSERT INTO public.disciplinas_catalogo VALUES(fid(70),fid(1),'Matemática'),(fid(71),fid(2),'Matemática');
INSERT INTO public.turma_disciplinas(id,escola_id,turma_id,curso_matriz_id,professor_id,carga_horaria_semanal,avaliacao_disciplina_id) VALUES(fid(80),fid(1),fid(30),fid(60),fid(20),3,NULL),(fid(81),fid(2),fid(31),fid(61),fid(22),3,NULL);
INSERT INTO public.turma_disciplinas_professores VALUES(fid(90),fid(1),fid(30),fid(70),fid(20));
