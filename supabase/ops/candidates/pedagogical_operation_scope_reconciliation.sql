-- PROPOSED ONLY: scoped policies and existing calendar/lesson writers.
BEGIN;
SET LOCAL lock_timeout='5s';
DO $preflight$
BEGIN
 IF (SELECT md5(btrim(prosrc)) FROM pg_proc WHERE oid=to_regprocedure('klasse_private.institutional_membership_authority(uuid)'))
      IS DISTINCT FROM '78afd245f4472f32147d59532f51ee4d'
 OR (SELECT md5(btrim(prosrc)) FROM pg_proc WHERE oid=to_regprocedure('public.calendario_avaliacoes_realizacao_guard()')) IS DISTINCT FROM '45da06c00efffbb5120e38eae52c509e'
 OR (SELECT md5(btrim(prosrc)) FROM pg_proc WHERE oid=to_regprocedure('public.calendario_avaliacoes_validate()')) IS DISTINCT FROM '5f34abddf3f015e78da64e52ac37b52b'
 OR (SELECT md5(btrim(prosrc)) FROM pg_proc WHERE oid=to_regprocedure('public.publicar_calendario_avaliacoes(uuid[])')) IS DISTINCT FROM '85caeeedd9bf8e4bd25549d7cf2d1ad8'
 OR to_regprocedure('klasse_private.pedagogical_operation_capability(uuid,text)') IS NOT NULL
 OR EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid='public.pautas_lote_jobs'::regclass AND attname='ano_letivo_id' AND NOT attisdropped)
 OR (SELECT count(*) FROM pg_policies WHERE schemaname='public'
     AND tablename IN ('planos_aula','configuracoes_escola','configuracoes_pedagogicas','pautas_lote_jobs','pautas_lote_itens')
     AND policyname IN ('pedagogical_direct_insert_fence','pedagogical_direct_update_fence','pedagogical_direct_delete_fence')
     AND permissive='RESTRICTIVE' AND roles=ARRAY['authenticated']::name[])<>15
 OR EXISTS (SELECT 1 FROM unnest(ARRAY['planos_aula','frequencias','frequencia_status_periodo','calendario_eventos','calendario_avaliacoes','pautas_lote_jobs','pautas_lote_itens']) rel
     WHERE NOT EXISTS (SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
       WHERE n.nspname='public' AND c.relname=rel AND c.relrowsecurity))
 THEN RAISE EXCEPTION 'PEDAGOGICAL_OPERATIONS_BASELINE_CHANGED'; END IF;
END $preflight$;

-- Persist the missing academic scope for new official-document jobs. No backfill.
ALTER TABLE public.pautas_lote_jobs ADD COLUMN ano_letivo_id uuid REFERENCES public.anos_letivos(id);

-- No second permission engine: consult the current canonical authority.
CREATE FUNCTION klasse_private.pedagogical_operation_capability(p_school uuid,p_cap text)
RETURNS boolean LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $cap$
 SELECT coalesce(p_school=public.current_tenant_escola_id()
   AND p_cap IN ('lessons.review','attendance.read','calendar.read','calendar.manage','documents.academic.read')
   AND a->>'user_id'=auth.uid()::text AND a->>'school_id'=p_school::text
   AND a->>'membership_role'='diretor_pedagogico' AND (a->'capabilities' ? p_cap),false)
 FROM (SELECT public.klasse_institutional_membership_authority(p_school) a) q
$cap$;
REVOKE ALL ON FUNCTION klasse_private.pedagogical_operation_capability(uuid,text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION klasse_private.pedagogical_operation_capability(uuid,text) TO authenticated;

-- Private boolean lookup avoids recursive RLS evaluation. Returns no business data.
-- Read scopes may be historical; decisions require an active, open class/year.
CREATE FUNCTION klasse_private.pedagogical_operation_turma_scope(p_school uuid,p_cap text,p_turma uuid,p_year uuid)
RETURNS boolean LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $scope$
BEGIN
 IF NOT klasse_private.pedagogical_operation_capability(p_school,p_cap) THEN RETURN false; END IF;
 RETURN coalesce(EXISTS(SELECT 1 FROM public.turmas t JOIN public.anos_letivos y
     ON y.id=t.session_id AND y.escola_id=t.escola_id
     WHERE t.id=p_turma AND t.escola_id=p_school AND t.session_id=p_year
       AND t.ano_letivo_id=y.id AND t.ano_letivo=y.ano
       AND cc_security.allowed_turma(t.escola_id,t.id,t.ano_letivo)
       AND (p_cap NOT IN ('lessons.review','calendar.manage')
         OR (y.ativo AND y.arquivado_em IS NULL AND t.status_validacao='ativo' AND t.status_fecho='ABERTO'))),false);
END $scope$;
REVOKE ALL ON FUNCTION klasse_private.pedagogical_operation_turma_scope(uuid,text,uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION klasse_private.pedagogical_operation_turma_scope(uuid,text,uuid,uuid) TO authenticated;

CREATE FUNCTION klasse_private.pedagogical_lesson_scope(p_school uuid,p_td uuid,p_professor uuid)
RETURNS boolean LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $lesson$
BEGIN
 IF NOT klasse_private.pedagogical_operation_capability(p_school,'lessons.review') THEN RETURN false; END IF;
 RETURN coalesce(EXISTS(SELECT 1 FROM public.turma_disciplinas td
   JOIN public.turmas t ON t.id=td.turma_id AND t.escola_id=td.escola_id
   JOIN public.professores p ON p.id=p_professor AND p.escola_id=td.escola_id
   WHERE td.id=p_td AND td.escola_id=p_school
     AND klasse_private.pedagogical_operation_turma_scope(p_school,'lessons.review',t.id,t.session_id)),false);
END $lesson$;
REVOKE ALL ON FUNCTION klasse_private.pedagogical_lesson_scope(uuid,uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION klasse_private.pedagogical_lesson_scope(uuid,uuid,uuid) TO authenticated;

CREATE FUNCTION klasse_private.pedagogical_attendance_scope(p_school uuid,p_matricula uuid,p_turma uuid DEFAULT NULL,p_period uuid DEFAULT NULL)
RETURNS boolean LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $attendance$
BEGIN
 IF NOT klasse_private.pedagogical_operation_capability(p_school,'attendance.read') THEN RETURN false; END IF;
 RETURN coalesce(EXISTS(SELECT 1 FROM public.matriculas m
   WHERE m.id=p_matricula AND m.escola_id=p_school AND (p_turma IS NULL OR m.turma_id=p_turma)
   AND (p_period IS NULL OR EXISTS(SELECT 1 FROM public.periodos_letivos p
     WHERE p.id=p_period AND p.escola_id=m.escola_id AND p.ano_letivo_id=m.session_id))
   AND klasse_private.pedagogical_operation_turma_scope(p_school,'attendance.read',m.turma_id,m.session_id)),false);
END $attendance$;
REVOKE ALL ON FUNCTION klasse_private.pedagogical_attendance_scope(uuid,uuid,uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION klasse_private.pedagogical_attendance_scope(uuid,uuid,uuid,uuid) TO authenticated;

CREATE FUNCTION klasse_private.pedagogical_academic_job_read(p_school uuid,p_job uuid)
RETURNS boolean LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $job$
BEGIN
 IF NOT klasse_private.pedagogical_operation_capability(p_school,'documents.academic.read') THEN RETURN false; END IF;
 RETURN coalesce(EXISTS(SELECT 1 FROM public.pautas_lote_jobs j JOIN public.anos_letivos y
   ON y.id=j.ano_letivo_id AND y.escola_id=j.escola_id
   WHERE j.id=p_job AND j.escola_id=p_school
     AND j.documento_tipo=CASE j.tipo WHEN 'trimestral' THEN 'pauta_trimestral'
       WHEN 'anual' THEN 'pauta_anual' WHEN 'boletim_trimestral' THEN 'boletim_trimestral'
       WHEN 'attendance' THEN 'mapa_frequencia' ELSE NULL END
     AND (j.periodo_letivo_id IS NULL OR EXISTS(SELECT 1 FROM public.periodos_letivos p
       WHERE p.id=j.periodo_letivo_id AND p.escola_id=j.escola_id AND p.ano_letivo_id=j.ano_letivo_id))
     AND EXISTS(SELECT 1 FROM public.pautas_lote_itens i WHERE i.job_id=j.id)
     AND NOT EXISTS(SELECT 1 FROM public.pautas_lote_itens i WHERE i.job_id=j.id
       AND klasse_private.pedagogical_operation_turma_scope(j.escola_id,'documents.academic.read',i.turma_id,j.ano_letivo_id) IS DISTINCT FROM true)),false);
END $job$;
REVOKE ALL ON FUNCTION klasse_private.pedagogical_academic_job_read(uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION klasse_private.pedagogical_academic_job_read(uuid,uuid) TO authenticated;

-- Keep legitimate legacy actors governed by their current policies.
CREATE POLICY pedagogical_lesson_read_scope ON public.planos_aula AS RESTRICTIVE FOR SELECT TO authenticated
 USING (CASE WHEN (SELECT klasse_private.is_pedagogical_principal()) AND klasse_private.pedagogical_domain_restricted(escola_id)
   THEN klasse_private.pedagogical_lesson_scope(escola_id,turma_disciplina_id,professor_id) ELSE true END);
ALTER POLICY pedagogical_direct_update_fence ON public.planos_aula
 USING (CASE WHEN (SELECT klasse_private.is_pedagogical_principal()) AND klasse_private.pedagogical_domain_restricted(escola_id)
   THEN status='enviado' AND klasse_private.pedagogical_lesson_scope(escola_id,turma_disciplina_id,professor_id) ELSE true END)
 WITH CHECK (CASE WHEN (SELECT klasse_private.is_pedagogical_principal()) AND klasse_private.pedagogical_domain_restricted(escola_id)
   THEN status IN ('aprovado','devolvido','arquivado') AND klasse_private.pedagogical_lesson_scope(escola_id,turma_disciplina_id,professor_id) ELSE true END);
CREATE FUNCTION klasse_private.guard_pedagogical_lesson_review()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $review$
BEGIN
 IF (SELECT klasse_private.is_pedagogical_principal()) AND klasse_private.pedagogical_domain_restricted(OLD.escola_id) THEN
   IF NOT klasse_private.pedagogical_lesson_scope(OLD.escola_id,OLD.turma_disciplina_id,OLD.professor_id)
     OR OLD.status IS DISTINCT FROM 'enviado'
     OR NEW.status NOT IN ('aprovado','devolvido','arquivado')
     OR (to_jsonb(NEW)-ARRAY['status','returned_reason','approved_by','approved_at','updated_at','updated_by'])
        IS DISTINCT FROM (to_jsonb(OLD)-ARRAY['status','returned_reason','approved_by','approved_at','updated_at','updated_by'])
   THEN RAISE EXCEPTION 'PEDAGOGICAL_LESSON_REVIEW_FORBIDDEN' USING ERRCODE='42501'; END IF;
   IF NEW.status='devolvido' AND length(btrim(coalesce(NEW.returned_reason,''))) NOT BETWEEN 1 AND 2000
   THEN RAISE EXCEPTION 'PEDAGOGICAL_LESSON_REASON_REQUIRED' USING ERRCODE='23514'; END IF;
   NEW.returned_reason:=CASE WHEN NEW.status='devolvido' THEN btrim(NEW.returned_reason) ELSE NULL END;
   NEW.approved_by:=CASE WHEN NEW.status='aprovado' THEN auth.uid() ELSE NULL END;
   NEW.approved_at:=CASE WHEN NEW.status='aprovado' THEN now() ELSE NULL END;
   NEW.updated_by:=auth.uid(); NEW.updated_at:=now();
 END IF;
 RETURN NEW;
END $review$;
REVOKE ALL ON FUNCTION klasse_private.guard_pedagogical_lesson_review() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER trg_guard_pedagogical_lesson_review BEFORE UPDATE ON public.planos_aula
 FOR EACH ROW EXECUTE FUNCTION klasse_private.guard_pedagogical_lesson_review();

CREATE POLICY pedagogical_attendance_read_scope ON public.frequencias AS RESTRICTIVE FOR SELECT TO authenticated
 USING (CASE WHEN (SELECT klasse_private.is_pedagogical_principal()) AND klasse_private.pedagogical_domain_restricted(escola_id)
   THEN klasse_private.pedagogical_attendance_scope(escola_id,matricula_id,NULL,periodo_letivo_id) ELSE true END);
CREATE POLICY pedagogical_attendance_summary_read_scope ON public.frequencia_status_periodo AS RESTRICTIVE FOR SELECT TO authenticated
 USING (CASE WHEN (SELECT klasse_private.is_pedagogical_principal()) AND klasse_private.pedagogical_domain_restricted(escola_id)
   THEN klasse_private.pedagogical_attendance_scope(escola_id,matricula_id,turma_id,periodo_letivo_id) ELSE true END);
CREATE POLICY pedagogical_calendar_event_read_scope ON public.calendario_eventos AS RESTRICTIVE FOR SELECT TO authenticated
 USING (CASE WHEN (SELECT klasse_private.is_pedagogical_principal()) AND klasse_private.pedagogical_domain_restricted(escola_id)
   THEN klasse_private.pedagogical_operation_capability(escola_id,'calendar.read') AND EXISTS(SELECT 1 FROM public.anos_letivos y WHERE y.id=calendario_eventos.ano_letivo_id AND y.escola_id=calendario_eventos.escola_id) ELSE true END);
CREATE POLICY pedagogical_calendar_event_insert_fence ON public.calendario_eventos AS RESTRICTIVE FOR INSERT TO authenticated

 WITH CHECK (CASE WHEN (SELECT klasse_private.is_pedagogical_principal()) AND klasse_private.pedagogical_domain_restricted(escola_id)
   THEN false ELSE true END);
CREATE POLICY pedagogical_calendar_event_update_fence ON public.calendario_eventos AS RESTRICTIVE FOR UPDATE TO authenticated
 USING (CASE WHEN (SELECT klasse_private.is_pedagogical_principal()) AND klasse_private.pedagogical_domain_restricted(escola_id)
   THEN false ELSE true END)
 WITH CHECK (CASE WHEN (SELECT klasse_private.is_pedagogical_principal()) AND klasse_private.pedagogical_domain_restricted(escola_id)
   THEN false ELSE true END);
CREATE POLICY pedagogical_calendar_event_delete_fence ON public.calendario_eventos AS RESTRICTIVE FOR DELETE TO authenticated
 USING (CASE WHEN (SELECT klasse_private.is_pedagogical_principal()) AND klasse_private.pedagogical_domain_restricted(escola_id)
   THEN false ELSE true END);
CREATE POLICY pedagogical_assessment_read_scope ON public.calendario_avaliacoes AS RESTRICTIVE FOR SELECT TO authenticated
 USING (CASE WHEN (SELECT klasse_private.is_pedagogical_principal()) AND klasse_private.pedagogical_domain_restricted(escola_id)
   THEN klasse_private.pedagogical_operation_turma_scope(escola_id,'calendar.read',turma_id,ano_letivo_id) ELSE true END);
CREATE POLICY pedagogical_assessment_read ON public.calendario_avaliacoes FOR SELECT TO authenticated
 USING (klasse_private.pedagogical_operation_turma_scope(escola_id,'calendar.read',turma_id,ano_letivo_id));
CREATE POLICY pedagogical_assessment_insert ON public.calendario_avaliacoes FOR INSERT TO authenticated
 WITH CHECK (estado='rascunho' AND created_by=auth.uid() AND updated_by=auth.uid()
   AND klasse_private.pedagogical_operation_turma_scope(escola_id,'calendar.manage',turma_id,ano_letivo_id));
CREATE POLICY pedagogical_assessment_update ON public.calendario_avaliacoes FOR UPDATE TO authenticated
 USING (klasse_private.pedagogical_operation_turma_scope(escola_id,'calendar.manage',turma_id,ano_letivo_id))
 WITH CHECK (updated_by=auth.uid() AND estado IN ('rascunho','publicado','cancelado')
   AND klasse_private.pedagogical_operation_turma_scope(escola_id,'calendar.manage',turma_id,ano_letivo_id));
CREATE POLICY pedagogical_assessment_insert_scope ON public.calendario_avaliacoes AS RESTRICTIVE FOR INSERT TO authenticated

 WITH CHECK (CASE WHEN (SELECT klasse_private.is_pedagogical_principal()) AND klasse_private.pedagogical_domain_restricted(escola_id)
   THEN estado='rascunho' AND klasse_private.pedagogical_operation_turma_scope(escola_id,'calendar.manage',turma_id,ano_letivo_id) ELSE true END);
CREATE POLICY pedagogical_assessment_update_scope ON public.calendario_avaliacoes AS RESTRICTIVE FOR UPDATE TO authenticated
 USING (CASE WHEN (SELECT klasse_private.is_pedagogical_principal()) AND klasse_private.pedagogical_domain_restricted(escola_id)
   THEN klasse_private.pedagogical_operation_turma_scope(escola_id,'calendar.manage',turma_id,ano_letivo_id) ELSE true END)
 WITH CHECK (CASE WHEN (SELECT klasse_private.is_pedagogical_principal()) AND klasse_private.pedagogical_domain_restricted(escola_id)
   THEN klasse_private.pedagogical_operation_turma_scope(escola_id,'calendar.manage',turma_id,ano_letivo_id) ELSE true END);
CREATE POLICY pedagogical_assessment_delete_fence ON public.calendario_avaliacoes AS RESTRICTIVE FOR DELETE TO authenticated
 USING (CASE WHEN (SELECT klasse_private.is_pedagogical_principal()) AND klasse_private.pedagogical_domain_restricted(escola_id)
   THEN false ELSE true END);
CREATE POLICY pedagogical_academic_job_read_scope ON public.pautas_lote_jobs AS RESTRICTIVE FOR SELECT TO authenticated
 USING (CASE WHEN (SELECT klasse_private.is_pedagogical_principal()) AND klasse_private.pedagogical_domain_restricted(escola_id)
   THEN klasse_private.pedagogical_academic_job_read(escola_id,id) ELSE true END);
CREATE POLICY pedagogical_academic_item_read_scope ON public.pautas_lote_itens AS RESTRICTIVE FOR SELECT TO authenticated
 USING (CASE WHEN (SELECT klasse_private.is_pedagogical_principal())
   THEN EXISTS(SELECT 1 FROM public.pautas_lote_jobs j WHERE j.id=job_id
     AND (NOT klasse_private.pedagogical_domain_restricted(j.escola_id)
       OR klasse_private.pedagogical_academic_job_read(j.escola_id,j.id))) ELSE true END);

-- Same calendar writers/triggers, same invoker semantics, same locks and audit.
CREATE OR REPLACE FUNCTION public.calendario_avaliacoes_validate()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
DECLARE
  v_turma public.turmas%ROWTYPE;
  v_periodo public.periodos_letivos%ROWTYPE;
  v_ano public.anos_letivos%ROWTYPE;
BEGIN
  IF (SELECT auth.uid()) IS NULL
    OR NOT (public.user_has_role_in_school(NEW.escola_id,
      ARRAY['admin','admin_escola','staff_admin','admin_financeiro','admin_secretaria','admin_secretario',
            'secretaria','secretaria_financeiro','diretor']::text[]) OR klasse_private.pedagogical_operation_turma_scope(NEW.escola_id,'calendar.manage',NEW.turma_id,NEW.ano_letivo_id))
    OR NEW.escola_id IS DISTINCT FROM public.current_tenant_escola_id() THEN
    RAISE EXCEPTION 'CALENDARIO_SEM_PERMISSAO' USING ERRCODE = '42501';
  END IF;

  IF TG_OP = 'UPDATE' AND (
      NEW.id IS DISTINCT FROM OLD.id OR
      NEW.escola_id IS DISTINCT FROM OLD.escola_id OR
      NEW.ano_letivo_id IS DISTINCT FROM OLD.ano_letivo_id OR
      NEW.turma_id IS DISTINCT FROM OLD.turma_id OR
      NEW.turma_disciplina_id IS DISTINCT FROM OLD.turma_disciplina_id OR
      NEW.created_at IS DISTINCT FROM OLD.created_at OR
      NEW.created_by IS DISTINCT FROM OLD.created_by) THEN
    RAISE EXCEPTION 'CALENDARIO_IDENTIDADE_IMUTAVEL' USING ERRCODE = '23514';
  END IF;

  SELECT * INTO v_ano FROM public.anos_letivos
    WHERE id = NEW.ano_letivo_id AND escola_id = NEW.escola_id AND ativo = true;
  SELECT * INTO v_turma FROM public.turmas
    WHERE id = NEW.turma_id AND escola_id = NEW.escola_id AND ano_letivo_id = NEW.ano_letivo_id;
  SELECT * INTO v_periodo FROM public.periodos_letivos
    WHERE id = NEW.periodo_letivo_id AND escola_id = NEW.escola_id AND ano_letivo_id = NEW.ano_letivo_id;
  IF v_ano.id IS NULL OR v_turma.id IS NULL OR v_periodo.id IS NULL OR
     NEW.data < v_periodo.data_inicio OR NEW.data > v_periodo.data_fim OR
     NEW.data < v_ano.data_inicio OR NEW.data > v_ano.data_fim OR
     NOT EXISTS (SELECT 1 FROM public.turma_disciplinas td
       WHERE td.id = NEW.turma_disciplina_id AND td.escola_id = NEW.escola_id
         AND td.turma_id = NEW.turma_id) OR
     (v_periodo.offering_id IS NOT NULL AND NOT EXISTS (
       SELECT 1 FROM public.school_education_offerings seo
       WHERE seo.id = v_periodo.offering_id AND seo.escola_id = NEW.escola_id
         AND seo.course_id = v_turma.curso_id)) THEN
    RAISE EXCEPTION 'CALENDARIO_CONTEXTO_INVALIDO' USING ERRCODE = '23514';
  END IF;

  NEW.created_by := CASE WHEN TG_OP = 'INSERT' THEN auth.uid() ELSE OLD.created_by END;
  NEW.updated_by := auth.uid();
  NEW.updated_at := now();
  IF NEW.estado = 'publicado' AND (TG_OP = 'INSERT' OR OLD.estado IS DISTINCT FROM 'publicado') THEN
    NEW.published_at := now();
    NEW.published_by := auth.uid();
  ELSIF NEW.estado <> 'publicado' THEN
    NEW.published_at := NULL;
    NEW.published_by := NULL;
  ELSE
    NEW.published_at := OLD.published_at;
    NEW.published_by := OLD.published_by;
  END IF;
  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.calendario_avaliacoes_realizacao_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
DECLARE v_changed boolean;
BEGIN
 IF TG_OP='DELETE' THEN
   IF OLD.realizacao_confirmada_em IS NOT NULL THEN RAISE EXCEPTION 'ASSESSMENT_REALIZATION_IMMUTABLE' USING ERRCODE='23514'; END IF;
   RETURN OLD;
 END IF;
 IF TG_OP='INSERT' THEN
   IF NEW.realizacao_confirmada_em IS NOT NULL OR NEW.realizacao_confirmada_por IS NOT NULL OR NEW.realizacao_revisao_motivo IS NOT NULL
   THEN RAISE EXCEPTION 'ASSESSMENT_REALIZATION_REQUIRES_PUBLICATION' USING ERRCODE='23514'; END IF;
   RETURN NEW;
 END IF;
 v_changed:=ROW(NEW.realizacao_confirmada_em,NEW.realizacao_confirmada_por,NEW.realizacao_revisao_motivo)
   IS DISTINCT FROM ROW(OLD.realizacao_confirmada_em,OLD.realizacao_confirmada_por,OLD.realizacao_revisao_motivo);
 IF NOT v_changed AND OLD.realizacao_confirmada_em IS NULL THEN RETURN NEW; END IF;
 -- The trigger is authoritative for direct PostgREST writes as well as the API.
 IF (to_jsonb(NEW)-ARRAY['realizacao_confirmada_em','realizacao_confirmada_por','realizacao_revisao_motivo','updated_at','updated_by'])
    IS DISTINCT FROM (to_jsonb(OLD)-ARRAY['realizacao_confirmada_em','realizacao_confirmada_por','realizacao_revisao_motivo','updated_at','updated_by'])
 THEN RAISE EXCEPTION 'ASSESSMENT_REALIZATION_IMMUTABLE' USING ERRCODE='23514'; END IF;
 IF NOT v_changed THEN RETURN NEW; END IF;
 IF (SELECT auth.uid()) IS NULL OR NOT coalesce(public.klasse_auth_session_live(),false)
 OR NEW.escola_id IS DISTINCT FROM public.current_tenant_escola_id()
 OR NOT (coalesce(public.user_has_role_in_school(NEW.escola_id,ARRAY['admin','admin_escola','staff_admin','admin_financeiro','admin_secretaria','admin_secretario','secretaria','secretaria_financeiro','diretor']),false) OR klasse_private.pedagogical_operation_turma_scope(OLD.escola_id,'calendar.manage',OLD.turma_id,OLD.ano_letivo_id))
 THEN RAISE EXCEPTION 'ASSESSMENT_REALIZATION_FORBIDDEN' USING ERRCODE='42501'; END IF;
 IF OLD.estado IS DISTINCT FROM 'publicado' OR OLD.published_at IS NULL
 OR NOT EXISTS(SELECT 1 FROM public.turmas t JOIN public.anos_letivos y ON y.id=t.session_id AND y.escola_id=t.escola_id
   WHERE t.id=OLD.turma_id AND t.escola_id=OLD.escola_id AND t.session_id=OLD.ano_letivo_id
   AND t.ano_letivo_id=y.id AND t.ano_letivo=y.ano AND t.status_validacao='ativo' AND t.status_fecho='ABERTO'
   AND y.ativo IS TRUE AND y.arquivado_em IS NULL)
 THEN RAISE EXCEPTION 'ASSESSMENT_REALIZATION_SCOPE_INVALID' USING ERRCODE='23514'; END IF;
 IF OLD.realizacao_confirmada_em IS NULL THEN
   IF NEW.realizacao_confirmada_em IS NULL OR NEW.realizacao_revisao_motivo IS NOT NULL
   THEN RAISE EXCEPTION 'ASSESSMENT_REALIZATION_INVALID' USING ERRCODE='23514'; END IF;
   -- Without a scheduled end, wait until the next Luanda civil day.
   IF clock_timestamp() < (CASE WHEN OLD.fim IS NULL THEN (OLD.data+1)::timestamp ELSE OLD.data+OLD.fim END AT TIME ZONE 'Africa/Luanda')
   THEN RAISE EXCEPTION 'ASSESSMENT_REALIZATION_NOT_DUE' USING ERRCODE='23514'; END IF;
   NEW.realizacao_confirmada_em:=clock_timestamp();
   NEW.realizacao_confirmada_por:=auth.uid();
 ELSE
   IF NEW.realizacao_confirmada_em IS NOT NULL OR NEW.realizacao_revisao_motivo IS NULL
   OR NEW.realizacao_revisao_motivo NOT IN ('registo_incorrecto','nao_realizada','reagendamento')
   THEN RAISE EXCEPTION 'ASSESSMENT_REALIZATION_REVISION_REQUIRED' USING ERRCODE='23514'; END IF;
   NEW.realizacao_confirmada_por:=NULL;
 END IF;
 RETURN NEW;
END $function$;

CREATE OR REPLACE FUNCTION public.publicar_calendario_avaliacoes(p_ids uuid[])
 RETURNS integer
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
DECLARE
  v_escola uuid := public.current_tenant_escola_id();
  v_total integer;
  v_updated integer;
BEGIN
  IF (SELECT auth.uid()) IS NULL OR v_escola IS NULL OR
     NOT (coalesce(public.user_has_role_in_school(v_escola,
       ARRAY['admin','admin_escola','staff_admin','admin_financeiro','admin_secretaria','admin_secretario',
             'secretaria','secretaria_financeiro','diretor']::text[]),false) OR klasse_private.pedagogical_operation_capability(v_escola,'calendar.manage')) THEN
    RAISE EXCEPTION 'CALENDARIO_SEM_PERMISSAO' USING ERRCODE = '42501';
  END IF;
  v_total := coalesce(array_length(p_ids, 1), 0);
  IF v_total < 1 OR v_total > 1000 OR
     v_total IS DISTINCT FROM (SELECT count(DISTINCT i) FROM unnest(p_ids) i) THEN
    RAISE EXCEPTION 'CALENDARIO_LOTE_INVALIDO' USING ERRCODE = '22023';
  END IF;
  -- Lock first to prevent competing publish/edit requests from racing.
  PERFORM 1 FROM public.calendario_avaliacoes c
    WHERE c.id = ANY(p_ids) AND c.escola_id = v_escola
    ORDER BY c.id FOR UPDATE;
  IF (SELECT count(*) FROM public.calendario_avaliacoes c
      WHERE c.id = ANY(p_ids) AND c.escola_id = v_escola AND c.estado = 'rascunho') <> v_total THEN
    RAISE EXCEPTION 'CALENDARIO_ITENS_INVALIDOS_OU_JA_PUBLICADOS' USING ERRCODE = '23514';
  END IF;
  UPDATE public.calendario_avaliacoes c SET estado = 'publicado'
    WHERE c.id = ANY(p_ids) AND c.escola_id = v_escola AND c.estado = 'rascunho';
  GET DIAGNOSTICS v_updated = ROW_COUNT;
  IF v_updated <> v_total THEN
    RAISE EXCEPTION 'CALENDARIO_LOTE_INCOMPLETO' USING ERRCODE = '23514';
  END IF;
  RETURN v_updated;
END;
$function$;

NOTIFY pgrst,'reload schema';
COMMIT;
