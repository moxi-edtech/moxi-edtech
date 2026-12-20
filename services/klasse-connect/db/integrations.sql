-- Candidate after central.sql. Finance is explicit, opt-in, not an automatic event trigger.
BEGIN;
ALTER TABLE klasse_connect_private.school_modem ADD COLUMN finance_sms_enabled boolean NOT NULL DEFAULT false;
ALTER TABLE klasse_connect_private.sms_outbox ADD COLUMN origin_matricula uuid;
ALTER TABLE klasse_connect_private.sms_outbox ADD COLUMN origin_aluno uuid;
ALTER TABLE klasse_connect_private.sms_outbox ADD COLUMN origin_day date;
ALTER TABLE klasse_connect_private.sms_outbox ADD COLUMN approved_by uuid REFERENCES auth.users(id) ON DELETE SET NULL;
ALTER TABLE klasse_connect_private.sms_outbox ADD COLUMN consent_at timestamptz;
ALTER TABLE klasse_connect_private.sms_outbox ADD CONSTRAINT sms_outbox_origin_contract CHECK (
 (origin_kind IS NULL AND origin_matricula IS NULL AND origin_aluno IS NULL AND origin_day IS NULL AND consent_at IS NULL)
 OR (origin_kind='finance_charge' AND origin_matricula IS NOT NULL AND origin_aluno IS NOT NULL AND origin_day IS NOT NULL AND consent_at IS NOT NULL AND NOT is_test)
 OR (origin_kind='automation' AND origin_matricula IS NULL AND origin_aluno IS NOT NULL AND origin_day IS NOT NULL AND consent_at IS NULL AND NOT is_test)
);
CREATE UNIQUE INDEX sms_finance_daily_student ON klasse_connect_private.sms_outbox(escola_id,origin_aluno,origin_day) WHERE origin_kind='finance_charge';
CREATE INDEX sms_finance_daily_school ON klasse_connect_private.sms_outbox(escola_id,origin_day) WHERE origin_kind='finance_charge';

CREATE FUNCTION klasse_connect_private.angola_mobile(p_value text)
RETURNS text LANGUAGE sql IMMUTABLE SECURITY INVOKER SET search_path='' AS $$
 SELECT CASE WHEN n ~ '^\+2449[0-9]{8}$' THEN n
             WHEN n ~ '^2449[0-9]{8}$' THEN '+'||n
             WHEN n ~ '^9[0-9]{8}$' THEN '+244'||n ELSE NULL END
 FROM (SELECT regexp_replace(btrim(p_value),'[ ()-]','','g') n) q
 WHERE p_value ~ '^[+0-9 ()-]+$';
$$;
REVOKE ALL ON FUNCTION klasse_connect_private.angola_mobile(text) FROM PUBLIC,anon,authenticated,service_role;

-- Canonical live financial rows, not the five-minute cached portfolio.
CREATE FUNCTION klasse_connect_private.finance_contact(p_school uuid,p_matricula uuid)
RETURNS TABLE(aluno_id uuid,phone text) LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT a.id,klasse_connect_private.angola_mobile(a.telefone_responsavel)
 FROM public.matriculas m JOIN public.alunos a ON a.id=m.aluno_id AND a.escola_id=m.escola_id
 WHERE m.escola_id=p_school AND m.id=p_matricula
   AND (lower(coalesce(m.status::text,'')) IN ('ativo','ativa','active') OR m.ativo IS TRUE)
   AND EXISTS(SELECT 1 FROM public.school_operating_profiles p WHERE p.school_id=m.escola_id AND p.status='active'
     AND p.finance_model='tuition' AND p.effective_from<=(statement_timestamp() AT TIME ZONE 'Africa/Luanda')::date
     AND (p.effective_until IS NULL OR p.effective_until>=(statement_timestamp() AT TIME ZONE 'Africa/Luanda')::date))
   AND EXISTS(SELECT 1 FROM public.mensalidades d WHERE d.escola_id=m.escola_id AND d.aluno_id=a.id
     AND d.ano_letivo=m.ano_letivo::text AND lower(d.status::text) IN ('pendente','pago_parcial')
     AND d.data_vencimento<(statement_timestamp() AT TIME ZONE 'Africa/Luanda')::date
     AND coalesce(d.valor_previsto,d.valor,0)>coalesce(d.valor_pago_total,0));
$$;
REVOKE ALL ON FUNCTION klasse_connect_private.finance_contact(uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;

-- Called only by the worker service. It cannot return a phone or message.
CREATE FUNCTION klasse_connect_private.finance_still_valid(p_school uuid,p_job uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT EXISTS(SELECT 1 FROM klasse_connect_private.sms_outbox o
 JOIN klasse_connect_private.school_modem m ON m.escola_id=o.escola_id AND m.finance_sms_enabled
 CROSS JOIN LATERAL klasse_connect_private.finance_contact(o.escola_id,o.origin_matricula) c
 WHERE o.escola_id=p_school AND o.id=p_job AND o.origin_kind='finance_charge'
   AND c.aluno_id=o.origin_aluno AND c.phone=o.destination AND o.approved_by IS NOT NULL
   AND EXISTS(SELECT 1 FROM public.profiles p WHERE p.user_id=o.approved_by AND p.deleted_at IS NULL)
   AND EXISTS(SELECT 1 FROM public.escola_users e WHERE e.escola_id=o.escola_id AND e.user_id=o.approved_by
       AND e.tenant_type='k12' AND lower(trim(coalesce(e.papel::text,e.role::text))) IN ('admin','admin_escola','staff_admin','diretor','admin_financeiro','financeiro')));
$$;
REVOKE ALL ON FUNCTION klasse_connect_private.finance_still_valid(uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION klasse_connect_private.finance_still_valid(uuid,uuid) TO service_role;

CREATE FUNCTION klasse_connect_private.finance_request(p_school uuid,p_action text,p_matricula uuid,p_contact_version text,p_consent boolean)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE u uuid:=auth.uid(); d date:=(clock_timestamp() AT TIME ZONE 'Africa/Luanda')::date;
 m klasse_connect_private.school_modem%ROWTYPE; c record; j klasse_connect_private.sms_outbox%ROWTYPE; v_id uuid; v_version text;
BEGIN
 IF u IS NULL OR p_school IS NULL OR NOT EXISTS(SELECT 1 FROM public.profiles p WHERE p.user_id=u AND p.deleted_at IS NULL)
 OR NOT EXISTS(SELECT 1 FROM public.escola_users e WHERE e.escola_id=p_school AND e.user_id=u AND e.tenant_type='k12'
   AND lower(trim(coalesce(e.papel::text,e.role::text))) IN ('admin','admin_escola','staff_admin','diretor','admin_financeiro','financeiro'))
 THEN RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE='42501'; END IF;
 IF p_action NOT IN ('preview','enqueue') OR p_action IS NULL OR p_matricula IS NULL
 THEN RAISE EXCEPTION 'INVALID_REQUEST' USING ERRCODE='22023'; END IF;
 SELECT * INTO m FROM klasse_connect_private.school_modem WHERE escola_id=p_school FOR UPDATE;
 IF NOT FOUND OR NOT m.finance_sms_enabled THEN RAISE EXCEPTION 'FINANCE_SMS_DISABLED' USING ERRCODE='42501'; END IF;
 SELECT * INTO c FROM klasse_connect_private.finance_contact(p_school,p_matricula);
 IF NOT FOUND OR c.phone IS NULL THEN RAISE EXCEPTION 'CONTACT_OR_DEBT_UNAVAILABLE' USING ERRCODE='22023'; END IF;
 v_version:=encode(sha256(convert_to(p_school::text||':'||p_matricula::text||':'||c.phone,'UTF8')),'hex');
 IF p_action='preview' THEN
   RETURN jsonb_build_object('recipient','••••'||right(c.phone,4),'contact_version',v_version);
 END IF;
 IF p_consent IS DISTINCT FROM true OR p_contact_version IS DISTINCT FROM v_version
 THEN RAISE EXCEPTION 'CONSENT_REQUIRED' USING ERRCODE='22023'; END IF;
 SELECT * INTO j FROM klasse_connect_private.sms_outbox o WHERE o.escola_id=p_school
   AND (o.origin_kind='finance_charge' OR (o.origin_kind='automation' AND to_jsonb(o)->>'automation_event'='tuition.overdue'))
   AND o.origin_aluno=c.aluno_id AND o.origin_day=d ORDER BY o.created_at,o.id LIMIT 1;
 IF FOUND THEN RETURN jsonb_build_object('id',j.id,'state',j.state,'existing',true); END IF;
 IF to_regprocedure('klasse_connect_private.sms_school_remaining(uuid,date)') IS NOT NULL THEN
  IF klasse_connect_private.sms_school_remaining(p_school,d)=0 THEN RAISE EXCEPTION 'FINANCE_SMS_LIMIT' USING ERRCODE='22023'; END IF;
 END IF;
 -- Generic notice: no amount, pupil name or account information in SMS.
 v_id:=public.klasse_sms_enqueue(p_school,gen_random_uuid(),c.phone,'KLASSE: consulte a situação financeira no portal da escola.',clock_timestamp()+interval '10 minutes');
 UPDATE klasse_connect_private.sms_outbox SET origin_kind='finance_charge',origin_matricula=p_matricula,
   origin_aluno=c.aluno_id,origin_day=d,approved_by=u,consent_at=clock_timestamp()
 WHERE escola_id=p_school AND id=v_id;
 RETURN jsonb_build_object('id',v_id,'state','queued','existing',false);
END $$;
REVOKE ALL ON FUNCTION klasse_connect_private.finance_request(uuid,text,uuid,text,boolean) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION klasse_connect_private.finance_request(uuid,text,uuid,text,boolean) TO authenticated;
CREATE FUNCTION public.klasse_connect_finance(p_school uuid,p_action text,p_matricula uuid,p_contact_version text DEFAULT NULL,p_consent boolean DEFAULT false)
RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path='' AS $$
 SELECT klasse_connect_private.finance_request(p_school,p_action,p_matricula,p_contact_version,p_consent);
$$;
REVOKE ALL ON FUNCTION public.klasse_connect_finance(uuid,text,uuid,text,boolean) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.klasse_connect_finance(uuid,text,uuid,text,boolean) TO authenticated;
COMMIT;
