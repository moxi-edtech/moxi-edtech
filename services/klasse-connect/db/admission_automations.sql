-- Candidate after candidate_consent.sql. One queue, two mutually exclusive identities.
BEGIN;
ALTER TABLE klasse_connect_private.sms_outbox ADD COLUMN origin_candidatura uuid;
ALTER TABLE klasse_connect_private.sms_outbox DROP CONSTRAINT sms_outbox_origin_contract;
ALTER TABLE klasse_connect_private.sms_outbox ADD CONSTRAINT sms_outbox_origin_contract CHECK (
 (origin_kind IS NULL AND origin_matricula IS NULL AND origin_aluno IS NULL AND origin_candidatura IS NULL AND origin_day IS NULL AND consent_at IS NULL)
 OR (origin_kind='finance_charge' AND origin_matricula IS NOT NULL AND origin_aluno IS NOT NULL AND origin_candidatura IS NULL AND origin_day IS NOT NULL AND consent_at IS NOT NULL AND NOT is_test)
 OR (origin_kind='automation' AND origin_matricula IS NULL AND ((origin_aluno IS NOT NULL AND origin_candidatura IS NULL) OR (origin_aluno IS NULL AND origin_candidatura IS NOT NULL)) AND origin_day IS NOT NULL AND consent_at IS NULL AND NOT is_test)
);
-- Explicit domain/event pairing; IS TRUE prevents NULL bypass of CHECK.
ALTER TABLE klasse_connect_private.sms_outbox ADD CONSTRAINT sms_candidate_event_domain CHECK (
 CASE WHEN origin_kind='automation' THEN
 ((origin_candidatura IS NOT NULL) = (automation_event IN ('admission.decision','admission.documents'))) IS TRUE
 ELSE origin_candidatura IS NULL END
);
ALTER TABLE klasse_connect_private.sms_source_signals ADD COLUMN source_version text;
-- A new business transition has a new opaque source ID. Old queue IDs never revive.
CREATE TABLE klasse_connect_private.sms_versioned_occurrences (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 escola_id uuid NOT NULL REFERENCES public.escolas(id) ON DELETE CASCADE,
 event_key text NOT NULL REFERENCES klasse_connect_private.sms_event_catalog(key),
 entity_id uuid NOT NULL,
 source_version text NOT NULL,
 invalidated_at timestamptz,
 CHECK(event_key IN ('admission.decision','admission.documents','scholarship.changed'))
);
CREATE UNIQUE INDEX sms_occurrence_current ON klasse_connect_private.sms_versioned_occurrences(escola_id,event_key,entity_id) WHERE invalidated_at IS NULL;
ALTER TABLE klasse_connect_private.sms_versioned_occurrences ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE klasse_connect_private.sms_versioned_occurrences FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION klasse_connect_private.capture_sms_occurrence(p_school uuid,p_event text,p_entity uuid,p_version text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE x uuid:=gen_random_uuid(); inserted uuid; n timestamptz:=clock_timestamp(); err text;
BEGIN
 IF p_version IS NULL OR NOT EXISTS(
 SELECT 1 FROM klasse_connect_private.school_modem m JOIN klasse_connect_private.sms_event_preferences p
 ON p.escola_id=m.escola_id AND p.event_key=p_event AND p.enabled
 JOIN klasse_connect_private.sms_event_catalog e ON e.key=p.event_key AND e.implemented
 WHERE m.escola_id=p_school AND m.automation_enabled) THEN RETURN; END IF;
 BEGIN
  INSERT INTO klasse_connect_private.sms_versioned_occurrences(id,escola_id,event_key,entity_id,source_version)
   VALUES(x,p_school,p_event,p_entity,p_version)
   ON CONFLICT(escola_id,event_key,entity_id) WHERE invalidated_at IS NULL DO NOTHING RETURNING id INTO inserted;
 EXCEPTION WHEN OTHERS THEN
  GET STACKED DIAGNOSTICS err=RETURNED_SQLSTATE;
  INSERT INTO klasse_connect_private.sms_capture_recovery(escola_id,event_key,source_id,entity_id,source_version,captured_at,next_attempt_at,last_sqlstate)
   VALUES(p_school,p_event,x,p_entity,p_version,n,n,err)
   ON CONFLICT DO NOTHING;
  PERFORM klasse_connect_private.record_sms_prequeue_fault(p_school,
   CASE WHEN p_event='scholarship.changed' THEN p_event ELSE 'admission.capture' END,'capture',err);
  RETURN;
 END;
 IF inserted IS NOT NULL THEN
   PERFORM klasse_connect_private.capture_sms_signal(p_school,p_event,inserted);
 END IF;
END $$;
REVOKE ALL ON FUNCTION klasse_connect_private.capture_sms_occurrence(uuid,text,uuid,text) FROM PUBLIC,anon,authenticated,service_role;
CREATE FUNCTION klasse_connect_private.invalidate_sms_occurrence(p_school uuid,p_event text,p_entity uuid)
RETURNS void LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path='' AS $$
 -- Same order as recovery: pending record first, then occurrence.
 DELETE FROM klasse_connect_private.sms_capture_recovery
 WHERE escola_id=p_school AND event_key=p_event AND entity_id=p_entity;
 UPDATE klasse_connect_private.sms_versioned_occurrences SET invalidated_at=clock_timestamp()
 WHERE escola_id=p_school AND event_key=p_event AND entity_id=p_entity AND invalidated_at IS NULL;
$$;
REVOKE ALL ON FUNCTION klasse_connect_private.invalidate_sms_occurrence(uuid,text,uuid) FROM PUBLIC,anon,authenticated,service_role;

-- Fixed, non-PII version derived only from the canonical candidature state.
CREATE FUNCTION klasse_connect_private.admission_sms_version(p_event text,p_status text,p_data jsonb,p_as_of timestamptz DEFAULT statement_timestamp())
RETURNS text LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $$
 SELECT CASE
 WHEN p_event='admission.decision' AND p_status IN ('aprovada','aguardando_pagamento','aguardando_compensacao') THEN 'approved'
 WHEN p_event='admission.decision' AND p_status='rejeitada' THEN 'rejected'
 WHEN p_event='admission.documents' AND p_status='pendente' THEN
 CASE WHEN jsonb_typeof(p_data->'pendencias')='array' THEN
 CASE WHEN jsonb_array_length(p_data->'pendencias') BETWEEN 1 AND 20
 AND p_data->>'pendencia_at' IS NOT NULL
 AND pg_input_is_valid(p_data->>'pendencia_at','timestamp with time zone')
 AND pg_input_is_valid(p_data->>'pendencia_expira_at','timestamp with time zone')
 THEN CASE WHEN (p_data->>'pendencia_expira_at')::timestamptz>p_as_of
 AND (p_data->>'pendencia_at')::timestamptz<=p_as_of
 THEN md5(p_data->>'pendencia_at') END END END
 END;
$$;
REVOKE ALL ON FUNCTION klasse_connect_private.admission_sms_version(text,text,jsonb,timestamptz) FROM PUBLIC,anon,authenticated,service_role;

-- Only actual transitions of existing candidaturas. A signal is never revived
-- after its original decision/request ceases to be valid. One per transition.
CREATE FUNCTION klasse_connect_private.capture_admission_sms()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE k text; old_v text; new_v text; n timestamptz:=clock_timestamp();
BEGIN
 FOREACH k IN ARRAY ARRAY['admission.decision','admission.documents'] LOOP
  old_v:=klasse_connect_private.admission_sms_version(k,OLD.status::text,OLD.dados_candidato,n);
  new_v:=klasse_connect_private.admission_sms_version(k,NEW.status::text,NEW.dados_candidato,n);
  IF OLD.escola_id IS DISTINCT FROM NEW.escola_id OR NEW.aluno_id IS NOT NULL OR old_v IS DISTINCT FROM new_v THEN
   PERFORM klasse_connect_private.invalidate_sms_occurrence(OLD.escola_id,k,OLD.id);
  END IF;
  IF NEW.aluno_id IS NOT NULL OR OLD.aluno_id IS NOT NULL OR OLD.escola_id IS DISTINCT FROM NEW.escola_id
    OR NOT klasse_connect_private.candidate_sms_status(OLD.status::text,OLD.aluno_id)
    OR new_v IS NULL OR old_v IS NOT DISTINCT FROM new_v THEN CONTINUE; END IF;
  PERFORM klasse_connect_private.capture_sms_occurrence(NEW.escola_id,k,NEW.id,new_v);
 END LOOP;
 RETURN NEW;
EXCEPTION WHEN OTHERS THEN
 PERFORM klasse_connect_private.record_sms_prequeue_fault(NEW.escola_id,'admission.capture','capture',SQLSTATE);
 RAISE WARNING 'klasse_sms_admission_capture_failed: %',SQLSTATE;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION klasse_connect_private.capture_admission_sms() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER klasse_sms_admission_capture AFTER UPDATE OF status,dados_candidato,aluno_id,escola_id ON public.candidaturas
 FOR EACH ROW EXECUTE FUNCTION klasse_connect_private.capture_admission_sms();

-- Same source signal age and local-day boundary as existing operational adapters.
CREATE FUNCTION klasse_connect_private.admission_sms_recipient(p_school uuid,p_event text,p_source uuid)
RETURNS TABLE(candidatura_id uuid,phone text,evidence_id uuid) LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT c.id,klasse_connect_private.candidate_guardian_phone(c.dados_candidato),NULL::uuid
 FROM klasse_connect_private.sms_source_signals s
 JOIN klasse_connect_private.sms_versioned_occurrences v ON v.escola_id=s.escola_id AND v.event_key=s.event_key AND v.id=s.source_id AND v.invalidated_at IS NULL
 JOIN public.candidaturas c ON c.escola_id=v.escola_id AND c.id=v.entity_id
 WHERE s.escola_id=p_school AND s.event_key=p_event AND s.source_id=p_source
 AND p_event IN ('admission.decision','admission.documents')
 AND klasse_connect_private.candidate_sms_status(c.status::text,c.aluno_id)
 AND klasse_connect_private.candidate_guardian_phone(c.dados_candidato) IS NOT NULL
 AND NOT EXISTS(SELECT 1 FROM klasse_connect_private.sms_contact_opt_out x
 WHERE x.escola_id=c.escola_id AND x.subject_kind='candidate' AND x.subject_id=c.id)
 AND NOT EXISTS(SELECT 1 FROM klasse_connect_private.sms_candidate_consent x
 WHERE x.escola_id=c.escola_id AND x.candidatura_id=c.id AND x.revoked_at IS NOT NULL)
 AND v.source_version=klasse_connect_private.admission_sms_version(p_event,c.status::text,c.dados_candidato)
 AND s.captured_at>statement_timestamp()-interval '6 hours'
 AND (s.captured_at AT TIME ZONE 'Africa/Luanda')::date=(statement_timestamp() AT TIME ZONE 'Africa/Luanda')::date;
$$;
REVOKE ALL ON FUNCTION klasse_connect_private.admission_sms_recipient(uuid,text,uuid) FROM PUBLIC,anon,authenticated,service_role;

-- One typed recipient resolver; existing student source contracts remain unchanged.
CREATE FUNCTION klasse_connect_private.automation_recipient(p_school uuid,p_event text,p_source uuid)
RETURNS TABLE(aluno_id uuid,candidatura_id uuid,phone text,evidence_id uuid) LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT s.aluno_id,NULL::uuid,s.phone,NULL::uuid
 FROM klasse_connect_private.automation_source(p_school,p_event,p_source) s
 WHERE p_event NOT IN ('admission.decision','admission.documents')
 AND klasse_connect_private.student_sms_policy_allowed(p_school,s.aluno_id,s.phone)
 UNION ALL
 SELECT NULL::uuid,s.candidatura_id,s.phone,s.evidence_id
 FROM klasse_connect_private.admission_sms_recipient(p_school,p_event,p_source) s
 WHERE p_event IN ('admission.decision','admission.documents');
$$;
REVOKE ALL ON FUNCTION klasse_connect_private.automation_recipient(uuid,text,uuid) FROM PUBLIC,anon,authenticated,service_role;

CREATE OR REPLACE FUNCTION klasse_connect_private.automation_still_valid(p_school uuid,p_job uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT EXISTS(SELECT 1 FROM klasse_connect_private.sms_outbox o
 JOIN klasse_connect_private.school_modem m ON m.escola_id=o.escola_id AND m.automation_enabled
 JOIN klasse_connect_private.sms_event_catalog e ON e.key=o.automation_event AND e.implemented
 JOIN klasse_connect_private.sms_event_preferences p ON p.escola_id=o.escola_id AND p.event_key=e.key AND p.enabled
 CROSS JOIN LATERAL klasse_connect_private.automation_recipient(o.escola_id,e.key,o.automation_source) s
 WHERE o.escola_id=p_school AND o.id=p_job AND o.origin_kind='automation'
 AND s.aluno_id IS NOT DISTINCT FROM o.origin_aluno
 AND s.candidatura_id IS NOT DISTINCT FROM o.origin_candidatura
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
   SELECT * INTO r FROM klasse_connect_private.automation_recipient(p_school,p_event,s);
   IF NOT FOUND OR r.phone IS NULL THEN skipped:=skipped+1; CONTINUE; END IF;
   IF EXISTS(SELECT 1 FROM klasse_connect_private.sms_outbox o WHERE o.escola_id=p_school AND (
      (o.origin_kind='automation' AND o.automation_event=p_event AND (o.automation_source=s OR (o.destination=r.phone AND o.origin_day=d)))
      OR (p_event='tuition.overdue' AND o.origin_kind='finance_charge' AND o.origin_aluno=r.aluno_id AND o.origin_day=d)))
   THEN skipped:=skipped+1; CONTINUE; END IF;
   j:=public.klasse_sms_enqueue(p_school,gen_random_uuid(),r.phone,e.body,least(n+interval '6 hours',((d+1)::timestamp AT TIME ZONE 'Africa/Luanda')));
   UPDATE klasse_connect_private.sms_outbox SET origin_kind='automation',origin_aluno=r.aluno_id,origin_candidatura=r.candidatura_id,origin_day=d,
      automation_event=p_event,automation_source=s,automation_basis='school_policy'
   WHERE escola_id=p_school AND id=j;
   added:=added+1;budget:=budget-1;
 END LOOP;
 RETURN jsonb_build_object('queued',added,'skipped',skipped);
END $$;

UPDATE klasse_connect_private.sms_event_catalog SET implemented=true WHERE key IN ('admission.decision','admission.documents');
COMMIT;
