-- Candidate after audience_automations.sql. A professor is not a student.
BEGIN;
ALTER TABLE klasse_connect_private.sms_outbox ADD COLUMN origin_professor uuid;
ALTER TABLE klasse_connect_private.sms_outbox DROP CONSTRAINT sms_outbox_origin_contract;
ALTER TABLE klasse_connect_private.sms_outbox DROP CONSTRAINT sms_candidate_event_domain;
ALTER TABLE klasse_connect_private.sms_outbox ADD CONSTRAINT sms_outbox_origin_contract CHECK (
 CASE WHEN origin_kind='automation' THEN
  (origin_matricula IS NULL AND num_nonnulls(origin_aluno,origin_candidatura,origin_professor)=1 AND origin_day IS NOT NULL AND consent_at IS NULL AND NOT is_test) IS TRUE
 WHEN origin_kind='finance_charge' THEN
  (origin_matricula IS NOT NULL AND origin_aluno IS NOT NULL AND origin_candidatura IS NULL AND origin_professor IS NULL AND origin_day IS NOT NULL AND consent_at IS NOT NULL AND NOT is_test) IS TRUE
 WHEN origin_kind IS NULL THEN origin_matricula IS NULL AND origin_aluno IS NULL AND origin_candidatura IS NULL AND origin_professor IS NULL AND origin_day IS NULL AND consent_at IS NULL
 ELSE false END);
ALTER TABLE klasse_connect_private.sms_outbox ADD CONSTRAINT sms_automation_event_domain CHECK (
 CASE WHEN origin_kind='automation' THEN
 ((origin_candidatura IS NOT NULL)=(automation_event IN ('admission.decision','admission.documents'))
 AND (origin_professor IS NOT NULL)=(automation_event='teacher.assignment')) IS TRUE
 ELSE origin_candidatura IS NULL AND origin_professor IS NULL END);
ALTER TABLE klasse_connect_private.sms_contact_opt_out DROP CONSTRAINT sms_contact_opt_out_subject_kind_check;
ALTER TABLE klasse_connect_private.sms_contact_opt_out ADD CHECK(subject_kind IN ('student','candidate','teacher'));

CREATE TABLE klasse_connect_private.sms_teacher_assignments (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 escola_id uuid NOT NULL REFERENCES public.escolas(id) ON DELETE CASCADE,
 turma_disciplina_id uuid NOT NULL,
 professor_id uuid NOT NULL,
 captured_at timestamptz NOT NULL,
 invalidated_at timestamptz
);
ALTER TABLE klasse_connect_private.sms_teacher_assignments ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE klasse_connect_private.sms_teacher_assignments FROM PUBLIC,anon,authenticated,service_role;
CREATE UNIQUE INDEX sms_teacher_assignment_current ON klasse_connect_private.sms_teacher_assignments(escola_id,turma_disciplina_id) WHERE invalidated_at IS NULL;

-- Capture only the primary assignment transition, then validate the shared link
-- and published curriculum after the enclosing assignment transaction commits.
CREATE FUNCTION klasse_connect_private.capture_teacher_assignment_sms()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE k constant text:='teacher.assignment'; x uuid:=gen_random_uuid(); n timestamptz:=clock_timestamp(); err text;
BEGIN
 IF TG_OP IN ('UPDATE','DELETE') THEN
   IF TG_OP='UPDATE' AND (NEW.escola_id,NEW.id,NEW.professor_id,NEW.turma_id,NEW.curso_matriz_id) IS NOT DISTINCT FROM
      (OLD.escola_id,OLD.id,OLD.professor_id,OLD.turma_id,OLD.curso_matriz_id) THEN RETURN NEW; END IF;
   DELETE FROM klasse_connect_private.sms_capture_recovery WHERE escola_id=OLD.escola_id AND event_key=k AND entity_id=OLD.id;
   UPDATE klasse_connect_private.sms_teacher_assignments SET invalidated_at=n
   WHERE escola_id=OLD.escola_id AND turma_disciplina_id=OLD.id AND invalidated_at IS NULL;
 END IF;
 IF TG_OP='DELETE' THEN RETURN OLD; END IF;
 IF NEW.professor_id IS NULL OR NOT EXISTS(SELECT 1 FROM klasse_connect_private.school_modem m
  JOIN klasse_connect_private.sms_event_preferences p ON p.escola_id=m.escola_id AND p.event_key=k AND p.enabled
  JOIN klasse_connect_private.sms_event_catalog e ON e.key=p.event_key AND e.implemented
  WHERE m.escola_id=NEW.escola_id AND m.automation_enabled) THEN RETURN NEW; END IF;
 BEGIN
  INSERT INTO klasse_connect_private.sms_teacher_assignments(id,escola_id,turma_disciplina_id,professor_id,captured_at)
  VALUES(x,NEW.escola_id,NEW.id,NEW.professor_id,n);
 EXCEPTION WHEN OTHERS THEN
  GET STACKED DIAGNOSTICS err=RETURNED_SQLSTATE;
  INSERT INTO klasse_connect_private.sms_capture_recovery(escola_id,event_key,source_id,entity_id,source_version,professor_id,captured_at,next_attempt_at,last_sqlstate)
   VALUES(NEW.escola_id,k,x,NEW.id,md5(jsonb_build_array(NEW.professor_id,NEW.turma_id,NEW.curso_matriz_id)::text),NEW.professor_id,n,n,err)
   ON CONFLICT DO NOTHING;
  PERFORM klasse_connect_private.record_sms_prequeue_fault(NEW.escola_id,k,'capture',err);
  RETURN NEW;
 END;
 PERFORM klasse_connect_private.capture_sms_signal(NEW.escola_id,k,x);
 RETURN NEW;
EXCEPTION WHEN OTHERS THEN
 PERFORM klasse_connect_private.record_sms_prequeue_fault(CASE WHEN TG_OP='DELETE' THEN OLD.escola_id ELSE NEW.escola_id END,'teacher.assignment','capture',SQLSTATE);
 RAISE WARNING 'klasse_sms_teacher_capture_failed: %',SQLSTATE;
 IF TG_OP='DELETE' THEN RETURN OLD; ELSE RETURN NEW; END IF;
END $$;
REVOKE ALL ON FUNCTION klasse_connect_private.capture_teacher_assignment_sms() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER klasse_sms_teacher_assignment AFTER INSERT OR UPDATE OF professor_id,escola_id,turma_id,curso_matriz_id OR DELETE ON public.turma_disciplinas
 FOR EACH ROW EXECUTE FUNCTION klasse_connect_private.capture_teacher_assignment_sms();

CREATE FUNCTION klasse_connect_private.teacher_sms_recipient(p_school uuid,p_source uuid)
RETURNS TABLE(professor_id uuid,phone text) LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT p.id,klasse_connect_private.angola_mobile(te.telefone_principal)
 FROM klasse_connect_private.sms_teacher_assignments s
 JOIN public.turma_disciplinas td ON td.escola_id=s.escola_id AND td.id=s.turma_disciplina_id AND td.professor_id=s.professor_id
 JOIN public.turmas t ON t.escola_id=td.escola_id AND t.id=td.turma_id AND t.status_validacao='ativo'
 JOIN public.anos_letivos y ON y.escola_id=t.escola_id AND y.id=t.session_id AND y.id=t.ano_letivo_id AND y.ativo
 JOIN public.curso_matriz cm ON cm.escola_id=td.escola_id AND cm.id=td.curso_matriz_id AND cm.curso_id=t.curso_id AND cm.classe_id=t.classe_id AND cm.ativo
 JOIN public.curso_curriculos cc ON cc.escola_id=cm.escola_id AND cc.id=cm.curso_curriculo_id AND cc.ano_letivo_id=y.id AND cc.status='published'
 JOIN public.professores p ON p.escola_id=td.escola_id AND p.id=td.professor_id
 JOIN public.teachers te ON te.escola_id=p.escola_id AND te.profile_id=p.profile_id
 JOIN public.profiles pr ON pr.user_id=p.profile_id AND pr.deleted_at IS NULL
 WHERE s.escola_id=p_school AND s.id=p_source AND s.invalidated_at IS NULL
 AND s.captured_at>statement_timestamp()-interval '6 hours'
 AND (s.captured_at AT TIME ZONE 'Africa/Luanda')::date=(statement_timestamp() AT TIME ZONE 'Africa/Luanda')::date
 AND (SELECT count(*) FROM public.teachers x WHERE x.escola_id=p.escola_id AND x.profile_id=p.profile_id)=1
 AND (SELECT count(*) FROM public.professores x WHERE x.escola_id=p.escola_id AND x.profile_id=p.profile_id)=1
 AND EXISTS(SELECT 1 FROM public.escola_users eu WHERE eu.escola_id=p.escola_id AND eu.user_id=p.profile_id
 AND eu.tenant_type::text='k12' AND coalesce(eu.papel::text,eu.role::text) IN ('professor','teacher'))
 AND EXISTS(SELECT 1 FROM public.turma_disciplinas_professores x WHERE x.escola_id=td.escola_id AND x.turma_id=t.id AND x.disciplina_id=cm.disciplina_id AND x.professor_id=p.id)
 AND NOT EXISTS(SELECT 1 FROM public.turma_disciplinas_professores x WHERE x.escola_id=td.escola_id AND x.turma_id=t.id AND x.disciplina_id=cm.disciplina_id AND x.professor_id IS DISTINCT FROM p.id)
 AND NOT EXISTS(SELECT 1 FROM klasse_connect_private.sms_contact_opt_out x WHERE x.escola_id=p.escola_id AND x.subject_kind='teacher' AND x.subject_id=p.id)
 AND klasse_connect_private.angola_mobile(te.telefone_principal) IS NOT NULL;
$$;
REVOKE ALL ON FUNCTION klasse_connect_private.teacher_sms_recipient(uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;

-- Trusted refusal ingestion only; no consent form or arbitrary number.
CREATE FUNCTION klasse_connect_private.record_teacher_sms_refusal(p_school uuid,p_teacher uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 PERFORM 1 FROM klasse_connect_private.school_modem WHERE escola_id=p_school FOR UPDATE;
 IF NOT FOUND OR NOT EXISTS(SELECT 1 FROM public.professores p WHERE p.escola_id=p_school AND p.id=p_teacher) THEN RETURN false; END IF;
 INSERT INTO klasse_connect_private.sms_contact_opt_out(escola_id,subject_kind,subject_id)
 VALUES(p_school,'teacher',p_teacher) ON CONFLICT DO NOTHING;
 RETURN true;
END $$;
REVOKE ALL ON FUNCTION klasse_connect_private.record_teacher_sms_refusal(uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION klasse_connect_private.record_teacher_sms_refusal(uuid,uuid) TO service_role;
CREATE FUNCTION public.klasse_sms_record_teacher_refusal(p_school uuid,p_teacher uuid)
RETURNS boolean LANGUAGE sql SECURITY INVOKER SET search_path='' AS $$
 SELECT klasse_connect_private.record_teacher_sms_refusal(p_school,p_teacher)
$$;
REVOKE ALL ON FUNCTION public.klasse_sms_record_teacher_refusal(uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.klasse_sms_record_teacher_refusal(uuid,uuid) TO service_role;

CREATE FUNCTION klasse_connect_private.automation_dispatch_recipient(p_school uuid,p_event text,p_source uuid)
RETURNS TABLE(aluno_id uuid,candidatura_id uuid,professor_id uuid,phone text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT x.aluno_id,x.candidatura_id,NULL::uuid,x.phone
 FROM klasse_connect_private.automation_recipient(p_school,p_event,p_source) x WHERE p_event<>'teacher.assignment'
 UNION ALL
 SELECT NULL::uuid,NULL::uuid,x.professor_id,x.phone
 FROM klasse_connect_private.teacher_sms_recipient(p_school,p_source) x WHERE p_event='teacher.assignment';
$$;
REVOKE ALL ON FUNCTION klasse_connect_private.automation_dispatch_recipient(uuid,text,uuid) FROM PUBLIC,anon,authenticated,service_role;

CREATE OR REPLACE FUNCTION klasse_connect_private.automation_still_valid(p_school uuid,p_job uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT EXISTS(SELECT 1 FROM klasse_connect_private.sms_outbox o
 JOIN klasse_connect_private.school_modem m ON m.escola_id=o.escola_id AND m.automation_enabled
 JOIN klasse_connect_private.sms_event_catalog e ON e.key=o.automation_event AND e.implemented
 JOIN klasse_connect_private.sms_event_preferences p ON p.escola_id=o.escola_id AND p.event_key=e.key AND p.enabled
 CROSS JOIN LATERAL klasse_connect_private.automation_dispatch_recipient(o.escola_id,e.key,o.automation_source) s
 WHERE o.escola_id=p_school AND o.id=p_job AND o.origin_kind='automation'
 AND s.aluno_id IS NOT DISTINCT FROM o.origin_aluno
 AND s.candidatura_id IS NOT DISTINCT FROM o.origin_candidatura
 AND s.professor_id IS NOT DISTINCT FROM o.origin_professor
 AND s.phone=o.destination AND o.automation_basis='school_policy');
$$;
CREATE OR REPLACE FUNCTION klasse_connect_private.automation_enqueue(p_school uuid,p_event text,p_sources uuid[])
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE m klasse_connect_private.school_modem%ROWTYPE; e klasse_connect_private.sms_event_catalog%ROWTYPE;
 s uuid; r record; j uuid;
 n timestamptz:=statement_timestamp(); d date:=(n AT TIME ZONE 'Africa/Luanda')::date;
 added integer:=0; skipped integer:=0; budget integer;
BEGIN
 IF p_school IS NULL OR p_event IS NULL OR p_sources IS NULL OR cardinality(p_sources) NOT BETWEEN 1 AND 100
 THEN RAISE EXCEPTION 'INVALID_BATCH' USING ERRCODE='22023'; END IF;
 SELECT * INTO m FROM klasse_connect_private.school_modem WHERE escola_id=p_school FOR UPDATE;
 IF NOT FOUND OR NOT m.automation_enabled THEN RETURN jsonb_build_object('queued',0,'skipped',cardinality(p_sources)); END IF;
 SELECT * INTO e FROM klasse_connect_private.sms_event_catalog WHERE key=p_event AND implemented;
 IF NOT FOUND OR NOT EXISTS(SELECT 1 FROM klasse_connect_private.sms_event_preferences WHERE escola_id=p_school AND event_key=p_event AND enabled)
 THEN RETURN jsonb_build_object('queued',0,'skipped',cardinality(p_sources)); END IF;
 budget:=klasse_connect_private.sms_event_budget(p_school,d,p_event);
 FOR s IN SELECT DISTINCT x FROM unnest(p_sources) x WHERE x IS NOT NULL ORDER BY x LOOP
   IF budget=0 THEN skipped:=skipped+1; CONTINUE; END IF;
   SELECT * INTO r FROM klasse_connect_private.automation_dispatch_recipient(p_school,p_event,s);
   IF NOT FOUND OR r.phone IS NULL THEN skipped:=skipped+1; CONTINUE; END IF;
   IF EXISTS(SELECT 1 FROM klasse_connect_private.sms_outbox o WHERE o.escola_id=p_school AND (
      (o.origin_kind='automation' AND o.automation_event=p_event AND (o.automation_source=s OR (o.destination=r.phone AND o.origin_day=d)))
      OR (p_event='tuition.overdue' AND o.origin_kind='finance_charge' AND o.origin_aluno=r.aluno_id AND o.origin_day=d)))
   THEN skipped:=skipped+1; CONTINUE; END IF;
   j:=public.klasse_sms_enqueue(p_school,gen_random_uuid(),r.phone,e.body,least(n+interval '6 hours',((d+1)::timestamp AT TIME ZONE 'Africa/Luanda')));
   UPDATE klasse_connect_private.sms_outbox SET origin_kind='automation',origin_aluno=r.aluno_id,origin_candidatura=r.candidatura_id,origin_professor=r.professor_id,origin_day=d,
      automation_event=p_event,automation_source=s,automation_basis='school_policy'
   WHERE escola_id=p_school AND id=j;
   added:=added+1;budget:=budget-1;
 END LOOP;
 RETURN jsonb_build_object('queued',added,'skipped',skipped);
END $$;


-- Candidate remains unavailable outside disposable tests until homologated.
COMMIT;
