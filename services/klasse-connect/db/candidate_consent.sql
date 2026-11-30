-- Candidate after operational_automations.sql. Consent foundation only; no enqueue.
BEGIN;
CREATE TABLE klasse_connect_private.sms_candidate_consent (
 escola_id uuid NOT NULL REFERENCES public.escolas(id) ON DELETE CASCADE,
 candidatura_id uuid NOT NULL REFERENCES public.candidaturas(id) ON DELETE CASCADE,
 phone text NOT NULL CHECK(phone ~ '^\+2449[0-9]{8}$'),
 evidence_id uuid NOT NULL,
 recorded_at timestamptz NOT NULL,
 expires_at timestamptz NOT NULL,
 revoked_at timestamptz,
 PRIMARY KEY(escola_id,candidatura_id),
 CHECK(expires_at>recorded_at)
);
ALTER TABLE klasse_connect_private.sms_candidate_consent ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE klasse_connect_private.sms_candidate_consent FROM PUBLIC,anon,authenticated,service_role;
CREATE INDEX sms_candidate_consent_candidatura_idx ON klasse_connect_private.sms_candidate_consent(candidatura_id);

-- Explicit guardian aliases only. Ambiguous, malformed or missing contacts fail closed.
-- Never fall back to the candidate's own telefone, or to a linked aluno.
CREATE FUNCTION klasse_connect_private.candidate_guardian_phone(p_data jsonb)
RETURNS text LANGUAGE sql IMMUTABLE SECURITY INVOKER SET search_path='' AS $$
 SELECT CASE
 WHEN a IS NOT NULL AND pa IS NULL OR b IS NOT NULL AND pb IS NULL THEN NULL
 WHEN pa IS NOT NULL AND pb IS NOT NULL AND pa<>pb THEN NULL
 ELSE coalesce(pa,pb) END
 FROM (SELECT a,b,klasse_connect_private.angola_mobile(a) pa,klasse_connect_private.angola_mobile(b) pb
 FROM (SELECT nullif(btrim(p_data->>'responsavel_contato'),'') a,
              nullif(btrim(p_data->>'encarregado_telefone'),'') b) v) q;
$$;
CREATE FUNCTION klasse_connect_private.candidate_sms_status(p_status text,p_aluno uuid)
RETURNS boolean LANGUAGE sql IMMUTABLE SECURITY INVOKER SET search_path='' AS $$
 SELECT p_aluno IS NULL AND coalesce(p_status IN ('submetida','pendente','documentos_reenviados','lista_espera','em_analise','aprovada','aguardando_pagamento','aguardando_compensacao','rejeitada'),false);
$$;
REVOKE ALL ON FUNCTION klasse_connect_private.candidate_guardian_phone(jsonb),klasse_connect_private.candidate_sms_status(text,uuid) FROM PUBLIC,anon,authenticated,service_role;

-- Trusted backend only. The verified number is an assertion from the evidence,
-- never the authoritative destination. Serialize with changes to the candidature.
CREATE FUNCTION klasse_connect_private.record_candidate_sms_consent(
 p_school uuid,p_candidate uuid,p_evidence uuid,p_verified_phone text,p_expires timestamptz,p_revoke boolean)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE r record; n timestamptz; phone_value text;
BEGIN
 IF p_school IS NULL OR p_candidate IS NULL OR p_revoke IS NULL THEN RETURN false; END IF;
 -- Serialize opt-out with the school worker's existing START lock.
 PERFORM 1 FROM klasse_connect_private.school_modem WHERE escola_id=p_school FOR UPDATE;
 IF NOT FOUND THEN RETURN false; END IF;
 SELECT c.status,c.aluno_id,c.dados_candidato INTO r FROM public.candidaturas c
 WHERE c.escola_id=p_school AND c.id=p_candidate FOR UPDATE;
 IF NOT FOUND THEN RETURN false; END IF;
 n:=clock_timestamp();
 IF p_revoke THEN
   INSERT INTO klasse_connect_private.sms_contact_opt_out(escola_id,subject_kind,subject_id)
   VALUES(p_school,'candidate',p_candidate) ON CONFLICT DO NOTHING;
   UPDATE klasse_connect_private.sms_candidate_consent SET revoked_at=n
   WHERE escola_id=p_school AND candidatura_id=p_candidate AND revoked_at IS NULL;
   RETURN true;
 END IF;
 IF NOT EXISTS(SELECT 1 FROM klasse_connect_private.school_modem WHERE escola_id=p_school)
 OR NOT klasse_connect_private.candidate_sms_status(r.status::text,r.aluno_id) THEN RETURN false; END IF;
 phone_value:=klasse_connect_private.candidate_guardian_phone(r.dados_candidato);
 IF phone_value IS NULL OR phone_value IS DISTINCT FROM klasse_connect_private.angola_mobile(p_verified_phone)
 OR p_evidence IS NULL OR p_expires IS NULL OR p_expires<=n OR p_expires>n+interval '365 days' THEN RETURN false; END IF;
 -- Shared evidence tombstones: an evidence ID cannot be replayed in either subject domain.
 INSERT INTO klasse_connect_private.sms_consent_evidence_used(escola_id,evidence_id)
 VALUES(p_school,p_evidence) ON CONFLICT DO NOTHING;
 IF NOT FOUND THEN RETURN false; END IF;
 INSERT INTO klasse_connect_private.sms_candidate_consent(escola_id,candidatura_id,phone,evidence_id,recorded_at,expires_at)
 VALUES(p_school,p_candidate,phone_value,p_evidence,n,p_expires)
 ON CONFLICT(escola_id,candidatura_id) DO UPDATE SET phone=excluded.phone,evidence_id=excluded.evidence_id,
 recorded_at=excluded.recorded_at,expires_at=excluded.expires_at,revoked_at=NULL;
 DELETE FROM klasse_connect_private.sms_contact_opt_out
 WHERE escola_id=p_school AND subject_kind='candidate' AND subject_id=p_candidate;
 RETURN true;
END $$;
REVOKE ALL ON FUNCTION klasse_connect_private.record_candidate_sms_consent(uuid,uuid,uuid,text,timestamptz,boolean) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION klasse_connect_private.record_candidate_sms_consent(uuid,uuid,uuid,text,timestamptz,boolean) TO service_role;
CREATE FUNCTION public.klasse_sms_record_candidate_consent(
 p_school uuid,p_candidate uuid,p_evidence uuid,p_verified_phone text,p_expires timestamptz,p_revoke boolean)
RETURNS boolean LANGUAGE sql SECURITY INVOKER SET search_path='' AS $$
 SELECT klasse_connect_private.record_candidate_sms_consent(p_school,p_candidate,p_evidence,p_verified_phone,p_expires,p_revoke);
$$;
REVOKE ALL ON FUNCTION public.klasse_sms_record_candidate_consent(uuid,uuid,uuid,text,timestamptz,boolean) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.klasse_sms_record_candidate_consent(uuid,uuid,uuid,text,timestamptz,boolean) TO service_role;

-- An old opt-in must not revive if a contact or identity is edited then restored.
-- Do not swallow revocation errors: consent and source mutation must commit together.
CREATE FUNCTION klasse_connect_private.invalidate_candidate_sms_consent()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF OLD.escola_id IS DISTINCT FROM NEW.escola_id
 OR OLD.aluno_id IS DISTINCT FROM NEW.aluno_id
 OR OLD.nome_candidato IS DISTINCT FROM NEW.nome_candidato
 OR OLD.dados_candidato->>'bi_numero' IS DISTINCT FROM NEW.dados_candidato->>'bi_numero'
 OR OLD.dados_candidato->>'responsavel_nome' IS DISTINCT FROM NEW.dados_candidato->>'responsavel_nome'
 OR OLD.dados_candidato->>'encarregado_nome' IS DISTINCT FROM NEW.dados_candidato->>'encarregado_nome'
 OR OLD.dados_candidato->>'encarregado_relacao' IS DISTINCT FROM NEW.dados_candidato->>'encarregado_relacao'
 OR klasse_connect_private.candidate_guardian_phone(OLD.dados_candidato)
    IS DISTINCT FROM klasse_connect_private.candidate_guardian_phone(NEW.dados_candidato)
 OR NOT klasse_connect_private.candidate_sms_status(NEW.status::text,NEW.aluno_id) THEN
   UPDATE klasse_connect_private.sms_candidate_consent SET revoked_at=clock_timestamp()
   WHERE escola_id=OLD.escola_id AND candidatura_id=OLD.id AND revoked_at IS NULL;
 END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION klasse_connect_private.invalidate_candidate_sms_consent() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER klasse_sms_candidate_consent_invalidate
 AFTER UPDATE OF escola_id,aluno_id,status,dados_candidato,nome_candidato ON public.candidaturas
 FOR EACH ROW EXECUTE FUNCTION klasse_connect_private.invalidate_candidate_sms_consent();

-- Internal typed recipient resolver. Callers must additionally validate their
-- event's canonical state and compare the original evidence at modem START.
CREATE FUNCTION klasse_connect_private.candidate_sms_recipient(p_school uuid,p_candidate uuid,p_captured_at timestamptz)
RETURNS TABLE(candidatura_id uuid,phone text,evidence_id uuid) LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT c.id,s.phone,s.evidence_id FROM public.candidaturas c
 JOIN klasse_connect_private.sms_candidate_consent s ON s.escola_id=c.escola_id AND s.candidatura_id=c.id
 WHERE c.escola_id=p_school AND c.id=p_candidate
 AND klasse_connect_private.candidate_sms_status(c.status::text,c.aluno_id)
 AND s.phone=klasse_connect_private.candidate_guardian_phone(c.dados_candidato)
 AND p_captured_at<=statement_timestamp() AND s.recorded_at<=p_captured_at
 AND s.revoked_at IS NULL AND s.expires_at>statement_timestamp();
$$;
REVOKE ALL ON FUNCTION klasse_connect_private.candidate_sms_recipient(uuid,uuid,timestamptz) FROM PUBLIC,anon,authenticated,service_role;
COMMIT;
