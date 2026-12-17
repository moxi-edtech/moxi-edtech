-- Manual school communication. Candidate only; same queue, lock and daily budget.
BEGIN;
ALTER TABLE klasse_connect_private.school_modem ADD COLUMN manual_sms_enabled boolean NOT NULL DEFAULT false;
CREATE TABLE klasse_connect_private.sms_manual_batches (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 escola_id uuid NOT NULL REFERENCES public.escolas(id) ON DELETE CASCADE,
 requested_by uuid NOT NULL, -- immutable audit actor; account deletion must not be blocked
 request_key uuid NOT NULL,
 scope_kind text NOT NULL CHECK(scope_kind IN ('student','classroom','class','course')),
 scope_id uuid NOT NULL,
 template_key text NOT NULL,
 preview_hash text NOT NULL CHECK(preview_hash ~ '^[0-9a-f]{64}$'),
 total integer NOT NULL CHECK(total>0),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 UNIQUE(escola_id,requested_by,request_key), UNIQUE(escola_id,id)
);
ALTER TABLE klasse_connect_private.sms_manual_batches ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE klasse_connect_private.sms_manual_batches FROM PUBLIC,anon,authenticated,service_role;
ALTER TABLE klasse_connect_private.sms_outbox ADD COLUMN manual_batch_id uuid,
 ADD COLUMN manual_evidence_id uuid,
 ADD CONSTRAINT sms_manual_batch_fk FOREIGN KEY(escola_id,manual_batch_id) REFERENCES klasse_connect_private.sms_manual_batches(escola_id,id);
ALTER TABLE klasse_connect_private.sms_outbox DROP CONSTRAINT sms_outbox_origin_contract;
ALTER TABLE klasse_connect_private.sms_outbox ADD CONSTRAINT sms_outbox_origin_contract CHECK (
 CASE WHEN origin_kind='automation' THEN
 (origin_matricula IS NULL AND num_nonnulls(origin_aluno,origin_candidatura,origin_professor)=1 AND origin_day IS NOT NULL AND consent_at IS NULL AND NOT is_test) IS TRUE
 WHEN origin_kind IN ('finance_charge','manual') THEN
 (origin_matricula IS NOT NULL AND origin_aluno IS NOT NULL AND origin_candidatura IS NULL AND origin_professor IS NULL AND origin_day IS NOT NULL AND consent_at IS NOT NULL AND NOT is_test) IS TRUE
 WHEN origin_kind IS NULL THEN origin_matricula IS NULL AND origin_aluno IS NULL AND origin_candidatura IS NULL AND origin_professor IS NULL AND origin_day IS NULL AND consent_at IS NULL
 ELSE false END);
ALTER TABLE klasse_connect_private.sms_outbox ADD CONSTRAINT sms_manual_origin_contract CHECK (
 CASE WHEN origin_kind='manual' THEN
 (manual_batch_id IS NOT NULL AND manual_evidence_id IS NOT NULL) IS TRUE
 ELSE manual_batch_id IS NULL AND manual_evidence_id IS NULL END);
-- Durable reservation of the approved snapshot. A job is expanded once,
-- through the existing canonical enqueue, in bounded chunks under the same lock.
CREATE TABLE klasse_connect_private.sms_manual_pending (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 escola_id uuid NOT NULL,
 batch_id uuid NOT NULL,
 matricula_id uuid NOT NULL,
 aluno_id uuid NOT NULL,
 phone text NOT NULL,
 evidence_id uuid NOT NULL,
 origin_day date NOT NULL,
 expires_at timestamptz NOT NULL,
 state text NOT NULL DEFAULT 'pending' CHECK(state IN ('pending','queued','not_sent')),
 FOREIGN KEY(escola_id,batch_id) REFERENCES klasse_connect_private.sms_manual_batches(escola_id,id) ON DELETE CASCADE,
 UNIQUE(escola_id,batch_id,phone)
);
ALTER TABLE klasse_connect_private.sms_manual_pending ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE klasse_connect_private.sms_manual_pending FROM PUBLIC,anon,authenticated,service_role;
CREATE INDEX sms_manual_pending_dispatch ON klasse_connect_private.sms_manual_pending(escola_id,batch_id,id) WHERE state='pending';
CREATE INDEX sms_manual_pending_day ON klasse_connect_private.sms_manual_pending(escola_id,origin_day) WHERE state<>'queued';
CREATE INDEX sms_manual_pending_phone ON klasse_connect_private.sms_manual_pending(escola_id,origin_day,phone);
CREATE INDEX sms_manual_backlog_school ON klasse_connect_private.sms_manual_pending(escola_id,expires_at) WHERE state<>'queued';
CREATE OR REPLACE FUNCTION klasse_connect_private.sms_manual_backlog(p_school uuid)
RETURNS TABLE(pending bigint,oldest_pending timestamptz,expired bigint,not_sent bigint)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT count(*) FILTER(WHERE p.state='pending' AND p.expires_at>statement_timestamp()),
 min(b.created_at) FILTER(WHERE p.state='pending' AND p.expires_at>statement_timestamp()),
 count(*) FILTER(WHERE p.state='pending' AND p.expires_at<=statement_timestamp() AND b.created_at>=statement_timestamp()-interval '24 hours'),
 count(*) FILTER(WHERE p.state='not_sent' AND b.created_at>=statement_timestamp()-interval '24 hours')
 FROM klasse_connect_private.sms_manual_pending p JOIN klasse_connect_private.sms_manual_batches b ON b.escola_id=p.escola_id AND b.id=p.batch_id
 WHERE p.state<>'queued' AND (p_school IS NULL OR p.escola_id=p_school)
$$;
CREATE OR REPLACE FUNCTION klasse_connect_private.sms_used_on_day(p_school uuid,p_day date)
RETURNS bigint LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT (SELECT count(*) FROM klasse_connect_private.sms_outbox o WHERE o.escola_id=p_school AND o.origin_kind IN ('automation','manual','finance_charge') AND o.origin_day=p_day)
 + (SELECT count(*) FROM klasse_connect_private.sms_manual_pending x WHERE x.escola_id=p_school AND x.origin_day=p_day AND x.state<>'queued')
$$;
CREATE INDEX sms_manual_actor_recent ON klasse_connect_private.sms_manual_batches(escola_id,requested_by,created_at DESC,id);
CREATE UNIQUE INDEX sms_manual_batch_phone ON klasse_connect_private.sms_outbox(escola_id,manual_batch_id,destination) WHERE origin_kind='manual';
CREATE INDEX sms_manual_school_day ON klasse_connect_private.sms_outbox(escola_id,origin_day,destination) WHERE origin_kind='manual';

CREATE FUNCTION klasse_connect_private.manual_sms_actor(p_school uuid,p_actor uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT p_actor IS NOT NULL AND EXISTS(SELECT 1 FROM public.profiles p WHERE p.user_id=p_actor AND p.deleted_at IS NULL)
 AND EXISTS(SELECT 1 FROM public.escola_users e WHERE e.escola_id=p_school AND e.user_id=p_actor AND e.tenant_type='k12'
 AND lower(trim(coalesce(e.papel::text,e.role::text))) IN ('admin','admin_escola','staff_admin','diretor','secretaria','admin_secretaria','admin_financeiro','secretaria_financeiro'))
$$;
REVOKE ALL ON FUNCTION klasse_connect_private.manual_sms_actor(uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;
CREATE FUNCTION klasse_connect_private.manual_sms_template(p_key text)
RETURNS text LANGUAGE sql IMMUTABLE SET search_path='' AS $$
 SELECT CASE p_key WHEN 'notice' THEN 'KLASSE: novo comunicado da escola. Consulte o portal.'
 WHEN 'meeting' THEN 'KLASSE: consulte a convocatória de reunião no portal.'
 WHEN 'contact' THEN 'KLASSE: por favor contacte a secretaria da escola.'
 ELSE NULL END
$$;
REVOKE ALL ON FUNCTION klasse_connect_private.manual_sms_template(text) FROM PUBLIC,anon,authenticated,service_role;

-- Exact active session, live membership, approved guardian phone and evidence.
-- One deterministic representative per phone. No arbitrary recipient input.
CREATE FUNCTION klasse_connect_private.manual_sms_recipients(p_school uuid,p_kind text,p_scope uuid,p_at timestamptz)
RETURNS TABLE(matricula_id uuid,aluno_id uuid,phone text,evidence_id uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 WITH active AS (
 SELECT y.id FROM public.anos_letivos y WHERE y.escola_id=p_school AND y.ativo
 AND (SELECT count(*) FROM public.anos_letivos z WHERE z.escola_id=p_school AND z.ativo)=1
 )
 SELECT DISTINCT ON (c.phone) m.id,a.id,c.phone,c.evidence_id
 FROM active y JOIN public.matriculas m ON m.escola_id=p_school AND m.session_id=y.id AND m.status='ativo' AND m.ativo IS TRUE
 JOIN public.turmas t ON t.escola_id=m.escola_id AND t.id=m.turma_id AND t.session_id=y.id AND t.status_validacao='ativo'
 JOIN public.alunos a ON a.escola_id=m.escola_id AND a.id=m.aluno_id AND a.deleted_at IS NULL
 JOIN klasse_connect_private.sms_guardian_consent c ON c.escola_id=a.escola_id AND c.aluno_id=a.id
 AND c.phone=klasse_connect_private.angola_mobile(a.telefone_responsavel) AND c.revoked_at IS NULL AND c.expires_at>p_at
 WHERE CASE p_kind WHEN 'student' THEN a.id=p_scope WHEN 'classroom' THEN t.id=p_scope
 WHEN 'class' THEN t.classe_id=p_scope WHEN 'course' THEN t.curso_id=p_scope ELSE false END
 AND klasse_connect_private.student_sms_policy_allowed(p_school,a.id,c.phone)
 ORDER BY c.phone,m.id
$$;
REVOKE ALL ON FUNCTION klasse_connect_private.manual_sms_recipients(uuid,text,uuid,timestamptz) FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION klasse_connect_private.manual_sms_still_valid(p_school uuid,p_job uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT EXISTS(SELECT 1 FROM klasse_connect_private.sms_outbox o
 JOIN klasse_connect_private.sms_manual_batches b ON b.escola_id=o.escola_id AND b.id=o.manual_batch_id
 JOIN klasse_connect_private.school_modem g ON g.escola_id=o.escola_id AND g.manual_sms_enabled AND g.automation_enabled
 JOIN public.matriculas m ON m.escola_id=o.escola_id AND m.id=o.origin_matricula AND m.aluno_id=o.origin_aluno AND m.status='ativo' AND m.ativo IS TRUE
 JOIN public.anos_letivos y ON y.escola_id=m.escola_id AND y.id=m.session_id AND y.ativo
 JOIN public.turmas t ON t.escola_id=m.escola_id AND t.id=m.turma_id AND t.session_id=y.id AND t.status_validacao='ativo'
 JOIN klasse_connect_private.sms_guardian_consent c ON c.escola_id=o.escola_id AND c.aluno_id=o.origin_aluno
 AND c.phone=o.destination AND c.evidence_id=o.manual_evidence_id AND c.revoked_at IS NULL AND c.expires_at>statement_timestamp()
 WHERE o.escola_id=p_school AND o.id=p_job AND o.origin_kind='manual'
 AND o.body=klasse_connect_private.manual_sms_template(b.template_key)
 AND (SELECT count(*) FROM public.anos_letivos z WHERE z.escola_id=p_school AND z.ativo)=1
 AND klasse_connect_private.manual_sms_actor(p_school,b.requested_by)
 AND klasse_connect_private.student_sms_policy_allowed(p_school,o.origin_aluno,o.destination)
 AND o.approved_by=b.requested_by
 AND CASE b.scope_kind WHEN 'student' THEN m.aluno_id=b.scope_id WHEN 'classroom' THEN t.id=b.scope_id WHEN 'class' THEN t.classe_id=b.scope_id WHEN 'course' THEN t.curso_id=b.scope_id ELSE false END)
$$;
REVOKE ALL ON FUNCTION klasse_connect_private.manual_sms_still_valid(uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION klasse_connect_private.manual_sms_still_valid(uuid,uuid) TO service_role;

-- Called under the school lock by the authenticated reservation and worker claim.
-- An expired/revoked target is recorded without submitting anything. A transient
-- SQL exception rolls the entire chunk back, leaving the snapshot recoverable.
CREATE FUNCTION klasse_connect_private.expand_manual_sms(p_school uuid)
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE n timestamptz:=clock_timestamp(); x record; j uuid; done_count integer:=0;
BEGIN
 PERFORM 1 FROM klasse_connect_private.school_modem WHERE escola_id=p_school AND manual_sms_enabled AND automation_enabled FOR UPDATE;
 IF NOT FOUND THEN RETURN 0; END IF;
 FOR x IN SELECT p.*,b.requested_by,b.template_key,b.created_at FROM klasse_connect_private.sms_manual_pending p
 JOIN klasse_connect_private.sms_manual_batches b ON b.escola_id=p.escola_id AND b.id=p.batch_id
 WHERE p.escola_id=p_school AND p.state='pending' ORDER BY b.created_at,b.id,p.id LIMIT 20 FOR UPDATE OF p SKIP LOCKED
 LOOP
  IF x.expires_at<=n OR NOT klasse_connect_private.manual_sms_actor(p_school,x.requested_by) THEN
   UPDATE klasse_connect_private.sms_manual_pending SET state='not_sent' WHERE id=x.id;
  ELSE
   j:=public.klasse_sms_enqueue(p_school,x.id,x.phone,klasse_connect_private.manual_sms_template(x.template_key),x.expires_at);
   UPDATE klasse_connect_private.sms_outbox SET origin_kind='manual',origin_matricula=x.matricula_id,origin_aluno=x.aluno_id,origin_day=x.origin_day,
    approved_by=x.requested_by,consent_at=x.created_at,manual_evidence_id=x.evidence_id,manual_batch_id=x.batch_id WHERE escola_id=p_school AND id=j;
   -- START remains the canonical live authorization barrier. Do not invent
   -- a gateway/lease or transition a queued job directly into a terminal state.
   UPDATE klasse_connect_private.sms_manual_pending SET state='queued' WHERE id=x.id;
  END IF;
  done_count:=done_count+1;
 END LOOP;
 RETURN done_count;
END $$;
REVOKE ALL ON FUNCTION klasse_connect_private.expand_manual_sms(uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION klasse_connect_private.expand_manual_sms(uuid) TO service_role;

CREATE FUNCTION klasse_connect_private.manual_sms_request(p_school uuid,p_action text,p_kind text,p_scope uuid,p_template text,p_search text,p_key uuid,p_preview text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE u uuid:=auth.uid(); n timestamptz:=clock_timestamp(); d date; body_text text;
 modrow klasse_connect_private.school_modem%ROWTYPE; batch klasse_connect_private.sms_manual_batches%ROWTYPE;
 rows_json jsonb; total_count integer; budget integer; digest_value text;
BEGIN
 IF NOT klasse_connect_private.manual_sms_actor(p_school,u) THEN RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE='42501'; END IF;
 IF p_action IS NULL OR p_action NOT IN ('status','history','search','preview','enqueue') OR p_kind IS NULL OR p_kind NOT IN ('student','classroom','class','course') THEN RAISE EXCEPTION 'INVALID_REQUEST' USING ERRCODE='22023'; END IF;
 -- All reservation paths serialize on the same school modem row. Search is read-only.
 IF p_action='enqueue' THEN
 SELECT * INTO modrow FROM klasse_connect_private.school_modem WHERE escola_id=p_school FOR UPDATE;
 ELSE SELECT * INTO modrow FROM klasse_connect_private.school_modem WHERE escola_id=p_school; END IF;
 IF p_action='status' THEN RETURN jsonb_build_object('enabled',coalesce(modrow.manual_sms_enabled AND modrow.automation_enabled,false)); END IF;
 -- Scoped readback remains available even if the school pauses future manual sends.
 IF p_action='history' THEN
 SELECT coalesce(jsonb_agg(to_jsonb(x) ORDER BY x.created_at DESC,x.id),'[]'::jsonb) INTO rows_json FROM (
 SELECT b.id,b.template_key,b.total,b.created_at,
 count(o.id) FILTER(WHERE o.state='accepted')::int AS accepted,
 (count(o.id) FILTER(WHERE o.state IN ('queued','leased','sending') AND (o.state='sending' OR o.expires_at>statement_timestamp()))+(SELECT count(*) FROM klasse_connect_private.sms_manual_pending p WHERE p.escola_id=b.escola_id AND p.batch_id=b.id AND p.state='pending' AND p.expires_at>statement_timestamp()))::int AS pending,
 count(o.id) FILTER(WHERE o.state='uncertain')::int AS uncertain,
 (count(o.id) FILTER(WHERE o.state='not_sent' OR (o.state IN ('queued','leased') AND o.expires_at<=statement_timestamp()))+(SELECT count(*) FROM klasse_connect_private.sms_manual_pending p WHERE p.escola_id=b.escola_id AND p.batch_id=b.id AND (p.state='not_sent' OR (p.state='pending' AND p.expires_at<=statement_timestamp()))))::int AS not_sent
 FROM (SELECT * FROM klasse_connect_private.sms_manual_batches WHERE escola_id=p_school AND requested_by=u ORDER BY created_at DESC,id LIMIT 20) b
 LEFT JOIN klasse_connect_private.sms_outbox o ON o.escola_id=b.escola_id AND o.manual_batch_id=b.id
 GROUP BY b.escola_id,b.id,b.template_key,b.total,b.created_at) x;
 RETURN jsonb_build_object('items',rows_json);
 END IF;
 IF NOT FOUND OR NOT modrow.manual_sms_enabled OR NOT modrow.automation_enabled THEN RAISE EXCEPTION 'MANUAL_SMS_DISABLED' USING ERRCODE='42501'; END IF;
 n:=clock_timestamp(); d:=(n AT TIME ZONE 'Africa/Luanda')::date;
 IF p_action='search' THEN
 IF p_search IS NULL OR char_length(btrim(p_search)) NOT BETWEEN 2 AND 80 THEN RAISE EXCEPTION 'INVALID_SEARCH' USING ERRCODE='22023'; END IF;
 -- No phone or consent evidence leaves the database. Literal substring, no LIKE wildcards.
 WITH active AS (SELECT y.id FROM public.anos_letivos y WHERE y.escola_id=p_school AND y.ativo AND (SELECT count(*) FROM public.anos_letivos z WHERE z.escola_id=p_school AND z.ativo)=1),
 candidates AS (
 SELECT CASE p_kind WHEN 'student' THEN a.id WHEN 'classroom' THEN t.id WHEN 'class' THEN t.classe_id ELSE t.curso_id END AS id,
 CASE p_kind WHEN 'student' THEN coalesce(nullif(a.nome_completo,''),a.nome) WHEN 'classroom' THEN t.nome
 WHEN 'class' THEN concat_ws(' · ',cl.nome,coalesce(to_jsonb(cr)->>'nome',to_jsonb(cr)->>'nome_completo')) ELSE coalesce(to_jsonb(cr)->>'nome',to_jsonb(cr)->>'nome_completo') END AS label
 FROM active y JOIN public.matriculas m ON m.escola_id=p_school AND m.session_id=y.id AND m.status='ativo' AND m.ativo IS TRUE
 JOIN public.turmas t ON t.escola_id=p_school AND t.id=m.turma_id AND t.session_id=y.id AND t.status_validacao='ativo'
 JOIN public.alunos a ON a.escola_id=p_school AND a.id=m.aluno_id AND a.deleted_at IS NULL
 LEFT JOIN public.classes cl ON cl.escola_id=p_school AND cl.id=t.classe_id
 LEFT JOIN public.cursos cr ON cr.escola_id=p_school AND cr.id=t.curso_id
 )
 SELECT coalesce(jsonb_agg(to_jsonb(x) ORDER BY x.label,x.id),'[]'::jsonb) INTO rows_json FROM
 (SELECT DISTINCT id,label FROM candidates WHERE id IS NOT NULL AND label IS NOT NULL AND strpos(lower(label),lower(btrim(p_search)))>0 ORDER BY label,id LIMIT 25) x;
 RETURN jsonb_build_object('items',rows_json);
 END IF;
 body_text:=klasse_connect_private.manual_sms_template(p_template);
 IF p_scope IS NULL OR body_text IS NULL THEN RAISE EXCEPTION 'INVALID_TEMPLATE_OR_SCOPE' USING ERRCODE='22023'; END IF;
 IF p_action='enqueue' THEN
 IF p_key IS NULL OR p_preview IS NULL OR p_preview !~ '^[0-9a-f]{64}$' THEN RAISE EXCEPTION 'INVALID_REQUEST' USING ERRCODE='22023'; END IF;
 SELECT * INTO batch FROM klasse_connect_private.sms_manual_batches WHERE escola_id=p_school AND requested_by=u AND request_key=p_key;
 IF FOUND THEN
 IF (batch.scope_kind,batch.scope_id,batch.template_key,batch.preview_hash) IS DISTINCT FROM (p_kind,p_scope,p_template,p_preview) THEN RAISE EXCEPTION 'IDEMPOTENCY_CONFLICT' USING ERRCODE='22023'; END IF;
 RETURN jsonb_build_object('id',batch.id,'total',batch.total,'existing',true);
 END IF;
 END IF;
 -- Same phone + same template within Luanda day is suppressed, even after failure.
 WITH recipients AS MATERIALIZED (SELECT * FROM klasse_connect_private.manual_sms_recipients(p_school,p_kind,p_scope,n)),
 eligible AS (SELECT c.* FROM recipients c
 WHERE NOT EXISTS(SELECT 1 FROM klasse_connect_private.sms_manual_pending p JOIN klasse_connect_private.sms_manual_batches b ON b.escola_id=p.escola_id AND b.id=p.batch_id
 WHERE p.escola_id=p_school AND p.origin_day=d AND p.phone=c.phone AND b.template_key=p_template)
 AND NOT EXISTS(SELECT 1 FROM klasse_connect_private.sms_outbox o WHERE o.escola_id=p_school AND o.origin_kind='manual' AND o.origin_day=d AND o.destination=c.phone AND o.body=body_text))
 SELECT coalesce(jsonb_agg(to_jsonb(x) ORDER BY x.phone),'[]'::jsonb),count(*)::int INTO rows_json,total_count FROM eligible x;
 budget:=klasse_connect_private.sms_school_remaining(p_school,d);
 digest_value:=encode(sha256(convert_to(jsonb_build_array(p_school,u,p_kind,p_scope,p_template,d,rows_json)::text,'UTF8')),'hex');
 IF p_action='preview' THEN RETURN jsonb_build_object('total',total_count,'remaining',budget,'preview',digest_value,'body',body_text,'can_send',total_count>0 AND (budget IS NULL OR total_count<=budget)); END IF;
 IF p_preview IS DISTINCT FROM digest_value THEN RAISE EXCEPTION 'AUDIENCE_CHANGED' USING ERRCODE='22023'; END IF;
 IF total_count=0 OR (budget IS NOT NULL AND total_count>budget) THEN RAISE EXCEPTION 'MANUAL_SMS_BUDGET' USING ERRCODE='22023'; END IF;
 INSERT INTO klasse_connect_private.sms_manual_batches(escola_id,requested_by,request_key,scope_kind,scope_id,template_key,preview_hash,total)
 VALUES(p_school,u,p_key,p_kind,p_scope,p_template,p_preview,total_count) RETURNING * INTO batch;
 INSERT INTO klasse_connect_private.sms_manual_pending(escola_id,batch_id,matricula_id,aluno_id,phone,evidence_id,origin_day,expires_at)
 SELECT p_school,batch.id,x.matricula_id,x.aluno_id,x.phone,x.evidence_id,d,n+interval '6 hours'
 FROM jsonb_to_recordset(rows_json) AS x(matricula_id uuid,aluno_id uuid,phone text,evidence_id uuid);
 -- Keep the individual/small-send experience fast. Larger groups continue
 -- on subsequent worker claims. No user-visible split or quota.
 PERFORM klasse_connect_private.expand_manual_sms(p_school);
 RETURN jsonb_build_object('id',batch.id,'total',total_count,'existing',false);
END $$;
REVOKE ALL ON FUNCTION klasse_connect_private.manual_sms_request(uuid,text,text,uuid,text,text,uuid,text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION klasse_connect_private.manual_sms_request(uuid,text,text,uuid,text,text,uuid,text) TO authenticated;
CREATE FUNCTION public.klasse_sms_manual(p_school uuid,p_action text,p_kind text,p_scope uuid DEFAULT NULL,p_template text DEFAULT NULL,p_search text DEFAULT NULL,p_key uuid DEFAULT NULL,p_preview text DEFAULT NULL)
RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path='' AS $$
 SELECT klasse_connect_private.manual_sms_request(p_school,p_action,p_kind,p_scope,p_template,p_search,p_key,p_preview)
$$;
REVOKE ALL ON FUNCTION public.klasse_sms_manual(uuid,text,text,uuid,text,text,uuid,text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.klasse_sms_manual(uuid,text,text,uuid,text,text,uuid,text) TO authenticated;
-- Reserve the campaign and its financial SMS jobs in one transaction.
CREATE FUNCTION public.klasse_sms_finance_campaign(
  p_school uuid, p_year uuid, p_key uuid, p_name text, p_targets jsonb
) RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $campaign$
DECLARE
  campaign record;
  target record;
  job jsonb;
  jobs uuid[] := '{}';
  phones text[] := '{}';
  phone text;
  signature text;
BEGIN
  IF auth.uid() IS NULL OR p_school IS NULL OR p_key IS NULL OR p_year IS NULL OR
     nullif(btrim(p_name),'') IS NULL OR jsonb_typeof(p_targets) IS DISTINCT FROM 'array'
  THEN RAISE EXCEPTION 'INVALID_CAMPAIGN' USING ERRCODE='22023'; END IF;
  IF jsonb_array_length(p_targets)=0 THEN RAISE EXCEPTION 'EMPTY_CAMPAIGN' USING ERRCODE='22023'; END IF;
  signature := encode(sha256(convert_to(jsonb_build_array(p_school,p_year,p_name,p_targets)::text,'UTF8')),'hex');
  INSERT INTO public.financeiro_campanhas_cobranca
    (id,escola_id,nome,canal,status,data_agendamento,criado_por,destinatarios_stats)
  VALUES (p_key,p_school,p_name,'sms','enviando',now(),auth.uid(),jsonb_build_object('signature',signature))
  ON CONFLICT (id) DO NOTHING RETURNING * INTO campaign;
  IF NOT FOUND THEN
    SELECT * INTO campaign FROM public.financeiro_campanhas_cobranca
    WHERE id=p_key AND escola_id=p_school AND criado_por=auth.uid() AND canal='sms'
      AND destinatarios_stats->>'signature'=signature;
    IF NOT FOUND THEN RAISE EXCEPTION 'CAMPAIGN_CONFLICT' USING ERRCODE='22023'; END IF;
    RETURN to_jsonb(campaign);
  END IF;
  FOR target IN SELECT * FROM jsonb_to_recordset(p_targets) AS t(matricula uuid,version text)
  LOOP
    SELECT regexp_replace(a.telefone_responsavel,'[ ()-]','','g') INTO phone
    FROM public.matriculas m JOIN public.alunos a ON a.id=m.aluno_id AND a.escola_id=m.escola_id
    WHERE m.escola_id=p_school AND m.session_id=p_year AND m.id=target.matricula;
    IF NOT FOUND OR phone IS NULL THEN RAISE EXCEPTION 'AUDIENCE_CHANGED' USING ERRCODE='22023'; END IF;
    -- The preview checks the live debt, authorisation, feature and contact.
    job := public.klasse_connect_finance(p_school,'preview',target.matricula);
    IF (job->>'contact_version') IS DISTINCT FROM target.version THEN
      RAISE EXCEPTION 'AUDIENCE_CHANGED' USING ERRCODE='22023';
    END IF;
    phone := right(phone,9);
    IF NOT phone=ANY(phones) THEN
      job := public.klasse_connect_finance(p_school,'enqueue',target.matricula,target.version,true);
      phones := array_append(phones,phone);
      jobs := array_append(jobs,(job->>'id')::uuid);
    END IF;
  END LOOP;
  UPDATE public.financeiro_campanhas_cobranca
  SET destinatarios_stats=jsonb_build_object('signature',signature,'tipo','selecionados','total',cardinality(jobs),'jobs',jobs)
  WHERE id=p_key AND escola_id=p_school RETURNING * INTO STRICT campaign;
  RETURN to_jsonb(campaign);
END $campaign$;
REVOKE ALL ON FUNCTION public.klasse_sms_finance_campaign(uuid,uuid,uuid,text,jsonb) FROM PUBLIC,anon,service_role;
GRANT EXECUTE ON FUNCTION public.klasse_sms_finance_campaign(uuid,uuid,uuid,text,jsonb) TO authenticated;

COMMIT;
