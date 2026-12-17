-- Incremental authority candidate. Never replay prior migrations.
BEGIN;
SET LOCAL lock_timeout='5s';
DO $preflight$
BEGIN
 IF (SELECT md5(btrim(prosrc)) FROM pg_proc WHERE oid=to_regprocedure('public.update_teacher_details_atomic(uuid,uuid,jsonb,uuid[])')) IS DISTINCT FROM '1ed9e747612946cd3ebacd6a2c07e32d' THEN RAISE EXCEPTION 'TEACHER_PROFILE_BASELINE_DRIFT_0'; END IF;
 IF (SELECT md5(btrim(prosrc)) FROM pg_proc WHERE oid=to_regprocedure('klasse_auth_security.finish_teacher_email_assignment()')) IS DISTINCT FROM 'bea000fcd9183be943b0310baeae0926' THEN RAISE EXCEPTION 'TEACHER_PROFILE_BASELINE_DRIFT_1'; END IF;
 IF (SELECT md5(btrim(prosrc)) FROM pg_proc WHERE oid=to_regprocedure('klasse_auth_security.finish_admin_password_assignment()')) IS DISTINCT FROM '0b70a8b632bf058e466fcd6b6e10c44c' THEN RAISE EXCEPTION 'TEACHER_PROFILE_BASELINE_DRIFT_2'; END IF;
 IF to_regprocedure('public.klasse_pedagogical_teacher_profile_v1(uuid,uuid,text,uuid[])') IS NOT NULL
 OR to_regprocedure('public.klasse_pedagogical_teacher_profile_actor_v1(uuid,uuid)') IS NOT NULL THEN RAISE EXCEPTION 'TEACHER_PROFILE_ALREADY_INSTALLED'; END IF;
END $preflight$;

-- Service-only revalidation for existing Auth jobs/triggers. Not a human API.
CREATE FUNCTION public.klasse_pedagogical_teacher_profile_actor_v1(p_school uuid,p_actor uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $body$
 SELECT EXISTS (
   SELECT 1 FROM public.escola_users eu
   JOIN public.escolas e ON e.id=eu.escola_id AND e.tenant_type='k12' AND e.status='ativa'
   JOIN public.profiles p ON p.user_id=eu.user_id AND p.deleted_at IS NULL AND p.role::text<>'guest'
   JOIN klasse_presence_private.institutional_staff_rollout g ON g.school_id=e.id AND g.enabled AND g.pedagogical_assignments_enabled
   WHERE eu.escola_id=p_school AND eu.user_id=p_actor AND eu.tenant_type='k12' AND eu.papel='diretor_pedagogico'
   AND NOT EXISTS(SELECT 1 FROM klasse_presence_private.school_staff_suspensions x WHERE x.school_id=p_school AND x.user_id=p_actor)
 ) AND cc_security.is_enforced(p_school) IS FALSE;
$body$;
REVOKE ALL ON FUNCTION public.klasse_pedagogical_teacher_profile_actor_v1(uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.klasse_pedagogical_teacher_profile_actor_v1(uuid,uuid) TO service_role;

-- Selected teacher only, no general RLS grant. Null profile is the release gate.
CREATE FUNCTION public.klasse_pedagogical_teacher_profile_v1(p_school uuid,p_profile uuid DEFAULT NULL,p_bi text DEFAULT NULL,p_disciplines uuid[] DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $body$
DECLARE a jsonb; result jsonb;
BEGIN
 a:=public.klasse_institutional_membership_authority(p_school);
 IF auth.uid() IS NULL OR p_school IS NULL OR public.current_tenant_escola_id() IS DISTINCT FROM p_school
 OR a->>'user_id' IS DISTINCT FROM auth.uid()::text OR a->>'school_id' IS DISTINCT FROM p_school::text
 OR a->>'membership_role' IS DISTINCT FROM 'diretor_pedagogico'
 OR NOT coalesce(a->'capabilities' ?& ARRAY['teachers.read','teachers.assign'],false)
 OR public.klasse_pedagogical_teacher_profile_actor_v1(p_school,auth.uid()) IS DISTINCT FROM true
 THEN RETURN jsonb_build_object('status','FORBIDDEN'); END IF;
 IF p_profile IS NULL THEN RETURN jsonb_build_object('status','OK'); END IF;
 IF p_profile=auth.uid() THEN RETURN jsonb_build_object('status','FORBIDDEN'); END IF;
 SELECT jsonb_build_object('user_id',t.profile_id,'teacher_id',t.id,'nome',t.nome_completo,
 'email',coalesce(p.email_auth,p.email,''),'last_login',NULL,'updated_at',t.updated_at,'genero',t.genero,
 'data_nascimento',t.data_nascimento,'numero_bi',t.numero_bi,'telefone_principal',t.telefone_principal,
 'habilitacoes',t.habilitacoes,'area_formacao',t.area_formacao,'vinculo_contratual',t.vinculo_contratual,
 'carga_horaria_maxima',t.carga_horaria_maxima,'carga_lectiva_limite_minutos',t.carga_lectiva_limite_minutos,
 'carga_contratual_minutos',t.carga_contratual_minutos,'turnos_disponiveis',coalesce(t.turnos_disponiveis,ARRAY[]::text[]),
 'is_diretor_turma',t.is_diretor_turma,'disciplinas_ids',coalesce((SELECT jsonb_agg(sk.disciplina_id ORDER BY sk.disciplina_id) FROM public.teacher_skills sk WHERE sk.escola_id=p_school AND sk.teacher_id=t.id),'[]'::jsonb))
 INTO result FROM public.teachers t JOIN public.profiles p ON p.user_id=t.profile_id AND p.deleted_at IS NULL
 WHERE t.escola_id=p_school AND t.profile_id=p_profile
 AND EXISTS(SELECT 1 FROM public.escola_users eu WHERE eu.escola_id=p_school AND eu.user_id=p_profile AND eu.tenant_type='k12' AND eu.papel='professor');
 IF result IS NULL THEN RETURN jsonb_build_object('status','NOT_FOUND'); END IF;
 IF p_disciplines IS NOT NULL AND (cardinality(p_disciplines)>200 OR
 (SELECT count(*) FROM public.disciplinas_catalogo d WHERE d.escola_id=p_school AND d.id=ANY(p_disciplines))<>cardinality(p_disciplines))
 THEN RETURN jsonb_build_object('status','INVALID_SKILLS'); END IF;
 IF nullif(btrim(p_bi),'') IS NOT NULL THEN
  IF upper(btrim(p_bi)) !~ '^[A-Z0-9]{14}$' OR btrim(p_bi) ~ '^0+$' THEN RETURN jsonb_build_object('status','INVALID_BI'); END IF;
  IF EXISTS(SELECT 1 FROM public.teachers t WHERE t.escola_id=p_school AND t.profile_id<>p_profile AND t.numero_bi=upper(btrim(p_bi))) THEN
   RETURN jsonb_build_object('status','BI_ALREADY_REGISTERED'); END IF;
 END IF;
 result:=result||jsonb_build_object('profile_revision',encode(sha256(convert_to((result-'email'-'last_login')::text,'UTF8')),'hex'));
 RETURN jsonb_build_object('status','OK','teacher',result,'credentials_allowed',
 public.klasse_teacher_credentials_target_v1(p_school,p_profile) AND EXISTS(SELECT 1 FROM public.profiles pf WHERE pf.user_id=p_profile AND nullif(lower(trim(pf.email)),'') IS NOT NULL AND lower(trim(coalesce(pf.email_auth,pf.email)))=lower(trim(pf.email)) AND lower(trim(coalesce(pf.email_real,pf.email)))=lower(trim(pf.email))) AND NOT EXISTS(SELECT 1 FROM klasse_presence_private.school_staff_suspensions x WHERE x.user_id=p_profile));
END $body$;
REVOKE ALL ON FUNCTION public.klasse_pedagogical_teacher_profile_v1(uuid,uuid,text,uuid[]) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.klasse_pedagogical_teacher_profile_v1(uuid,uuid,text,uuid[]) TO authenticated;

CREATE OR REPLACE FUNCTION public.update_teacher_details_atomic(p_escola_id uuid, p_profile_id uuid, p_details jsonb, p_skill_ids uuid[])
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_teacher_id uuid;
  v_dp boolean := false;
  v_profile_revision text;
  v_nome text := pg_catalog.btrim(p_details ->> 'nome_completo');
  v_skill_ids uuid[] := COALESCE(p_skill_ids, ARRAY[]::uuid[]);
BEGIN
  IF auth.uid() IS NULL OR p_escola_id IS NULL OR p_profile_id IS NULL THEN
    RAISE EXCEPTION 'UPDATE_TEACHER_FORBIDDEN';
  END IF;
  v_dp := coalesce(public.klasse_institutional_membership_authority(p_escola_id)->>'membership_role'='diretor_pedagogico',false);
  IF v_dp THEN
    -- The human endpoint validates the same shape; direct RPC must not bypass it.
    IF p_details IS NULL OR jsonb_typeof(p_details) IS DISTINCT FROM 'object' OR p_skill_ids IS NULL
      OR NOT (p_details ?& ARRAY['nome_completo','genero','habilitacoes','vinculo_contratual','carga_horaria_maxima','turnos_disponiveis','is_diretor_turma','profile_revision'])
      OR EXISTS(SELECT 1 FROM jsonb_object_keys(p_details) k WHERE k NOT IN ('nome_completo','genero','data_nascimento','numero_bi','telefone_principal','habilitacoes','area_formacao','vinculo_contratual','carga_horaria_maxima','carga_lectiva_unidade','carga_lectiva_limite','carga_contratual_minutos','turnos_disponiveis','is_diretor_turma','profile_revision'))
      OR coalesce(p_details->>'genero','') NOT IN ('M','F')
      OR coalesce(p_details->>'habilitacoes','') NOT IN ('Ensino Médio','Bacharelato','Licenciatura','Mestrado','Doutoramento')
      OR coalesce(p_details->>'vinculo_contratual','') NOT IN ('Efetivo','Colaborador','Eventual')
      OR coalesce((p_details->>'carga_horaria_maxima')::integer,0) NOT BETWEEN 1 AND 100
      OR jsonb_typeof(p_details->'turnos_disponiveis') IS DISTINCT FROM 'array'
      OR jsonb_array_length(p_details->'turnos_disponiveis')>3
      OR EXISTS(SELECT 1 FROM jsonb_array_elements_text(p_details->'turnos_disponiveis') x WHERE x NOT IN ('Manhã','Tarde','Noite'))
      OR jsonb_typeof(p_details->'is_diretor_turma') IS DISTINCT FROM 'boolean'
      OR length(coalesce(p_details->>'telefone_principal',''))>40
      OR length(coalesce(p_details->>'area_formacao',''))>200
      OR coalesce(p_details->>'profile_revision','') !~ '^[a-f0-9]{64}$'
    THEN RAISE EXCEPTION 'UPDATE_TEACHER_INVALID_INPUT'; END IF;
    IF p_details ? 'eligibility_add' OR (public.klasse_pedagogical_teacher_profile_v1(p_escola_id,p_profile_id,p_details->>'numero_bi',v_skill_ids)->>'status') IS DISTINCT FROM 'OK' THEN
      RAISE EXCEPTION 'UPDATE_TEACHER_FORBIDDEN';
    END IF;
  ELSIF NOT EXISTS (
    SELECT 1 FROM public.escola_users eu
    WHERE eu.escola_id = p_escola_id AND eu.user_id = auth.uid()
      AND coalesce(eu.papel, eu.role) IN
        ('admin', 'admin_escola', 'admin_secretaria', 'admin_secretario', 'admin_financeiro', 'diretor', 'staff_admin', 'secretaria', 'secretaria_financeiro')
  ) THEN
    RAISE EXCEPTION 'UPDATE_TEACHER_FORBIDDEN';
  END IF;
  IF p_details ? 'eligibility_add' THEN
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
  IF p_details IS NULL OR jsonb_typeof(p_details) <> 'object'
    OR v_nome IS NULL OR char_length(v_nome) < 3 OR char_length(v_nome) > 160
    OR cardinality(v_skill_ids) > 200 THEN
    RAISE EXCEPTION 'UPDATE_TEACHER_INVALID_INPUT';
  END IF;

  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('klasse:teacher-assign:'||p_escola_id::text,0));
  IF v_dp THEN
    PERFORM 1 FROM public.escola_users eu WHERE eu.user_id=auth.uid() AND eu.escola_id=p_escola_id AND eu.papel='diretor_pedagogico' AND eu.tenant_type='k12' FOR SHARE;
    IF NOT FOUND THEN RAISE EXCEPTION 'UPDATE_TEACHER_FORBIDDEN'; END IF;
    PERFORM 1 FROM klasse_presence_private.institutional_staff_rollout g WHERE g.school_id=p_escola_id AND g.enabled AND g.pedagogical_assignments_enabled FOR SHARE;
    IF NOT FOUND OR (public.klasse_pedagogical_teacher_profile_v1(p_escola_id,p_profile_id,p_details->>'numero_bi',v_skill_ids)->>'status') IS DISTINCT FROM 'OK' THEN
      RAISE EXCEPTION 'UPDATE_TEACHER_FORBIDDEN';
    END IF;
    PERFORM 1 FROM public.escola_users eu WHERE eu.user_id=p_profile_id AND eu.escola_id=p_escola_id AND eu.papel='professor' AND eu.tenant_type='k12' FOR SHARE;
    IF NOT FOUND THEN RAISE EXCEPTION 'UPDATE_TEACHER_NOT_FOUND'; END IF;
  END IF;
  SELECT t.id INTO v_teacher_id
  FROM public.teachers t
  WHERE t.escola_id = p_escola_id AND t.profile_id = p_profile_id
    AND EXISTS (
      SELECT 1 FROM public.escola_users eu
      WHERE eu.escola_id = p_escola_id AND eu.user_id = p_profile_id
    )
  FOR UPDATE OF t;
  IF v_teacher_id IS NULL THEN
    RAISE EXCEPTION 'UPDATE_TEACHER_NOT_FOUND';
  END IF;

  IF v_dp THEN
    v_profile_revision:=public.klasse_pedagogical_teacher_profile_v1(p_escola_id,p_profile_id)->'teacher'->>'profile_revision';
    IF v_profile_revision IS DISTINCT FROM p_details->>'profile_revision' THEN RAISE EXCEPTION 'UPDATE_TEACHER_STALE'; END IF;
  END IF;

  IF (
    SELECT count(*) FROM public.disciplinas_catalogo d
    WHERE d.escola_id = p_escola_id AND d.id = ANY(v_skill_ids)
  ) <> cardinality(v_skill_ids) THEN
    RAISE EXCEPTION 'UPDATE_TEACHER_INVALID_SKILLS';
  END IF;

  IF p_details ? 'carga_lectiva_unidade' THEN
    PERFORM public.apply_teacher_workload_internal(p_escola_id,p_profile_id,p_details->>'carga_lectiva_unidade',(p_details->>'carga_lectiva_limite')::integer,(p_details->>'carga_contratual_minutos')::integer);
  END IF;

  UPDATE public.teachers SET
    nome_completo = v_nome,
    genero = p_details ->> 'genero',
    data_nascimento = nullif(p_details ->> 'data_nascimento', '')::date,
    numero_bi = nullif(p_details ->> 'numero_bi', ''),
    telefone_principal = nullif(p_details ->> 'telefone_principal', ''),
    habilitacoes = p_details ->> 'habilitacoes',
    area_formacao = nullif(p_details ->> 'area_formacao', ''),
    vinculo_contratual = p_details ->> 'vinculo_contratual',
    carga_horaria_maxima = CASE WHEN p_details ? 'carga_lectiva_unidade' THEN carga_horaria_maxima ELSE (p_details ->> 'carga_horaria_maxima')::integer END,
    turnos_disponiveis = ARRAY(
      SELECT jsonb_array_elements_text(COALESCE(p_details -> 'turnos_disponiveis', '[]'::jsonb))
    ),
    is_diretor_turma = COALESCE((p_details ->> 'is_diretor_turma')::boolean, false),
    updated_by = auth.uid()
  WHERE id = v_teacher_id AND escola_id = p_escola_id;

  -- profiles é global. Num docente de várias escolas, editar apenas o
  -- cadastro local de teachers para não modificar outra organização.
  IF (NOT v_dp OR public.klasse_teacher_credentials_target_v1(p_escola_id,p_profile_id)) AND NOT EXISTS (
    SELECT 1 FROM public.escola_users eu
    WHERE eu.user_id = p_profile_id AND eu.escola_id <> p_escola_id
  ) AND NOT EXISTS (
    SELECT 1 FROM public.professores p
    WHERE p.profile_id = p_profile_id AND p.escola_id <> p_escola_id
  ) AND NOT EXISTS (
    SELECT 1 FROM public.teachers t
    WHERE t.profile_id = p_profile_id AND t.escola_id <> p_escola_id
  ) THEN
    UPDATE public.profiles SET
      nome = v_nome,
      telefone = nullif(p_details ->> 'telefone_principal', '')
    WHERE user_id = p_profile_id;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'UPDATE_TEACHER_PROFILE_NOT_FOUND';
    END IF;
  END IF;

  DELETE FROM public.teacher_skills
  WHERE escola_id = p_escola_id AND teacher_id = v_teacher_id;

  INSERT INTO public.teacher_skills (escola_id, teacher_id, disciplina_id)
  SELECT p_escola_id, v_teacher_id, s.disciplina_id
  FROM pg_catalog.unnest(v_skill_ids) AS s(disciplina_id);
END;
$function$;
CREATE OR REPLACE FUNCTION klasse_auth_security.finish_teacher_email_assignment()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
 u auth.users%ROWTYPE;
 p public.profiles%ROWTYPE;
 gen uuid;
 actor uuid;
 school uuid;
 expected text;
 desired text;
BEGIN
 SELECT * INTO STRICT u FROM auth.users WHERE id=NEW.id;
 IF (OLD.raw_app_meta_data->>'teacher_email_generation') IS NOT DISTINCT FROM
    (u.raw_app_meta_data->>'teacher_email_generation') THEN RETURN NEW; END IF;
 gen := (u.raw_app_meta_data->>'teacher_email_generation')::uuid;
 actor := (u.raw_app_meta_data->>'teacher_email_actor')::uuid;
 school := (u.raw_app_meta_data->>'teacher_email_school')::uuid;
 -- A second queued event from the same GoTrue transaction is harmless.
 IF gen IS NULL OR actor IS NULL OR school IS NULL OR actor=NEW.id THEN
   RAISE EXCEPTION 'EMAIL_ASSIGNMENT_INVALID' USING ERRCODE='42501';
 END IF;
 IF EXISTS (SELECT 1 FROM klasse_auth_security.teacher_email_receipts r
   WHERE r.user_id=NEW.id AND r.generation=gen AND r.write_tx=pg_current_xact_id()) THEN RETURN NEW; END IF;
 IF EXISTS (SELECT 1 FROM klasse_auth_security.teacher_email_receipts r
   WHERE r.user_id=NEW.id AND r.generation=gen) THEN
   RAISE EXCEPTION 'EMAIL_GENERATION_REUSED' USING ERRCODE='42501';
 END IF;
 expected := lower(trim(OLD.email));
 desired := lower(trim(u.email));
 IF nullif(expected,'') IS NULL OR nullif(desired,'') IS NULL
    OR expected=desired OR desired !~ '^[^[:space:]@]+@[^[:space:]@]+[.][^[:space:]@]+$'
    OR length(desired)>254 THEN
   RAISE EXCEPTION 'EMAIL_ASSIGNMENT_INVALID' USING ERRCODE='42501';
 END IF;
 IF encode(sha256(convert_to(expected,'UTF8')),'hex') IS DISTINCT FROM (u.raw_app_meta_data->>'teacher_email_expected_hash')
    OR encode(sha256(convert_to(desired,'UTF8')),'hex') IS DISTINCT FROM (u.raw_app_meta_data->>'teacher_email_desired_hash') THEN
   RAISE EXCEPTION 'EMAIL_STALE' USING ERRCODE='40001';
 END IF;
 PERFORM 1 FROM public.profiles a WHERE a.user_id=actor AND a.deleted_at IS NULL FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'EMAIL_ACTOR_FORBIDDEN' USING ERRCODE='42501'; END IF;
 PERFORM 1 FROM public.escolas s WHERE s.id=school AND s.tenant_type='k12' AND s.status='ativa' FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'EMAIL_ACTOR_FORBIDDEN' USING ERRCODE='42501'; END IF;
 PERFORM 1 FROM public.escola_users m WHERE m.escola_id=school AND m.user_id=actor
   AND m.tenant_type='k12' AND (m.papel IN
     ('admin','admin_escola','admin_secretaria','admin_secretario','admin_financeiro','diretor','staff_admin','secretaria','secretaria_financeiro')
     OR (m.papel='diretor_pedagogico' AND public.klasse_pedagogical_teacher_profile_actor_v1(school,actor)))
   FOR SHARE;
 IF NOT FOUND OR EXISTS(SELECT 1 FROM klasse_presence_private.school_staff_suspensions x WHERE x.user_id IN (actor,NEW.id)) THEN
   RAISE EXCEPTION 'EMAIL_ACTOR_OR_TARGET_FORBIDDEN' USING ERRCODE='42501';
 END IF;
 SELECT * INTO p FROM public.profiles WHERE user_id=NEW.id FOR UPDATE;
 IF NOT FOUND OR lower(trim(p.email)) IS DISTINCT FROM expected
    OR lower(trim(coalesce(p.email_auth,p.email))) IS DISTINCT FROM expected THEN
   RAISE EXCEPTION 'EMAIL_STALE' USING ERRCODE='40001';
 END IF;
 PERFORM 1 FROM public.escola_users m WHERE m.user_id=NEW.id FOR SHARE;
 PERFORM 1 FROM public.teachers t WHERE t.profile_id=NEW.id FOR SHARE;
 PERFORM 1 FROM public.professores t WHERE t.profile_id=NEW.id FOR SHARE;
 IF NOT public.klasse_teacher_credentials_target_v1(school,NEW.id)
    OR u.deleted_at IS NOT NULL OR u.email_confirmed_at IS NULL
    OR coalesce(u.banned_until>clock_timestamp(),false)
    OR coalesce(u.raw_app_meta_data->>'role','professor') NOT IN ('professor','encarregado')
    OR coalesce(u.raw_app_meta_data->>'global_role','guest') NOT IN ('','guest') THEN
   RAISE EXCEPTION 'EMAIL_SHARED_IDENTITY' USING ERRCODE='42501';
 END IF;
 -- A new login email must not acquire another person's guardian access.
 -- Auth and profiles retain their native uniqueness constraints.
 PERFORM pg_advisory_xact_lock(hashtextextended('klasse:teacher-email:'||desired,0));
 IF EXISTS(SELECT 1 FROM public.profiles x WHERE x.user_id<>NEW.id AND desired IN
      (lower(trim(x.email)),lower(trim(x.email_auth)),lower(trim(x.email_real))))
    OR EXISTS(SELECT 1 FROM public.encarregados x WHERE lower(trim(x.email))=desired)
    OR EXISTS(SELECT 1 FROM public.alunos x WHERE lower(trim(x.encarregado_email))=desired) THEN
   RAISE EXCEPTION 'EMAIL_IN_USE' USING ERRCODE='23505';
 END IF;
 UPDATE public.profiles SET email=desired,
    email_auth=CASE WHEN lower(trim(email_auth))=expected THEN desired ELSE email_auth END,
    email_real=CASE WHEN lower(trim(email_real))=expected THEN desired ELSE email_real END
 WHERE user_id=NEW.id AND lower(trim(email))=expected;
 IF NOT FOUND THEN RAISE EXCEPTION 'EMAIL_STALE' USING ERRCODE='40001'; END IF;
 INSERT INTO klasse_auth_security.teacher_email_receipts(user_id,generation,write_tx,actor_id,school_id)
 VALUES(NEW.id,gen,pg_current_xact_id(),actor,school)
 ON CONFLICT(user_id) DO UPDATE SET generation=EXCLUDED.generation,write_tx=EXCLUDED.write_tx,
    actor_id=EXCLUDED.actor_id,school_id=EXCLUDED.school_id,confirmed_at=clock_timestamp();
 -- Old JWTs can carry the previous email and guardian context.
 DELETE FROM auth.sessions WHERE user_id=NEW.id;
 DELETE FROM auth.one_time_tokens WHERE user_id=NEW.id AND token_type::text IN ('recovery_token','reauthentication_token');
 RETURN NEW;
END $function$;
CREATE OR REPLACE FUNCTION klasse_auth_security.finish_admin_password_assignment()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
declare
  generation uuid := (new.raw_app_meta_data->>'password_admin_assignment_id')::uuid;
  actor uuid := (new.raw_app_meta_data->>'password_admin_assignment_actor')::uuid;
  school uuid := (new.raw_app_meta_data->>'password_admin_assignment_school')::uuid;
  required boolean;
  assignment_scope text := coalesce(new.raw_app_meta_data->>'password_admin_assignment_scope','global');
begin
  if generation is null or actor is null or school is null or actor=new.id
     or jsonb_typeof(new.raw_app_meta_data->'password_admin_assignment_required') is distinct from 'boolean' then
    raise exception 'ADMIN_PASSWORD_ASSIGNMENT_INVALID' using errcode='42501';
  end if;
  required := (new.raw_app_meta_data->>'password_admin_assignment_required')::boolean;
  -- Recheck the actor and target in the Auth transaction; no tenant or role mutation.
  if assignment_scope = 'global' then
    perform 1 from public.profiles p where p.user_id=actor and p.deleted_at is null
      and p.role::text in ('super_admin','global_admin') for share;
    if not found then raise exception 'ADMIN_PASSWORD_ASSIGNMENT_FORBIDDEN' using errcode='42501'; end if;
  elsif assignment_scope = 'teacher' then
    -- A school operator can only issue a mandatory temporary password for an
    -- exclusive teacher identity. No optional rotation or global authority.
    if not required then raise exception 'TEACHER_PASSWORD_ROTATION_REQUIRED' using errcode='42501'; end if;
    perform 1 from public.profiles p where p.user_id=actor and p.deleted_at is null for share;
    if not found then raise exception 'TEACHER_PASSWORD_ACTOR_INVALID' using errcode='42501'; end if;
    perform 1 from public.escolas e where e.id=school and e.tenant_type='k12' for share;
    if not found then raise exception 'TEACHER_PASSWORD_SCHOOL_INVALID' using errcode='42501'; end if;
    perform 1 from public.escola_users e where e.user_id=actor and e.escola_id=school
      and e.tenant_type='k12' and (lower(trim(coalesce(e.papel,e.role))) in
      ('admin','admin_escola','staff_admin','staff','administrador','gestor','admin_financeiro','admin_secretaria','admin_secretario')
      OR (e.papel='diretor_pedagogico' AND public.klasse_pedagogical_teacher_profile_actor_v1(school,actor))) for share;
    if not found then raise exception 'TEACHER_PASSWORD_ACTOR_FORBIDDEN' using errcode='42501'; end if;
    perform 1 from public.profiles p where p.user_id=new.id and p.deleted_at is null
      and p.role::text in ('professor','encarregado') and p.escola_id=school
      and coalesce(p.global_role,'guest') in ('','guest') for update;
    if not found then raise exception 'TEACHER_PASSWORD_TARGET_INVALID' using errcode='42501'; end if;
    perform 1 from public.teachers t where t.escola_id=school and t.profile_id=new.id for share;
    if not found then raise exception 'TEACHER_PASSWORD_RECORD_INVALID' using errcode='42501'; end if;
    perform 1 from public.escola_users e where e.user_id=new.id and e.escola_id=school
      and e.tenant_type='k12' and e.papel='professor' for share;
    if not found or exists(select 1 from public.escola_users e where e.user_id=new.id
       and (e.escola_id is distinct from school or e.tenant_type is distinct from 'k12' or e.papel is distinct from 'professor'))
       or new.email_confirmed_at is null or coalesce(new.banned_until>clock_timestamp(),false)
       or coalesce(new.raw_app_meta_data->>'role','professor') not in ('professor','encarregado')
       or coalesce(new.raw_app_meta_data->>'global_role','guest') not in ('','guest')
       or not public.klasse_teacher_credentials_target_v1(school,new.id)
       or exists(select 1 from klasse_presence_private.school_staff_suspensions s where s.user_id=new.id) then
      raise exception 'TEACHER_PASSWORD_TARGET_NOT_EXCLUSIVE' using errcode='42501';
    end if;
  else
    raise exception 'ADMIN_PASSWORD_ASSIGNMENT_SCOPE_INVALID' using errcode='42501';
  end if;
  perform 1 from public.profiles p where p.user_id=new.id and p.deleted_at is null
    and p.role::text not in ('super_admin','global_admin','superadmin')
    and coalesce(p.global_role,'guest') in ('','guest') for share;
  if not found then raise exception 'ADMIN_PASSWORD_ASSIGNMENT_TARGET_INVALID' using errcode='42501'; end if;
  perform 1 from public.escola_users e where e.user_id=new.id and e.escola_id=school for share;
  if not found then raise exception 'ADMIN_PASSWORD_ASSIGNMENT_MEMBERSHIP_INVALID' using errcode='42501'; end if;
  delete from klasse_auth_security.admin_password_write_evidence
    where user_id=new.id and write_tx=pg_current_xact_id();
  if not found then raise exception 'ADMIN_PASSWORD_ASSIGNMENT_PASSWORD_WRITE_REQUIRED' using errcode='40001'; end if;
  -- A new generation is authoritative for both policy choices; no old generation is edited.
  insert into klasse_auth_security.password_rotations(user_id,generation,completed_at,password_write_tx)
    values(new.id,generation,case when required then null else clock_timestamp() end,pg_current_xact_id());
  delete from auth.sessions where user_id=new.id;
  delete from auth.one_time_tokens where user_id=new.id and token_type::text in ('recovery_token','reauthentication_token');
  return new;
end $function$;
NOTIFY pgrst,'reload schema';
COMMIT;
