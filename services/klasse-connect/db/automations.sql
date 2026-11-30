-- Candidate after integrations.sql; no production activation.
BEGIN;
ALTER TABLE klasse_connect_private.school_modem ADD COLUMN automation_enabled boolean NOT NULL DEFAULT false;
-- Optional pilot reserve; configured by platform only, no implicit quota increase.
ALTER TABLE klasse_connect_private.school_modem ADD COLUMN automation_priority_reserve_percent smallint NOT NULL DEFAULT 0 CHECK(automation_priority_reserve_percent BETWEEN 0 AND 50);
ALTER TABLE klasse_connect_private.school_modem ADD COLUMN automation_daily_ceiling integer DEFAULT NULL CHECK(automation_daily_ceiling IS NULL OR automation_daily_ceiling>0);
ALTER TABLE klasse_connect_private.school_modem ADD COLUMN automation_daily_limit integer DEFAULT NULL CHECK(automation_daily_limit IS NULL OR automation_daily_limit>0);
CREATE TABLE klasse_connect_private.sms_event_catalog (
 key text PRIMARY KEY, category text NOT NULL, label text NOT NULL, body text NOT NULL CHECK(char_length(body) BETWEEN 1 AND 70),
 implemented boolean NOT NULL DEFAULT false
);
INSERT INTO klasse_connect_private.sms_event_catalog(key,category,label,body,implemented) VALUES
('tuition.due_3d','financeiro','Propina vence em 3 dias','KLASSE: a propina vence em 3 dias. Consulte o portal.',true),
('tuition.overdue','financeiro','Propina em atraso','KLASSE: consulte a situação financeira no portal da escola.',true),
('payment.confirmed','financeiro','Pagamento confirmado','KLASSE: pagamento confirmado. Consulte o portal.',false),
('receipt.available','financeiro','Recibo disponível','KLASSE: o recibo está disponível no portal.',false),
('attendance.absence','academico','Falta registada','KLASSE: consulte a frequência no portal da escola.',false),
('attendance.limit','academico','Limite de faltas','KLASSE: consulte a frequência no portal da escola.',false),
('exam.scheduled','academico','Avaliação agendada','KLASSE: consulte o calendário de avaliações no portal.',false),
('results.published','academico','Resultados publicados','KLASSE: consulte os resultados no portal da escola.',false),
('admission.decision','secretaria','Decisão de candidatura','KLASSE: consulte o estado da candidatura no portal.',false),
('admission.documents','secretaria','Pendência documental','KLASSE: consulte a documentação da candidatura.',false),
('enrollment.confirmed','secretaria','Matrícula confirmada','KLASSE: matrícula confirmada. Consulte o portal.',false),
('enrollment.renewal','secretaria','Rematrícula disponível','KLASSE: consulte a renovação de matrícula no portal.',false),
('document.available','secretaria','Documento disponível','KLASSE: consulte os seus documentos no portal.',false),
('calendar.changed','operacional','Alteração de calendário','KLASSE: consulte o calendário da escola.',false),
('schedule.changed','operacional','Alteração de horário','KLASSE: consulte o horário actualizado no portal.',false),
('announcement.published','operacional','Comunicado publicado','KLASSE: novo comunicado da escola. Consulte o portal.',false),
('scholarship.changed','secretaria','Bolsa actualizada','KLASSE: consulte a situação da bolsa no portal.',false),
('teacher.assignment','operacional','Atribuição docente','KLASSE: consulte as suas atribuições no portal.',false),
('review.decision','academico','Decisão de reapreciação','KLASSE: consulte o estado do pedido no portal.',false),
('service.completed','secretaria','Pedido concluído','KLASSE: consulte o estado do pedido no portal.',false);
CREATE TABLE klasse_connect_private.sms_event_preferences (
 escola_id uuid NOT NULL REFERENCES public.escolas(id) ON DELETE CASCADE,
 event_key text NOT NULL REFERENCES klasse_connect_private.sms_event_catalog(key),
 enabled boolean NOT NULL DEFAULT false, updated_at timestamptz NOT NULL DEFAULT now(),
 updated_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
 PRIMARY KEY(escola_id,event_key)
);
-- Only independently collected/documented opt-in may be provisioned by trusted service.
-- No implicit opt-in, no arbitrary phone argument; bound to current guardian contact.
CREATE TABLE klasse_connect_private.sms_guardian_consent (
 escola_id uuid NOT NULL REFERENCES public.escolas(id) ON DELETE CASCADE,
 aluno_id uuid NOT NULL, phone text NOT NULL CHECK(phone ~ '^\+2449[0-9]{8}$'),
 evidence_id uuid NOT NULL, recorded_at timestamptz NOT NULL, expires_at timestamptz NOT NULL,
 revoked_at timestamptz,
 PRIMARY KEY(escola_id,aluno_id),
 CHECK(expires_at>recorded_at)
);
-- Immutable evidence-use tombstones prevent reactivation with any previously used consent.
CREATE TABLE klasse_connect_private.sms_consent_evidence_used (
 escola_id uuid NOT NULL REFERENCES public.escolas(id) ON DELETE CASCADE,
 evidence_id uuid NOT NULL,
 PRIMARY KEY(escola_id,evidence_id)
);
ALTER TABLE klasse_connect_private.sms_consent_evidence_used ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE klasse_connect_private.sms_consent_evidence_used FROM PUBLIC,anon,authenticated,service_role;
ALTER TABLE klasse_connect_private.sms_event_catalog ENABLE ROW LEVEL SECURITY;
ALTER TABLE klasse_connect_private.sms_event_preferences ENABLE ROW LEVEL SECURITY;
ALTER TABLE klasse_connect_private.sms_guardian_consent ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE klasse_connect_private.sms_event_catalog,klasse_connect_private.sms_event_preferences,klasse_connect_private.sms_guardian_consent FROM PUBLIC,anon,authenticated,service_role;
ALTER TABLE klasse_connect_private.sms_outbox ADD COLUMN automation_event text REFERENCES klasse_connect_private.sms_event_catalog(key);
-- Assign from the single event policy at every producer's origin-binding UPDATE.
-- Manual/test traffic keeps normal FIFO; already leased/sending jobs are never preempted.
CREATE FUNCTION klasse_connect_private.assign_sms_dispatch_priority()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 NEW.dispatch_priority:=CASE WHEN NEW.origin_kind='automation' THEN coalesce(klasse_connect_private.sms_signal_priority(NEW.automation_event),5) ELSE 5 END;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION klasse_connect_private.assign_sms_dispatch_priority() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER sms_dispatch_priority BEFORE INSERT OR UPDATE OF origin_kind,automation_event,dispatch_priority ON klasse_connect_private.sms_outbox
 FOR EACH ROW EXECUTE FUNCTION klasse_connect_private.assign_sms_dispatch_priority();
ALTER TABLE klasse_connect_private.sms_outbox ADD COLUMN automation_source uuid;
-- School policy is an operational authorization basis, NOT individual consent.
CREATE TABLE klasse_connect_private.sms_contact_opt_out (
 escola_id uuid NOT NULL REFERENCES public.escolas(id) ON DELETE CASCADE,
 subject_kind text NOT NULL CHECK(subject_kind IN ('student','candidate')),
 subject_id uuid NOT NULL,
 refused_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(escola_id,subject_kind,subject_id)
);
ALTER TABLE klasse_connect_private.sms_contact_opt_out ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE klasse_connect_private.sms_contact_opt_out FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION klasse_connect_private.student_sms_policy_allowed(p_school uuid,p_student uuid,p_phone text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT EXISTS(SELECT 1 FROM public.alunos a WHERE a.escola_id=p_school AND a.id=p_student
 AND to_jsonb(a)->>'deleted_at' IS NULL
 AND klasse_connect_private.angola_mobile(a.telefone_responsavel)=p_phone)
 AND NOT EXISTS(SELECT 1 FROM klasse_connect_private.sms_contact_opt_out x
 WHERE x.escola_id=p_school AND x.subject_kind='student' AND x.subject_id=p_student)
 AND NOT EXISTS(SELECT 1 FROM klasse_connect_private.sms_guardian_consent x
 WHERE x.escola_id=p_school AND x.aluno_id=p_student AND x.revoked_at IS NOT NULL);
$$;
REVOKE ALL ON FUNCTION klasse_connect_private.student_sms_policy_allowed(uuid,uuid,text) FROM PUBLIC,anon,authenticated,service_role;

ALTER TABLE klasse_connect_private.sms_outbox ADD COLUMN automation_consent_evidence uuid;
ALTER TABLE klasse_connect_private.sms_outbox ADD COLUMN automation_basis text;
ALTER TABLE klasse_connect_private.sms_outbox ADD CONSTRAINT sms_automation_basis_contract CHECK (
 CASE WHEN origin_kind='automation' THEN
 (automation_event IS NOT NULL AND automation_source IS NOT NULL AND automation_basis='school_policy' AND automation_consent_evidence IS NULL) IS TRUE
 ELSE automation_event IS NULL AND automation_source IS NULL AND automation_basis IS NULL AND automation_consent_evidence IS NULL END
);
CREATE UNIQUE INDEX sms_automation_source_unique ON klasse_connect_private.sms_outbox(escola_id,automation_event,automation_source) WHERE origin_kind='automation';
CREATE UNIQUE INDEX sms_automation_phone_event_day ON klasse_connect_private.sms_outbox(escola_id,destination,automation_event,origin_day) WHERE origin_kind='automation';
CREATE INDEX sms_automation_day ON klasse_connect_private.sms_outbox(escola_id,origin_day) WHERE origin_kind='automation';

-- Optional school-defined spending guard. NULL means no commercial quota.
-- This helper is extended after manual audience staging is installed.
CREATE FUNCTION klasse_connect_private.sms_used_on_day(p_school uuid,p_day date)
RETURNS bigint LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT count(*) FROM klasse_connect_private.sms_outbox o WHERE o.escola_id=p_school
 AND o.origin_kind IN ('automation','manual','finance_charge') AND o.origin_day=p_day
$$;
REVOKE ALL ON FUNCTION klasse_connect_private.sms_used_on_day(uuid,date) FROM PUBLIC,anon,authenticated,service_role;
CREATE FUNCTION klasse_connect_private.sms_school_remaining(p_school uuid,p_day date)
RETURNS integer LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT CASE WHEN m.automation_daily_limit IS NULL THEN NULL
 ELSE greatest(0,m.automation_daily_limit-klasse_connect_private.sms_used_on_day(p_school,p_day))::int END
 FROM klasse_connect_private.school_modem m WHERE m.escola_id=p_school
$$;
REVOKE ALL ON FUNCTION klasse_connect_private.sms_school_remaining(uuid,date) FROM PUBLIC,anon,authenticated,service_role;
-- Existing bounded discovery consumers expect an integer. MAX_INT is only
-- the internal unlimited sentinel, never a school quota or UI value.
CREATE FUNCTION klasse_connect_private.sms_daily_budget(p_school uuid,p_day date)
RETURNS integer LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT CASE WHEN EXISTS(SELECT 1 FROM klasse_connect_private.school_modem m WHERE m.escola_id=p_school AND m.automation_enabled)
 THEN coalesce(klasse_connect_private.sms_school_remaining(p_school,p_day),2147483647) ELSE 0 END
$$;
REVOKE ALL ON FUNCTION klasse_connect_private.sms_daily_budget(uuid,date) FROM PUBLIC,anon,authenticated,service_role;
CREATE FUNCTION klasse_connect_private.sms_event_budget(p_school uuid,p_day date,p_event text)
RETURNS integer LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT klasse_connect_private.sms_daily_budget(p_school,p_day)
$$;
REVOKE ALL ON FUNCTION klasse_connect_private.sms_event_budget(uuid,date,text) FROM PUBLIC,anon,authenticated,service_role;
CREATE FUNCTION public.klasse_sms_set_priority_reserve(p_school uuid,p_percent integer)
RETURNS boolean LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
BEGIN
 IF p_percent IS DISTINCT FROM 0 THEN RAISE EXCEPTION 'INVALID_PRIORITY_RESERVE' USING ERRCODE='22023'; END IF;
 UPDATE klasse_connect_private.school_modem SET automation_priority_reserve_percent=p_percent WHERE escola_id=p_school;
 RETURN FOUND;
END $$;
REVOKE ALL ON FUNCTION public.klasse_sms_set_priority_reserve(uuid,integer) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.klasse_sms_set_priority_reserve(uuid,integer) TO service_role;

CREATE FUNCTION klasse_connect_private.set_automation_daily_limit(p_school uuid,p_limit integer)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE m klasse_connect_private.school_modem%ROWTYPE;
BEGIN
 PERFORM klasse_connect_private.manage(p_school,'list',NULL,NULL);
 SELECT * INTO m FROM klasse_connect_private.school_modem WHERE escola_id=p_school FOR UPDATE;
 IF NOT FOUND OR (p_limit IS NOT NULL AND p_limit<1) THEN
  RAISE EXCEPTION 'INVALID_DAILY_LIMIT' USING ERRCODE='22023';
 END IF;
 UPDATE klasse_connect_private.school_modem SET automation_daily_limit=p_limit WHERE escola_id=p_school;
 RETURN jsonb_build_object('daily_limit',p_limit);
END $$;
REVOKE ALL ON FUNCTION klasse_connect_private.set_automation_daily_limit(uuid,integer) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION klasse_connect_private.set_automation_daily_limit(uuid,integer) TO authenticated;
CREATE FUNCTION public.klasse_sms_set_daily_limit(p_school uuid,p_limit integer)
RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path='' AS $$
 SELECT klasse_connect_private.set_automation_daily_limit(p_school,p_limit);
$$;
REVOKE ALL ON FUNCTION public.klasse_sms_set_daily_limit(uuid,integer) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.klasse_sms_set_daily_limit(uuid,integer) TO authenticated;

CREATE FUNCTION klasse_connect_private.automation_settings(p_school uuid,p_event text DEFAULT NULL,p_enabled boolean DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE result jsonb; m klasse_connect_private.school_modem%ROWTYPE;
BEGIN
 PERFORM klasse_connect_private.manage(p_school,'list',NULL,NULL);
 IF p_event IS NOT NULL THEN
   SELECT * INTO m FROM klasse_connect_private.school_modem WHERE escola_id=p_school FOR UPDATE;
   IF NOT FOUND OR p_enabled IS NULL OR NOT EXISTS(SELECT 1 FROM klasse_connect_private.sms_event_catalog WHERE key=p_event AND implemented)
     THEN RAISE EXCEPTION 'EVENT_UNAVAILABLE' USING ERRCODE='22023'; END IF;
   INSERT INTO klasse_connect_private.sms_event_preferences(escola_id,event_key,enabled,updated_by)
    VALUES(p_school,p_event,p_enabled,auth.uid())
    ON CONFLICT(escola_id,event_key) DO UPDATE SET enabled=excluded.enabled,updated_at=clock_timestamp(),updated_by=excluded.updated_by;
 END IF;
 SELECT coalesce(jsonb_agg(jsonb_build_object('key',c.key,'category',c.category,'label',c.label,'implemented',c.implemented,'enabled',coalesce(p.enabled,false)) ORDER BY c.category,c.key),'[]'::jsonb)
 INTO result FROM klasse_connect_private.sms_event_catalog c LEFT JOIN klasse_connect_private.sms_event_preferences p ON p.event_key=c.key AND p.escola_id=p_school;
 SELECT * INTO m FROM klasse_connect_private.school_modem WHERE escola_id=p_school;
 RETURN jsonb_build_object('pilot_enabled',coalesce(m.automation_enabled,false),'events',result,
 'daily_limit',m.automation_daily_limit,'daily_ceiling',m.automation_daily_ceiling,
 'used_today',klasse_connect_private.sms_used_on_day(p_school,(statement_timestamp() AT TIME ZONE 'Africa/Luanda')::date));
END $$;
REVOKE ALL ON FUNCTION klasse_connect_private.automation_settings(uuid,text,boolean) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION klasse_connect_private.automation_settings(uuid,text,boolean) TO authenticated;
CREATE FUNCTION public.klasse_sms_automation_settings(p_school uuid,p_event text DEFAULT NULL,p_enabled boolean DEFAULT NULL)
RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path='' AS $$
 SELECT klasse_connect_private.automation_settings(p_school,p_event,p_enabled);
$$;
REVOKE ALL ON FUNCTION public.klasse_sms_automation_settings(uuid,text,boolean) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.klasse_sms_automation_settings(uuid,text,boolean) TO authenticated;

-- Trusted ingestion of evidence, never a public human or device endpoint.
CREATE FUNCTION klasse_connect_private.record_sms_consent(p_school uuid,p_aluno uuid,p_evidence uuid,p_expires timestamptz,p_revoke boolean)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE n timestamptz:=clock_timestamp(); phone_value text;
BEGIN
 PERFORM 1 FROM klasse_connect_private.school_modem WHERE escola_id=p_school FOR UPDATE;
 IF NOT FOUND OR p_aluno IS NULL OR p_revoke IS NULL THEN RETURN false; END IF;
 IF p_revoke THEN
   IF NOT EXISTS(SELECT 1 FROM public.alunos WHERE id=p_aluno AND escola_id=p_school) THEN RETURN false; END IF;
   INSERT INTO klasse_connect_private.sms_contact_opt_out(escola_id,subject_kind,subject_id)
   VALUES(p_school,'student',p_aluno) ON CONFLICT DO NOTHING;
   UPDATE klasse_connect_private.sms_guardian_consent SET revoked_at=n WHERE escola_id=p_school AND aluno_id=p_aluno AND revoked_at IS NULL;
   RETURN true;
 END IF;
 SELECT klasse_connect_private.angola_mobile(telefone_responsavel) INTO phone_value FROM public.alunos WHERE id=p_aluno AND escola_id=p_school;
 IF phone_value IS NULL OR p_evidence IS NULL OR p_expires IS NULL OR p_expires<=n OR p_expires>n+interval '365 days' THEN RETURN false; END IF;
 INSERT INTO klasse_connect_private.sms_consent_evidence_used(escola_id,evidence_id)
 VALUES(p_school,p_evidence) ON CONFLICT DO NOTHING;
 IF NOT FOUND THEN RETURN false; END IF;
 INSERT INTO klasse_connect_private.sms_guardian_consent AS c(escola_id,aluno_id,phone,evidence_id,recorded_at,expires_at)
 VALUES(p_school,p_aluno,phone_value,p_evidence,n,p_expires)
 ON CONFLICT(escola_id,aluno_id) DO UPDATE SET phone=excluded.phone,evidence_id=excluded.evidence_id,recorded_at=excluded.recorded_at,expires_at=excluded.expires_at,revoked_at=NULL
 WHERE c.evidence_id<>excluded.evidence_id;
 IF NOT FOUND THEN RETURN false; END IF;
 DELETE FROM klasse_connect_private.sms_contact_opt_out
 WHERE escola_id=p_school AND subject_kind='student' AND subject_id=p_aluno;
 RETURN true;
END $$;
REVOKE ALL ON FUNCTION klasse_connect_private.record_sms_consent(uuid,uuid,uuid,timestamptz,boolean) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION klasse_connect_private.record_sms_consent(uuid,uuid,uuid,timestamptz,boolean) TO service_role;
CREATE FUNCTION public.klasse_sms_record_consent(p_school uuid,p_aluno uuid,p_evidence uuid,p_expires timestamptz,p_revoke boolean)
RETURNS boolean LANGUAGE sql SECURITY INVOKER SET search_path='' AS $$
 SELECT klasse_connect_private.record_sms_consent(p_school,p_aluno,p_evidence,p_expires,p_revoke);
$$;
REVOKE ALL ON FUNCTION public.klasse_sms_record_consent(uuid,uuid,uuid,timestamptz,boolean) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.klasse_sms_record_consent(uuid,uuid,uuid,timestamptz,boolean) TO service_role;

-- Explicit adapter registry: unsupported events cannot produce a recipient.
CREATE FUNCTION klasse_connect_private.automation_source(p_school uuid,p_event text,p_source uuid)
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
 AND p.effective_from<=(statement_timestamp() AT TIME ZONE 'Africa/Luanda')::date AND (p.effective_until IS NULL OR p.effective_until>=(statement_timestamp() AT TIME ZONE 'Africa/Luanda')::date));
$$;
REVOKE ALL ON FUNCTION klasse_connect_private.automation_source(uuid,text,uuid) FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION klasse_connect_private.automation_still_valid(p_school uuid,p_job uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT EXISTS(SELECT 1 FROM klasse_connect_private.sms_outbox o
 JOIN klasse_connect_private.school_modem m ON m.escola_id=o.escola_id AND m.automation_enabled
 JOIN klasse_connect_private.sms_event_catalog e ON e.key=o.automation_event AND e.implemented
 JOIN klasse_connect_private.sms_event_preferences p ON p.escola_id=o.escola_id AND p.event_key=e.key AND p.enabled
 CROSS JOIN LATERAL klasse_connect_private.automation_source(o.escola_id,e.key,o.automation_source) s
 WHERE o.escola_id=p_school AND o.id=p_job AND o.origin_kind='automation' AND o.automation_basis='school_policy' AND s.aluno_id=o.origin_aluno AND s.phone=o.destination
 AND klasse_connect_private.student_sms_policy_allowed(o.escola_id,s.aluno_id,s.phone));
$$;
REVOKE ALL ON FUNCTION klasse_connect_private.automation_still_valid(uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION klasse_connect_private.automation_still_valid(uuid,uuid) TO service_role;

-- One bounded producer per verified school; never trust payload phone/body.
-- No trigger on generic eventos; callers pass only source identifiers.
CREATE FUNCTION klasse_connect_private.automation_enqueue(p_school uuid,p_event text,p_sources uuid[])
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
   SELECT * INTO r FROM klasse_connect_private.automation_source(p_school,p_event,s);
   IF NOT FOUND OR r.phone IS NULL THEN skipped:=skipped+1; CONTINUE; END IF;
   IF NOT klasse_connect_private.student_sms_policy_allowed(p_school,r.aluno_id,r.phone) OR EXISTS(SELECT 1 FROM klasse_connect_private.sms_outbox o WHERE o.escola_id=p_school AND (
      (o.origin_kind='automation' AND o.automation_event=p_event AND (o.automation_source=s OR (o.destination=r.phone AND o.origin_day=d)))
      OR (p_event='tuition.overdue' AND o.origin_kind='finance_charge' AND o.origin_aluno=r.aluno_id AND o.origin_day=d)))
   THEN skipped:=skipped+1; CONTINUE; END IF;
   j:=public.klasse_sms_enqueue(p_school,gen_random_uuid(),r.phone,e.body,least(n+interval '6 hours',((d+1)::timestamp AT TIME ZONE 'Africa/Luanda')));
   UPDATE klasse_connect_private.sms_outbox SET origin_kind='automation',origin_aluno=r.aluno_id,origin_day=d,
      automation_event=p_event,automation_source=s,automation_basis='school_policy'
   WHERE escola_id=p_school AND id=j;
   added:=added+1;budget:=budget-1;
 END LOOP;
 RETURN jsonb_build_object('queued',added,'skipped',skipped);
END $$;
REVOKE ALL ON FUNCTION klasse_connect_private.automation_enqueue(uuid,text,uuid[]) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION klasse_connect_private.automation_enqueue(uuid,text,uuid[]) TO service_role;
CREATE FUNCTION public.klasse_sms_automation_enqueue(p_school uuid,p_event text,p_sources uuid[])
RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path='' AS $$
 SELECT klasse_connect_private.automation_enqueue(p_school,p_event,p_sources);
$$;
REVOKE ALL ON FUNCTION public.klasse_sms_automation_enqueue(uuid,text,uuid[]) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.klasse_sms_automation_enqueue(uuid,text,uuid[]) TO service_role;
COMMIT;
