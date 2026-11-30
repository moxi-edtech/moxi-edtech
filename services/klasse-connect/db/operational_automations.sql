-- Candidate after automations.sql. Capture committed canonical transitions only.
BEGIN;
CREATE TABLE klasse_connect_private.sms_source_signals (
 escola_id uuid NOT NULL REFERENCES public.escolas(id) ON DELETE CASCADE,
 event_key text NOT NULL REFERENCES klasse_connect_private.sms_event_catalog(key),
 source_id uuid NOT NULL,
 captured_at timestamptz NOT NULL,
 processed_at timestamptz,
 attempts smallint NOT NULL DEFAULT 0 CHECK(attempts BETWEEN 0 AND 5),
 next_attempt_at timestamptz,
 outcome text CHECK(outcome IN ('queued','suppressed','expired','failed')),
 last_sqlstate text CHECK(last_sqlstate ~ '^[0-9A-Z]{5}$'),
 PRIMARY KEY(escola_id,event_key,source_id)
);
ALTER TABLE klasse_connect_private.sms_source_signals ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE klasse_connect_private.sms_source_signals FROM PUBLIC,anon,authenticated,service_role;
CREATE INDEX sms_source_pending_idx ON klasse_connect_private.sms_source_signals(escola_id,captured_at,event_key,source_id) WHERE processed_at IS NULL;

-- Durable fallback only for an event actually observed and authorized at capture.
-- The original timestamp and versioned source identifier are never regenerated.
CREATE TABLE klasse_connect_private.sms_capture_recovery (
 escola_id uuid NOT NULL REFERENCES public.escolas(id) ON DELETE CASCADE,
 event_key text NOT NULL REFERENCES klasse_connect_private.sms_event_catalog(key),
 source_id uuid NOT NULL,
 entity_id uuid,
 source_version text,
 CHECK((entity_id IS NULL)=(source_version IS NULL)),
 session_id uuid,
 turma_id uuid,
 matricula_id uuid,
 offering_id uuid,
 professor_id uuid,
 CHECK(entity_id IS NULL OR event_key IN ('admission.decision','admission.documents','scholarship.changed','teacher.assignment','exam.scheduled','results.published','review.decision','schedule.changed','calendar.changed','announcement.published')),
 CHECK(session_id IS NULL OR entity_id IS NOT NULL AND event_key IN ('exam.scheduled','results.published','review.decision','schedule.changed','calendar.changed','announcement.published')),
 CHECK(professor_id IS NULL OR entity_id IS NOT NULL AND event_key='teacher.assignment'),
 CHECK((event_key='teacher.assignment' AND entity_id IS NOT NULL)=(professor_id IS NOT NULL)),
 captured_at timestamptz NOT NULL,
 attempts smallint NOT NULL DEFAULT 0 CHECK(attempts BETWEEN 0 AND 5),
 next_attempt_at timestamptz NOT NULL,
 last_sqlstate text NOT NULL CHECK(last_sqlstate ~ '^[0-9A-Z]{5}$'),
 PRIMARY KEY(escola_id,event_key,source_id)
);
ALTER TABLE klasse_connect_private.sms_capture_recovery ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE klasse_connect_private.sms_capture_recovery FROM PUBLIC,anon,authenticated,service_role;
CREATE INDEX sms_capture_recovery_ready_idx ON klasse_connect_private.sms_capture_recovery(escola_id,next_attempt_at,captured_at) WHERE attempts<5;
CREATE UNIQUE INDEX sms_capture_recovery_entity_idx ON klasse_connect_private.sms_capture_recovery(escola_id,event_key,entity_id) WHERE entity_id IS NOT NULL;
-- Only callable by the canonical source triggers (owner); no payload, phone or body.
CREATE FUNCTION klasse_connect_private.capture_sms_signal(p_school uuid,p_event text,p_source uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE n timestamptz:=clock_timestamp(); err text;
BEGIN
 IF p_source IS NULL OR NOT EXISTS(
 SELECT 1 FROM klasse_connect_private.school_modem m JOIN klasse_connect_private.sms_event_preferences p
 ON p.escola_id=m.escola_id AND p.event_key=p_event AND p.enabled
 JOIN klasse_connect_private.sms_event_catalog c ON c.key=p.event_key AND c.implemented
 WHERE m.escola_id=p_school AND m.automation_enabled) THEN RETURN; END IF;
 BEGIN
 INSERT INTO klasse_connect_private.sms_source_signals AS s(escola_id,event_key,source_id,captured_at)
 VALUES(p_school,p_event,p_source,n)
 ON CONFLICT(escola_id,event_key,source_id) DO UPDATE SET captured_at=excluded.captured_at,processed_at=NULL,attempts=0,next_attempt_at=NULL,outcome=NULL,last_sqlstate=NULL
 WHERE p_event='attendance.limit' AND s.processed_at IS NOT NULL
 AND NOT EXISTS(SELECT 1 FROM klasse_connect_private.sms_outbox o WHERE o.escola_id=p_school AND o.origin_kind='automation'
 AND o.automation_event=p_event AND o.automation_source=p_source);
 EXCEPTION WHEN OTHERS THEN
  GET STACKED DIAGNOSTICS err=RETURNED_SQLSTATE;
  INSERT INTO klasse_connect_private.sms_capture_recovery(escola_id,event_key,source_id,captured_at,next_attempt_at,last_sqlstate)
   VALUES(p_school,p_event,p_source,n,n,err)
   ON CONFLICT(escola_id,event_key,source_id) DO NOTHING;
  PERFORM klasse_connect_private.record_sms_prequeue_fault(p_school,CASE
    WHEN p_event IN ('attendance.absence','attendance.limit') THEN 'attendance.capture'
    WHEN p_event IN ('admission.decision','admission.documents') THEN 'admission.capture'
    WHEN p_event IN ('document.available','service.completed') THEN 'secretary.document'
    ELSE p_event END,'capture',err);
 END;
END $$;
REVOKE ALL ON FUNCTION klasse_connect_private.capture_sms_signal(uuid,text,uuid) FROM PUBLIC,anon,authenticated,service_role;

-- Bounded recovery before normal drain. Never recreates an already captured signal.
-- Expired, disabled or no-longer-implemented sources cannot be revived.
CREATE FUNCTION klasse_connect_private.recover_sms_captures(p_school uuid)
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE r record; n timestamptz:=clock_timestamp(); total integer:=0; err text;
BEGIN
 PERFORM 1 FROM klasse_connect_private.school_modem WHERE escola_id=p_school FOR UPDATE;
 IF NOT FOUND THEN RETURN 0; END IF;
 FOR r IN SELECT * FROM klasse_connect_private.sms_capture_recovery
  WHERE escola_id=p_school AND attempts<5 AND next_attempt_at<=n
  ORDER BY next_attempt_at,captured_at,event_key,source_id LIMIT 10 FOR UPDATE SKIP LOCKED LOOP
  IF r.captured_at<=n-interval '6 hours' OR (r.captured_at AT TIME ZONE 'Africa/Luanda')::date<>(n AT TIME ZONE 'Africa/Luanda')::date
   OR NOT EXISTS(SELECT 1 FROM klasse_connect_private.school_modem m JOIN klasse_connect_private.sms_event_preferences p
      ON p.escola_id=m.escola_id AND p.event_key=r.event_key AND p.enabled
      JOIN klasse_connect_private.sms_event_catalog e ON e.key=p.event_key AND e.implemented
      WHERE m.escola_id=p_school AND m.automation_enabled)
  THEN
   DELETE FROM klasse_connect_private.sms_capture_recovery WHERE escola_id=p_school AND event_key=r.event_key AND source_id=r.source_id;
   CONTINUE;
  END IF;
  BEGIN
   -- Audience recovery must not expand a newer publication or a different scope.
   IF r.session_id IS NOT NULL THEN
    IF EXISTS(SELECT 1 FROM klasse_connect_private.sms_audience_source(p_school,r.event_key,r.entity_id) s
     WHERE s.source_version=r.source_version AND s.session_id=r.session_id
      AND s.turma_id IS NOT DISTINCT FROM r.turma_id AND s.matricula_id IS NOT DISTINCT FROM r.matricula_id
      AND s.offering_id IS NOT DISTINCT FROM r.offering_id) THEN
     INSERT INTO klasse_connect_private.sms_audience_batches(id,escola_id,event_key,entity_id,source_version,session_id,turma_id,matricula_id,offering_id,captured_at,expires_at)
      VALUES(r.source_id,p_school,r.event_key,r.entity_id,r.source_version,r.session_id,r.turma_id,r.matricula_id,r.offering_id,r.captured_at,
       least(r.captured_at+interval '6 hours',(((r.captured_at AT TIME ZONE 'Africa/Luanda')::date+1)::timestamp AT TIME ZONE 'Africa/Luanda')))
      ON CONFLICT DO NOTHING;
    END IF;
    DELETE FROM klasse_connect_private.sms_capture_recovery WHERE escola_id=p_school AND event_key=r.event_key AND source_id=r.source_id;
    total:=total+1;
    CONTINUE;
   END IF;
   -- Teacher identity and original assignment scope must still match.
   IF r.professor_id IS NOT NULL THEN
    IF EXISTS(SELECT 1 FROM public.turma_disciplinas td WHERE td.escola_id=p_school AND td.id=r.entity_id AND td.professor_id=r.professor_id
      AND md5(jsonb_build_array(td.professor_id,td.turma_id,td.curso_matriz_id)::text)=r.source_version) THEN
     INSERT INTO klasse_connect_private.sms_teacher_assignments(id,escola_id,turma_disciplina_id,professor_id,captured_at)
      VALUES(r.source_id,p_school,r.entity_id,r.professor_id,r.captured_at) ON CONFLICT DO NOTHING;
    END IF;
    IF NOT EXISTS(SELECT 1 FROM klasse_connect_private.sms_teacher_assignments t
      WHERE t.id=r.source_id AND t.escola_id=p_school AND t.turma_disciplina_id=r.entity_id AND t.professor_id=r.professor_id AND t.invalidated_at IS NULL) THEN
     DELETE FROM klasse_connect_private.sms_capture_recovery WHERE escola_id=p_school AND event_key=r.event_key AND source_id=r.source_id;
     CONTINUE;
    END IF;
   ELSIF r.entity_id IS NOT NULL THEN
    INSERT INTO klasse_connect_private.sms_versioned_occurrences(id,escola_id,event_key,entity_id,source_version)
     VALUES(r.source_id,p_school,r.event_key,r.entity_id,r.source_version) ON CONFLICT DO NOTHING;
    IF NOT EXISTS(SELECT 1 FROM klasse_connect_private.sms_versioned_occurrences v
      WHERE v.id=r.source_id AND v.escola_id=p_school AND v.event_key=r.event_key
       AND v.entity_id=r.entity_id AND v.source_version=r.source_version AND v.invalidated_at IS NULL) THEN
     DELETE FROM klasse_connect_private.sms_capture_recovery WHERE escola_id=p_school AND event_key=r.event_key AND source_id=r.source_id;
     CONTINUE;
    END IF;
   END IF;
   INSERT INTO klasse_connect_private.sms_source_signals AS s(escola_id,event_key,source_id,captured_at)
    VALUES(p_school,r.event_key,r.source_id,r.captured_at)
    ON CONFLICT(escola_id,event_key,source_id) DO UPDATE SET captured_at=excluded.captured_at,processed_at=NULL,attempts=0,next_attempt_at=NULL,outcome=NULL,last_sqlstate=NULL
    WHERE r.event_key='attendance.limit' AND s.processed_at IS NOT NULL AND s.captured_at<excluded.captured_at
    AND NOT EXISTS(SELECT 1 FROM klasse_connect_private.sms_outbox j WHERE j.escola_id=p_school AND j.origin_kind='automation'
     AND j.automation_event=r.event_key AND j.automation_source=r.source_id);
   DELETE FROM klasse_connect_private.sms_capture_recovery WHERE escola_id=p_school AND event_key=r.event_key AND source_id=r.source_id;
   total:=total+1;
  EXCEPTION WHEN OTHERS THEN
   GET STACKED DIAGNOSTICS err=RETURNED_SQLSTATE;
   UPDATE klasse_connect_private.sms_capture_recovery SET attempts=r.attempts+1,last_sqlstate=err,
    next_attempt_at=n+make_interval(secs=>30*(1<<r.attempts))
    WHERE escola_id=p_school AND event_key=r.event_key AND source_id=r.source_id;
  END;
 END LOOP;
 RETURN total;
END $$;
REVOKE ALL ON FUNCTION klasse_connect_private.recover_sms_captures(uuid) FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION klasse_connect_private.capture_payment_sms()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF NEW.status IN ('settled','concluido') AND NEW.aluno_id IS NOT NULL AND NEW.valor_pago>0 THEN
   IF TG_OP='INSERT' THEN
     PERFORM klasse_connect_private.capture_sms_signal(NEW.escola_id,'payment.confirmed',NEW.id);
   ELSIF OLD.status IS DISTINCT FROM NEW.status AND OLD.status NOT IN ('settled','concluido') THEN
     PERFORM klasse_connect_private.capture_sms_signal(NEW.escola_id,'payment.confirmed',NEW.id);
   END IF;
 END IF;
 RETURN NEW;
EXCEPTION WHEN OTHERS THEN
 PERFORM klasse_connect_private.record_sms_prequeue_fault(NEW.escola_id,'payment.confirmed','capture',SQLSTATE);
 RAISE WARNING 'klasse_sms_capture_payment_failed: %',SQLSTATE;
 RETURN NEW;
END $$;
CREATE FUNCTION klasse_connect_private.capture_receipt_sms()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF NEW.tipo::text='recibo' AND NEW.revoked_at IS NULL THEN
   PERFORM klasse_connect_private.capture_sms_signal(NEW.escola_id,'receipt.available',NEW.id);
 END IF;
 RETURN NEW;
EXCEPTION WHEN OTHERS THEN
 PERFORM klasse_connect_private.record_sms_prequeue_fault(NEW.escola_id,'receipt.available','capture',SQLSTATE);
 RAISE WARNING 'klasse_sms_capture_receipt_failed: %',SQLSTATE;
 RETURN NEW;
END $$;
CREATE FUNCTION klasse_connect_private.capture_attendance_sms()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF NEW.status::text<>'falta' OR NEW.data<>(statement_timestamp() AT TIME ZONE 'Africa/Luanda')::date THEN RETURN NEW; END IF;
 IF TG_OP='UPDATE' THEN
   IF OLD.status IS NOT DISTINCT FROM NEW.status THEN RETURN NEW; END IF;
 END IF;
 PERFORM klasse_connect_private.capture_sms_signal(NEW.escola_id,'attendance.absence',NEW.id);
 PERFORM klasse_connect_private.capture_sms_signal(NEW.escola_id,'attendance.limit',NEW.matricula_id);
 RETURN NEW;
EXCEPTION WHEN OTHERS THEN
 PERFORM klasse_connect_private.record_sms_prequeue_fault(NEW.escola_id,'attendance.capture','capture',SQLSTATE);
 RAISE WARNING 'klasse_sms_capture_attendance_failed: %',SQLSTATE;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION klasse_connect_private.capture_payment_sms(),klasse_connect_private.capture_receipt_sms(),klasse_connect_private.capture_attendance_sms() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER klasse_sms_payment_capture AFTER INSERT OR UPDATE OF status ON public.pagamentos FOR EACH ROW EXECUTE FUNCTION klasse_connect_private.capture_payment_sms();
CREATE TRIGGER klasse_sms_receipt_capture AFTER INSERT ON public.documentos_emitidos FOR EACH ROW EXECUTE FUNCTION klasse_connect_private.capture_receipt_sms();
CREATE TRIGGER klasse_sms_attendance_capture AFTER INSERT OR UPDATE OF status ON public.frequencias FOR EACH ROW EXECUTE FUNCTION klasse_connect_private.capture_attendance_sms();


-- Official enrollment activation only, never a pending reservation.
CREATE FUNCTION klasse_connect_private.capture_enrollment_sms()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF NEW.status::text IS DISTINCT FROM 'ativo' OR NEW.ativo IS DISTINCT FROM true OR NEW.aluno_id IS NULL THEN RETURN NEW; END IF;
 IF TG_OP='UPDATE' THEN
   IF OLD.status::text='ativo' AND OLD.ativo IS TRUE THEN RETURN NEW; END IF;
 END IF;
 PERFORM klasse_connect_private.capture_sms_signal(NEW.escola_id,'enrollment.confirmed',NEW.id);
 RETURN NEW;
EXCEPTION WHEN OTHERS THEN
 PERFORM klasse_connect_private.record_sms_prequeue_fault(NEW.escola_id,'enrollment.confirmed','capture',SQLSTATE);
 RAISE WARNING 'klasse_sms_capture_enrollment_failed: %',SQLSTATE;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION klasse_connect_private.capture_enrollment_sms() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER klasse_sms_enrollment_capture AFTER INSERT OR UPDATE OF status,ativo ON public.matriculas FOR EACH ROW EXECUTE FUNCTION klasse_connect_private.capture_enrollment_sms();

-- Receipt eligibility: exact settled service payment, or a simple fully paid
-- mensalidade with a current settled payment and no reversal after issue.
-- Consolidated receipts require per-line validation and are deliberately excluded.
CREATE FUNCTION klasse_connect_private.receipt_sms_valid(p_school uuid,p_doc uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT EXISTS(SELECT 1 FROM public.documentos_emitidos r
 WHERE r.escola_id=p_school AND r.id=p_doc AND r.tipo::text='recibo' AND r.revoked_at IS NULL
 AND CASE WHEN jsonb_typeof(r.dados_snapshot->'itens_pagamento')='array' THEN jsonb_array_length(r.dados_snapshot->'itens_pagamento')<=1
          ELSE NOT (r.dados_snapshot ? 'itens_pagamento') END
 AND (
 (r.mensalidade_id IS NULL AND EXISTS(SELECT 1 FROM public.pagamentos p
  WHERE p.escola_id=r.escola_id AND p.aluno_id=r.aluno_id AND p.id::text=r.dados_snapshot->>'pagamento_id'
  AND p.mensalidade_id IS NULL AND p.status IN ('settled','concluido') AND p.valor_pago>0))
 OR
 (r.mensalidade_id IS NOT NULL AND EXISTS(SELECT 1 FROM public.mensalidades d
  WHERE d.escola_id=r.escola_id AND d.id=r.mensalidade_id AND d.aluno_id=r.aluno_id
  AND d.status::text IN ('pago','paga') AND coalesce(d.valor_previsto,d.valor,0)>0
  AND coalesce(d.valor_pago_total,0)>=coalesce(d.valor_previsto,d.valor,0))
  AND EXISTS(SELECT 1 FROM public.pagamentos p WHERE p.escola_id=r.escola_id AND p.aluno_id=r.aluno_id
    AND p.mensalidade_id=r.mensalidade_id AND p.status IN ('settled','concluido') AND p.valor_pago>0
    AND coalesce(p.settled_at,p.created_at)<=r.created_at
    AND (r.dados_snapshot->>'pagamento_id' IS NULL OR p.id::text=r.dados_snapshot->>'pagamento_id'))
  AND NOT EXISTS(SELECT 1 FROM public.pagamentos p WHERE p.escola_id=r.escola_id AND p.aluno_id=r.aluno_id
    AND p.mensalidade_id=r.mensalidade_id AND p.status IN ('voided','estornado') AND coalesce(p.updated_at,p.created_at)>=r.created_at))
 ));
$$;
REVOKE ALL ON FUNCTION klasse_connect_private.receipt_sms_valid(uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;

-- Same preventive threshold as professor portal, not a legal failure rule.
-- Use current matrícula and exclude approved justifications.
CREATE FUNCTION klasse_connect_private.unexcused_absences(p_school uuid,p_matricula uuid)
RETURNS integer LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT count(*)::integer FROM (
 SELECT 1 FROM public.frequencias f WHERE f.escola_id=p_school AND f.matricula_id=p_matricula
 AND f.status::text='falta' AND f.data<=(statement_timestamp() AT TIME ZONE 'Africa/Luanda')::date
 AND NOT EXISTS(SELECT 1 FROM public.aluno_falta_justificacoes j WHERE j.escola_id=f.escola_id
 AND j.matricula_id=f.matricula_id AND j.frequencia_id=f.id AND j.data_falta=f.data AND j.status='approved')
 LIMIT 3) q;
$$;
REVOKE ALL ON FUNCTION klasse_connect_private.unexcused_absences(uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION klasse_connect_private.operational_sms_source(p_school uuid,p_event text,p_source uuid)
RETURNS TABLE(aluno_id uuid,phone text) LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT a.id,klasse_connect_private.angola_mobile(a.telefone_responsavel)
 FROM klasse_connect_private.sms_source_signals s
 JOIN LATERAL (
   SELECT p.aluno_id FROM public.pagamentos p WHERE p_event='payment.confirmed' AND p.escola_id=p_school AND p.id=p_source
    AND p.status IN ('settled','concluido') AND p.valor_pago>0
   UNION ALL
   SELECT r.aluno_id FROM public.documentos_emitidos r WHERE p_event='receipt.available' AND r.escola_id=p_school AND r.id=p_source
    AND klasse_connect_private.receipt_sms_valid(p_school,r.id)
   UNION ALL
   SELECT m.aluno_id FROM public.frequencias f JOIN public.matriculas m ON m.escola_id=f.escola_id AND m.id=f.matricula_id
   WHERE p_event='attendance.absence' AND f.escola_id=p_school AND f.id=p_source
    AND f.data=(s.captured_at AT TIME ZONE 'Africa/Luanda')::date AND f.status::text='falta'
    AND m.status::text IN ('ativo','ativa','active')
    AND NOT EXISTS(SELECT 1 FROM public.aluno_falta_justificacoes j WHERE j.escola_id=f.escola_id
      AND j.matricula_id=f.matricula_id AND j.frequencia_id=f.id AND j.data_falta=f.data AND j.status='approved')
   UNION ALL
   SELECT m.aluno_id FROM public.matriculas m WHERE p_event='attendance.limit' AND m.escola_id=p_school AND m.id=p_source
    AND m.status::text IN ('ativo','ativa','active')
    AND klasse_connect_private.unexcused_absences(p_school,m.id)>=3
    AND EXISTS(SELECT 1 FROM public.frequencias f WHERE f.escola_id=m.escola_id AND f.matricula_id=m.id
      AND f.data=(s.captured_at AT TIME ZONE 'Africa/Luanda')::date AND f.status::text='falta'
      AND NOT EXISTS(SELECT 1 FROM public.aluno_falta_justificacoes j WHERE j.escola_id=f.escola_id
        AND j.matricula_id=f.matricula_id AND j.frequencia_id=f.id AND j.data_falta=f.data AND j.status='approved'))
   UNION ALL
   SELECT m.aluno_id FROM public.matriculas m WHERE p_event='enrollment.confirmed'
    AND m.escola_id=p_school AND m.id=p_source AND m.status::text='ativo' AND m.ativo IS TRUE
 ) src ON true
 JOIN public.alunos a ON a.escola_id=s.escola_id AND a.id=src.aluno_id
 WHERE s.escola_id=p_school AND s.event_key=p_event AND s.source_id=p_source
 AND s.captured_at>statement_timestamp()-interval '6 hours'
 AND (s.captured_at AT TIME ZONE 'Africa/Luanda')::date=(statement_timestamp() AT TIME ZONE 'Africa/Luanda')::date;
$$;
REVOKE ALL ON FUNCTION klasse_connect_private.operational_sms_source(uuid,text,uuid) FROM PUBLIC,anon,authenticated,service_role;

CREATE OR REPLACE FUNCTION klasse_connect_private.automation_source(p_school uuid,p_event text,p_source uuid)
RETURNS TABLE(aluno_id uuid,phone text) LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT a.id,klasse_connect_private.angola_mobile(a.telefone_responsavel)
 FROM public.mensalidades d JOIN public.alunos a ON a.escola_id=d.escola_id AND a.id=d.aluno_id
 WHERE d.id=p_source AND d.escola_id=p_school
 AND ((p_event='tuition.due_3d' AND d.data_vencimento=(statement_timestamp() AT TIME ZONE 'Africa/Luanda')::date+3)
 OR (p_event='tuition.overdue' AND d.data_vencimento=(statement_timestamp() AT TIME ZONE 'Africa/Luanda')::date-1))
 AND lower(d.status::text) IN ('pendente','pago_parcial') AND coalesce(d.valor_previsto,d.valor,0)>coalesce(d.valor_pago_total,0)
 AND EXISTS(SELECT 1 FROM public.matriculas m WHERE m.escola_id=d.escola_id AND m.aluno_id=a.id AND m.ano_letivo::text=d.ano_letivo
 AND (lower(coalesce(m.status::text,'')) IN ('ativo','ativa','active') OR m.ativo IS TRUE))
 AND EXISTS(SELECT 1 FROM public.school_operating_profiles p WHERE p.school_id=d.escola_id AND p.status='active' AND p.finance_model='tuition'
 AND p.effective_from<=(statement_timestamp() AT TIME ZONE 'Africa/Luanda')::date AND (p.effective_until IS NULL OR p.effective_until>=(statement_timestamp() AT TIME ZONE 'Africa/Luanda')::date))
 UNION ALL
 SELECT o.aluno_id,o.phone FROM klasse_connect_private.operational_sms_source(p_school,p_event,p_source) o
 WHERE p_event IN ('payment.confirmed','receipt.available','attendance.absence','attendance.limit','enrollment.confirmed');
$$;

-- Only the existing authenticated gateway claim calls this, after acquiring
-- school_modem lock. Bounded work; no extra scheduler or polling request.
CREATE FUNCTION klasse_connect_private.drain_sms_signals(p_school uuid)
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE s record; r jsonb; total integer:=0; n timestamptz:=clock_timestamp(); d date:=(n AT TIME ZONE 'Africa/Luanda')::date; err text;
BEGIN
 -- Same lock order as worker claim, including trusted direct invocation.
 PERFORM 1 FROM klasse_connect_private.school_modem WHERE escola_id=p_school FOR UPDATE;
 IF NOT FOUND THEN RETURN 0; END IF;
 PERFORM klasse_connect_private.recover_sms_captures(p_school);
 FOR s IN SELECT event_key,source_id,captured_at,attempts FROM klasse_connect_private.sms_source_signals
 WHERE escola_id=p_school AND processed_at IS NULL AND (next_attempt_at IS NULL OR next_attempt_at<=n)
 ORDER BY klasse_connect_private.sms_signal_priority(event_key),captured_at,event_key,source_id
 LIMIT 20 FOR UPDATE SKIP LOCKED LOOP
   IF s.captured_at<=n-interval '6 hours' OR (s.captured_at AT TIME ZONE 'Africa/Luanda')::date<>d THEN
     UPDATE klasse_connect_private.sms_source_signals SET processed_at=n,outcome='expired'
     WHERE escola_id=p_school AND event_key=s.event_key AND source_id=s.source_id;
     CONTINUE;
   END IF;
   IF klasse_connect_private.sms_event_budget(p_school,d,s.event_key)=0 AND EXISTS(
     SELECT 1 FROM klasse_connect_private.school_modem m WHERE m.escola_id=p_school AND m.automation_enabled) THEN
     UPDATE klasse_connect_private.sms_source_signals SET next_attempt_at=n+interval '5 minutes'
     WHERE escola_id=p_school AND event_key=s.event_key AND source_id=s.source_id;
     CONTINUE;
   END IF;
   BEGIN
     -- The preventive threshold already covers the ordinary absence of the
     -- same enrolment on the same school day. Other students, schools and
     -- distinct business events retain their independent dedup contracts.
     IF s.event_key='attendance.absence' AND EXISTS(
       SELECT 1 FROM public.frequencias f
       JOIN klasse_connect_private.sms_outbox o ON o.escola_id=f.escola_id
        AND o.automation_source=f.matricula_id AND o.automation_event='attendance.limit'
        AND o.origin_kind='automation' AND o.origin_day=d
        AND o.state IN ('queued','leased','sending','accepted','uncertain')
       WHERE f.escola_id=p_school AND f.id=s.source_id AND f.data=d
     ) THEN
       UPDATE klasse_connect_private.sms_source_signals SET processed_at=clock_timestamp(),
        outcome='suppressed',last_sqlstate=NULL,next_attempt_at=NULL
       WHERE escola_id=p_school AND event_key=s.event_key AND source_id=s.source_id;
       CONTINUE;
     END IF;
     r:=klasse_connect_private.automation_enqueue(p_school,s.event_key,ARRAY[s.source_id]);
     UPDATE klasse_connect_private.sms_source_signals SET processed_at=clock_timestamp(),
     outcome=CASE WHEN r->>'queued'='1' THEN 'queued' ELSE 'suppressed' END,last_sqlstate=NULL,next_attempt_at=NULL
     WHERE escola_id=p_school AND event_key=s.event_key AND source_id=s.source_id;
     total:=total+coalesce((r->>'queued')::integer,0);
   EXCEPTION WHEN OTHERS THEN
     GET STACKED DIAGNOSTICS err=RETURNED_SQLSTATE;
     UPDATE klasse_connect_private.sms_source_signals SET attempts=s.attempts+1,last_sqlstate=err,
     next_attempt_at=CASE WHEN s.attempts<4 THEN n+make_interval(secs=>30*(1<<s.attempts)) END,
     processed_at=CASE WHEN s.attempts>=4 THEN n END,
     outcome=CASE WHEN s.attempts>=4 THEN 'failed' END
     WHERE escola_id=p_school AND event_key=s.event_key AND source_id=s.source_id;
   END;
 END LOOP;
 RETURN total;
END $$;
REVOKE ALL ON FUNCTION klasse_connect_private.drain_sms_signals(uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION klasse_connect_private.drain_sms_signals(uuid) TO service_role;
UPDATE klasse_connect_private.sms_event_catalog SET implemented=true WHERE key IN ('payment.confirmed','receipt.available','attendance.absence','attendance.limit','enrollment.confirmed');
UPDATE klasse_connect_private.sms_event_catalog SET label='Aviso preventivo de 3 faltas' WHERE key='attendance.limit';
COMMIT;
