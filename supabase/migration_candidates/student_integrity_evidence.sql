-- Candidate after integrity engine. Evidence workflow, not a school reconciliation console.
BEGIN;
CREATE TABLE internal.student_integrity_evidence (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), case_id uuid NOT NULL REFERENCES internal.student_integrity_cases(id),
 escola_id uuid NOT NULL, kind text NOT NULL CHECK(kind IN ('identity','academic')),
 requested_by uuid NOT NULL, requested_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 response text CHECK(length(response)<=2000), document_reference text CHECK(length(document_reference)<=300),
 responded_by uuid, responded_at timestamptz,
 status text NOT NULL DEFAULT 'requested' CHECK(status IN ('requested','received')),
 UNIQUE(case_id,kind),
 CHECK((status='requested' AND responded_at IS NULL AND responded_by IS NULL) OR
       (status='received' AND response IS NOT NULL AND responded_at IS NOT NULL AND responded_by IS NOT NULL))
);
ALTER TABLE internal.student_integrity_evidence ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON internal.student_integrity_evidence FROM PUBLIC,anon,authenticated,service_role;

CREATE OR REPLACE FUNCTION internal.student_integrity_evidence_summary(p_school uuid,p_case uuid)
RETURNS jsonb LANGUAGE sql STABLE SET search_path='' AS $$
 SELECT coalesce(jsonb_agg(jsonb_build_object('kind',e.kind,'status',e.status) ORDER BY e.kind),'[]'::jsonb)
 FROM internal.student_integrity_evidence e WHERE e.escola_id=p_school AND e.case_id=p_case
$$;
REVOKE ALL ON FUNCTION internal.student_integrity_evidence_summary(uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION public.student_integrity_request_evidence(p_case_id uuid,p_kind text)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE v_case internal.student_integrity_cases%ROWTYPE; v_id uuid; v_a text; v_b text;
BEGIN
 SELECT * INTO v_case FROM internal.student_integrity_cases WHERE id=p_case_id AND status='open' FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'CASE_NOT_FOUND' USING ERRCODE='P0002'; END IF;
 PERFORM internal.identity_review_authorize(v_case.escola_id);
 IF NOT coalesce((p_kind='identity' AND v_case.reason IN ('identity_evidence','identity_and_academic_evidence')) OR
 (p_kind='academic' AND v_case.reason IN ('academic_evidence','identity_and_academic_evidence')),false) THEN
 RAISE EXCEPTION 'INVALID_EVIDENCE_KIND' USING ERRCODE='22023'; END IF;
 SELECT numero_processo INTO v_a FROM public.alunos WHERE escola_id=v_case.escola_id AND id=v_case.left_id;
 SELECT numero_processo INTO v_b FROM public.alunos WHERE escola_id=v_case.escola_id AND id=v_case.right_id;
 IF v_a IS NULL OR v_b IS NULL THEN RAISE EXCEPTION 'CASE_NOT_FOUND' USING ERRCODE='P0002'; END IF;
 INSERT INTO internal.student_integrity_evidence(case_id,escola_id,kind,requested_by)
 VALUES(v_case.id,v_case.escola_id,p_kind,auth.uid()) ON CONFLICT(case_id,kind) DO NOTHING RETURNING id INTO v_id;
 IF v_id IS NULL THEN SELECT id INTO v_id FROM internal.student_integrity_evidence WHERE case_id=v_case.id AND kind=p_kind; RETURN v_id; END IF;
 INSERT INTO public.notifications(escola_id,target_role,tipo,titulo,mensagem,link_acao)
 VALUES(v_case.escola_id,'secretaria','student_evidence','Confirmação de dados',
 CASE WHEN p_kind='identity' THEN 'Confirme a identidade dos processos '||v_a||' e '||v_b||' com base no documento oficial.'
 ELSE 'Confirme a pauta original homologada dos processos '||v_a||' e '||v_b||'.' END,
 '/secretaria/integridade/evidencia/'||v_id::text);
 RETURN v_id;
END $$;

CREATE FUNCTION public.student_integrity_school_evidence(p_request_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER STABLE SET search_path='' AS $$
DECLARE e internal.student_integrity_evidence%ROWTYPE; c internal.student_integrity_cases%ROWTYPE;
BEGIN
 SELECT * INTO e FROM internal.student_integrity_evidence WHERE id=p_request_id;
 IF NOT FOUND OR auth.uid() IS NULL OR NOT coalesce(public.user_has_role_in_school(e.escola_id,ARRAY['secretaria','secretaria_financeiro','admin_financeiro','admin','admin_escola','staff_admin','admin_secretaria','admin_secretario','diretor']::text[]),false) THEN
 RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE='42501'; END IF;
 SELECT * INTO c FROM internal.student_integrity_cases WHERE id=e.case_id AND escola_id=e.escola_id;
 RETURN jsonb_build_object('id',e.id,'kind',e.kind,'status',e.status,'response',e.response,'document_reference',e.document_reference,
 'processes',ARRAY[(SELECT numero_processo FROM public.alunos WHERE id=c.left_id AND escola_id=e.escola_id),(SELECT numero_processo FROM public.alunos WHERE id=c.right_id AND escola_id=e.escola_id)]);
END $$;

CREATE FUNCTION public.student_integrity_submit_evidence(p_request_id uuid,p_response text,p_document_reference text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE e internal.student_integrity_evidence%ROWTYPE;
BEGIN
 SELECT * INTO e FROM internal.student_integrity_evidence WHERE id=p_request_id FOR UPDATE;
 IF NOT FOUND OR auth.uid() IS NULL OR NOT coalesce(public.user_has_role_in_school(e.escola_id,ARRAY['secretaria','secretaria_financeiro','admin_financeiro','admin','admin_escola','staff_admin','admin_secretaria','admin_secretario','diretor']::text[]),false) THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE='42501'; END IF;
 IF length(coalesce(btrim(p_response),'')) NOT BETWEEN 5 AND 2000 OR length(coalesce(btrim(p_document_reference),'')) NOT BETWEEN 3 AND 300 THEN RAISE EXCEPTION 'INVALID_EVIDENCE' USING ERRCODE='22023'; END IF;
 IF e.status='received' THEN
   IF e.response IS DISTINCT FROM btrim(p_response) OR e.document_reference IS DISTINCT FROM btrim(p_document_reference) THEN RAISE EXCEPTION 'EVIDENCE_ALREADY_RECEIVED' USING ERRCODE='P0001'; END IF;
   RETURN jsonb_build_object('ok',true,'id',e.id,'reused',true);
 END IF;
 UPDATE internal.student_integrity_evidence SET response=btrim(p_response),document_reference=btrim(p_document_reference),responded_by=auth.uid(),responded_at=clock_timestamp(),status='received' WHERE id=e.id;
 -- Received is not verified: the engine must not infer official grades or identity from text.
 RETURN jsonb_build_object('ok',true,'id',e.id);
END $$;

CREATE FUNCTION public.student_integrity_admin_evidence(p_case_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER STABLE SET search_path='' AS $$
DECLARE v_school uuid; v_result jsonb;
BEGIN
 SELECT escola_id INTO v_school FROM internal.student_integrity_cases WHERE id=p_case_id;
 PERFORM internal.identity_review_authorize(v_school);
 SELECT coalesce(jsonb_agg(jsonb_build_object('id',id,'kind',kind,'status',status,'response',response,'document_reference',document_reference,'responded_at',responded_at) ORDER BY requested_at),'[]'::jsonb) INTO v_result
 FROM internal.student_integrity_evidence WHERE case_id=p_case_id AND escola_id=v_school;
 RETURN v_result;
END $$;
REVOKE ALL ON FUNCTION public.student_integrity_request_evidence(uuid,text),public.student_integrity_school_evidence(uuid),public.student_integrity_submit_evidence(uuid,text,text),public.student_integrity_admin_evidence(uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.student_integrity_request_evidence(uuid,text),public.student_integrity_school_evidence(uuid),public.student_integrity_submit_evidence(uuid,text,text),public.student_integrity_admin_evidence(uuid) TO authenticated;
COMMIT;
