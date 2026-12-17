-- Forward-only candidate, based on the effective PG17 writer definitions on 2026-12-08.
-- Install only in a disposable clone, after institutional and batch candidates.
-- Revalidate exact definitions, ACLs, RLS, triggers and HTTP before promotion.
BEGIN;
SET LOCAL lock_timeout='5s';
DO $preflight$
DECLARE r record;
BEGIN
 IF to_regprocedure('public.klasse_institutional_membership_authority(uuid)') IS NULL
 OR to_regprocedure('public.curriculo_self_service_allowed_v1(uuid)') IS NULL
 THEN RAISE EXCEPTION 'DIRECTOR_CURRICULUM_PREREQUISITES_MISSING'; END IF;
 FOR r IN SELECT * FROM (VALUES
 ('internal.curriculo_publish_single(uuid,uuid,uuid,integer,boolean,uuid)','8cb114cd4221fe2fa134c9a471aae00f'),
 ('public.curriculo_create_avaliacoes_for_turmas(uuid,uuid,uuid,uuid)','b3650c0a42813e2029b81e8c802ff7d3'),
 ('public.curriculo_ensure_editable_class(uuid,uuid,uuid,uuid)','716a1e250c1957f1950fb9d40874c575'),
 ('public.curriculo_publish_atomic_v2(uuid,uuid,uuid,integer,boolean,uuid)','fb8c544aafd8f3234a0aca579697c0a1'),
 ('public.curriculo_sync_published_offerings(uuid,uuid,uuid,uuid)','e3247e525fb436598a51d37f9a039b66')
 ) AS expected(signature,fingerprint) LOOP
  IF NOT EXISTS(SELECT 1 FROM pg_proc p WHERE p.oid=to_regprocedure(r.signature)
     AND md5(p.prosrc)=r.fingerprint AND NOT p.prosecdef)
  THEN RAISE EXCEPTION 'CURRICULUM_WRITER_DRIFT: %',r.signature; END IF;
 END LOOP;
END $preflight$;

-- Keep the legacy role resolver unchanged: no general admin inheritance.
-- The new roles must use the live, tenant-bound authority, including session/rotation.
CREATE OR REPLACE FUNCTION public.curriculo_self_service_allowed_v1(p_escola_id uuid)
RETURNS boolean LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path='' AS $$
DECLARE v_role text; v_authority jsonb;
BEGIN
 IF public.safe_auth_uid() IS NULL OR p_escola_id IS NULL
 OR public.current_tenant_escola_id() IS DISTINCT FROM p_escola_id
 THEN RETURN false; END IF;
 SELECT eu.papel INTO v_role FROM public.escola_users eu
 WHERE eu.escola_id=p_escola_id AND eu.user_id=public.safe_auth_uid();
 IF v_role IN ('diretor','diretor_pedagogico') THEN
   -- A class publication must never materialize only a subset of its turmas
   -- because of a polo visibility boundary. Keep this rollout closed there.
   IF cc_security.is_enforced(p_escola_id) IS DISTINCT FROM false THEN RETURN false; END IF;
   v_authority:=public.klasse_institutional_membership_authority(p_escola_id);
   RETURN coalesce(v_authority->>'user_id'=public.safe_auth_uid()::text
     AND v_authority->>'school_id'=p_escola_id::text
     AND v_authority->>'membership_role'=v_role
     AND v_authority->'capabilities' ? 'curriculum.manage',false);
 END IF;
 IF v_role IS NULL THEN RETURN coalesce(public.check_super_admin_role(),false); END IF;
 RETURN coalesce(public.user_has_role_in_school(p_escola_id,
 ARRAY['admin_escola','admin','admin_financeiro','admin_secretaria','diretor','super_admin','global_admin']),false);
END $$;

CREATE OR REPLACE FUNCTION internal.curriculo_publish_single(p_escola_id uuid, p_curso_id uuid, p_ano_letivo_id uuid, p_version integer, p_rebuild_turmas boolean, p_classe_id uuid)
 RETURNS TABLE(ok boolean, message text, published_curriculo_id uuid, previous_published_curriculo_id uuid, pendencias jsonb, pendencias_count integer)
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'public', 'extensions'
AS $function$
DECLARE
  v_escola_id uuid := public.current_tenant_escola_id();
  v_target_id uuid;
  v_prev_id uuid;
  v_empty_curriculo boolean := false;
  v_overload boolean := false;
  v_core_short boolean := false;
  v_pendencias jsonb := '[]'::jsonb;
  v_pendencias_count integer := 0;
  v_rows int := 0;
BEGIN
  if p_escola_id is distinct from v_escola_id then
    raise exception 'ACADEMIC_CONTEXT_FORBIDDEN' using errcode='42501';
  end if;

  if public.curriculo_self_service_allowed_v1(v_escola_id) IS DISTINCT FROM true then
    raise exception 'permission denied: pedagogical administrator required';
  end if;

  if p_version is null or p_version < 1 then
    raise exception 'invalid version';
  end if;

  perform pg_advisory_xact_lock(
    hashtextextended(
      v_escola_id::text || ':' || p_curso_id::text || ':' || p_ano_letivo_id::text || ':' || p_classe_id::text,
      0
    )
  );

  select cc.id into v_target_id
  from public.curso_curriculos cc
  where cc.escola_id = v_escola_id
    and cc.curso_id = p_curso_id
    and cc.ano_letivo_id = p_ano_letivo_id
    and cc.version = p_version
    and cc.classe_id = p_classe_id
  limit 1;

  if v_target_id is null then
    return query
    select false, 'target curriculum version not found', null::uuid, null::uuid, '[]'::jsonb, 0;
    return;
  end if;

  if exists (
    select 1 from public.curso_curriculos
    where id = v_target_id
      and status = 'published'
  ) then
    return query
    select true, 'already published (idempotent)', v_target_id, null::uuid, '[]'::jsonb, 0;
    return;
  end if;

  select cc.id into v_prev_id
  from public.curso_curriculos cc
  where cc.escola_id = v_escola_id
    and cc.curso_id = p_curso_id
    and cc.ano_letivo_id = p_ano_letivo_id
    and cc.status = 'published'
    and cc.classe_id = p_classe_id
  order by cc.version desc
  limit 1;

  select not exists (
    select 1 from public.curso_matriz cm
    where cm.escola_id = v_escola_id
      and cm.curso_curriculo_id = v_target_id
      and cm.classe_id = p_classe_id
  ) into v_empty_curriculo;

  if v_empty_curriculo and v_prev_id is not null then
    insert into public.curso_matriz (
      escola_id,
      curso_id,
      classe_id,
      disciplina_id,
      preset_subject_id,
      carga_horaria,
      obrigatoria,
      ordem,
      ativo,
      curso_curriculo_id,
      carga_horaria_semanal,
      classificacao,
      periodos_ativos,
      entra_no_horario,
      avaliacao_mode,
      avaliacao_modelo_id,
      avaliacao_disciplina_id,
      status_completude,
      status_horario,
      status_avaliacao
    )
    select
      cm.escola_id,
      cm.curso_id,
      cm.classe_id,
      cm.disciplina_id,
      cm.preset_subject_id,
      cm.carga_horaria,
      cm.obrigatoria,
      cm.ordem,
      cm.ativo,
      v_target_id,
      cm.carga_horaria_semanal,
      cm.classificacao,
      cm.periodos_ativos,
      cm.entra_no_horario,
      cm.avaliacao_mode,
      cm.avaliacao_modelo_id,
      cm.avaliacao_disciplina_id,
      cm.status_completude,
      cm.status_horario,
      cm.status_avaliacao
    from public.curso_matriz cm
    where cm.escola_id = v_escola_id
      and cm.curso_curriculo_id = v_prev_id
      and cm.classe_id = p_classe_id
    on conflict do nothing;
    get diagnostics v_rows = row_count;
    if v_rows > 0 then
      v_empty_curriculo := false;
    end if;
  end if;

  if v_empty_curriculo then
    return query
    select false, 'curriculo sem disciplinas', null::uuid, null::uuid, '[]'::jsonb, 0;
    return;
  end if;

  with pendencias_base as (
    select
      cm.id as curso_matriz_id,
      cm.disciplina_id,
      cm.classe_id,
      array_remove(array[
        case when cm.carga_horaria_semanal is null or cm.carga_horaria_semanal <= 0 then 'carga_horaria_semanal' end,
        case when cm.classificacao is null then 'classificacao' end,
        case when cm.periodos_ativos is null or array_length(cm.periodos_ativos, 1) = 0 then 'periodos_ativos' end,
        case when cm.entra_no_horario is null then 'entra_no_horario' end,
        case when cm.avaliacao_mode is null then 'avaliacao_mode' end,
        case when cm.avaliacao_mode = 'custom' and cm.avaliacao_modelo_id is null then 'avaliacao_modelo_id' end,
        case when cm.avaliacao_mode = 'inherit_disciplina' and cm.avaliacao_disciplina_id is null then 'avaliacao_disciplina_id' end,
        case when cm.avaliacao_mode = 'custom'
              and cm.avaliacao_modelo_id is not null
              and public.sum_component_pesos(ma.componentes) <> 100 then 'avaliacao_pesos' end
      ], null) as pendencias_value
    from public.curso_matriz cm
    left join public.modelos_avaliacao ma
      on ma.id = cm.avaliacao_modelo_id
    where cm.escola_id = v_escola_id
      and cm.curso_curriculo_id = v_target_id
      and cm.classe_id = p_classe_id
  )
  select
    coalesce(jsonb_agg(jsonb_build_object(
      'curso_matriz_id', curso_matriz_id,
      'disciplina_id', disciplina_id,
      'classe_id', classe_id,
      'pendencias', pendencias_value
    )) filter (where array_length(pendencias_value, 1) > 0), '[]'::jsonb),
    coalesce(count(*) filter (where array_length(pendencias_value, 1) > 0), 0)
  into v_pendencias, v_pendencias_count
  from pendencias_base;

  if v_pendencias_count > 0 then
    return query
    select false, 'curriculo pendente: metadados obrigatorios ausentes', null::uuid, null::uuid, v_pendencias, v_pendencias_count;
    return;
  end if;

  select exists (
    select 1
      from public.classes cl
      join public.curso_matriz cm
        on cm.classe_id = cl.id
     where cm.escola_id = v_escola_id
       and cm.curso_curriculo_id = v_target_id
       and cm.classe_id = p_classe_id
       and cl.carga_horaria_semanal is not null
     group by cl.id, cl.carga_horaria_semanal
    having sum(coalesce(cm.carga_horaria_semanal, 0)) > cl.carga_horaria_semanal
  ) into v_overload;

  if v_overload then
    return query
    select false, 'carga horaria acima do permitido na classe', null::uuid, null::uuid, '[]'::jsonb, 0;
    return;
  end if;

  select exists (
    select 1
      from public.classes cl
      join public.curso_matriz cm
        on cm.classe_id = cl.id
     where cm.escola_id = v_escola_id
       and cm.curso_curriculo_id = v_target_id
       and cm.classe_id = p_classe_id
       and cl.min_disciplinas_core is not null
     group by cl.id, cl.min_disciplinas_core
    having count(*) filter (where cm.classificacao = 'core') < cl.min_disciplinas_core
  ) into v_core_short;

  if v_core_short then
    return query
    select false, 'disciplinas core abaixo do minimo', null::uuid, null::uuid, '[]'::jsonb, 0;
    return;
  end if;

  if v_prev_id is not null then
    update public.curso_curriculos
      set status = 'archived'
    where id = v_prev_id;
  end if;

  update public.curso_curriculos
    set status = 'published'
  where id = v_target_id;

  if p_rebuild_turmas then
    perform public.curriculo_rebuild_turma_disciplinas(v_escola_id, p_curso_id, p_ano_letivo_id, p_classe_id);
  end if;

  return query
  select true,
         'published successfully',
         v_target_id,
         v_prev_id,
         '[]'::jsonb,
         0;
exception
  when unique_violation then
    select cc.id into v_prev_id
    from public.curso_curriculos cc
    where cc.escola_id = v_escola_id
      and cc.curso_id = p_curso_id
      and cc.ano_letivo_id = p_ano_letivo_id
      and cc.status = 'published'
      and cc.classe_id = p_classe_id
    order by cc.version desc
    limit 1;

    if v_prev_id = v_target_id then
      return query select true, 'published concurrently (idempotent)', v_target_id, null::uuid, '[]'::jsonb, 0;
    end if;

    return query select false, 'conflict: another version is published', v_prev_id, null::uuid, '[]'::jsonb, 0;
END;
$function$;

CREATE OR REPLACE FUNCTION public.curriculo_create_avaliacoes_for_turmas(p_escola_id uuid, p_curso_id uuid, p_ano_letivo_id uuid, p_classe_id uuid DEFAULT NULL::uuid)
 RETURNS integer
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'public', 'extensions'
AS $function$
DECLARE v_school uuid:=public.current_tenant_escola_id(); v_rows integer;
BEGIN
  IF v_school IS NULL OR p_escola_id IS DISTINCT FROM v_school OR NOT coalesce(
    public.curriculo_self_service_allowed_v1(v_school),false)
  THEN RAISE EXCEPTION 'ACADEMIC_CONTEXT_FORBIDDEN' USING ERRCODE='42501'; END IF;
  IF NOT EXISTS(SELECT 1 FROM public.anos_letivos y WHERE y.id=p_ano_letivo_id AND y.escola_id=v_school AND y.ativo)
  THEN RAISE EXCEPTION 'ASSESSMENT_ACADEMIC_CONTEXT_INVALID' USING ERRCODE='23514'; END IF;
  IF EXISTS(
    SELECT 1 FROM public.turma_disciplinas td
    JOIN public.turmas t ON t.id=td.turma_id AND t.escola_id=td.escola_id
    JOIN public.curso_matriz cm ON cm.id=td.curso_matriz_id AND cm.escola_id=td.escola_id AND cm.ativo
    JOIN public.curso_curriculos cc ON cc.id=cm.curso_curriculo_id AND cc.escola_id=cm.escola_id AND cc.status='published'
      AND cc.ano_letivo_id=p_ano_letivo_id
    WHERE t.status_validacao='ativo' AND t.status_fecho='ABERTO' AND t.escola_id=v_school AND t.curso_id=p_curso_id AND t.ano_letivo_id=p_ano_letivo_id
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
    WHERE t.status_validacao='ativo' AND t.status_fecho='ABERTO' AND td.escola_id=v_school AND t.curso_id=p_curso_id AND y.id=p_ano_letivo_id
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
END $function$;

CREATE OR REPLACE FUNCTION public.curriculo_ensure_editable_class(p_escola_id uuid, p_curso_id uuid, p_classe_id uuid, p_ano_letivo_id uuid,p_model text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
DECLARE
  v_year uuid;
  v_bound_year uuid;
  v_draft uuid;
  v_source uuid;
  v_version integer;
  v_rows integer;
  v_mode text := 'published';
  v_grade text;
  v_preset text;
  v_subject record;
  v_disciplina uuid;
  v_seed jsonb;
  v_order integer := 0;
  v_existing integer;
BEGIN
  IF public.safe_auth_uid() IS NULL OR p_escola_id IS NULL
    OR public.current_tenant_escola_id() IS DISTINCT FROM p_escola_id
    OR NOT COALESCE(public.klasse_auth_session_live(),false)
    OR NOT COALESCE(public.curriculo_self_service_allowed_v1(p_escola_id),false)
  THEN RAISE EXCEPTION 'CURRICULO_FORBIDDEN' USING ERRCODE='42501'; END IF;

  SELECT c.ano_letivo_id,c.nome INTO v_bound_year,v_grade FROM public.classes c
    WHERE c.id=p_classe_id AND c.escola_id=p_escola_id AND c.curso_id=p_curso_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'CLASSE_NAO_ENCONTRADA'; END IF;
  v_year:=COALESCE(p_ano_letivo_id,v_bound_year);
  IF v_year IS NULL THEN
    SELECT y.id INTO v_year FROM public.anos_letivos y
    WHERE y.escola_id=p_escola_id AND y.ativo
    ORDER BY y.ano DESC,y.created_at DESC,y.id LIMIT 1;
  END IF;
  IF v_year IS NULL OR (v_bound_year IS NOT NULL AND v_bound_year<>v_year)
    OR NOT EXISTS(SELECT 1 FROM public.anos_letivos y WHERE y.id=v_year AND y.escola_id=p_escola_id AND y.ativo AND y.arquivado_em IS NULL)
  THEN RAISE EXCEPTION 'ANO_LECTIVO_INVALIDO'; END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended(p_escola_id::text||':'||p_curso_id::text||':'||v_year::text,0));
  SELECT c.curriculum_key INTO v_preset FROM public.cursos c WHERE c.id=p_curso_id AND c.escola_id=p_escola_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'CURSO_NAO_ENCONTRADO'; END IF;
  -- Recheck scope after the canonical lock; no changes to course or class.
  IF NOT EXISTS(SELECT 1 FROM public.classes c WHERE c.id=p_classe_id AND c.escola_id=p_escola_id
    AND c.curso_id=p_curso_id AND c.nome=v_grade AND c.ano_letivo_id IS NOT DISTINCT FROM v_bound_year)
    OR NOT EXISTS(SELECT 1 FROM public.anos_letivos y WHERE y.id=v_year AND y.escola_id=p_escola_id AND y.ativo AND y.arquivado_em IS NULL)
  THEN RAISE EXCEPTION 'ANO_LECTIVO_INVALIDO'; END IF;

  IF (SELECT count(*) FROM public.curso_curriculos cc
    WHERE cc.escola_id=p_escola_id AND cc.curso_id=p_curso_id AND cc.classe_id=p_classe_id
      AND cc.ano_letivo_id=v_year AND cc.status='draft') > 1
  THEN RAISE EXCEPTION 'CURRICULO_RASCUNHOS_AMBIGUOS'; END IF;

  SELECT cc.id,cc.version INTO v_draft,v_version FROM public.curso_curriculos cc
    WHERE cc.escola_id=p_escola_id AND cc.curso_id=p_curso_id AND cc.classe_id=p_classe_id
      AND cc.ano_letivo_id=v_year AND cc.status='draft'
    ORDER BY cc.version DESC,cc.id LIMIT 1;
  IF v_draft IS NOT NULL THEN
    IF p_model IS NOT NULL THEN RAISE EXCEPTION 'CURRICULO_CHANGED' USING ERRCODE='40001'; END IF;
    IF NOT EXISTS(SELECT 1 FROM public.curso_matriz cm WHERE cm.escola_id=p_escola_id
      AND cm.curso_id=p_curso_id AND cm.classe_id=p_classe_id AND cm.curso_curriculo_id=v_draft)
    THEN RAISE EXCEPTION 'CURRICULO_RASCUNHO_VAZIO_REQUER_RECONCILIACAO'; END IF;
    RETURN jsonb_build_object('draftCurriculoId',v_draft,'anoLetivoId',v_year,'createdDraft',false,'version',v_version);
  END IF;

  SELECT cc.id INTO v_source FROM public.curso_curriculos cc
    WHERE cc.escola_id=p_escola_id AND cc.curso_id=p_curso_id AND cc.classe_id=p_classe_id
      AND cc.ano_letivo_id=v_year AND cc.status='published' FOR SHARE;
  IF v_source IS NOT NULL AND p_model IS NOT NULL THEN RAISE EXCEPTION 'CURRICULO_CHANGED' USING ERRCODE='40001'; END IF;
  IF v_source IS NULL THEN
    -- Do not shadow an archived or course-level published curriculum. A
    -- course-level source requires a separate evidence-aware conversion.
    IF EXISTS(SELECT 1 FROM public.curso_curriculos cc WHERE cc.escola_id=p_escola_id
      AND cc.curso_id=p_curso_id AND cc.ano_letivo_id=v_year
      AND (cc.classe_id=p_classe_id OR cc.classe_id IS NULL))
    THEN RAISE EXCEPTION 'CURRICULO_BASE_REVER' USING ERRCODE='23514'; END IF;
    SELECT count(*) INTO v_existing FROM public.curso_matriz m WHERE m.escola_id=p_escola_id
      AND m.curso_id=p_curso_id AND m.classe_id=p_classe_id AND m.curso_curriculo_id IS NULL;
    IF v_existing>0 THEN
      IF p_model IS NOT NULL THEN RAISE EXCEPTION 'CURRICULO_CHANGED' USING ERRCODE='40001'; END IF;
      -- A null-parent matrix has no year of its own. Accept an exact
      -- year-bound class or an operational class in this year only.
      IF v_bound_year IS DISTINCT FROM v_year AND (
        NOT EXISTS(SELECT 1 FROM public.turmas t WHERE t.escola_id=p_escola_id AND t.curso_id=p_curso_id
          AND t.classe_id=p_classe_id AND t.session_id=v_year AND t.ano_letivo_id=v_year)
        OR EXISTS(SELECT 1 FROM public.turmas t WHERE t.escola_id=p_escola_id AND t.curso_id=p_curso_id
          AND t.classe_id=p_classe_id AND (t.session_id IS DISTINCT FROM v_year OR t.ano_letivo_id IS DISTINCT FROM v_year)))
      THEN RAISE EXCEPTION 'CURRICULO_BASE_REVER' USING ERRCODE='23514'; END IF;
      PERFORM 1 FROM public.curso_matriz m WHERE m.escola_id=p_escola_id AND m.curso_id=p_curso_id
        AND m.classe_id=p_classe_id AND m.curso_curriculo_id IS NULL ORDER BY m.id FOR SHARE;
      IF EXISTS(SELECT 1 FROM public.curso_matriz m LEFT JOIN public.disciplinas_catalogo d
        ON d.id=m.disciplina_id AND d.escola_id=m.escola_id
        WHERE m.escola_id=p_escola_id AND m.curso_id=p_curso_id AND m.classe_id=p_classe_id
          AND m.curso_curriculo_id IS NULL AND d.id IS NULL)
        OR EXISTS(SELECT 1 FROM public.curso_matriz m WHERE m.escola_id=p_escola_id AND m.curso_id=p_curso_id
          AND m.classe_id=p_classe_id AND m.curso_curriculo_id IS NULL GROUP BY m.disciplina_id HAVING count(*)>1)
        OR NOT EXISTS(SELECT 1 FROM public.curso_matriz m WHERE m.escola_id=p_escola_id AND m.curso_id=p_curso_id
          AND m.classe_id=p_classe_id AND m.curso_curriculo_id IS NULL AND m.ativo)
      THEN RAISE EXCEPTION 'CURRICULO_BASE_REVER' USING ERRCODE='23514'; END IF;
      v_mode:='legacy';
    ELSE
      -- Never infer a model from a course title or silently replace existing
      -- school_subjects choices. Use the associated preset and exact grade.
      IF p_model IS NOT NULL THEN
        IF nullif(btrim(v_preset),'') IS NOT NULL THEN RAISE EXCEPTION 'CURRICULO_CHANGED' USING ERRCODE='40001'; END IF;
        IF length(p_model) NOT BETWEEN 1 AND 128 OR NOT EXISTS(SELECT 1 FROM public.curriculum_presets cp WHERE cp.id=p_model)
        THEN RAISE EXCEPTION 'CURRICULO_MODELO_INVALIDO' USING ERRCODE='23514'; END IF;
        v_preset:=p_model;
      END IF;
      IF nullif(btrim(v_preset),'') IS NULL THEN RAISE EXCEPTION 'CURRICULO_MODELO_NECESSARIO' USING ERRCODE='23514'; END IF;
      SELECT jsonb_agg(to_jsonb(x) ORDER BY x.norm,x.preset_subject_id) INTO v_seed FROM (
        SELECT ps.id AS preset_subject_id, btrim(coalesce(nullif(ss.custom_name,''),ps.name)) AS nome,
          lower(regexp_replace(public.immutable_unaccent(btrim(coalesce(nullif(ss.custom_name,''),ps.name))),'\s+',' ','g')) AS norm,
          coalesce(ss.custom_weekly_hours,ps.weekly_hours) AS carga,
          coalesce(ss.conta_para_media_med,ps.conta_para_media_med,true) AS conta_media,
          coalesce(ps.subject_type,'core') AS tipo,coalesce(ps.is_avaliavel,true) AS avaliavel,
          coalesce(ps.avaliacao_mode,'inherit_school') AS modo
        FROM public.curriculum_preset_subjects ps LEFT JOIN public.school_subjects ss
          ON ss.escola_id=p_escola_id AND ss.preset_subject_id=ps.id
        WHERE ps.preset_id=v_preset AND btrim(ps.grade_level)=btrim(v_grade)
          AND ps.is_active AND coalesce(ss.is_active,true)
      ) x;
      IF v_seed IS NULL THEN RAISE EXCEPTION 'CURRICULO_MODELO_NECESSARIO' USING ERRCODE='23514'; END IF;
      IF EXISTS(SELECT 1 FROM jsonb_to_recordset(v_seed) x(nome text,norm text,carga numeric,tipo text,avaliavel boolean,modo text)
        WHERE nullif(x.norm,'') IS NULL OR x.carga IS NULL OR x.carga<0 OR x.carga<>trunc(x.carga)
          OR x.tipo NOT IN ('core','eletivo','eletiva','optativa','complementar') OR NOT x.avaliavel OR x.modo<>'inherit_school')
        OR EXISTS(SELECT 1 FROM jsonb_to_recordset(v_seed) x(norm text) GROUP BY x.norm HAVING count(*)>1)
      THEN RAISE EXCEPTION 'CURRICULO_BASE_REVER' USING ERRCODE='23514'; END IF;
      v_mode:='preset';
    END IF;
  END IF;
  SELECT COALESCE(max(cc.version),0)+1 INTO v_version FROM public.curso_curriculos cc
    WHERE cc.escola_id=p_escola_id AND cc.curso_id=p_curso_id AND cc.classe_id=p_classe_id AND cc.ano_letivo_id=v_year;
  INSERT INTO public.curso_curriculos(escola_id,curso_id,classe_id,ano_letivo_id,version,status,created_by)
    VALUES(p_escola_id,p_curso_id,p_classe_id,v_year,v_version,'draft',public.safe_auth_uid()) RETURNING id INTO v_draft;
  IF v_mode='preset' THEN
    FOR v_subject IN SELECT * FROM jsonb_to_recordset(v_seed) x(preset_subject_id uuid,nome text,norm text,carga integer,conta_media boolean,tipo text)
      ORDER BY norm LOOP
      INSERT INTO public.disciplinas_catalogo(escola_id,nome,is_avaliavel)
      VALUES(p_escola_id,v_subject.nome,true) ON CONFLICT(escola_id,nome_norm) DO NOTHING;
      SELECT d.id INTO v_disciplina FROM public.disciplinas_catalogo d
        WHERE d.escola_id=p_escola_id AND d.nome_norm=v_subject.norm AND d.is_avaliavel IS TRUE FOR SHARE;
      IF NOT FOUND THEN RAISE EXCEPTION 'CURRICULO_CATALOGUE_REVIEW_REQUIRED' USING ERRCODE='23514'; END IF;
      v_order:=v_order+1;
      INSERT INTO public.curso_matriz(escola_id,curso_id,classe_id,disciplina_id,curso_curriculo_id,preset_subject_id,
        carga_horaria_semanal,obrigatoria,classificacao,ordem,ativo,periodos_ativos,entra_no_horario,avaliacao_mode,status_completude,conta_para_media_med)
      VALUES(p_escola_id,p_curso_id,p_classe_id,v_disciplina,v_draft,v_subject.preset_subject_id,nullif(v_subject.carga,0),
        v_subject.tipo NOT IN ('eletivo','eletiva','optativa'),
        CASE WHEN v_subject.tipo IN ('eletivo','eletiva','optativa') THEN 'optativa' ELSE v_subject.tipo END,
        v_order,true,ARRAY[1,2,3],true,'inherit_school','incompleto',v_subject.conta_media);
    END LOOP;
    SELECT count(*) INTO v_rows FROM public.curso_matriz m WHERE m.escola_id=p_escola_id AND m.curso_curriculo_id=v_draft;
    IF v_rows<>jsonb_array_length(v_seed) THEN RAISE EXCEPTION 'CURRICULO_BASE_VAZIO'; END IF;
  ELSE
  INSERT INTO public.curso_matriz(escola_id,curso_id,classe_id,disciplina_id,curso_curriculo_id,
    carga_horaria,obrigatoria,ordem,ativo,carga_horaria_semanal,classificacao,periodos_ativos,
    entra_no_horario,avaliacao_mode,avaliacao_modelo_id,avaliacao_disciplina_id,status_completude,
    status_horario,status_avaliacao,conta_para_media_med,preset_subject_id,modelo_excecao_id,grupo_opcao_turma)
  SELECT cm.escola_id,cm.curso_id,cm.classe_id,cm.disciplina_id,v_draft,
    cm.carga_horaria,cm.obrigatoria,cm.ordem,cm.ativo,cm.carga_horaria_semanal,cm.classificacao,cm.periodos_ativos,
    cm.entra_no_horario,cm.avaliacao_mode,cm.avaliacao_modelo_id,cm.avaliacao_disciplina_id,cm.status_completude,
    cm.status_horario,cm.status_avaliacao,cm.conta_para_media_med,cm.preset_subject_id,cm.modelo_excecao_id,cm.grupo_opcao_turma
  FROM public.curso_matriz cm WHERE cm.escola_id=p_escola_id AND cm.curso_id=p_curso_id
    AND cm.classe_id=p_classe_id AND cm.curso_curriculo_id IS NOT DISTINCT FROM v_source;
  GET DIAGNOSTICS v_rows=ROW_COUNT;
  IF v_rows=0 OR (v_mode='legacy' AND v_rows<>v_existing) THEN RAISE EXCEPTION 'CURRICULO_BASE_VAZIO'; END IF;
  END IF;
  RETURN jsonb_build_object('draftCurriculoId',v_draft,'anoLetivoId',v_year,'createdDraft',true,'source',v_mode,'version',v_version);
END;
$function$;

CREATE OR REPLACE FUNCTION public.curriculo_ensure_editable_class(p_escola_id uuid,p_curso_id uuid,p_classe_id uuid,p_ano_letivo_id uuid DEFAULT NULL::uuid)
RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path=''
AS $$ SELECT public.curriculo_ensure_editable_class(p_escola_id,p_curso_id,p_classe_id,p_ano_letivo_id,NULL::text) $$;
REVOKE ALL ON FUNCTION public.curriculo_ensure_editable_class(uuid,uuid,uuid,uuid,text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.curriculo_ensure_editable_class(uuid,uuid,uuid,uuid,text) TO authenticated;

-- Batch preparation is orchestration only: the existing restricted writer
-- remains the sole installer. A known ambiguity is isolated per class.
CREATE FUNCTION public.curriculo_prepare_missing_batch_v1(p_escola_id uuid,p_ano_letivo_id uuid,p_scopes jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $prepare_batch$
DECLARE v_scope record; v_result jsonb; v_rows jsonb:='[]'::jsonb; v_message text;
BEGIN
 IF public.safe_auth_uid() IS NULL OR p_escola_id IS DISTINCT FROM public.current_tenant_escola_id()
 OR NOT coalesce(public.klasse_auth_session_live(),false)
 OR NOT coalesce(public.curriculo_self_service_allowed_v1(p_escola_id),false)
 THEN RAISE EXCEPTION 'CURRICULO_FORBIDDEN' USING ERRCODE='42501'; END IF;
 IF jsonb_typeof(p_scopes) IS DISTINCT FROM 'array' THEN RAISE EXCEPTION 'CURRICULO_SCOPE_INVALID' USING ERRCODE='22023'; END IF;
 IF jsonb_array_length(p_scopes) NOT BETWEEN 1 AND 20 OR EXISTS(
   SELECT 1 FROM jsonb_to_recordset(p_scopes) x("cursoId" uuid,"classeId" uuid)
   WHERE x."cursoId" IS NULL OR x."classeId" IS NULL)
 OR EXISTS(SELECT 1 FROM jsonb_to_recordset(p_scopes) x("cursoId" uuid,"classeId" uuid)
 GROUP BY x."cursoId",x."classeId" HAVING count(*)>1)
 THEN RAISE EXCEPTION 'CURRICULO_SCOPE_INVALID' USING ERRCODE='22023'; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.anos_letivos y WHERE y.id=p_ano_letivo_id AND y.escola_id=p_escola_id AND y.ativo AND y.arquivado_em IS NULL)
 THEN RAISE EXCEPTION 'CURRICULUM_YEAR_NOT_ACTIVE' USING ERRCODE='40001'; END IF;
 -- Global lock order matches the batch editor. Do not acquire unordered course locks.
 FOR v_scope IN SELECT x."cursoId" curso_id,x."classeId" classe_id
 FROM jsonb_to_recordset(p_scopes) x("cursoId" uuid,"classeId" uuid) ORDER BY 1,2 LOOP
   PERFORM pg_advisory_xact_lock(hashtextextended(p_escola_id::text||':'||v_scope.curso_id::text||':'||p_ano_letivo_id::text,0));
   IF NOT EXISTS(SELECT 1 FROM public.turmas t WHERE t.escola_id=p_escola_id AND t.curso_id=v_scope.curso_id
     AND t.classe_id=v_scope.classe_id AND t.session_id=p_ano_letivo_id AND t.ano_letivo_id=p_ano_letivo_id)
   THEN
     v_result:=jsonb_build_object('status','review','code','CURRICULO_SCOPE_INVALID');
   ELSIF EXISTS(SELECT 1 FROM public.curso_curriculos cc WHERE cc.escola_id=p_escola_id AND cc.curso_id=v_scope.curso_id
     AND cc.classe_id=v_scope.classe_id AND cc.ano_letivo_id=p_ano_letivo_id AND cc.status='published')
   THEN
     v_result:=jsonb_build_object('status','published');
   ELSE
     BEGIN
       v_result:=public.curriculo_ensure_editable_class(p_escola_id,v_scope.curso_id,v_scope.classe_id,p_ano_letivo_id,NULL::text);
       v_result:=v_result||jsonb_build_object('status',CASE WHEN (v_result->>'createdDraft')::boolean THEN 'prepared' ELSE 'existing' END);
     EXCEPTION WHEN check_violation OR raise_exception THEN
       GET STACKED DIAGNOSTICS v_message=MESSAGE_TEXT;
       IF v_message NOT IN ('CURRICULO_MODELO_NECESSARIO','CURRICULO_BASE_REVER',
         'CURRICULO_RASCUNHO_VAZIO_REQUER_RECONCILIACAO','CURRICULO_RASCUNHOS_AMBIGUOS',
         'CURRICULO_CATALOGUE_REVIEW_REQUIRED','CURRICULO_BASE_VAZIO','CLASSE_NAO_ENCONTRADA',
         'CURSO_NAO_ENCONTRADO','ANO_LECTIVO_INVALIDO') THEN RAISE; END IF;
       v_result:=jsonb_build_object('status','review','code',v_message);
     END;
   END IF;
   v_rows:=v_rows||jsonb_build_array(v_result||jsonb_build_object('cursoId',v_scope.curso_id,'classeId',v_scope.classe_id));
 END LOOP;
 RETURN jsonb_build_object('ok',true,'anoLetivoId',p_ano_letivo_id,'items',v_rows);
END $prepare_batch$;
REVOKE ALL ON FUNCTION public.curriculo_prepare_missing_batch_v1(uuid,uuid,jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.curriculo_prepare_missing_batch_v1(uuid,uuid,jsonb) TO authenticated;

CREATE OR REPLACE FUNCTION public.curriculo_publish_atomic_v2(p_escola_id uuid, p_curso_id uuid, p_ano_letivo_id uuid, p_version integer, p_rebuild_turmas boolean, p_classe_id uuid)
 RETURNS TABLE(ok boolean, message text, published_curriculo_id uuid, previous_published_curriculo_id uuid, pendencias jsonb, pendencias_count integer, sync_summary jsonb)
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'public', 'extensions'
AS $function$
DECLARE v_result record; v_class record; v_last uuid; v_failure record; v_count integer;
  v_school uuid:=public.current_tenant_escola_id();
  v_sync jsonb; v_updated integer:=0; v_inserted integer:=0; v_archived integer:=0; v_generated integer:=0;
BEGIN
  IF v_school IS NULL OR p_escola_id IS DISTINCT FROM v_school OR NOT coalesce(
    public.curriculo_self_service_allowed_v1(v_school),false)
  THEN RAISE EXCEPTION 'ACADEMIC_CONTEXT_FORBIDDEN' USING ERRCODE='42501'; END IF;
  IF NOT EXISTS(SELECT 1 FROM public.anos_letivos y WHERE y.id=p_ano_letivo_id AND y.escola_id=v_school AND y.ativo)
  THEN RAISE EXCEPTION 'CURRICULUM_YEAR_NOT_ACTIVE' USING ERRCODE='23514'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(v_school::text||':'||p_curso_id::text||':'||p_ano_letivo_id::text,0));
  -- Acquire the shared teacher lock before the validator can change status.
  -- Try-lock avoids waiting while holding the curriculum lock.
  IF NOT pg_try_advisory_xact_lock(hashtextextended('klasse:teacher-assign:'||v_school::text,0))
  THEN RAISE EXCEPTION 'ACADEMIC_CONTEXT_RETRY' USING ERRCODE='40001'; END IF;
  IF p_rebuild_turmas AND EXISTS(SELECT 1 FROM public.turmas t JOIN public.turma_disciplinas td ON td.turma_id=t.id AND td.escola_id=t.escola_id
    WHERE t.escola_id=v_school AND t.curso_id=p_curso_id AND t.ano_letivo_id=p_ano_letivo_id AND (p_classe_id IS NULL OR t.classe_id=p_classe_id))
  THEN RETURN QUERY SELECT false,'CURRICULUM_DESTRUCTIVE_REBUILD_FORBIDDEN',NULL::uuid,NULL::uuid,'[]'::jsonb,0,NULL::jsonb; RETURN; END IF;
  BEGIN
    IF p_classe_id IS NOT NULL THEN
      SELECT * INTO STRICT v_result FROM internal.curriculo_publish_single(v_school,p_curso_id,p_ano_letivo_id,p_version,false,p_classe_id);
      IF NOT coalesce(v_result.ok,false) THEN v_failure:=v_result; RAISE EXCEPTION USING ERRCODE='P0C01',MESSAGE='CURRICULUM_PUBLISH_REJECTED'; END IF;
      v_sync:=public.curriculo_sync_published_offerings(v_school,p_curso_id,p_ano_letivo_id,p_classe_id);
      v_updated:=v_updated+(v_sync->>'updated')::integer;
      v_inserted:=v_inserted+(v_sync->>'inserted')::integer;
      v_archived:=v_archived+(v_sync->>'archived_retained')::integer;
      v_generated:=v_generated+public.curriculo_create_avaliacoes_for_turmas(v_school,p_curso_id,p_ano_letivo_id,p_classe_id);
      RETURN QUERY SELECT v_result.ok,v_result.message,v_result.published_curriculo_id,v_result.previous_published_curriculo_id,v_result.pendencias,v_result.pendencias_count,jsonb_build_object('updated',v_updated,'inserted',v_inserted,'archived_retained',v_archived,'assessments_created',v_generated);
      RETURN;
    END IF;
    SELECT count(*)::integer INTO v_count FROM public.curso_curriculos cc WHERE cc.escola_id=v_school
      AND cc.curso_id=p_curso_id AND cc.ano_letivo_id=p_ano_letivo_id AND cc.version=p_version AND cc.classe_id IS NOT NULL;
    IF v_count=0 THEN
      SELECT * INTO STRICT v_result FROM internal.curriculo_publish_legacy(v_school,p_curso_id,p_ano_letivo_id,p_version,false);
      IF NOT coalesce(v_result.ok,false) THEN v_failure:=v_result; RAISE EXCEPTION USING ERRCODE='P0C01',MESSAGE='CURRICULUM_PUBLISH_REJECTED'; END IF;
      v_sync:=public.curriculo_sync_published_offerings(v_school,p_curso_id,p_ano_letivo_id,NULL);
      v_updated:=v_updated+(v_sync->>'updated')::integer;
      v_inserted:=v_inserted+(v_sync->>'inserted')::integer;
      v_archived:=v_archived+(v_sync->>'archived_retained')::integer;
      v_generated:=v_generated+public.curriculo_create_avaliacoes_for_turmas(v_school,p_curso_id,p_ano_letivo_id,NULL);
      RETURN QUERY SELECT v_result.ok,v_result.message,v_result.published_curriculo_id,v_result.previous_published_curriculo_id,v_result.pendencias,v_result.pendencias_count,jsonb_build_object('updated',v_updated,'inserted',v_inserted,'archived_retained',v_archived,'assessments_created',v_generated);
      RETURN;
    END IF;
    FOR v_class IN SELECT DISTINCT cc.classe_id FROM public.curso_curriculos cc WHERE cc.escola_id=v_school
      AND cc.curso_id=p_curso_id AND cc.ano_letivo_id=p_ano_letivo_id AND cc.version=p_version AND cc.classe_id IS NOT NULL ORDER BY cc.classe_id
    LOOP
      SELECT * INTO STRICT v_result FROM internal.curriculo_publish_single(v_school,p_curso_id,p_ano_letivo_id,p_version,false,v_class.classe_id);
      IF NOT coalesce(v_result.ok,false) THEN v_failure:=v_result; RAISE EXCEPTION USING ERRCODE='P0C01',MESSAGE='CURRICULUM_PUBLISH_REJECTED'; END IF;
      v_sync:=public.curriculo_sync_published_offerings(v_school,p_curso_id,p_ano_letivo_id,v_class.classe_id);
      v_updated:=v_updated+(v_sync->>'updated')::integer;
      v_inserted:=v_inserted+(v_sync->>'inserted')::integer;
      v_archived:=v_archived+(v_sync->>'archived_retained')::integer;
      v_generated:=v_generated+public.curriculo_create_avaliacoes_for_turmas(v_school,p_curso_id,p_ano_letivo_id,v_class.classe_id);
      v_last:=v_result.published_curriculo_id;
    END LOOP;
    RETURN QUERY SELECT true,'published successfully',v_last,NULL::uuid,'[]'::jsonb,0,jsonb_build_object('updated',v_updated,'inserted',v_inserted,'archived_retained',v_archived,'assessments_created',v_generated);
  EXCEPTION WHEN SQLSTATE 'P0C01' THEN
    -- Subtransaction rolls back all earlier class publications/materializations.
    RETURN QUERY SELECT false,v_failure.message,NULL::uuid,NULL::uuid,v_failure.pendencias,v_failure.pendencias_count,NULL::jsonb;
  END;
END $function$;

CREATE OR REPLACE FUNCTION public.curriculo_sync_published_offerings(p_escola_id uuid, p_curso_id uuid, p_ano_letivo_id uuid, p_classe_id uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
DECLARE v_school uuid:=public.current_tenant_escola_id(); v_default_modelo uuid;
  v_updated integer:=0; v_inserted integer:=0; v_obsolete integer:=0; v_class record;
BEGIN
  IF v_school IS NULL OR p_escola_id IS DISTINCT FROM v_school OR NOT coalesce(
    public.curriculo_self_service_allowed_v1(v_school),false)
  THEN RAISE EXCEPTION 'ACADEMIC_CONTEXT_FORBIDDEN' USING ERRCODE='42501'; END IF;
  IF NOT EXISTS(SELECT 1 FROM public.anos_letivos y WHERE y.escola_id=v_school AND y.id=p_ano_letivo_id AND y.ativo)
  THEN RAISE EXCEPTION 'CURRICULUM_YEAR_NOT_ACTIVE' USING ERRCODE='23514'; END IF;
  IF current_setting('transaction_isolation')<>'read committed' THEN
    RAISE EXCEPTION 'ACADEMIC_CONTEXT_RETRY' USING ERRCODE='40001'; END IF;
  -- Match the legacy and class-level publication locks. The teacher lock is
  -- acquired with try-lock to avoid inversion against assignment RPCs.
  PERFORM pg_advisory_xact_lock(hashtextextended(v_school::text||':'||p_curso_id::text||':'||p_ano_letivo_id::text,0));
  FOR v_class IN SELECT DISTINCT t.classe_id FROM public.turmas t WHERE t.escola_id=v_school
    AND t.curso_id=p_curso_id AND t.ano_letivo_id=p_ano_letivo_id
    AND (p_classe_id IS NULL OR t.classe_id=p_classe_id) AND t.classe_id IS NOT NULL ORDER BY t.classe_id
  LOOP
    PERFORM pg_advisory_xact_lock(hashtextextended(v_school::text||':'||p_curso_id::text||':'||p_ano_letivo_id::text||':'||v_class.classe_id::text,0));
  END LOOP;
  IF NOT pg_try_advisory_xact_lock(hashtextextended('klasse:teacher-assign:'||v_school::text,0))
  THEN RAISE EXCEPTION 'ACADEMIC_CONTEXT_RETRY' USING ERRCODE='40001'; END IF;

  -- Lock the operational class identities before selecting their offerings.
  PERFORM 1 FROM public.turmas t WHERE t.escola_id=v_school AND t.curso_id=p_curso_id
    AND t.ano_letivo_id=p_ano_letivo_id AND (p_classe_id IS NULL OR t.classe_id=p_classe_id)
    ORDER BY t.id FOR UPDATE;
  IF EXISTS(SELECT 1 FROM public.turmas t WHERE t.escola_id=v_school AND t.curso_id=p_curso_id
      AND t.ano_letivo_id=p_ano_letivo_id AND (p_classe_id IS NULL OR t.classe_id=p_classe_id)
      AND t.status_validacao='ativo' AND t.status_fecho='ABERTO' AND (t.session_id IS DISTINCT FROM p_ano_letivo_id OR t.classe_id IS NULL))
  THEN RAISE EXCEPTION 'CURRICULUM_CLASS_CONTEXT_INVALID' USING ERRCODE='23514'; END IF;

  PERFORM 1 FROM public.curso_curriculos cc WHERE cc.escola_id=v_school AND cc.curso_id=p_curso_id
    AND cc.ano_letivo_id=p_ano_letivo_id AND (p_classe_id IS NULL OR cc.classe_id IS NULL OR cc.classe_id=p_classe_id)
    ORDER BY cc.id FOR SHARE;
  PERFORM 1 FROM public.curso_matriz cm JOIN public.curso_curriculos cc ON cc.id=cm.curso_curriculo_id AND cc.escola_id=cm.escola_id
    WHERE cc.escola_id=v_school AND cc.curso_id=p_curso_id AND cc.ano_letivo_id=p_ano_letivo_id
      AND (p_classe_id IS NULL OR cm.classe_id=p_classe_id) ORDER BY cm.id FOR SHARE OF cm;
  PERFORM 1 FROM public.turma_disciplinas td JOIN public.turmas t ON t.id=td.turma_id AND t.escola_id=td.escola_id
    WHERE td.escola_id=v_school AND t.curso_id=p_curso_id AND t.ano_letivo_id=p_ano_letivo_id
      AND (p_classe_id IS NULL OR t.classe_id=p_classe_id) ORDER BY td.id FOR UPDATE OF td;

  -- Validate even when no row would be inserted. An old offer that now
  -- conflicts with a group needs an explicit, evidence-aware review; never
  -- silently delete it or let a second alternative be introduced.
  PERFORM internal.curricular_cohort_matrix_ids_v1(t.escola_id,t.id,NULL)
    FROM public.turmas t WHERE t.status_validacao='ativo' AND t.status_fecho='ABERTO' AND t.escola_id=v_school AND t.curso_id=p_curso_id
      AND t.ano_letivo_id=p_ano_letivo_id AND (p_classe_id IS NULL OR t.classe_id=p_classe_id);
  IF EXISTS(
    SELECT 1 FROM public.turmas t
    JOIN public.turma_disciplinas td ON td.escola_id=t.escola_id AND td.turma_id=t.id
    JOIN public.curso_matriz oldm ON oldm.id=td.curso_matriz_id AND oldm.escola_id=t.escola_id
    JOIN public.curso_matriz cm ON cm.escola_id=t.escola_id AND cm.curso_id=t.curso_id
      AND cm.classe_id=t.classe_id AND cm.disciplina_id=oldm.disciplina_id AND cm.ativo
      AND cm.grupo_opcao_turma IS NOT NULL
    JOIN public.curso_curriculos cc ON cc.id=cm.curso_curriculo_id AND cc.escola_id=t.escola_id
      AND cc.curso_id=t.curso_id AND cc.ano_letivo_id=t.ano_letivo_id AND cc.status='published'
      AND (cc.classe_id IS NULL OR cc.classe_id=t.classe_id)
    WHERE t.status_validacao='ativo' AND t.status_fecho='ABERTO' AND t.escola_id=v_school AND t.curso_id=p_curso_id AND t.ano_letivo_id=p_ano_letivo_id
      AND (p_classe_id IS NULL OR t.classe_id=p_classe_id)
      AND cm.disciplina_id::text IS DISTINCT FROM t.opcoes_curriculares_turma->>cm.grupo_opcao_turma
  ) THEN RAISE EXCEPTION 'CURRICULAR_COHORT_OFFERING_REVIEW_REQUIRED' USING ERRCODE='23514'; END IF;

  -- A single official matrix per class/subject is required. Never use latest
  -- arbitrary or prefer a draft. Historic rows remain in place.
  IF EXISTS(
    SELECT cm.classe_id,cm.disciplina_id FROM public.curso_matriz cm
    JOIN public.curso_curriculos cc ON cc.id=cm.curso_curriculo_id AND cc.escola_id=cm.escola_id AND cc.status='published'
      AND cc.ano_letivo_id=p_ano_letivo_id AND cc.curso_id=p_curso_id
      AND (cc.classe_id IS NULL OR cc.classe_id=cm.classe_id)
    WHERE cm.escola_id=v_school AND cm.curso_id=p_curso_id AND cm.ativo
      AND (p_classe_id IS NULL OR cm.classe_id=p_classe_id)
    GROUP BY cm.classe_id,cm.disciplina_id HAVING count(*)>1
  ) THEN RAISE EXCEPTION 'CURRICULUM_MATRIX_AMBIGUOUS' USING ERRCODE='23514'; END IF;

  -- Refuse a second identity for the same operational subject when there are
  -- multiple old rows or changed semantics. A review must resolve those
  -- explicitly; never silently reattach grades or alter a teacher's load.
  IF EXISTS(
    WITH desired AS (
      SELECT t.id turma_id,cm.id matriz_id,cm.disciplina_id
      FROM public.turmas t JOIN public.curso_matriz cm ON cm.escola_id=t.escola_id AND cm.curso_id=t.curso_id
        AND cm.classe_id=t.classe_id AND cm.ativo
        AND cm.id=ANY(internal.curricular_cohort_matrix_ids_v1(t.escola_id,t.id,NULL))
      JOIN public.curso_curriculos cc ON cc.id=cm.curso_curriculo_id AND cc.escola_id=cm.escola_id AND cc.status='published'
        AND cc.ano_letivo_id=t.ano_letivo_id AND cc.curso_id=t.curso_id AND (cc.classe_id IS NULL OR cc.classe_id=t.classe_id)
      WHERE t.status_validacao='ativo' AND t.status_fecho='ABERTO' AND t.escola_id=v_school AND t.curso_id=p_curso_id AND t.ano_letivo_id=p_ano_letivo_id
        AND (p_classe_id IS NULL OR t.classe_id=p_classe_id)
    )
    SELECT 1 FROM desired d JOIN public.turma_disciplinas td ON td.escola_id=v_school AND td.turma_id=d.turma_id
    JOIN public.curso_matriz oldm ON oldm.id=td.curso_matriz_id AND oldm.escola_id=td.escola_id AND oldm.disciplina_id=d.disciplina_id
    JOIN public.curso_matriz newm ON newm.id=d.matriz_id AND newm.escola_id=v_school
    WHERE NOT EXISTS(SELECT 1 FROM public.turma_disciplinas current_td
      WHERE current_td.escola_id=v_school AND current_td.turma_id=d.turma_id AND current_td.curso_matriz_id=d.matriz_id)
    GROUP BY d.turma_id,d.matriz_id
    HAVING count(*)<>1 OR bool_or((to_jsonb(oldm)-ARRAY['id','curso_curriculo_id','created_at','ordem'])
      IS DISTINCT FROM (to_jsonb(newm)-ARRAY['id','curso_curriculo_id','created_at','ordem']))
  ) THEN RAISE EXCEPTION 'CURRICULUM_OFFERING_REVIEW_REQUIRED' USING ERRCODE='23514'; END IF;

  -- Existing official offering wins only if unique; we don't delete or merge
  -- archived rows. For exact equivalents preserve every field except matrix ID.
  WITH desired AS (
    SELECT t.id turma_id,cm.id matriz_id,cm.disciplina_id
    FROM public.turmas t JOIN public.curso_matriz cm ON cm.escola_id=t.escola_id AND cm.curso_id=t.curso_id
        AND cm.classe_id=t.classe_id AND cm.ativo
        AND cm.id=ANY(internal.curricular_cohort_matrix_ids_v1(t.escola_id,t.id,NULL))
    JOIN public.curso_curriculos cc ON cc.id=cm.curso_curriculo_id AND cc.escola_id=cm.escola_id AND cc.status='published'
      AND cc.ano_letivo_id=t.ano_letivo_id AND cc.curso_id=t.curso_id AND (cc.classe_id IS NULL OR cc.classe_id=t.classe_id)
    WHERE t.status_validacao='ativo' AND t.status_fecho='ABERTO' AND t.escola_id=v_school AND t.curso_id=p_curso_id AND t.ano_letivo_id=p_ano_letivo_id
      AND (p_classe_id IS NULL OR t.classe_id=p_classe_id)
  ), candidates AS (
    SELECT td.id,d.matriz_id FROM desired d JOIN public.turma_disciplinas td ON td.escola_id=v_school AND td.turma_id=d.turma_id
    JOIN public.curso_matriz om ON om.id=td.curso_matriz_id AND om.escola_id=td.escola_id AND om.disciplina_id=d.disciplina_id
    WHERE td.curso_matriz_id<>d.matriz_id AND NOT EXISTS(SELECT 1 FROM public.turma_disciplinas x
      WHERE x.escola_id=v_school AND x.turma_id=d.turma_id AND x.curso_matriz_id=d.matriz_id)
  )
  UPDATE public.turma_disciplinas td SET curso_matriz_id=c.matriz_id FROM candidates c
    WHERE td.id=c.id AND td.escola_id=v_school;
  GET DIAGNOSTICS v_updated=ROW_COUNT;

  SELECT id INTO v_default_modelo FROM public.modelos_avaliacao
    WHERE escola_id=v_school AND tipo='trimestral' AND is_default=true AND (curso_id=p_curso_id OR curso_id IS NULL) ORDER BY (curso_id IS NOT NULL) DESC,updated_at DESC,id LIMIT 1;
  INSERT INTO public.turma_disciplinas(escola_id,turma_id,curso_matriz_id,professor_id,carga_horaria_semanal,
    classificacao,entra_no_horario,periodos_ativos,avaliacao_mode,avaliacao_disciplina_id,modelo_avaliacao_id,conta_para_media_med)
  SELECT v_school,t.id,cm.id,NULL,cm.carga_horaria_semanal,cm.classificacao,cm.entra_no_horario,cm.periodos_ativos,
    coalesce(cm.avaliacao_mode,'inherit_school'),coalesce(cm.avaliacao_disciplina_id,cm.disciplina_id),
    coalesce(cm.avaliacao_modelo_id,v_default_modelo),cm.conta_para_media_med
  FROM public.turmas t JOIN public.curso_matriz cm ON cm.escola_id=t.escola_id AND cm.curso_id=t.curso_id
        AND cm.classe_id=t.classe_id AND cm.ativo
        AND cm.id=ANY(internal.curricular_cohort_matrix_ids_v1(t.escola_id,t.id,NULL))
  JOIN public.curso_curriculos cc ON cc.id=cm.curso_curriculo_id AND cc.escola_id=cm.escola_id AND cc.status='published'
    AND cc.ano_letivo_id=t.ano_letivo_id AND cc.curso_id=t.curso_id AND (cc.classe_id IS NULL OR cc.classe_id=t.classe_id)
  WHERE t.status_validacao='ativo' AND t.status_fecho='ABERTO' AND t.escola_id=v_school AND t.curso_id=p_curso_id AND t.ano_letivo_id=p_ano_letivo_id
    AND (p_classe_id IS NULL OR t.classe_id=p_classe_id)
  ON CONFLICT(escola_id,turma_id,curso_matriz_id) DO NOTHING;
  GET DIAGNOSTICS v_inserted=ROW_COUNT;
  SELECT count(*)::integer INTO v_obsolete FROM public.turma_disciplinas td
    JOIN public.turmas t ON t.id=td.turma_id AND t.escola_id=td.escola_id
    JOIN public.curso_matriz cm ON cm.id=td.curso_matriz_id AND cm.escola_id=td.escola_id
    JOIN public.curso_curriculos cc ON cc.id=cm.curso_curriculo_id AND cc.escola_id=cm.escola_id
    WHERE t.status_validacao='ativo' AND t.status_fecho='ABERTO' AND td.escola_id=v_school AND t.curso_id=p_curso_id AND t.ano_letivo_id=p_ano_letivo_id
      AND (p_classe_id IS NULL OR t.classe_id=p_classe_id) AND (cc.status<>'published' OR NOT cm.ativo);
  RETURN jsonb_build_object('updated',v_updated,'inserted',v_inserted,'archived_retained',v_obsolete);
END $function$;

-- This candidate intentionally stops here: the effective invoker functions
-- require lock visibility on cursos/turmas and assessment-generation RLS.
-- Do not grant administrative membership or install this candidate alone.
-- Domain RLS parity must be validated alongside the role change.
COMMIT;
