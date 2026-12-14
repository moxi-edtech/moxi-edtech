-- Candidate only; install AFTER pedagogical_operation_scope_reconciliation.
-- No replacement of the existing institutional reviewer guard or policies.
BEGIN;
SET LOCAL lock_timeout='5s';
DO $preflight$
BEGIN
 IF to_regprocedure('klasse_private.pedagogical_lesson_scope(uuid,uuid,uuid)') IS NULL
 OR to_regprocedure('public.klasse_institutional_membership_authority(uuid)') IS NULL
 OR to_regprocedure('public.klasse_auth_session_live()') IS NULL
 OR to_regprocedure('public.user_has_role_in_school(uuid,text[])') IS NULL
 OR to_regprocedure('cc_security.allowed_turma(uuid,uuid,integer)') IS NULL
 OR NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgrelid='public.planos_aula'::regclass AND tgname='trg_guard_pedagogical_lesson_review' AND tgenabled IN ('O','A') AND NOT tgisinternal)
 OR NOT (SELECT relrowsecurity FROM pg_class WHERE oid='public.planos_aula'::regclass)
 OR to_regprocedure('klasse_private.guard_lesson_plan_lifecycle()') IS NOT NULL
 THEN RAISE EXCEPTION 'LESSON_PLAN_LIFECYCLE_BASELINE_CHANGED'; END IF;
END $preflight$;
CREATE FUNCTION klasse_private.guard_lesson_plan_lifecycle()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $guard$
DECLARE
 actor uuid := auth.uid();
 authority jsonb;
 owns_plan boolean;
 teacher_write boolean;
BEGIN
 IF actor IS NULL OR public.klasse_auth_session_live() IS DISTINCT FROM true OR NEW.escola_id IS DISTINCT FROM public.current_tenant_escola_id()
 THEN RAISE EXCEPTION 'LESSON_PLAN_SCOPE_DENIED' USING ERRCODE='42501'; END IF;
 IF TG_OP='UPDATE' AND (NEW.id,NEW.escola_id,NEW.professor_id,NEW.created_at)
     IS DISTINCT FROM (OLD.id,OLD.escola_id,OLD.professor_id,OLD.created_at)
 THEN RAISE EXCEPTION 'LESSON_PLAN_IDENTITY_IMMUTABLE' USING ERRCODE='42501'; END IF;
 SELECT EXISTS(SELECT 1 FROM public.professores p WHERE p.id=NEW.professor_id AND p.escola_id=NEW.escola_id AND p.profile_id=actor) INTO owns_plan;
 teacher_write := TG_OP='INSERT' OR NEW.status IN ('rascunho','enviado');
 IF teacher_write THEN
   IF NOT owns_plan OR public.user_has_role_in_school(NEW.escola_id,ARRAY['professor']::text[]) IS DISTINCT FROM true OR (TG_OP='UPDATE' AND OLD.status NOT IN ('rascunho','devolvido'))
     OR NEW.status NOT IN ('rascunho','enviado')
   THEN RAISE EXCEPTION 'LESSON_PLAN_TEACHER_TRANSITION_DENIED' USING ERRCODE='42501'; END IF;
   -- Direct canonical titular only, matching readTeacherAssignments. Check both
   -- contexts when editing: no move from a revoked assignment to a valid one.
   IF NOT EXISTS (
     SELECT 1 FROM public.turma_disciplinas td
     JOIN public.turmas t ON t.id=td.turma_id AND t.escola_id=td.escola_id
     JOIN public.anos_letivos y ON y.id=t.session_id AND y.escola_id=t.escola_id AND y.id=t.ano_letivo_id
     JOIN public.curso_matriz cm ON cm.id=td.curso_matriz_id AND cm.escola_id=td.escola_id AND cm.curso_id=t.curso_id AND cm.classe_id=t.classe_id
     JOIN public.curso_curriculos cc ON cc.id=cm.curso_curriculo_id AND cc.escola_id=cm.escola_id AND cc.ano_letivo_id=y.id
     WHERE td.id=NEW.turma_disciplina_id AND td.escola_id=NEW.escola_id AND td.professor_id=NEW.professor_id
       AND y.ativo AND y.arquivado_em IS NULL AND t.status_fecho='ABERTO' AND cm.ativo AND cc.status='published'
       AND cc_security.allowed_turma(t.escola_id,t.id,t.ano_letivo)
       AND (TG_OP='INSERT' OR NEW.turma_disciplina_id=OLD.turma_disciplina_id)
       AND NOT EXISTS (
         SELECT 1 FROM public.turma_disciplinas other
         JOIN public.curso_matriz om ON om.id=other.curso_matriz_id AND om.escola_id=other.escola_id
         JOIN public.curso_curriculos oc ON oc.id=om.curso_curriculo_id AND oc.escola_id=om.escola_id
         WHERE other.escola_id=td.escola_id AND other.turma_id=td.turma_id AND other.id<>td.id
           AND om.disciplina_id=cm.disciplina_id AND om.curso_id=t.curso_id AND om.classe_id=t.classe_id
           AND om.ativo AND oc.ano_letivo_id=y.id AND oc.status='published'
       )
   ) THEN RAISE EXCEPTION 'LESSON_PLAN_ASSIGNMENT_DENIED' USING ERRCODE='42501'; END IF;
   IF TG_OP='UPDATE' THEN NEW.aula_id:=OLD.aula_id; END IF;
   IF NEW.aula_id IS NOT NULL AND NOT EXISTS (
     SELECT 1 FROM public.aulas a WHERE a.id=NEW.aula_id AND a.escola_id=NEW.escola_id
       AND a.turma_disciplina_id=NEW.turma_disciplina_id AND a.professor_id=NEW.professor_id AND a.data=NEW.data
   ) THEN RAISE EXCEPTION 'LESSON_PLAN_AULA_DENIED' USING ERRCODE='42501'; END IF;
   IF TG_OP='INSERT' THEN NEW.created_at:=now(); END IF;
   NEW.created_by:=CASE WHEN TG_OP='INSERT' THEN actor ELSE OLD.created_by END;
   NEW.submitted_at:=CASE WHEN NEW.status='enviado' THEN now() ELSE NULL END;
   NEW.approved_by:=NULL; NEW.approved_at:=NULL;
   NEW.returned_reason:=CASE WHEN TG_OP='UPDATE' AND NEW.status='rascunho' THEN OLD.returned_reason ELSE NULL END;
 ELSE
   -- Segregation of duties applies even if the author holds another role.
   IF owns_plan OR OLD.created_by=actor OR OLD.status IS DISTINCT FROM 'enviado'
     OR NEW.status NOT IN ('aprovado','devolvido','arquivado')
     OR (to_jsonb(NEW)-ARRAY['status','returned_reason','approved_by','approved_at','updated_at','updated_by'])
         IS DISTINCT FROM (to_jsonb(OLD)-ARRAY['status','returned_reason','approved_by','approved_at','updated_at','updated_by'])
   THEN RAISE EXCEPTION 'LESSON_PLAN_REVIEW_TRANSITION_DENIED' USING ERRCODE='42501'; END IF;
   authority:=public.klasse_institutional_membership_authority(NEW.escola_id);
   IF authority->>'user_id' IS DISTINCT FROM actor::text OR authority->>'school_id' IS DISTINCT FROM NEW.escola_id::text
     OR NOT coalesce(CASE WHEN authority->>'membership_role'='diretor_pedagogico'
       THEN klasse_private.pedagogical_lesson_scope(NEW.escola_id,NEW.turma_disciplina_id,NEW.professor_id)
       WHEN authority->>'membership_role' IN ('secretaria','admin_secretaria','admin_secretario','admin_escola','admin_financeiro','admin','staff_admin','diretor')
       THEN EXISTS (SELECT 1 FROM public.turma_disciplinas td
         JOIN public.turmas t ON t.id=td.turma_id AND t.escola_id=td.escola_id
         JOIN public.anos_letivos y ON y.id=t.session_id AND y.escola_id=t.escola_id AND y.id=t.ano_letivo_id
         WHERE td.id=NEW.turma_disciplina_id AND td.escola_id=NEW.escola_id
         AND y.ativo AND y.arquivado_em IS NULL AND t.status_fecho='ABERTO'
         AND cc_security.allowed_turma(t.escola_id,t.id,t.ano_letivo))
       ELSE false END,false)
   THEN RAISE EXCEPTION 'LESSON_PLAN_REVIEW_SCOPE_DENIED' USING ERRCODE='42501'; END IF;
   IF NEW.status='devolvido' AND length(btrim(coalesce(NEW.returned_reason,''))) NOT BETWEEN 1 AND 2000
   THEN RAISE EXCEPTION 'LESSON_PLAN_REASON_REQUIRED' USING ERRCODE='23514'; END IF;
   NEW.returned_reason:=CASE WHEN NEW.status='devolvido' THEN btrim(NEW.returned_reason) ELSE NULL END;
   NEW.approved_by:=CASE WHEN NEW.status='aprovado' THEN actor ELSE NULL END;
   NEW.approved_at:=CASE WHEN NEW.status='aprovado' THEN now() ELSE NULL END;
 END IF;
 NEW.updated_at:=now();
 IF to_jsonb(NEW) ? 'updated_by' THEN NEW:=jsonb_populate_record(NEW,jsonb_build_object('updated_by',actor)); END IF;
 RETURN NEW;
END $guard$;
REVOKE ALL ON FUNCTION klasse_private.guard_lesson_plan_lifecycle() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER trg_guard_lesson_plan_lifecycle BEFORE INSERT OR UPDATE ON public.planos_aula
 FOR EACH ROW EXECUTE FUNCTION klasse_private.guard_lesson_plan_lifecycle();
CREATE POLICY lesson_plan_no_direct_delete ON public.planos_aula AS RESTRICTIVE FOR DELETE TO authenticated USING (false);
COMMIT;
