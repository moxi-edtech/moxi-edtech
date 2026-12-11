-- Forward-only candidate, after timetable sync authority.
BEGIN;
SET LOCAL lock_timeout='5s';
DO $preflight$ BEGIN
 IF (SELECT md5(btrim(prosrc)) FROM pg_proc WHERE oid=to_regprocedure('klasse_private.institutional_membership_authority(uuid)')) IS DISTINCT FROM '45580ee4eb770613247a9332e845d36a'
 OR (SELECT md5(btrim(prosrc)) FROM pg_proc WHERE oid=to_regprocedure('public.gerar_turmas_from_curriculo(uuid,uuid,integer,jsonb,text)')) IS DISTINCT FROM 'bfa8ad3c6c5e7c514f7a01e8ec4fa89f'
 OR (SELECT md5(btrim(prosrc)) FROM pg_proc WHERE oid=to_regprocedure('public.curriculo_create_avaliacoes_for_turmas(uuid,uuid,uuid,uuid)')) IS DISTINCT FROM 'c84899376f67f8cb5976c5d7448dcd2c'
 OR (SELECT md5(btrim(prosrc)) FROM pg_proc WHERE oid=to_regprocedure('public.tg_fill_turma_disciplinas()')) IS DISTINCT FROM '77801b09943bf8bc0601a4923af550e4'
 OR (SELECT md5(btrim(prosrc)) FROM pg_proc WHERE oid=to_regprocedure('internal.curricular_cohort_matrix_ids_v1(uuid,uuid,uuid)')) IS DISTINCT FROM '890b7fabaf2950d4d6ef4dfcf2596506'
 OR (SELECT md5(btrim(prosrc)) FROM pg_proc WHERE oid=to_regprocedure('internal.guard_turma_editor_identity_v1()')) IS DISTINCT FROM '189b4b2afb25b87c84d952fdb2bf6f1a'
 OR NOT EXISTS(SELECT 1 FROM pg_trigger WHERE tgrelid='public.turmas'::regclass AND tgfoid='public.tg_fill_turma_disciplinas()'::regprocedure AND tgenabled IN ('O','A'))
 OR NOT EXISTS(SELECT 1 FROM pg_trigger WHERE tgrelid='public.turmas'::regclass AND tgfoid='internal.guard_turma_editor_identity_v1()'::regprocedure AND tgenabled IN ('O','A'))
 OR NOT EXISTS(SELECT 1 FROM pg_class WHERE oid='public.turmas'::regclass AND relrowsecurity)
 OR NOT EXISTS(SELECT 1 FROM pg_proc p JOIN pg_roles r ON r.oid=p.proowner
   WHERE p.oid=to_regprocedure('public.curriculo_create_avaliacoes_for_turmas(uuid,uuid,uuid,uuid)') AND r.rolname='klasse_curriculum_writer'
     AND p.prosecdef AND p.proconfig=ARRAY['search_path=pg_catalog']
     AND NOT (r.rolcanlogin OR r.rolsuper OR r.rolbypassrls OR r.rolcreaterole OR r.rolcreatedb OR r.rolreplication))
 OR NOT pg_has_role(current_user,'klasse_curriculum_writer','SET')
 OR has_schema_privilege('klasse_curriculum_writer','public','CREATE')
 OR pg_has_role('authenticated','klasse_curriculum_writer','MEMBER')
 OR pg_has_role('anon','klasse_curriculum_writer','MEMBER')
 OR pg_has_role('service_role','klasse_curriculum_writer','MEMBER')
 OR NOT has_schema_privilege('klasse_curriculum_writer','klasse_private','USAGE')
 OR NOT has_function_privilege('klasse_curriculum_writer','public.klasse_institutional_membership_authority(uuid)','EXECUTE')
 OR NOT has_function_privilege('klasse_curriculum_writer','cc_security.allowed_turma(uuid,uuid,integer)','EXECUTE')
 OR has_function_privilege('anon','public.curriculo_create_avaliacoes_for_turmas(uuid,uuid,uuid,uuid)','EXECUTE')
 THEN RAISE EXCEPTION 'PEDAGOGICAL_CLASS_BASELINE_CHANGED'; END IF;
END $preflight$;
ALTER TABLE klasse_presence_private.institutional_staff_rollout
 ADD COLUMN pedagogical_classes_enabled boolean NOT NULL DEFAULT false,
 ADD CONSTRAINT pedagogical_classes_require_assignments CHECK (NOT pedagogical_classes_enabled OR pedagogical_assignments_enabled);
CREATE OR REPLACE FUNCTION klasse_private.institutional_membership_authority(p_school uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE
 v_uid uuid := auth.uid();
 v_state jsonb;
 v_role text;
 v_portal text;
 v_caps text[];
BEGIN
 IF v_uid IS NULL OR p_school IS NULL THEN RETURN NULL; END IF;
 -- This includes the live session generation check after hardening. Check
 -- the helper explicitly as defence against deploying an older status RPC.
 IF NOT coalesce(public.klasse_auth_session_live(),false) THEN RETURN NULL; END IF;
 v_state := public.klasse_password_rotation_status();
 IF (v_state->>'required') IS DISTINCT FROM 'false'
    OR (v_state->>'session_stale') IS DISTINCT FROM 'false' THEN RETURN NULL; END IF;
 SELECT eu.papel INTO v_role
 FROM public.escola_users eu JOIN public.escolas e ON e.id=eu.escola_id
 JOIN public.profiles p ON p.user_id=eu.user_id AND p.deleted_at IS NULL
 WHERE eu.user_id=v_uid AND eu.escola_id=p_school AND eu.tenant_type='k12'
   AND e.tenant_type='k12' AND e.status='ativa'
   AND p.role::text <> 'guest'
   AND NOT EXISTS (SELECT 1 FROM klasse_presence_private.school_staff_suspensions x
      WHERE x.school_id=p_school AND x.user_id=v_uid);
 IF NOT FOUND THEN RETURN NULL; END IF;
 -- Conservative bridge for existing staff. These capabilities are the
 -- initial presentation ceiling, NOT approval of a legacy API or route.
 -- Director capabilities are a presentation ceiling. No role assignment or domain grant here.
 CASE v_role
 WHEN 'admin','admin_escola','staff_admin' THEN
   v_portal := 'admin'; v_caps := ARRAY['dashboard.read','academic.summary','finance.summary','staff.summary','operations.summary'];
 WHEN 'admin_financeiro' THEN
   v_portal := 'operacoes'; v_caps := ARRAY['dashboard.read','academic.summary','finance.summary','staff.summary','operations.summary'];
 WHEN 'secretaria','admin_secretaria','admin_secretario' THEN
   v_portal := 'secretaria'; v_caps := ARRAY['dashboard.read','operations.summary'];
 WHEN 'secretaria_financeiro' THEN
   v_portal := 'secretaria'; v_caps := ARRAY['dashboard.read','operations.summary','finance.summary'];
 WHEN 'financeiro' THEN
   v_portal := 'financeiro'; v_caps := ARRAY['dashboard.read','finance.summary'];
 WHEN 'diretor' THEN
   v_portal := 'admin'; v_caps := ARRAY['dashboard.read','academic.summary','curriculum.read','curriculum.manage'];
 WHEN 'diretor_pedagogico' THEN
   v_portal := 'operacoes'; v_caps := ARRAY['dashboard.read','academic.summary','curriculum.read','curriculum.manage'];
   IF EXISTS(SELECT 1 FROM klasse_presence_private.institutional_staff_rollout g
       WHERE g.school_id=p_school AND g.enabled AND g.pedagogical_exams_enabled) THEN
     v_caps:=v_caps||ARRAY['exams.read','exams.review','exams.approve'];
   END IF;
   IF EXISTS(SELECT 1 FROM klasse_presence_private.institutional_staff_rollout g
       WHERE g.school_id=p_school AND g.enabled AND g.pedagogical_grades_enabled) THEN
     v_caps:=v_caps||ARRAY['grades.read'];
     IF EXISTS(SELECT 1 FROM klasse_presence_private.institutional_staff_rollout g
         WHERE g.school_id=p_school AND g.pedagogical_reopening_enabled) THEN
       v_caps:=v_caps||ARRAY['grades.reopen'];
     END IF;
   END IF;
   IF EXISTS(SELECT 1 FROM klasse_presence_private.institutional_staff_rollout g
       WHERE g.school_id=p_school AND g.enabled AND g.pedagogical_assignments_enabled) THEN
     v_caps:=v_caps||ARRAY['classes.read','teachers.read','teachers.assign'];
   END IF;
   IF EXISTS(SELECT 1 FROM klasse_presence_private.institutional_staff_rollout g
       WHERE g.school_id=p_school AND g.enabled AND g.pedagogical_assignments_enabled AND g.pedagogical_classes_enabled) THEN
     v_caps:=v_caps||ARRAY['classes.create','classes.edit'];
   END IF;
   IF EXISTS(SELECT 1 FROM klasse_presence_private.institutional_staff_rollout g
     WHERE g.school_id=p_school AND g.enabled AND g.pedagogical_assignments_enabled AND g.pedagogical_assignment_changes_enabled) THEN
     v_caps:=v_caps||ARRAY['teachers.replace','teachers.remove'];
   END IF;
   IF EXISTS(SELECT 1 FROM klasse_presence_private.institutional_staff_rollout g
       WHERE g.school_id=p_school AND g.enabled AND g.pedagogical_assignments_enabled AND g.pedagogical_timetables_enabled) THEN
     v_caps:=v_caps||ARRAY['schedules.read','schedules.publish_initial'];
   END IF;
   IF EXISTS(SELECT 1 FROM klasse_presence_private.institutional_staff_rollout g
     WHERE g.school_id=p_school AND g.enabled AND g.pedagogical_assignments_enabled
       AND g.pedagogical_assignment_changes_enabled AND g.pedagogical_timetables_enabled AND g.pedagogical_timetable_sync_enabled) THEN
     v_caps:=v_caps||ARRAY['schedules.sync_assignments'];
   END IF;
 ELSE RETURN NULL;
 END CASE;
 RETURN jsonb_build_object('user_id',v_uid,'school_id',p_school,'membership_role',v_role,
   'portal',v_portal,'capabilities',to_jsonb(v_caps),'approved_route_templates','[]'::jsonb);
END $$;
-- Preserve the installed restricted execution identity and its existing ACL.
-- The schema CREATE privilege exists only inside this transaction; no role
-- membership or ownership changes, no grant of BYPASSRLS.
GRANT EXECUTE ON FUNCTION klasse_private.pedagogical_domain_restricted(uuid) TO klasse_curriculum_writer;
GRANT CREATE ON SCHEMA public TO klasse_curriculum_writer;
SET LOCAL ROLE klasse_curriculum_writer;
CREATE OR REPLACE FUNCTION public.curriculo_create_avaliacoes_for_turmas(p_escola_id uuid, p_curso_id uuid, p_ano_letivo_id uuid, p_classe_id uuid DEFAULT NULL::uuid)
 RETURNS integer
 LANGUAGE plpgsql SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE v_school uuid:=public.current_tenant_escola_id(); v_rows integer; v_dp boolean;
BEGIN
  v_dp:=klasse_private.pedagogical_domain_restricted(v_school);
  IF v_school IS NULL OR p_escola_id IS DISTINCT FROM v_school
    OR (CASE WHEN v_dp THEN NOT coalesce(
      (public.klasse_institutional_membership_authority(v_school)->'capabilities') ? 'classes.create',false)
      AND NOT coalesce(public.curriculo_self_service_allowed_v1(v_school),false)
    ELSE NOT coalesce(public.curriculo_self_service_allowed_v1(v_school),false) END)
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
      AND (NOT v_dp OR cc_security.allowed_turma(t.escola_id,t.id,t.ano_letivo))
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
      AND (NOT v_dp OR cc_security.allowed_turma(t.escola_id,t.id,t.ano_letivo))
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
RESET ROLE;
REVOKE CREATE ON SCHEMA public FROM klasse_curriculum_writer;
DO $owner_verify$ BEGIN
 IF NOT EXISTS(SELECT 1 FROM pg_proc p JOIN pg_roles r ON r.oid=p.proowner
 WHERE p.oid=to_regprocedure('public.curriculo_create_avaliacoes_for_turmas(uuid,uuid,uuid,uuid)') AND r.rolname='klasse_curriculum_writer' AND p.prosecdef AND p.proconfig=ARRAY['search_path=pg_catalog'])
 OR has_schema_privilege('klasse_curriculum_writer','public','CREATE')
 OR has_function_privilege('anon','public.curriculo_create_avaliacoes_for_turmas(uuid,uuid,uuid,uuid)','EXECUTE')
 THEN RAISE EXCEPTION 'PEDAGOGICAL_CURRICULUM_WRITER_CONTRACT_CHANGED'; END IF;
END $owner_verify$;
CREATE OR REPLACE FUNCTION public.gerar_turmas_from_curriculo(p_escola_id uuid, p_curso_id uuid, p_ano_letivo integer, p_generation_params jsonb, p_idempotency_key text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_ano_letivo_id uuid;
  v_published_curriculo_id uuid;
  v_turma_data jsonb;
  v_turma_id uuid;
  v_new_turmas_count integer := 0;
  v_new_turma_disciplinas_count integer := 0;
  v_actor_id uuid := auth.uid();
  v_turno text;
  v_turma_letter text;
  v_turma_nome_final text;
  v_quantidade int;
  v_capacidade_maxima int := (p_generation_params->>'capacidadeMaxima')::int;
  v_existing_audit bigint;
  v_existing_details jsonb;
  v_missing_classes text[];
  v_choices jsonb;
  v_group_key text;
  v_offsets jsonb := '{}'::jsonb;
  v_offset integer;
  v_generated jsonb := '[]'::jsonb;
  v_after_offers integer;
  v_course_code text;
  v_class_name text;
  v_class_number text;
  v_identity_class_num integer;
  v_identity_class_token text;
  v_identity_code text;
  v_dp boolean;
  v_polo uuid;
  v_auth jsonb;
  letters text[] := ARRAY['A','B','C','D','E','F','G','H','I','J','K','L','M','N','O','P','Q','R','S','T','U','V','W','X','Y','Z'];
BEGIN
  IF v_actor_id IS NULL OR p_escola_id IS NULL OR p_escola_id IS DISTINCT FROM public.current_tenant_escola_id() THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE='42501';
  END IF;

  v_dp:=klasse_private.pedagogical_domain_restricted(p_escola_id);
  IF v_dp THEN
    v_auth:=public.klasse_institutional_membership_authority(p_escola_id);
    IF NOT coalesce(v_auth->>'membership_role'='diretor_pedagogico' AND (v_auth->'capabilities' ? 'classes.create'),false)
    THEN RAISE EXCEPTION 'PEDAGOGICAL_CLASS_CREATE_FORBIDDEN' USING ERRCODE='42501'; END IF;
    IF p_idempotency_key IS NULL OR length(p_idempotency_key) NOT BETWEEN 1 AND 128
       OR jsonb_typeof(p_generation_params) IS DISTINCT FROM 'object'
       OR jsonb_typeof(p_generation_params->'turmas') IS DISTINCT FROM 'array'
       OR jsonb_array_length(p_generation_params->'turmas') NOT BETWEEN 1 AND 26
       OR v_capacidade_maxima IS NOT NULL AND v_capacidade_maxima NOT BETWEEN 1 AND 80
       OR EXISTS(SELECT 1 FROM jsonb_array_elements(p_generation_params->'turmas') i
         WHERE coalesce((i->>'quantidade')::int,1) NOT BETWEEN 1 AND 10)
       OR (SELECT sum(coalesce((i->>'quantidade')::int,1)) FROM jsonb_array_elements(p_generation_params->'turmas') i)>26
    THEN RAISE EXCEPTION 'TURMA_GENERATION_PARAMS_INVALID' USING ERRCODE='23514'; END IF;
    v_polo:=nullif(p_generation_params->>'poloId','')::uuid;
    IF cc_security.is_enforced(p_escola_id) OR v_polo IS NOT NULL THEN
      PERFORM 1 FROM public.escola_polos po JOIN public.escola_user_polos up ON up.escola_id=po.escola_id AND up.polo_id=po.id
       WHERE po.escola_id=p_escola_id AND po.id=v_polo AND po.ativo AND up.user_id=v_actor_id FOR SHARE OF po,up;
      IF NOT FOUND THEN RAISE EXCEPTION 'PEDAGOGICAL_CLASS_POLO_FORBIDDEN' USING ERRCODE='42501'; END IF;
    END IF;
    -- Do not disclose or reuse another actor's idempotency response.
    p_idempotency_key:='dp:'||v_actor_id::text||':'||p_idempotency_key;
  ELSIF NOT coalesce(public.user_has_role_in_school(p_escola_id, ARRAY['admin_escola', 'secretaria', 'admin']),false) THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE='42501';
  END IF;

  SELECT id
    INTO v_ano_letivo_id
    FROM public.anos_letivos
   WHERE escola_id = p_escola_id
     AND ano = p_ano_letivo
   LIMIT 1;

  IF v_ano_letivo_id IS NULL THEN
    RAISE EXCEPTION 'Ano letivo % não encontrado para a escola %.', p_ano_letivo, p_escola_id;
  END IF;

  IF NOT EXISTS(SELECT 1 FROM public.anos_letivos y WHERE y.id=v_ano_letivo_id AND y.escola_id=p_escola_id AND y.ativo)
  THEN RAISE EXCEPTION 'CURRICULUM_YEAR_NOT_ACTIVE'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(p_escola_id::text||':'||p_curso_id::text||':'||v_ano_letivo_id::text,0));
  IF NOT pg_try_advisory_xact_lock(hashtextextended('klasse:teacher-assign:'||p_escola_id::text,0))
  THEN RAISE EXCEPTION 'ACADEMIC_CONTEXT_RETRY' USING ERRCODE='40001'; END IF;
  IF v_dp THEN
    PERFORM 1 FROM public.anos_letivos y WHERE y.escola_id=p_escola_id AND y.id=v_ano_letivo_id AND y.ativo AND y.arquivado_em IS NULL FOR SHARE;
    IF NOT FOUND THEN RAISE EXCEPTION 'CURRICULUM_YEAR_NOT_ACTIVE' USING ERRCODE='PT409'; END IF;
    IF NOT coalesce((public.klasse_institutional_membership_authority(p_escola_id)->'capabilities') ? 'classes.create',false)
    THEN RAISE EXCEPTION 'PEDAGOGICAL_CLASS_CREATE_FORBIDDEN' USING ERRCODE='42501'; END IF;
  END IF;
  SELECT id, details
    INTO v_existing_audit, v_existing_details
    FROM public.audit_logs
   WHERE escola_id = p_escola_id
     AND action = 'TURMAS_GERADAS_FROM_CURRICULO'
     AND details->>'idempotency_key' = p_idempotency_key
     AND (NOT v_dp OR actor_id=v_actor_id)
   ORDER BY created_at DESC
   LIMIT 1;

  IF v_existing_audit IS NOT NULL THEN
    IF v_dp AND EXISTS(SELECT 1 FROM jsonb_array_elements(coalesce(v_existing_details->'turmas','[]'::jsonb)) item
      WHERE NOT cc_security.allowed_turma(p_escola_id,(item->>'id')::uuid,p_ano_letivo))
    THEN RAISE EXCEPTION 'PEDAGOGICAL_CLASS_POLO_FORBIDDEN' USING ERRCODE='42501'; END IF;
    IF v_existing_details->>'curso_id' IS DISTINCT FROM p_curso_id::text OR v_existing_details->>'ano_letivo' IS DISTINCT FROM p_ano_letivo::text OR v_existing_details->'generation_params' IS DISTINCT FROM p_generation_params THEN RAISE EXCEPTION 'TURMA_GENERATION_IDEMPOTENCY_CONFLICT' USING ERRCODE='23514'; END IF;
    RETURN jsonb_build_object(
      'ok', true,
      'turmas_criadas', COALESCE((v_existing_details->>'turmas_count')::int, 0),
      'turma_disciplinas_criadas', COALESCE((v_existing_details->>'turma_disciplinas_count')::int, 0),
      'audit_log_id', v_existing_audit,
      'turmas', coalesce(v_existing_details->'turmas','[]'::jsonb)
    );
  END IF;

  SELECT
      regexp_replace(upper(coalesce(course_code, codigo, left(nome, 3))), '[^A-Z0-9]', '', 'g')
    INTO v_course_code
    FROM public.cursos
   WHERE escola_id = p_escola_id
     AND id = p_curso_id
   LIMIT 1;

  IF v_course_code IS NULL OR length(trim(v_course_code)) = 0 THEN
    v_course_code := 'CUR';
  END IF;

  WITH requested_classes AS (
    SELECT DISTINCT (value->>'classeId')::uuid AS classe_id
    FROM jsonb_array_elements(COALESCE(p_generation_params->'turmas', '[]'::jsonb))
    UNION
    SELECT DISTINCT (value->>'classeId')::uuid AS classe_id
    FROM jsonb_array_elements(COALESCE(p_generation_params->'classes', '[]'::jsonb))
  ),
  missing AS (
    SELECT rc.classe_id
    FROM requested_classes rc
    LEFT JOIN public.curso_curriculos cc
      ON cc.escola_id = p_escola_id
     AND cc.curso_id = p_curso_id
     AND cc.ano_letivo_id = v_ano_letivo_id
     AND cc.classe_id = rc.classe_id
     AND cc.status = 'published'
    WHERE rc.classe_id IS NOT NULL AND cc.id IS NULL
  )
  SELECT array_agg(coalesce(cl.nome,m.classe_id::text))
    INTO v_missing_classes
    FROM missing m
    LEFT JOIN public.classes cl ON cl.id = m.classe_id AND cl.escola_id=p_escola_id AND cl.curso_id=p_curso_id;

  IF v_missing_classes IS NOT NULL THEN
    RAISE EXCEPTION 'Currículo publicado não encontrado para: %', array_to_string(v_missing_classes, ', ');
  END IF;

  -- Normalize the legacy class/turno input into the same explicit turma plan.
  -- Both callers use the same published-curriculum check and hydration.
  FOR v_turma_data IN
    SELECT value FROM jsonb_array_elements(coalesce(p_generation_params->'turmas','[]'::jsonb))
    UNION ALL
    SELECT c.value||jsonb_build_object('turno',t.value)
    FROM jsonb_array_elements(coalesce(p_generation_params->'classes','[]'::jsonb)) c
    CROSS JOIN jsonb_array_elements_text(coalesce(p_generation_params->'turnos','[]'::jsonb)) t
    WHERE jsonb_array_length(coalesce(p_generation_params->'turmas','[]'::jsonb))=0
  LOOP
      v_quantidade := COALESCE((v_turma_data->>'quantidade')::int, 1);
      SELECT id
        INTO v_published_curriculo_id
        FROM public.curso_curriculos
       WHERE escola_id = p_escola_id
         AND curso_id = p_curso_id
         AND ano_letivo_id = v_ano_letivo_id
         AND status = 'published'
         AND classe_id = (v_turma_data->>'classeId')::uuid
       LIMIT 1;

    IF v_published_curriculo_id IS NULL THEN
      RAISE EXCEPTION 'Nenhum currículo publicado encontrado para a classe.';
    END IF;

      v_turno := v_turma_data->>'turno';
      v_choices := coalesce(v_turma_data->'opcoes_curriculares_turma','{}'::jsonb);
      v_group_key := (v_turma_data->>'classeId')||':'||v_turno;
      v_offset := coalesce((v_offsets->>v_group_key)::integer,0);
      IF v_turno IS NULL OR v_turno NOT IN ('M','T','N') OR v_quantidade NOT BETWEEN 1 AND 26 OR v_offset+v_quantidade>26 OR jsonb_typeof(v_choices)<>'object'
      THEN RAISE EXCEPTION 'TURMA_GENERATION_PARAMS_INVALID'; END IF;
      v_offsets:=jsonb_set(v_offsets,ARRAY[v_group_key],to_jsonb(v_offset+v_quantidade),true);
      FOR i IN 1..v_quantidade LOOP
        v_turma_letter := letters[v_offset+i];

        SELECT nome, numero
          INTO v_class_name, v_identity_class_num
          FROM public.classes
         WHERE escola_id = p_escola_id
           AND id = (v_turma_data->>'classeId')::uuid
           AND curso_id = p_curso_id
         LIMIT 1;
        IF NOT FOUND THEN RAISE EXCEPTION 'Classe não pertence ao curso.' USING ERRCODE='23514'; END IF;

        v_class_number := regexp_replace(coalesce(v_class_name, ''), '\\D', '', 'g');
        IF v_class_number IS NULL OR length(trim(v_class_number)) = 0 THEN
          v_class_number := regexp_replace(upper(coalesce(v_class_name, '')), '\\s+', '', 'g');
        END IF;

        v_turma_nome_final := v_course_code || '-' || v_class_number || '-' || upper(v_turno) || '-' || v_turma_letter;

        -- Identity is independent of the display name. Use the canonical class
        -- number where available and retain the named class token for preschool.
        v_identity_class_token := CASE WHEN v_identity_class_num IS NOT NULL THEN v_identity_class_num::text
          ELSE regexp_replace(regexp_replace(upper(coalesce(v_class_name,'')), '[[:space:]]+', '', 'g'), '[^[:alnum:]-]', '', 'g') END;
        IF nullif(v_identity_class_token,'') IS NULL THEN
          RAISE EXCEPTION 'TURMA_CLASS_IDENTITY_REQUIRED' USING ERRCODE='23514';
        END IF;
        v_identity_code := v_course_code || '-' || v_identity_class_token || '-' || upper(v_turno) || '-' || v_turma_letter;

        IF v_dp THEN
          SELECT t.id INTO v_turma_id FROM public.turmas t WHERE t.escola_id=p_escola_id AND t.ano_letivo=p_ano_letivo
            AND (t.turma_codigo=v_identity_code OR t.turma_code=v_identity_code) ORDER BY t.id LIMIT 1;
          IF FOUND THEN
            IF NOT EXISTS(SELECT 1 FROM public.turmas t WHERE t.id=v_turma_id AND t.escola_id=p_escola_id
              AND t.curso_id=p_curso_id AND t.classe_id=(v_turma_data->>'classeId')::uuid AND t.session_id=v_ano_letivo_id
              AND t.ano_letivo_id=v_ano_letivo_id AND t.turno=v_turno AND t.turma_code=v_identity_code AND t.turma_codigo=v_identity_code
              AND t.opcoes_curriculares_turma=v_choices AND cc_security.allowed_turma(t.escola_id,t.id,t.ano_letivo)
              AND (v_polo IS NULL OR EXISTS(SELECT 1 FROM public.escola_turma_polos tp WHERE tp.escola_id=t.escola_id AND tp.turma_id=t.id AND tp.ano_letivo=t.ano_letivo AND tp.polo_id=v_polo)))
            THEN RAISE EXCEPTION 'TURMA_GENERATION_CONFLICT' USING ERRCODE='PT409'; END IF;
            -- Display-name edits must never generate a second canonical identity.
            CONTINUE;
          END IF;
        END IF;
        INSERT INTO public.turmas (
          escola_id,
          curso_id,
          classe_id,
          ano_letivo,
          ano_letivo_id,
          session_id,
          nome,
          turno,
          turma_codigo,
          turma_code,
          classe_num,
          letra,
          capacidade_maxima,
          status_validacao, opcoes_curriculares_turma
        )
        VALUES (
          p_escola_id,
          p_curso_id,
          (v_turma_data->>'classeId')::uuid,
          p_ano_letivo,
          v_ano_letivo_id,
          v_ano_letivo_id,
          v_turma_nome_final,
          v_turno,
          v_identity_code,
          v_identity_code,
          v_identity_class_num,
          v_turma_letter,
          COALESCE(v_capacidade_maxima, 70),
          'ativo', v_choices
        )
        ON CONFLICT (escola_id, curso_id, classe_id, ano_letivo, nome, turno) DO NOTHING
        RETURNING id INTO v_turma_id;

        IF v_turma_id IS NOT NULL THEN
          IF v_dp AND v_polo IS NOT NULL THEN
            INSERT INTO public.escola_turma_polos(escola_id,turma_id,ano_letivo,polo_id)
            VALUES(p_escola_id,v_turma_id,p_ano_letivo,v_polo);
          END IF;
          IF NOT EXISTS (SELECT 1 FROM public.turmas t WHERE t.id=v_turma_id AND t.escola_id=p_escola_id
            AND t.turma_codigo=v_identity_code AND t.turma_code=v_identity_code AND t.letra=v_turma_letter
            AND t.classe_num IS NOT DISTINCT FROM v_identity_class_num AND t.session_id=v_ano_letivo_id AND t.ano_letivo_id=v_ano_letivo_id
            AND t.nome=v_turma_nome_final) THEN
            RAISE EXCEPTION 'TURMA_GENERATED_IDENTITY_MISMATCH' USING ERRCODE='23514';
          END IF;
          v_new_turmas_count := v_new_turmas_count + 1;
          -- The canonical AFTER INSERT hydration owns the offering rows.
          -- No independent writer, including for ungrouped courses.
          SELECT count(*)::integer INTO v_after_offers FROM public.turma_disciplinas td WHERE td.escola_id=p_escola_id AND td.turma_id=v_turma_id;
          IF v_after_offers=0 OR
            (SELECT coalesce(array_agg(td.curso_matriz_id ORDER BY td.curso_matriz_id),'{}'::uuid[]) FROM public.turma_disciplinas td WHERE td.escola_id=p_escola_id AND td.turma_id=v_turma_id)
            IS DISTINCT FROM internal.curricular_cohort_matrix_ids_v1(p_escola_id,v_turma_id,NULL) THEN RAISE EXCEPTION 'CURRICULUM_PUBLICATION_NOT_MATERIALIZED' USING ERRCODE='23514'; END IF;
          v_new_turma_disciplinas_count:=v_new_turma_disciplinas_count+v_after_offers;
          v_generated:=v_generated||jsonb_build_array(jsonb_build_object('id',v_turma_id,'nome',v_turma_nome_final,'disciplinas_count',v_after_offers));
        ELSE
          IF v_dp AND EXISTS(SELECT 1 FROM public.turmas t WHERE t.escola_id=p_escola_id AND t.curso_id=p_curso_id
            AND t.classe_id=(v_turma_data->>'classeId')::uuid AND t.ano_letivo_id=v_ano_letivo_id
            AND t.nome=v_turma_nome_final AND t.turno=v_turno
            AND (NOT cc_security.allowed_turma(t.escola_id,t.id,t.ano_letivo)
              OR (v_polo IS NOT NULL AND NOT EXISTS(SELECT 1 FROM public.escola_turma_polos tp WHERE tp.escola_id=t.escola_id AND tp.turma_id=t.id AND tp.ano_letivo=t.ano_letivo AND tp.polo_id=v_polo))))
          THEN RAISE EXCEPTION 'TURMA_GENERATION_CONFLICT' USING ERRCODE='PT409'; END IF;
          IF NOT EXISTS(SELECT 1 FROM public.turmas t WHERE t.escola_id=p_escola_id AND t.curso_id=p_curso_id AND t.classe_id=(v_turma_data->>'classeId')::uuid AND t.ano_letivo_id=v_ano_letivo_id AND t.nome=v_turma_nome_final AND t.turno=v_turno AND t.opcoes_curriculares_turma=v_choices)
          THEN RAISE EXCEPTION 'CURRICULAR_COHORT_EXISTING_TURMA_MISMATCH' USING ERRCODE='23514'; END IF;
        END IF;
      END LOOP;
  END LOOP;

  IF v_new_turmas_count = 0 THEN
    IF v_dp THEN RAISE EXCEPTION 'TURMA_GENERATION_CONFLICT' USING ERRCODE='PT409'; END IF;
    RAISE EXCEPTION 'Nenhuma turma foi gerada. Verifique os parâmetros de entrada.';
  END IF;

  PERFORM public.curriculo_create_avaliacoes_for_turmas(
    p_escola_id,
    p_curso_id,
    v_ano_letivo_id,
    NULL
  );

  INSERT INTO public.audit_logs (
    escola_id,
    actor_id,
    action,
    entity,
    portal,
    details
  ) VALUES (
    p_escola_id,
    v_actor_id,
    'TURMAS_GERADAS_FROM_CURRICULO',
    'turmas',
    'admin',
    jsonb_build_object(
      'curso_id', p_curso_id,
      'ano_letivo', p_ano_letivo,
      'turmas_count', v_new_turmas_count,
      'turma_disciplinas_count', v_new_turma_disciplinas_count,
      'generation_params', p_generation_params,
      'turmas', v_generated,
      'idempotency_key', p_idempotency_key
    )
  ) RETURNING id INTO v_existing_audit;

  RETURN jsonb_build_object(
    'ok', true,
    'turmas_criadas', v_new_turmas_count,
    'turma_disciplinas_criadas', v_new_turma_disciplinas_count,
    'audit_log_id', v_existing_audit,
    'turmas', v_generated
  );
END;
$function$;
CREATE FUNCTION klasse_private.pedagogical_class_edit_allowed(p_school uuid,p_turma uuid,p_year uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $edit$
 SELECT coalesce(klasse_private.pedagogical_assignment_allowed(p_school,p_turma,p_year)
 AND (public.klasse_institutional_membership_authority(p_school)->'capabilities' ? 'classes.edit'),false)
$edit$;
REVOKE ALL ON FUNCTION klasse_private.pedagogical_class_edit_allowed(uuid,uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION klasse_private.pedagogical_class_edit_allowed(uuid,uuid,uuid) TO authenticated;
CREATE POLICY pedagogical_class_edit ON public.turmas FOR UPDATE TO authenticated
 USING(klasse_private.pedagogical_class_edit_allowed(escola_id,id,ano_letivo_id))
 WITH CHECK(klasse_private.pedagogical_class_edit_allowed(escola_id,id,ano_letivo_id));
CREATE POLICY pedagogical_class_insert_fence ON public.turmas AS RESTRICTIVE FOR INSERT TO authenticated
 WITH CHECK(NOT ((SELECT klasse_private.is_pedagogical_principal()) AND klasse_private.pedagogical_domain_restricted(escola_id)));
CREATE POLICY pedagogical_class_delete_fence ON public.turmas AS RESTRICTIVE FOR DELETE TO authenticated
 USING(NOT ((SELECT klasse_private.is_pedagogical_principal()) AND klasse_private.pedagogical_domain_restricted(escola_id)));
CREATE POLICY pedagogical_class_update_fence ON public.turmas AS RESTRICTIVE FOR UPDATE TO authenticated
 USING(CASE WHEN (SELECT klasse_private.is_pedagogical_principal()) AND klasse_private.pedagogical_domain_restricted(escola_id) THEN klasse_private.pedagogical_class_edit_allowed(escola_id,id,ano_letivo_id) ELSE true END)
 WITH CHECK(CASE WHEN (SELECT klasse_private.is_pedagogical_principal()) AND klasse_private.pedagogical_domain_restricted(escola_id) THEN klasse_private.pedagogical_class_edit_allowed(escola_id,id,ano_letivo_id) ELSE true END);
CREATE FUNCTION klasse_private.pedagogical_class_capacity_valid(p_school uuid,p_turma uuid,p_capacity integer)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $capacity$
 SELECT coalesce(klasse_private.pedagogical_class_edit_allowed(p_school,p_turma,(SELECT t.ano_letivo_id FROM public.turmas t WHERE t.escola_id=p_school AND t.id=p_turma))
 AND p_capacity BETWEEN 1 AND 200 AND p_capacity >= (SELECT count(*) FROM public.matriculas m WHERE m.escola_id=p_school AND m.turma_id=p_turma AND m.ativo IS TRUE AND m.status='ativo'),false)
$capacity$;
REVOKE ALL ON FUNCTION klasse_private.pedagogical_class_capacity_valid(uuid,uuid,integer) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION klasse_private.pedagogical_class_capacity_valid(uuid,uuid,integer) TO authenticated;
CREATE FUNCTION klasse_private.guard_pedagogical_class_metadata()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $guard$
BEGIN
 IF current_user='authenticated' AND klasse_private.pedagogical_domain_restricted(OLD.escola_id) THEN
   IF NOT klasse_private.pedagogical_class_edit_allowed(OLD.escola_id,OLD.id,OLD.ano_letivo_id)
     OR (to_jsonb(NEW)-ARRAY['nome','sala','capacidade_maxima','updated_at','updated_by']) IS DISTINCT FROM (to_jsonb(OLD)-ARRAY['nome','sala','capacidade_maxima','updated_at','updated_by'])
   THEN RAISE EXCEPTION 'PEDAGOGICAL_CLASS_METADATA_ONLY' USING ERRCODE='42501'; END IF;
   IF NEW.nome IS NULL OR length(btrim(NEW.nome)) NOT BETWEEN 1 AND 120 OR length(coalesce(NEW.sala,''))>120
   THEN RAISE EXCEPTION 'TURMA_METADATA_INVALID' USING ERRCODE='23514'; END IF;
   IF NEW.capacidade_maxima IS DISTINCT FROM OLD.capacidade_maxima AND NOT klasse_private.pedagogical_class_capacity_valid(OLD.escola_id,OLD.id,NEW.capacidade_maxima)
   THEN RAISE EXCEPTION 'TURMA_CAPACITY_INVALID' USING ERRCODE='23514'; END IF;
   NEW.updated_at:=clock_timestamp();
   NEW.updated_by:=auth.uid();
 END IF;
 RETURN NEW;
END $guard$;
REVOKE ALL ON FUNCTION klasse_private.guard_pedagogical_class_metadata() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER trg_zy_pedagogical_class_metadata BEFORE UPDATE ON public.turmas FOR EACH ROW EXECUTE FUNCTION klasse_private.guard_pedagogical_class_metadata();
NOTIFY pgrst,'reload schema';
COMMIT;
