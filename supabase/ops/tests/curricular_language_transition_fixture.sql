\set ON_ERROR_STOP on
-- Disposable PG17 only. Extends the director fixture with the effective
-- timetable and assessment contracts retrieved 2026-12-09. No migration replay.
-- Auth/session, pole scope, technical assessment type and audit context remain
-- synthetic doubles; the candidate and listed canonical function bodies are real.
ALTER TABLE public.escola_users ADD COLUMN IF NOT EXISTS role text;
CREATE TABLE IF NOT EXISTS public.profiles(user_id uuid PRIMARY KEY,role text,deleted_at timestamptz);
INSERT INTO public.profiles(user_id,role) VALUES(batch_id(51),'admin_escola') ON CONFLICT DO NOTHING;
ALTER TABLE public.turmas ADD COLUMN IF NOT EXISTS turno text DEFAULT 'M';
ALTER TABLE public.disciplinas_catalogo ADD COLUMN IF NOT EXISTS is_core boolean DEFAULT false,
 ADD COLUMN IF NOT EXISTS carga_horaria_semana integer,
 ADD COLUMN IF NOT EXISTS aplica_modelo_avaliacao_id uuid,
 ADD COLUMN IF NOT EXISTS herda_de_disciplina_id uuid;
-- Match the effective catalogue normalisation for these synthetic names.
ALTER TABLE public.disciplinas_catalogo DROP COLUMN nome_norm;
ALTER TABLE public.disciplinas_catalogo ADD COLUMN nome_norm text GENERATED ALWAYS AS (translate(lower(btrim(nome)),'íêçã','ieca')) STORED;
ALTER TABLE public.disciplinas_catalogo ADD UNIQUE(escola_id,nome_norm);
ALTER TABLE public.modelos_avaliacao ADD COLUMN IF NOT EXISTS nome text,ADD COLUMN IF NOT EXISTS regras jsonb,ADD COLUMN IF NOT EXISTS formula jsonb;
CREATE TABLE public.configuracoes_escola(escola_id uuid PRIMARY KEY,modelo_avaliacao text,avaliacao_config jsonb);
ALTER TABLE public.configuracoes_escola ENABLE ROW LEVEL SECURITY;
CREATE TABLE public.matriculas(id uuid PRIMARY KEY,escola_id uuid,turma_id uuid REFERENCES public.turmas(id));
ALTER TABLE public.frequencias ADD COLUMN IF NOT EXISTS curso_oferta_id uuid;
CREATE TABLE public.turma_disciplinas_professores(escola_id uuid,turma_id uuid,disciplina_id uuid,professor_id uuid);
CREATE TABLE public.planos_aula(escola_id uuid,turma_disciplina_id uuid REFERENCES public.turma_disciplinas(id));
CREATE TABLE public.provas_pedagogicas(escola_id uuid,curso_matriz_id uuid REFERENCES public.curso_matriz(id));
CREATE TABLE public.calendario_avaliacoes(escola_id uuid,turma_disciplina_id uuid REFERENCES public.turma_disciplinas(id));
CREATE TABLE public.exame_resultados(escola_id uuid,turma_disciplina_id uuid REFERENCES public.turma_disciplinas(id));
CREATE TABLE public.pauta_conclusoes(escola_id uuid,turma_disciplina_id uuid REFERENCES public.turma_disciplinas(id));
CREATE TABLE public.melhoria_nota_pedidos(escola_id uuid,turma_disciplina_id uuid REFERENCES public.turma_disciplinas(id));
CREATE TABLE public.reapreciacao_pedidos(escola_id uuid,turma_disciplina_id uuid REFERENCES public.turma_disciplinas(id));
CREATE TABLE public.dependencias_academicas_transicao(escola_id uuid,turma_disciplina_origem_id uuid REFERENCES public.turma_disciplinas(id));
CREATE TABLE public.excecoes_pauta(escola_id uuid,turma_id uuid,disciplina_id uuid,disciplina_catalogo_id uuid);
CREATE TABLE internal.matricula_curricular_opcoes(escola_id uuid,turma_id uuid);
CREATE TABLE public.professores(id uuid PRIMARY KEY,escola_id uuid,profile_id uuid);
CREATE TABLE public.teachers(escola_id uuid,profile_id uuid,carga_horaria_maxima integer,carga_lectiva_limite_minutos integer);
CREATE TABLE public.salas(id uuid PRIMARY KEY,escola_id uuid);
CREATE TABLE public.horario_slots(id uuid PRIMARY KEY,escola_id uuid,turno_id text,dia_semana integer,inicio time,fim time,is_intervalo boolean);
CREATE TABLE public.horario_versoes(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),escola_id uuid,turma_id uuid,status text,publicado_em timestamptz,updated_at timestamptz);
CREATE UNIQUE INDEX language_fixture_one_published ON public.horario_versoes(escola_id,turma_id) WHERE status='publicada';
CREATE TABLE public.quadro_horarios(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),escola_id uuid,turma_id uuid,disciplina_id uuid,professor_id uuid,sala_id uuid,slot_id uuid,versao_id uuid REFERENCES public.horario_versoes(id));
CREATE TABLE public.horario_eventos(escola_id uuid,turma_id uuid,versao_id uuid,tipo text,payload jsonb,created_by uuid);
CREATE TABLE public.audit_logs(escola_id uuid,actor_id uuid,actor_role text,user_id uuid,portal text,action text,entity text,entity_id text,details jsonb,before jsonb,after jsonb,ip text,user_agent text);
CREATE OR REPLACE FUNCTION cc_security.allowed_turma(p_school uuid,p_turma uuid,p_year integer) RETURNS boolean LANGUAGE sql STABLE AS $$
 SELECT p_school=public.current_tenant_escola_id() AND current_setting('fixture.deny_polo',true) IS DISTINCT FROM 'true'
$$;
CREATE FUNCTION public.audit_request_context() RETURNS jsonb LANGUAGE sql STABLE AS $$ SELECT '{"actor_role":"admin_escola"}'::jsonb $$;
CREATE FUNCTION public.audit_redact_jsonb(text,jsonb) RETURNS jsonb LANGUAGE sql IMMUTABLE AS $$ SELECT $2 $$;
DROP FUNCTION internal.curricular_cohort_matrix_ids_v1(uuid,uuid,uuid);
CREATE OR REPLACE FUNCTION internal.curricular_cohort_matrix_ids_v1(p_escola_id uuid, p_turma_id uuid, p_curriculo_id uuid DEFAULT NULL::uuid)
 RETURNS uuid[]
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
DECLARE t public.turmas%ROWTYPE; result uuid[]; invalid boolean;
BEGIN
 SELECT * INTO t FROM public.turmas WHERE id=p_turma_id AND escola_id=p_escola_id;
 IF NOT FOUND THEN RAISE EXCEPTION 'CURRICULAR_COHORT_CONTEXT_INVALID' USING ERRCODE='23514'; END IF;
 WITH base AS (
   SELECT cm.id,cm.disciplina_id,cm.grupo_opcao_turma
   FROM public.curso_matriz cm
   JOIN public.curso_curriculos cc ON cc.id=cm.curso_curriculo_id AND cc.escola_id=cm.escola_id
     AND cc.curso_id=t.curso_id AND cc.ano_letivo_id=t.ano_letivo_id
     AND (cc.classe_id IS NULL OR cc.classe_id=t.classe_id) AND cc.status='published'
   WHERE cm.escola_id=t.escola_id AND cm.curso_id=t.curso_id AND cm.classe_id=t.classe_id
     AND cm.ativo IS TRUE AND (p_curriculo_id IS NULL OR cc.id=p_curriculo_id)
 ), groups AS (
   SELECT grupo_opcao_turma AS grp,
     count(*) FILTER (WHERE disciplina_id::text=t.opcoes_curriculares_turma->>grupo_opcao_turma) AS matched
   FROM base WHERE grupo_opcao_turma IS NOT NULL GROUP BY grupo_opcao_turma
 )
 SELECT coalesce((SELECT array_agg(id ORDER BY id) FROM base
   WHERE grupo_opcao_turma IS NULL OR disciplina_id::text=t.opcoes_curriculares_turma->>grupo_opcao_turma),'{}'::uuid[]),
   EXISTS(SELECT 1 FROM groups WHERE matched<>1)
   OR EXISTS(SELECT 1 FROM jsonb_object_keys(t.opcoes_curriculares_turma) k(key)
     WHERE NOT EXISTS(SELECT 1 FROM groups g WHERE g.grp=k.key))
 INTO result,invalid;
 IF invalid THEN RAISE EXCEPTION 'CURRICULAR_COHORT_CHOICE_REQUIRED_OR_INVALID' USING ERRCODE='23514'; END IF;
 RETURN result;
END $function$;

CREATE OR REPLACE FUNCTION internal.guard_teacher_timetable_publication()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE v_year uuid; v_owner record; v_load record; v_teacher record;
  v_periods integer; v_minutes bigint; v_invalid integer; v_subject uuid;
BEGIN
  IF NEW.status<>'publicada' THEN RETURN NEW; END IF;
  IF TG_OP='UPDATE' AND OLD.status='publicada' THEN RETURN NEW; END IF;
  PERFORM public.horario_assert_writer(NEW.escola_id);
  PERFORM public.horario_guard_row_lock(NEW.escola_id);
  IF NOT pg_try_advisory_xact_lock(hashtextextended('klasse:teacher-assign:'||NEW.escola_id::text,0))
  THEN RAISE EXCEPTION 'HORARIO_RETRY: recarregue e tente novamente' USING ERRCODE='40001'; END IF;
  SELECT t.ano_letivo_id INTO v_year FROM public.turmas t JOIN public.anos_letivos y
   ON y.id=t.ano_letivo_id AND y.escola_id=t.escola_id AND y.ativo
   WHERE t.id=NEW.turma_id AND t.escola_id=NEW.escola_id AND t.session_id=y.id AND t.status_validacao='ativo';
  IF NOT FOUND THEN RAISE EXCEPTION 'HORARIO_INVALID_YEAR_OR_SHIFT' USING ERRCODE='23514'; END IF;
  FOR v_subject IN SELECT DISTINCT q.disciplina_id FROM public.quadro_horarios q
    WHERE q.escola_id=NEW.escola_id AND q.turma_id=NEW.turma_id AND q.versao_id=NEW.id ORDER BY q.disciplina_id
  LOOP
    SELECT * INTO v_owner FROM internal.teacher_timetable_owners(NEW.escola_id,NEW.turma_id,v_subject);
    IF v_owner.canonical_count<>1 OR v_owner.legacy_count>1 OR v_owner.canonical_owner IS DISTINCT FROM v_owner.legacy_owner
    THEN RAISE EXCEPTION 'HORARIO_DOCENTE_VINCULO_DIVERGENTE' USING ERRCODE='23514'; END IF;
    IF v_owner.canonical_owner IS NULL THEN CONTINUE; END IF;
    IF EXISTS(SELECT 1 FROM public.quadro_horarios q WHERE q.escola_id=NEW.escola_id AND q.turma_id=NEW.turma_id
      AND q.versao_id=NEW.id AND q.disciplina_id=v_subject AND q.professor_id IS NOT NULL AND q.professor_id<>v_owner.canonical_owner)
    THEN RAISE EXCEPTION 'HORARIO_DOCENTE_DIVERGENTE' USING ERRCODE='23514'; END IF;
    UPDATE public.quadro_horarios q SET professor_id=v_owner.canonical_owner
    WHERE q.escola_id=NEW.escola_id AND q.turma_id=NEW.turma_id AND q.versao_id=NEW.id AND q.disciplina_id=v_subject AND q.professor_id IS NULL;
  END LOOP;
  -- Validate actual scheduled slots, not a contractual workload ceiling.
  FOR v_teacher IN SELECT DISTINCT q.professor_id FROM public.quadro_horarios q
    WHERE q.escola_id=NEW.escola_id AND q.turma_id=NEW.turma_id AND q.versao_id=NEW.id AND q.professor_id IS NOT NULL
    ORDER BY q.professor_id
  LOOP
    SELECT te.carga_horaria_maxima,te.carga_lectiva_limite_minutos INTO v_load
    FROM public.professores p JOIN public.teachers te ON te.escola_id=p.escola_id AND te.profile_id=p.profile_id
    WHERE p.escola_id=NEW.escola_id AND p.id=v_teacher.professor_id;
    IF NOT FOUND THEN RAISE EXCEPTION 'HORARIO_DOCENTE_SEM_CARGA' USING ERRCODE='23514'; END IF;
    SELECT count(*)::integer,ceil(coalesce(sum(extract(epoch FROM (s.fim-s.inicio))/60),0))::bigint,
      count(*) FILTER(WHERE s.id IS NULL OR s.inicio IS NULL OR s.fim IS NULL OR s.inicio>=s.fim OR coalesce(s.is_intervalo,false))::integer
    INTO v_periods,v_minutes,v_invalid
    FROM public.quadro_horarios q JOIN public.horario_versoes hv ON hv.id=q.versao_id AND hv.escola_id=q.escola_id AND hv.turma_id=q.turma_id
    JOIN public.turmas t ON t.id=q.turma_id AND t.escola_id=q.escola_id AND t.ano_letivo_id=v_year AND t.session_id=v_year
    LEFT JOIN public.horario_slots s ON s.id=q.slot_id AND s.escola_id=q.escola_id
    WHERE q.escola_id=NEW.escola_id AND q.professor_id=v_teacher.professor_id
      AND (q.versao_id=NEW.id OR (hv.status='publicada' AND q.turma_id<>NEW.turma_id));
    IF v_invalid<>0 THEN RAISE EXCEPTION 'HORARIO_DOCENTE_CARGA_INDEFINIDA' USING ERRCODE='23514'; END IF;
  END LOOP;
  RETURN NEW;
END $function$;

CREATE OR REPLACE FUNCTION internal.guard_turma_cohort_choice_write_v1()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
DECLARE v_writer_owner name;
BEGIN
  IF NEW.opcoes_curriculares_turma IS NOT DISTINCT FROM OLD.opcoes_curriculares_turma
  THEN RETURN NEW; END IF;
  SELECT pg_get_userbyid(p.proowner) INTO v_writer_owner
    FROM pg_catalog.pg_proc p
    WHERE p.oid=pg_catalog.to_regprocedure('public.curriculo_set_turma_cohort_choice(uuid,uuid,uuid,jsonb)')
      AND p.prosecdef;
  IF v_writer_owner IS NULL OR current_user IS DISTINCT FROM v_writer_owner
  THEN RAISE EXCEPTION 'CURRICULAR_COHORT_USE_CANONICAL_WRITER' USING ERRCODE='42501'; END IF;
  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION internal.raa_offering_model_contract_v1(p_school uuid, p_matrix uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
DECLARE cm public.curso_matriz%ROWTYPE; cu public.cursos%ROWTYPE;
 chosen public.modelos_avaliacao%ROWTYPE; candidate_id uuid; source text; target text:='trimestral'; config public.configuracoes_escola%ROWTYPE;
 inherited_count integer;
BEGIN
 SELECT * INTO cm FROM public.curso_matriz WHERE id=p_matrix AND escola_id=p_school;
 IF NOT FOUND THEN RAISE EXCEPTION 'RAA_MODEL_MATRIX_INVALID' USING ERRCODE='23514'; END IF;
 SELECT * INTO cu FROM public.cursos WHERE id=cm.curso_id AND escola_id=p_school;
 IF NOT FOUND THEN RAISE EXCEPTION 'RAA_MODEL_COURSE_INVALID' USING ERRCODE='23514'; END IF;
 target:=internal.raa_offering_assessment_type_v1(p_school,p_matrix);
 IF target='por_confirmar' THEN
   RETURN jsonb_build_object('version',1,'tipo','por_confirmar','estado','pendente_vinculo','modelo_id',NULL);
 END IF;
 IF cm.avaliacao_mode='custom' THEN
   candidate_id:=cm.avaliacao_modelo_id; source:='disciplina';
 ELSIF cm.avaliacao_mode='inherit_disciplina' THEN
   SELECT count(*)::integer INTO inherited_count FROM public.curso_matriz base
   WHERE base.escola_id=p_school AND base.curso_id=cm.curso_id AND base.classe_id=cm.classe_id
    AND base.curso_curriculo_id=cm.curso_curriculo_id AND base.ativo AND base.disciplina_id=cm.avaliacao_disciplina_id;
   IF inherited_count<>1 THEN RAISE EXCEPTION 'RAA_MODEL_INHERITANCE_AMBIGUOUS' USING ERRCODE='23514'; END IF;
   SELECT base.avaliacao_modelo_id INTO candidate_id FROM public.curso_matriz base
   WHERE base.escola_id=p_school AND base.curso_id=cm.curso_id AND base.classe_id=cm.classe_id
    AND base.curso_curriculo_id=cm.curso_curriculo_id AND base.ativo AND base.disciplina_id=cm.avaliacao_disciplina_id;
   IF candidate_id IS NOT NULL THEN source:='disciplina_herdada'; END IF;
 END IF;
 IF source IS NOT NULL THEN
   SELECT * INTO chosen FROM public.modelos_avaliacao m WHERE m.id=candidate_id AND m.escola_id=p_school
    AND (m.curso_id IS NULL OR m.curso_id=cm.curso_id)
    AND (m.tipo=target OR (target='trimestral' AND m.tipo IN ('isencao','final_unica')));
   IF NOT FOUND THEN RAISE EXCEPTION 'RAA_MODEL_EXPLICIT_TARGET_INVALID' USING ERRCODE='23514'; END IF;
 ELSE
   SELECT * INTO chosen FROM public.modelos_avaliacao m WHERE m.escola_id=p_school AND m.curso_id=cm.curso_id
     AND m.tipo=target AND m.is_default;
   IF FOUND THEN source:='curso';
   ELSE
     IF target='trimestral' THEN
       SELECT * INTO config FROM public.configuracoes_escola WHERE escola_id=p_school;
       SELECT * INTO chosen FROM public.modelos_avaliacao m WHERE m.escola_id=p_school AND m.curso_id IS NULL AND m.tipo=target
       AND (m.id::text=config.modelo_avaliacao OR m.nome=config.modelo_avaliacao)
       ORDER BY (m.id::text=config.modelo_avaliacao) DESC,m.id LIMIT 1;
       IF FOUND THEN source:='configuracao_escola'; END IF;
     END IF;
     IF chosen.id IS NULL THEN
       SELECT * INTO chosen FROM public.modelos_avaliacao m WHERE m.escola_id=p_school AND m.curso_id IS NULL
        AND m.tipo=target AND m.is_default;
       IF FOUND THEN source:='escola'; END IF;
     END IF;
   END IF;
 END IF;
 IF chosen.id IS NOT NULL THEN
   RETURN jsonb_build_object('version',1,'tipo',chosen.tipo,'estado','resolvido','origem',source,
     'modelo_id',chosen.id,'componentes',chosen.componentes,'regras',chosen.regras,'formula',chosen.formula);
 END IF;
 IF target='trimestral' THEN
   -- Preserve the existing school configuration fallback. Never use it for stage.
   RETURN jsonb_build_object('version',1,'tipo','trimestral','estado','configuracao_legada','modelo_id',NULL,
     'modelo_legado',coalesce(config.modelo_avaliacao,'SIMPLIFICADO'),
     'componentes',coalesce(config.avaliacao_config,'{}'::jsonb),'regras','{}'::jsonb,
     'formula','{"tipo":"aritmetica_simples","mt_formula":["MAC","NPP","PT"]}'::jsonb);
 END IF;
 RETURN jsonb_build_object('version',1,'tipo',target,'estado','pendente_modelo','modelo_id',NULL);
END $function$;

CREATE OR REPLACE FUNCTION internal.raa_offering_snapshot_guard_v1()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
BEGIN
 IF OLD.avaliacao_modelo_snapshot IS NOT NULL AND (NEW.escola_id,NEW.turma_id) IS DISTINCT FROM (OLD.escola_id,OLD.turma_id)
 THEN RAISE EXCEPTION 'RAA_OFFERING_MODEL_IMMUTABLE' USING ERRCODE='23514'; END IF;
 IF OLD.avaliacao_modelo_snapshot IS NOT NULL AND NEW.curso_matriz_id IS DISTINCT FROM OLD.curso_matriz_id
 AND NOT EXISTS(SELECT 1 FROM public.curso_matriz om JOIN public.curso_matriz nm ON nm.id=NEW.curso_matriz_id AND nm.escola_id=om.escola_id
 WHERE om.id=OLD.curso_matriz_id AND om.escola_id=OLD.escola_id
 AND (to_jsonb(om)-ARRAY['id','curso_curriculo_id','created_at','ordem']) IS NOT DISTINCT FROM (to_jsonb(nm)-ARRAY['id','curso_curriculo_id','created_at','ordem']))
 THEN RAISE EXCEPTION 'RAA_OFFERING_MODEL_IMMUTABLE' USING ERRCODE='23514'; END IF;
 IF NEW.avaliacao_modelo_snapshot IS DISTINCT FROM OLD.avaliacao_modelo_snapshot
 OR (OLD.avaliacao_modelo_snapshot IS NOT NULL AND NEW.modelo_avaliacao_id IS DISTINCT FROM OLD.modelo_avaliacao_id) THEN
  IF current_user NOT IN ('anon','authenticated','service_role')
   AND (OLD.avaliacao_modelo_snapshot IS NULL OR OLD.avaliacao_modelo_snapshot->>'estado' IN ('pendente_modelo','pendente_vinculo'))
   AND NEW.avaliacao_modelo_snapshot->>'tipo'='estagio' AND NEW.avaliacao_modelo_snapshot->>'estado'='resolvido'
   AND NEW.modelo_avaliacao_id::text=NEW.avaliacao_modelo_snapshot->>'modelo_id'
   AND (NEW.escola_id,NEW.turma_id,NEW.curso_matriz_id,NEW.id) IS NOT DISTINCT FROM (OLD.escola_id,OLD.turma_id,OLD.curso_matriz_id,OLD.id)
   AND NOT EXISTS(SELECT 1 FROM public.avaliacoes a WHERE a.escola_id=OLD.escola_id AND a.turma_disciplina_id=OLD.id)
  THEN RETURN NEW; END IF;
  RAISE EXCEPTION 'RAA_OFFERING_MODEL_IMMUTABLE' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $function$;

CREATE OR REPLACE FUNCTION internal.teacher_timetable_owners(p_escola uuid, p_turma uuid, p_disciplina uuid)
 RETURNS TABLE(canonical_count integer, canonical_owner uuid, legacy_count integer, legacy_owner uuid)
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
 SELECT a.n,a.ids[1],b.n,b.ids[1]
 FROM (
   SELECT count(*)::integer n,array_agg(td.professor_id) ids
   FROM public.turma_disciplinas td
   JOIN public.turmas t ON t.id=td.turma_id AND t.escola_id=td.escola_id AND t.session_id=t.ano_letivo_id
   JOIN public.anos_letivos y ON y.id=t.ano_letivo_id AND y.escola_id=t.escola_id AND y.ativo
   JOIN public.curso_matriz cm ON cm.id=td.curso_matriz_id AND cm.escola_id=td.escola_id
     AND cm.curso_id=t.curso_id AND cm.classe_id=t.classe_id AND cm.ativo
   JOIN public.curso_curriculos cc ON cc.id=cm.curso_curriculo_id AND cc.escola_id=td.escola_id
     AND cc.ano_letivo_id=y.id AND cc.status='published'
   WHERE td.escola_id=p_escola AND td.turma_id=p_turma AND cm.disciplina_id=p_disciplina
     AND coalesce(td.entra_no_horario,cm.entra_no_horario,true)
 ) a CROSS JOIN (
   SELECT count(*)::integer n,array_agg(l.professor_id) ids
   FROM public.turma_disciplinas_professores l
   WHERE l.escola_id=p_escola AND l.turma_id=p_turma AND l.disciplina_id=p_disciplina
 ) b
$function$;

CREATE OR REPLACE FUNCTION public.create_audit_event(p_escola_id uuid, p_action text, p_entity text, p_entity_id text, p_before jsonb DEFAULT NULL::jsonb, p_after jsonb DEFAULT NULL::jsonb, p_portal text DEFAULT NULL::text, p_details jsonb DEFAULT NULL::jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  ctx jsonb;
BEGIN
  ctx := public.audit_request_context();

  INSERT INTO public.audit_logs (
    escola_id,
    actor_id,
    actor_role,
    user_id,
    portal,
    action,
    entity,
    entity_id,
    details,
    before,
    after,
    ip,
    user_agent
  ) VALUES (
    p_escola_id,
    auth.uid(),
    ctx->>'actor_role',
    auth.uid(),
    p_portal,
    p_action,
    p_entity,
    p_entity_id,
    p_details,
    public.audit_redact_jsonb(p_entity, p_before),
    public.audit_redact_jsonb(p_entity, p_after),
    ctx->>'ip',
    ctx->>'user_agent'
  );
END;
$function$;

CREATE OR REPLACE FUNCTION public.curriculo_set_turma_cohort_choice(p_escola_id uuid, p_turma_id uuid, p_expected_curriculo_id uuid, p_choices jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_actor uuid := (SELECT auth.uid());
  v_ano uuid;
  v_curso uuid;
  v_classe uuid;
  v_cc uuid;
  v_groups integer;
  v_keys integer;
  v_review boolean := false;
  v_published uuid;
  v_old_choices jsonb;
  v_locked_curso uuid;
  v_locked_classe uuid;
  v_locked_ano uuid;
  v_locked_ano_number integer;
BEGIN
  IF v_actor IS NULL OR p_escola_id IS NULL OR p_turma_id IS NULL
    OR public.current_tenant_escola_id() IS DISTINCT FROM p_escola_id
    OR NOT COALESCE(public.user_has_role_in_school(p_escola_id,
      ARRAY['admin_escola','admin','admin_financeiro','admin_secretaria','diretor','super_admin','global_admin']),false)
  THEN RAISE EXCEPTION 'CURRICULO_FORBIDDEN' USING ERRCODE='42501'; END IF;

  IF p_choices IS NULL OR jsonb_typeof(p_choices) <> 'object' THEN
    RAISE EXCEPTION 'CURRICULAR_COHORT_CHOICE_REQUIRED_OR_INVALID' USING ERRCODE='23514'; END IF;
  SELECT count(*) INTO v_keys FROM jsonb_object_keys(p_choices);
  IF v_keys > 64 OR EXISTS (
    SELECT 1 FROM jsonb_each_text(p_choices) e
    WHERE e.key !~ '^[a-z][a-z0-9_-]{0,63}$'
      OR e.value IS NULL
      OR e.value !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
  ) THEN RAISE EXCEPTION 'CURRICULAR_COHORT_CHOICE_REQUIRED_OR_INVALID' USING ERRCODE='23514'; END IF;

  SELECT t.curso_id, t.classe_id, t.ano_letivo_id INTO v_curso, v_classe, v_ano
  FROM public.turmas t WHERE t.id = p_turma_id AND t.escola_id = p_escola_id;
  IF NOT FOUND OR v_curso IS NULL OR v_classe IS NULL OR v_ano IS NULL THEN
    RAISE EXCEPTION 'CURRICULAR_COHORT_CONTEXT_INVALID' USING ERRCODE='23514'; END IF;

  IF NOT EXISTS (SELECT 1 FROM public.anos_letivos y
    WHERE y.escola_id = p_escola_id AND y.id = v_ano AND y.ativo)
  THEN RAISE EXCEPTION 'CURRICULO_YEAR_NOT_ACTIVE' USING ERRCODE='23514'; END IF;

  -- Same order as publication/sync: advisory lock first, then the turma row.
  PERFORM pg_advisory_xact_lock(hashtextextended(p_escola_id::text||':'||v_curso::text||':'||v_ano::text,0));
  SELECT t.curso_id,t.classe_id,t.ano_letivo_id,t.opcoes_curriculares_turma,t.ano_letivo
    INTO v_locked_curso,v_locked_classe,v_locked_ano,v_old_choices,v_locked_ano_number
  FROM public.turmas t
    WHERE t.id = p_turma_id AND t.escola_id = p_escola_id FOR UPDATE;
  IF NOT FOUND OR (v_locked_curso,v_locked_classe,v_locked_ano)
      IS DISTINCT FROM (v_curso,v_classe,v_ano)
  THEN RAISE EXCEPTION 'CURRICULO_CHANGED' USING ERRCODE='40001'; END IF;
  IF NOT EXISTS(SELECT 1 FROM public.turmas t WHERE t.id=p_turma_id AND t.escola_id=p_escola_id AND t.status_validacao='ativo' AND t.status_fecho='ABERTO')
  THEN RAISE EXCEPTION 'CURRICULAR_TURMA_NOT_OPERATIONAL' USING ERRCODE='23514'; END IF;
  -- The definer RPC must preserve the existing polo boundary as well as tenant and role.
  IF NOT coalesce(cc_security.allowed_turma(p_escola_id,p_turma_id,v_locked_ano_number),false)
  THEN RAISE EXCEPTION 'CURRICULO_FORBIDDEN' USING ERRCODE='42501'; END IF;
  PERFORM 1 FROM public.anos_letivos y
    WHERE y.escola_id=p_escola_id AND y.id=v_ano AND y.ativo FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'CURRICULO_YEAR_NOT_ACTIVE' USING ERRCODE='23514'; END IF;

  IF (SELECT count(*) FROM public.curso_curriculos cc
      WHERE cc.escola_id = p_escola_id AND cc.curso_id = v_curso AND cc.classe_id = v_classe
        AND cc.ano_letivo_id = v_ano AND cc.status = 'draft') > 1
  THEN RAISE EXCEPTION 'CURRICULO_RASCUNHOS_AMBIGUOS' USING ERRCODE='23514'; END IF;

  SELECT cc.id INTO v_cc FROM public.curso_curriculos cc
  WHERE cc.escola_id = p_escola_id AND cc.curso_id = v_curso AND cc.classe_id = v_classe
    AND cc.ano_letivo_id = v_ano AND cc.status IN ('draft','published')
  ORDER BY (cc.status = 'draft') DESC, cc.version DESC, cc.id LIMIT 1;
  IF v_cc IS NULL THEN
    RAISE EXCEPTION 'CURRICULAR_COHORT_CONTEXT_INVALID' USING ERRCODE='23514'; END IF;
  IF p_expected_curriculo_id IS NOT NULL AND p_expected_curriculo_id IS DISTINCT FROM v_cc
  THEN RAISE EXCEPTION 'CURRICULO_CHANGED' USING ERRCODE='40001'; END IF;

  SELECT count(DISTINCT cm.grupo_opcao_turma) INTO v_groups
  FROM public.curso_matriz cm
  WHERE cm.escola_id = p_escola_id AND cm.curso_id = v_curso AND cm.classe_id = v_classe
    AND cm.curso_curriculo_id = v_cc AND cm.ativo IS TRUE AND cm.grupo_opcao_turma IS NOT NULL;
  IF v_groups <> v_keys THEN
    RAISE EXCEPTION 'CURRICULAR_COHORT_CHOICE_REQUIRED_OR_INVALID' USING ERRCODE='23514'; END IF;

  -- Every key must choose an active matrix row that belongs to that exact group.
  IF (SELECT count(*) FROM jsonb_each_text(p_choices) e
      JOIN public.curso_matriz cm
        ON cm.escola_id = p_escola_id AND cm.curso_id = v_curso AND cm.classe_id = v_classe
       AND cm.curso_curriculo_id = v_cc AND cm.ativo IS TRUE
       AND cm.grupo_opcao_turma = e.key AND cm.disciplina_id = e.value::uuid) <> v_keys THEN
    RAISE EXCEPTION 'CURRICULAR_COHORT_CHOICE_REQUIRED_OR_INVALID' USING ERRCODE='23514'; END IF;

  -- Never persist a choice that disagrees with an existing materialised offering.
  -- A separate evidence-aware regularisation must resolve legacy conflicts.
  -- The same course lock protects publication; the turma lock protects enrolment.
  PERFORM 1 FROM public.turma_disciplinas td
    WHERE td.escola_id=p_escola_id AND td.turma_id=p_turma_id ORDER BY td.id FOR SHARE;
  -- Inspect the current published groups too: a draft must not overwrite an
  -- existing live choice with an incompatible group definition.
  SELECT cc.id INTO v_published FROM public.curso_curriculos cc
    WHERE cc.escola_id=p_escola_id AND cc.curso_id=v_curso
      AND cc.ano_letivo_id=v_ano AND (cc.classe_id IS NULL OR cc.classe_id=v_classe)
      AND cc.status='published' ORDER BY cc.version DESC,cc.id LIMIT 1;
  IF v_published IS NOT NULL AND v_published IS DISTINCT FROM v_cc
    AND EXISTS (
      SELECT 1 FROM public.curso_matriz cm
      WHERE cm.escola_id=p_escola_id AND cm.curso_id=v_curso AND cm.classe_id=v_classe
        AND cm.curso_curriculo_id=v_published AND cm.ativo IS TRUE AND cm.grupo_opcao_turma IS NOT NULL
        AND (v_old_choices->>cm.grupo_opcao_turma) IS DISTINCT FROM (p_choices->>cm.grupo_opcao_turma)
    )
  THEN RAISE EXCEPTION 'CURRICULAR_COHORT_OFFERING_REVIEW_REQUIRED' USING ERRCODE='23514'; END IF;
  SELECT EXISTS (
    SELECT 1
    FROM public.turma_disciplinas td
    JOIN public.curso_matriz offered
      ON offered.id = td.curso_matriz_id AND offered.escola_id = td.escola_id
    JOIN public.curso_matriz current
      ON current.escola_id = p_escola_id AND current.curso_id = v_curso AND current.classe_id = v_classe
     AND current.curso_curriculo_id = v_cc AND current.ativo IS TRUE
     AND current.grupo_opcao_turma IS NOT NULL
     AND current.disciplina_id = offered.disciplina_id
    WHERE td.escola_id = p_escola_id AND td.turma_id = p_turma_id
      AND current.disciplina_id::text IS DISTINCT FROM p_choices->>current.grupo_opcao_turma
  ) INTO v_review;

  IF v_review THEN
    RAISE EXCEPTION 'CURRICULAR_COHORT_OFFERING_REVIEW_REQUIRED' USING ERRCODE='23514';
  END IF;

  UPDATE public.turmas SET opcoes_curriculares_turma = p_choices
  WHERE id = p_turma_id AND escola_id = p_escola_id
    AND opcoes_curriculares_turma IS DISTINCT FROM p_choices;

  RETURN jsonb_build_object(
    'ok', true,
    'turma_id', p_turma_id,
    'curriculum_id', v_cc,
    'requires_review', v_review
  );
END;
$function$;

CREATE OR REPLACE FUNCTION public.ensure_horario_versao(p_escola_id uuid, p_turma_id uuid, p_versao_id uuid DEFAULT NULL::uuid, p_status text DEFAULT 'draft'::text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE v_id uuid;
BEGIN
  PERFORM public.horario_assert_writer(p_escola_id);
  PERFORM public.horario_guard_row_lock(p_escola_id);
  IF p_status IS DISTINCT FROM 'draft' THEN RAISE EXCEPTION 'HORARIO_STALE: crie um rascunho' USING ERRCODE='23514'; END IF;
  IF NOT EXISTS(SELECT 1 FROM public.turmas t WHERE t.id=p_turma_id AND t.escola_id=p_escola_id) THEN RAISE EXCEPTION 'HORARIO_UPSERT_FORBIDDEN' USING ERRCODE='42501'; END IF;
  IF p_versao_id IS NOT NULL THEN
    SELECT id INTO v_id FROM public.horario_versoes WHERE id=p_versao_id AND escola_id=p_escola_id AND turma_id=p_turma_id AND status='draft';
    IF v_id IS NULL THEN RAISE EXCEPTION 'HORARIO_STALE: recarregue o rascunho' USING ERRCODE='23514'; END IF;
    RETURN v_id;
  END IF;
  INSERT INTO public.horario_versoes(escola_id,turma_id,status) VALUES(p_escola_id,p_turma_id,'draft') RETURNING id INTO v_id;
  RETURN v_id;
END;
$function$;

CREATE OR REPLACE FUNCTION public.horario_assert_writer(p_escola_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE v_actor uuid := auth.uid();
BEGIN
  IF p_escola_id IS NULL THEN RAISE EXCEPTION 'HORARIO_UPSERT_FORBIDDEN' USING ERRCODE='42501'; END IF;
  -- Only the effective database role may take the trusted worker path.
  IF current_setting('role', true) = 'service_role' THEN RETURN; END IF;
  IF NOT coalesce(public.klasse_auth_session_live(), false) THEN
    RAISE EXCEPTION 'HORARIO_UPSERT_FORBIDDEN' USING ERRCODE='42501';
  END IF;
  IF v_actor IS NULL OR NOT EXISTS (
    SELECT 1 FROM public.profiles p WHERE p.user_id=v_actor AND p.deleted_at IS NULL
  ) OR NOT (
    EXISTS (SELECT 1 FROM public.profiles p WHERE p.user_id=v_actor AND p.deleted_at IS NULL AND p.role::text IN ('super_admin','global_admin'))
    OR (public.current_tenant_escola_id() IS NOT DISTINCT FROM p_escola_id AND EXISTS (
      SELECT 1 FROM public.escola_users eu WHERE eu.escola_id=p_escola_id AND eu.user_id=v_actor
      AND lower(trim(coalesce(eu.papel,eu.role))) IN ('admin','admin_escola','staff_admin','admin_financeiro','admin_secretaria','admin_secretario','diretor','secretaria','secretaria_financeiro')
    ))
  ) THEN RAISE EXCEPTION 'HORARIO_UPSERT_FORBIDDEN' USING ERRCODE='42501'; END IF;
END;
$function$;

CREATE OR REPLACE FUNCTION public.horario_guard_row_lock(p_escola_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
BEGIN
  IF current_setting('transaction_isolation') <> 'read committed'
     OR NOT pg_catalog.pg_try_advisory_xact_lock(pg_catalog.hashtextextended('horarios:'||p_escola_id::text,0))
  THEN RAISE EXCEPTION 'HORARIO_RETRY: recarregue e tente novamente' USING ERRCODE='40001'; END IF;
END;
$function$;

CREATE OR REPLACE FUNCTION public.klasse_resolver_avaliacao_turma_disciplina_v1()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_escola_id uuid;
  v_disciplina_id uuid;
  v_disciplina_escola_id uuid;
BEGIN
  IF NEW.curso_matriz_id IS NULL OR NEW.escola_id IS NULL THEN
    RAISE EXCEPTION 'Vínculo curricular sem matriz ou escola'
      USING ERRCODE = '23514';
  END IF;

  SELECT cm.escola_id,
         COALESCE(cm.avaliacao_disciplina_id, cm.disciplina_id),
         dc.escola_id
    INTO v_escola_id, v_disciplina_id, v_disciplina_escola_id
    FROM public.curso_matriz cm
    LEFT JOIN public.disciplinas_catalogo dc
      ON dc.id = COALESCE(cm.avaliacao_disciplina_id, cm.disciplina_id)
   WHERE cm.id = NEW.curso_matriz_id;

  IF v_escola_id IS NULL
     OR v_disciplina_id IS NULL
     OR v_escola_id IS DISTINCT FROM NEW.escola_id
     OR v_disciplina_escola_id IS DISTINCT FROM NEW.escola_id THEN
    RAISE EXCEPTION 'Matriz ou disciplina de avaliação fora da escola'
      USING ERRCODE = '23514';
  END IF;

  -- A troca explícita de matriz invalida a identidade anterior. Recalcular
  -- somente quando o chamador manteve o ID anterior, sem mexer nas notas.
  IF TG_OP = 'UPDATE'
     AND NEW.curso_matriz_id IS DISTINCT FROM OLD.curso_matriz_id
     AND NEW.avaliacao_disciplina_id IS NOT DISTINCT FROM OLD.avaliacao_disciplina_id THEN
    NEW.avaliacao_disciplina_id := v_disciplina_id;
  END IF;

  IF NEW.avaliacao_disciplina_id IS NULL THEN
    NEW.avaliacao_disciplina_id := v_disciplina_id;
  ELSIF NEW.avaliacao_disciplina_id IS DISTINCT FROM v_disciplina_id THEN
    RAISE EXCEPTION 'Disciplina de avaliação não corresponde à matriz curricular'
      USING ERRCODE = '23514';
  END IF;

  IF TG_OP='INSERT' THEN
    NEW.avaliacao_modelo_snapshot:=internal.raa_offering_model_contract_v1(NEW.escola_id,NEW.curso_matriz_id);
    NEW.modelo_avaliacao_id:=(NEW.avaliacao_modelo_snapshot->>'modelo_id')::uuid;
  END IF;
  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.log_horario_event(p_escola_id uuid, p_turma_id uuid, p_versao_id uuid, p_tipo text, p_payload jsonb DEFAULT NULL::jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  IF p_tipo IS NULL OR p_tipo NOT IN ('DRAFT_SAVE', 'PUBLISH', 'UNPUBLISH', 'DELETE_VERSION') THEN
    RAISE EXCEPTION 'tipo de evento inválido: %', p_tipo;
  END IF;

  INSERT INTO public.horario_eventos (
    escola_id,
    turma_id,
    versao_id,
    tipo,
    payload,
    created_by
  )
  VALUES (
    p_escola_id,
    p_turma_id,
    p_versao_id,
    p_tipo,
    p_payload,
    auth.uid()
  );
END;
$function$;

CREATE OR REPLACE FUNCTION public.publish_horario_versao(p_escola_id uuid, p_turma_id uuid, p_versao_id uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE v_rows int;
BEGIN
  PERFORM public.horario_assert_writer(p_escola_id);
  IF current_setting('transaction_isolation') <> 'read committed' THEN RAISE EXCEPTION 'HORARIO_RETRY' USING ERRCODE='40001'; END IF;
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('horarios:'||p_escola_id::text,0));
  PERFORM public.horario_guard_row_lock(p_escola_id);
  IF NOT EXISTS (SELECT 1 FROM public.horario_versoes WHERE id=p_versao_id AND escola_id=p_escola_id AND turma_id=p_turma_id AND status='draft')
  THEN RAISE EXCEPTION 'HORARIO_STALE: recarregue o rascunho' USING ERRCODE='23514'; END IF;
  SELECT count(*)::int INTO v_rows FROM public.quadro_horarios WHERE escola_id=p_escola_id AND turma_id=p_turma_id AND versao_id=p_versao_id;
  IF v_rows=0 THEN RAISE EXCEPTION 'HORARIO_EMPTY' USING ERRCODE='23514'; END IF;
  UPDATE public.horario_versoes SET status='arquivada',updated_at=now() WHERE escola_id=p_escola_id AND turma_id=p_turma_id AND status='publicada' AND id<>p_versao_id;
  UPDATE public.horario_versoes SET status='publicada',publicado_em=now(),updated_at=now() WHERE id=p_versao_id AND escola_id=p_escola_id AND turma_id=p_turma_id;
  PERFORM public.log_horario_event(p_escola_id,p_turma_id,p_versao_id,'PUBLISH',jsonb_build_object('items',v_rows,'published_at',now()));
  RETURN p_versao_id;
END;
$function$;

CREATE OR REPLACE FUNCTION public.trg_horario_publication_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_year uuid;
  v_turno text;
  v_classe uuid;
  v_curso uuid;
BEGIN
  IF NEW.status <> 'publicada' THEN RETURN NEW; END IF;
  IF TG_OP = 'UPDATE' THEN
    IF OLD.status = 'publicada' THEN RETURN NEW; END IF;
  END IF;
  PERFORM public.horario_guard_row_lock(NEW.escola_id);
  SELECT t.ano_letivo_id, CASE upper(t.turno) WHEN 'M' THEN 'matinal' WHEN 'T' THEN 'tarde' WHEN 'N' THEN 'noite' END,
         t.classe_id, t.curso_id
    INTO v_year, v_turno, v_classe, v_curso
    FROM public.turmas t JOIN public.anos_letivos a ON a.id=t.ano_letivo_id AND a.escola_id=t.escola_id
   WHERE t.id=NEW.turma_id AND t.escola_id=NEW.escola_id AND a.ativo
     AND t.status_validacao='ativo';
  IF v_year IS NULL OR v_turno IS NULL THEN
    RAISE EXCEPTION 'HORARIO_INVALID_YEAR_OR_SHIFT' USING ERRCODE='23514';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.quadro_horarios q WHERE q.versao_id=NEW.id AND q.escola_id=NEW.escola_id AND q.turma_id=NEW.turma_id) THEN
    RAISE EXCEPTION 'HORARIO_EMPTY' USING ERRCODE='23514';
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.quadro_horarios q
    LEFT JOIN public.horario_slots s ON s.id=q.slot_id AND s.escola_id=q.escola_id
    WHERE q.versao_id=NEW.id AND q.escola_id=NEW.escola_id AND q.turma_id=NEW.turma_id
      AND (s.id IS NULL OR s.turno_id IS DISTINCT FROM v_turno OR COALESCE(s.is_intervalo,false)
       OR NOT EXISTS (
         SELECT 1 FROM public.turma_disciplinas td
         JOIN public.curso_matriz cm ON cm.id=td.curso_matriz_id AND cm.escola_id=td.escola_id
         JOIN public.curso_curriculos cc ON cc.id=cm.curso_curriculo_id AND cc.escola_id=cm.escola_id
         WHERE td.escola_id=q.escola_id AND td.turma_id=q.turma_id
           AND cm.disciplina_id=q.disciplina_id AND cm.ativo AND cm.classe_id=v_classe AND cm.curso_id=v_curso
           AND cc.ano_letivo_id=v_year AND cc.curso_id=v_curso AND cc.status='published'
           AND (cc.classe_id IS NULL OR cc.classe_id=v_classe)
           AND COALESCE(td.entra_no_horario,cm.entra_no_horario,true)
       ))
  ) THEN RAISE EXCEPTION 'HORARIO_INVALID_CURRICULUM_OR_SLOT' USING ERRCODE='23514'; END IF;
  IF EXISTS (
    SELECT 1
      FROM public.quadro_horarios q
      JOIN public.horario_slots s ON s.id=q.slot_id AND s.escola_id=q.escola_id
      JOIN public.quadro_horarios other ON other.escola_id=q.escola_id AND other.id<>q.id
      JOIN public.horario_versoes hv ON hv.id=other.versao_id AND hv.escola_id=other.escola_id AND hv.turma_id=other.turma_id
      JOIN public.turmas t ON t.id=other.turma_id AND t.escola_id=other.escola_id AND t.ano_letivo_id=v_year
      JOIN public.horario_slots os ON os.id=other.slot_id AND os.escola_id=other.escola_id
     WHERE q.versao_id=NEW.id AND q.escola_id=NEW.escola_id AND q.turma_id=NEW.turma_id
       AND (other.versao_id=NEW.id OR (other.turma_id<>NEW.turma_id AND hv.status='publicada'))
       AND s.dia_semana=os.dia_semana AND s.inicio<os.fim AND os.inicio<s.fim
       AND (other.versao_id=NEW.id OR other.sala_id=q.sala_id OR other.professor_id=q.professor_id)
  ) THEN RAISE EXCEPTION 'HORARIO_CONFLICT: sobreposição de turma, sala ou professor' USING ERRCODE='23514'; END IF;
  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.trg_horario_version_write_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
BEGIN
  IF TG_OP='DELETE' THEN
    IF current_setting('transaction_isolation') <> 'read committed' OR NOT pg_catalog.pg_try_advisory_xact_lock(pg_catalog.hashtextextended('horarios:'||OLD.escola_id::text,0)) THEN
      RAISE EXCEPTION 'HORARIO_RETRY: recarregue e tente novamente' USING ERRCODE='40001';
    END IF;
    IF OLD.status<>'draft' THEN RAISE EXCEPTION 'HORARIO_STALE: versão oficial protegida' USING ERRCODE='23514'; END IF;
    RETURN OLD;
  END IF;
  IF current_setting('transaction_isolation') <> 'read committed' OR NOT pg_catalog.pg_try_advisory_xact_lock(pg_catalog.hashtextextended('horarios:'||NEW.escola_id::text,0)) THEN
    RAISE EXCEPTION 'HORARIO_RETRY: recarregue e tente novamente' USING ERRCODE='40001';
  END IF;
  IF TG_OP='INSERT' THEN
    IF NEW.status<>'draft' THEN RAISE EXCEPTION 'HORARIO_STALE: crie um rascunho' USING ERRCODE='23514'; END IF;
  ELSE
    IF (NEW.id,NEW.escola_id,NEW.turma_id) IS DISTINCT FROM (OLD.id,OLD.escola_id,OLD.turma_id)
      OR (OLD.status='arquivada') OR (OLD.status='publicada' AND NEW.status<>'arquivada')
      OR (OLD.status='draft' AND NEW.status NOT IN ('draft','publicada'))
      OR (NEW.status IS DISTINCT FROM OLD.status AND current_user IN ('authenticated','anon','service_role'))
    THEN RAISE EXCEPTION 'HORARIO_STALE: use a publicação atómica' USING ERRCODE='23514'; END IF;
  END IF;
  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.trg_validate_quadro_curriculo_cohesion()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'public', 'auth', 'extensions'
AS $function$
BEGIN
  IF NOT EXISTS (
    SELECT 1
      FROM public.turma_disciplinas td
      JOIN public.curso_matriz cm ON cm.id = td.curso_matriz_id
     WHERE td.escola_id = NEW.escola_id
       AND td.turma_id = NEW.turma_id
       AND cm.disciplina_id = NEW.disciplina_id
  ) THEN
    RAISE EXCEPTION 'DOMAIN_CURRICULO_DISCIPLINA_MISMATCH: disciplina_id % não pertence à turma %', NEW.disciplina_id, NEW.turma_id;
  END IF;

  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.trg_validate_quadro_published_conflicts()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE v_status text;
BEGIN
  IF TG_OP<>'INSERT' THEN
    PERFORM public.horario_guard_row_lock(OLD.escola_id);
    SELECT v.status INTO v_status FROM public.horario_versoes v WHERE v.id=OLD.versao_id AND v.escola_id=OLD.escola_id AND v.turma_id=OLD.turma_id;
    IF v_status IS DISTINCT FROM 'draft' AND NOT (TG_OP='DELETE' AND v_status IS NULL)
    THEN RAISE EXCEPTION 'HORARIO_STALE: versão oficial protegida' USING ERRCODE='23514'; END IF;
    IF TG_OP='DELETE' THEN RETURN OLD; END IF;
    IF (NEW.escola_id,NEW.turma_id,NEW.versao_id) IS DISTINCT FROM (OLD.escola_id,OLD.turma_id,OLD.versao_id)
    THEN RAISE EXCEPTION 'HORARIO_STALE: identidade da versão protegida' USING ERRCODE='23514'; END IF;
  END IF;
  PERFORM public.horario_guard_row_lock(NEW.escola_id);
  SELECT v.status INTO v_status FROM public.horario_versoes v WHERE v.id=NEW.versao_id AND v.escola_id=NEW.escola_id AND v.turma_id=NEW.turma_id;
  IF v_status IS DISTINCT FROM 'draft' THEN RAISE EXCEPTION 'HORARIO_STALE: use um rascunho' USING ERRCODE='23514'; END IF;
  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.trg_validate_quadro_tenant_cohesion()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'public', 'auth', 'extensions'
AS $function$
DECLARE
  v_ref_escola uuid;
  v_ref_turma uuid;
BEGIN
  SELECT escola_id INTO v_ref_escola
  FROM public.turmas
  WHERE id = NEW.turma_id;

  IF v_ref_escola IS NULL THEN
    RAISE EXCEPTION 'DOMAIN_REFERENCE_NOT_FOUND: turma_id % não encontrado', NEW.turma_id;
  ELSIF v_ref_escola <> NEW.escola_id THEN
    RAISE EXCEPTION 'DOMAIN_CROSS_TENANT_REFERENCE: turma_id % pertence a escola diferente', NEW.turma_id;
  END IF;

  SELECT escola_id INTO v_ref_escola
  FROM public.disciplinas_catalogo
  WHERE id = NEW.disciplina_id;

  IF v_ref_escola IS NULL THEN
    RAISE EXCEPTION 'DOMAIN_REFERENCE_NOT_FOUND: disciplina_id % não encontrado', NEW.disciplina_id;
  ELSIF v_ref_escola <> NEW.escola_id THEN
    RAISE EXCEPTION 'DOMAIN_CROSS_TENANT_REFERENCE: disciplina_id % pertence a escola diferente', NEW.disciplina_id;
  END IF;

  SELECT escola_id INTO v_ref_escola
  FROM public.horario_slots
  WHERE id = NEW.slot_id;

  IF v_ref_escola IS NULL THEN
    RAISE EXCEPTION 'DOMAIN_REFERENCE_NOT_FOUND: slot_id % não encontrado', NEW.slot_id;
  ELSIF v_ref_escola <> NEW.escola_id THEN
    RAISE EXCEPTION 'DOMAIN_CROSS_TENANT_REFERENCE: slot_id % pertence a escola diferente', NEW.slot_id;
  END IF;

  IF NEW.professor_id IS NOT NULL THEN
    SELECT escola_id INTO v_ref_escola
    FROM public.professores
    WHERE id = NEW.professor_id;

    IF v_ref_escola IS NULL THEN
      RAISE EXCEPTION 'DOMAIN_REFERENCE_NOT_FOUND: professor_id % não encontrado', NEW.professor_id;
    ELSIF v_ref_escola <> NEW.escola_id THEN
      RAISE EXCEPTION 'DOMAIN_CROSS_TENANT_REFERENCE: professor_id % pertence a escola diferente', NEW.professor_id;
    END IF;
  END IF;

  IF NEW.sala_id IS NOT NULL THEN
    SELECT escola_id INTO v_ref_escola
    FROM public.salas
    WHERE id = NEW.sala_id;

    IF v_ref_escola IS NULL THEN
      RAISE EXCEPTION 'DOMAIN_REFERENCE_NOT_FOUND: sala_id % não encontrado', NEW.sala_id;
    ELSIF v_ref_escola <> NEW.escola_id THEN
      RAISE EXCEPTION 'DOMAIN_CROSS_TENANT_REFERENCE: sala_id % pertence a escola diferente', NEW.sala_id;
    END IF;
  END IF;

  SELECT escola_id, turma_id INTO v_ref_escola, v_ref_turma
  FROM public.horario_versoes
  WHERE id = NEW.versao_id;

  IF v_ref_escola IS NULL THEN
    RAISE EXCEPTION 'DOMAIN_REFERENCE_NOT_FOUND: versao_id % não encontrado', NEW.versao_id;
  ELSIF v_ref_escola <> NEW.escola_id THEN
    RAISE EXCEPTION 'DOMAIN_CROSS_TENANT_REFERENCE: versao_id % pertence a escola diferente', NEW.versao_id;
  ELSIF v_ref_turma <> NEW.turma_id THEN
    RAISE EXCEPTION 'DOMAIN_CROSS_TENANT_REFERENCE: versao_id % não pertence à turma %', NEW.versao_id, NEW.turma_id;
  END IF;

  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.upsert_quadro_horarios_versao_atomic(p_escola_id uuid, p_turma_id uuid, p_versao_id uuid, p_items jsonb, p_publish boolean DEFAULT false)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE v_status text; v_rows int; v_published_id uuid;
BEGIN
  PERFORM public.horario_assert_writer(p_escola_id);
  IF current_setting('transaction_isolation') <> 'read committed' THEN RAISE EXCEPTION 'HORARIO_RETRY' USING ERRCODE='40001'; END IF;
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('horarios:'||p_escola_id::text,0));
  SELECT hv.status INTO v_status FROM public.horario_versoes hv
    JOIN public.turmas t ON t.id=hv.turma_id AND t.escola_id=hv.escola_id
    JOIN public.anos_letivos a ON a.id=t.ano_letivo_id AND a.escola_id=t.escola_id AND a.ativo
   WHERE hv.id=p_versao_id AND hv.escola_id=p_escola_id AND hv.turma_id=p_turma_id
     AND t.status_validacao='ativo' FOR UPDATE OF hv;
  IF v_status IS DISTINCT FROM 'draft' THEN RAISE EXCEPTION 'HORARIO_STALE: recarregue o rascunho' USING ERRCODE='23514'; END IF;
  IF p_publish IS NULL OR p_items IS NULL OR jsonb_typeof(p_items)<>'array' THEN RAISE EXCEPTION 'HORARIO_INVALID_ITEMS' USING ERRCODE='23514'; END IF;
  IF jsonb_array_length(p_items)>500 OR (p_publish AND jsonb_array_length(p_items)=0)
  THEN RAISE EXCEPTION 'HORARIO_INVALID_ITEMS' USING ERRCODE='23514'; END IF;
  DELETE FROM public.quadro_horarios WHERE escola_id=p_escola_id AND turma_id=p_turma_id AND versao_id=p_versao_id;
  INSERT INTO public.quadro_horarios(escola_id,turma_id,disciplina_id,professor_id,sala_id,slot_id,versao_id)
    SELECT p_escola_id,p_turma_id,(item->>'disciplina_id')::uuid,NULLIF(item->>'professor_id','')::uuid,
           NULLIF(item->>'sala_id','')::uuid,(item->>'slot_id')::uuid,p_versao_id FROM jsonb_array_elements(p_items) item;
  GET DIAGNOSTICS v_rows=ROW_COUNT;
  PERFORM public.log_horario_event(p_escola_id,p_turma_id,p_versao_id,'DRAFT_SAVE',
    jsonb_build_object('items',v_rows,'payload_hash',md5(p_items::text),'publish',p_publish));
  IF p_publish THEN v_published_id:=public.publish_horario_versao(p_escola_id,p_turma_id,p_versao_id); END IF;
  RETURN jsonb_build_object('ok',true,'versao_id',p_versao_id,'inserted',v_rows,'published_id',v_published_id);
END;
$function$;

GRANT EXECUTE ON FUNCTION internal.curricular_cohort_matrix_ids_v1(uuid,uuid,uuid) TO klasse_curriculum_writer,authenticated;
CREATE TRIGGER raa_offering_snapshot_guard_v1 BEFORE UPDATE ON public.turma_disciplinas FOR EACH ROW EXECUTE FUNCTION internal.raa_offering_snapshot_guard_v1();
CREATE TRIGGER trg_turma_disciplinas_assessment_identity BEFORE INSERT OR UPDATE OF curso_matriz_id,avaliacao_disciplina_id ON public.turma_disciplinas FOR EACH ROW EXECUTE FUNCTION public.klasse_resolver_avaliacao_turma_disciplina_v1();
CREATE TRIGGER trg_zz_guard_turma_cohort_choice_write_v1 BEFORE UPDATE ON public.turmas FOR EACH ROW WHEN (OLD.opcoes_curriculares_turma IS DISTINCT FROM NEW.opcoes_curriculares_turma) EXECUTE FUNCTION internal.guard_turma_cohort_choice_write_v1();
CREATE TRIGGER a_version_write BEFORE INSERT OR UPDATE OR DELETE ON public.horario_versoes FOR EACH ROW EXECUTE FUNCTION public.trg_horario_version_write_guard();
CREATE TRIGGER b_version_publication BEFORE INSERT OR UPDATE ON public.horario_versoes FOR EACH ROW EXECUTE FUNCTION public.trg_horario_publication_guard();
CREATE TRIGGER c_teacher_publication BEFORE INSERT OR UPDATE ON public.horario_versoes FOR EACH ROW EXECUTE FUNCTION internal.guard_teacher_timetable_publication();
CREATE TRIGGER a_quadro_write BEFORE INSERT OR UPDATE OR DELETE ON public.quadro_horarios FOR EACH ROW EXECUTE FUNCTION public.trg_validate_quadro_published_conflicts();
CREATE TRIGGER b_quadro_curriculum BEFORE INSERT OR UPDATE ON public.quadro_horarios FOR EACH ROW EXECUTE FUNCTION public.trg_validate_quadro_curriculo_cohesion();
CREATE TRIGGER c_quadro_tenant BEFORE INSERT OR UPDATE ON public.quadro_horarios FOR EACH ROW EXECUTE FUNCTION public.trg_validate_quadro_tenant_cohesion();
-- Failure injection is confined to disposable test schema, never in candidate.
CREATE FUNCTION internal.fixture_language_timetable_failure() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF current_setting('fixture.language_schedule_fail',true)='true' THEN RAISE EXCEPTION 'FIXTURE_TIMETABLE_FAILURE' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER z_fixture_timetable_failure BEFORE INSERT ON public.quadro_horarios FOR EACH ROW EXECUTE FUNCTION internal.fixture_language_timetable_failure();
