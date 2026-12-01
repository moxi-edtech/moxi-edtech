\set ON_ERROR_STOP on
-- Disposable source contract. Real RAA, data policy and pricing replay is a release gate.
ALTER TABLE public.alunos ADD COLUMN deleted_at timestamptz;
ALTER TABLE public.matriculas ADD COLUMN turma_id uuid,ADD COLUMN created_at timestamptz DEFAULT now(),ADD COLUMN numero_matricula text,ADD COLUMN status_fecho_origem text;
ALTER TABLE public.candidaturas ADD COLUMN ano_letivo integer,ADD COLUMN source text;
ALTER TABLE public.servico_pedidos ADD COLUMN contexto jsonb,ADD COLUMN created_at timestamptz DEFAULT now();
ALTER TABLE public.mensalidades ADD COLUMN matricula_id uuid,ADD COLUMN ano_referencia integer;
CREATE TABLE public.anos_letivos(id uuid PRIMARY KEY,escola_id uuid,ano integer,ativo boolean,data_inicio date);
CREATE TABLE public.rematricula_janelas(id uuid PRIMARY KEY,escola_id uuid,ano_letivo integer,ativa boolean,data_inicio timestamptz,data_fim timestamptz);
CREATE TABLE public.classes(id uuid PRIMARY KEY,escola_id uuid,curso_id uuid,numero integer,nome text,created_at timestamptz DEFAULT now());
CREATE TABLE public.turmas(id uuid PRIMARY KEY,escola_id uuid,curso_id uuid,classe_id uuid);
CREATE TABLE public.servicos_escola(id uuid PRIMARY KEY,escola_id uuid,codigo text,nome text,valor_base numeric,ativo boolean);
CREATE TABLE public.financeiro_tabelas(id uuid PRIMARY KEY,escola_id uuid,ano_letivo integer,curso_id uuid,classe_id uuid,valor_confirmacao numeric,updated_at timestamptz DEFAULT now(),created_at timestamptz DEFAULT now());
CREATE TABLE public.fixture_renewal_raa(matricula_id uuid PRIMARY KEY,decision text,fonte_decisao text);
CREATE FUNCTION public.resolve_raa_progression_for_matricula(uuid,uuid) RETURNS jsonb LANGUAGE sql AS $$
 SELECT jsonb_build_object('decision',r.decision,'fonte_decisao',r.fonte_decisao,'destino','proxima_etapa','regime',jsonb_build_object('classe_num',7)) FROM public.fixture_renewal_raa r WHERE r.matricula_id=$2
$$;
CREATE SCHEMA IF NOT EXISTS internal;
-- Synthetic authorization substitute: actual guard verified in full replay.
CREATE FUNCTION internal.klasse_grade_portal_owner(uuid,uuid) RETURNS boolean LANGUAGE sql STABLE AS $$
 SELECT auth.uid()='20000000-0000-4000-8000-000000000002'::uuid AND EXISTS(SELECT 1 FROM public.matriculas m WHERE m.escola_id=$1 AND m.id=$2 AND m.aluno_id='40000000-0000-4000-8000-000000000012');
$$;
CREATE FUNCTION public.current_tenant_escola_id() RETURNS uuid LANGUAGE sql STABLE AS $$
 SELECT CASE WHEN auth.uid() IN ('20000000-0000-4000-8000-000000000001'::uuid,'20000000-0000-4000-8000-000000000002'::uuid) THEN '10000000-0000-4000-8000-000000000001'::uuid END
$$;
CREATE FUNCTION public.resolve_regime_academico(uuid) RETURNS jsonb LANGUAGE sql STABLE AS $$
 SELECT jsonb_build_object('classe_num',7)
$$;
\ir renewal_automations.sql
-- Test actual START and policy revocation with a fixture lease, not physical SMS.
-- Each subtransaction rolls back all temporary state, even on successful checks.
CREATE FUNCTION pg_temp.assert_candidate_start(p_event text) RETURNS void LANGUAGE plpgsql AS $$
DECLARE s uuid:='10000000-0000-4000-8000-000000000001'; j uuid; l uuid; g uuid; e bigint; x jsonb; deny boolean;
BEGIN
 SELECT id INTO j FROM klasse_connect_private.sms_outbox o WHERE o.escola_id=s AND o.automation_event=p_event AND o.state='queued'
 AND klasse_connect_private.automation_still_valid(s,o.id) ORDER BY o.created_at,o.id LIMIT 1;
 IF j IS NULL THEN RAISE EXCEPTION 'candidate % positive fixture missing',p_event; END IF;
 FOREACH deny IN ARRAY ARRAY[false,true] LOOP
  BEGIN
   DELETE FROM klasse_connect_private.sms_outbox WHERE escola_id=s AND state IN ('leased','sending') AND id<>j;
   UPDATE klasse_connect_private.gateways SET last_seen_at=clock_timestamp(),modem_state='ready_for_test',modem_fingerprint=repeat('f',64)
    WHERE escola_id=s AND token_hash=repeat('c',64) AND revoked_at IS NULL RETURNING id INTO g;
   IF g IS NULL THEN RAISE EXCEPTION 'fixture gateway missing'; END IF;
   UPDATE klasse_connect_private.school_modem SET active_gateway=g,epoch=epoch+1 WHERE escola_id=s RETURNING epoch INTO e;
   l:=gen_random_uuid();
   UPDATE klasse_connect_private.sms_outbox SET state='leased',gateway_id=g,lease_id=l,lease_epoch=e,lease_until=clock_timestamp()+interval '45 seconds' WHERE id=j;
   IF deny THEN
    UPDATE klasse_connect_private.sms_event_preferences SET enabled=false WHERE escola_id=s AND event_key=p_event;
   END IF;
   x:=public.klasse_sms_worker(repeat('c',64),'start',j,l);
   IF deny THEN
    IF x->>'ok' IS DISTINCT FROM 'false' OR x ? 'job' OR NOT EXISTS(SELECT 1 FROM klasse_connect_private.sms_outbox WHERE id=j AND state='not_sent' AND failure_reason='business_invalidated')
    THEN RAISE EXCEPTION 'candidate % policy revocation failed',p_event; END IF;
   ELSE
    IF x->>'ok' IS DISTINCT FROM 'true' OR x->'job'->>'id' IS DISTINCT FROM j::text OR NOT (x->'job' ? 'body')
    THEN RAISE EXCEPTION 'candidate % START failed',p_event; END IF;
    x:=public.klasse_sms_worker(repeat('c',64),'start',j,l);
    IF x->>'ok' IS DISTINCT FROM 'false' OR x ? 'job' THEN RAISE EXCEPTION 'candidate % duplicate START',p_event; END IF;
   END IF;
   RAISE EXCEPTION USING ERRCODE='PZ001',MESSAGE='rollback fixture';
  EXCEPTION WHEN SQLSTATE 'PZ001' THEN NULL;
  END;
 END LOOP;
END $$;
INSERT INTO public.anos_letivos VALUES ('c0000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000001',2026,true);
INSERT INTO public.rematricula_janelas VALUES ('c0000000-0000-4000-8000-000000000002','10000000-0000-4000-8000-000000000001',2027,true,now()-interval '1 hour',now()+interval '1 hour');
INSERT INTO public.classes VALUES
 ('c0000000-0000-4000-8000-000000000003','10000000-0000-4000-8000-000000000001','c0000000-0000-4000-8000-000000000005',7,'7 classe'),
 ('c0000000-0000-4000-8000-000000000004','10000000-0000-4000-8000-000000000001','c0000000-0000-4000-8000-000000000005',8,'8 classe');
INSERT INTO public.turmas VALUES ('c0000000-0000-4000-8000-000000000006','10000000-0000-4000-8000-000000000001','c0000000-0000-4000-8000-000000000005','c0000000-0000-4000-8000-000000000003');
INSERT INTO public.servicos_escola VALUES ('c0000000-0000-4000-8000-000000000007','10000000-0000-4000-8000-000000000001','SERV_REMATRICULA','Rematricula',100,true);
INSERT INTO public.alunos(id,escola_id,telefone_responsavel) VALUES ('40000000-0000-4000-8000-000000000012','10000000-0000-4000-8000-000000000001','926000012');
INSERT INTO public.matriculas(id,escola_id,aluno_id,status,ativo,ano_letivo,turma_id) VALUES ('50000000-0000-4000-8000-000000000012','10000000-0000-4000-8000-000000000001','40000000-0000-4000-8000-000000000012','concluido',false,2026,'c0000000-0000-4000-8000-000000000006');
INSERT INTO public.fixture_renewal_raa VALUES ('50000000-0000-4000-8000-000000000012','transitou');
DO $$ BEGIN
 IF (SELECT implemented FROM klasse_connect_private.sms_event_catalog WHERE key='enrollment.renewal') THEN RAISE EXCEPTION 'premature activation'; END IF;
 IF klasse_connect_private.renewal_sms_eligible('10000000-0000-4000-8000-000000000002','40000000-0000-4000-8000-000000000012','c0000000-0000-4000-8000-000000000002') IS NOT NULL THEN RAISE EXCEPTION 'tenant bypass'; END IF;
 IF klasse_connect_private.renewal_sms_eligible('10000000-0000-4000-8000-000000000001','40000000-0000-4000-8000-000000000012','c0000000-0000-4000-8000-000000000002') IS DISTINCT FROM '50000000-0000-4000-8000-000000000012'::uuid THEN RAISE EXCEPTION 'valid source rejected'; END IF;
END $$;
-- Reservation is not a completed renewal; a pending request suppresses invitations only.
DO $$
DECLARE s uuid:='10000000-0000-4000-8000-000000000001'; a uuid:='40000000-0000-4000-8000-000000000012'; w uuid:='c0000000-0000-4000-8000-000000000002'; m uuid:='50000000-0000-4000-8000-000000000099'; p uuid:='c0000000-0000-4000-8000-000000000099';
BEGIN
 INSERT INTO public.matriculas(id,escola_id,aluno_id,status,ativo,ano_letivo,turma_id) VALUES(m,s,a,'ativo',true,2027,'c0000000-0000-4000-8000-000000000006');
 IF klasse_connect_private.renewal_sms_eligible(s,a,w) IS NULL THEN RAISE EXCEPTION 'reservation wrongly blocks eligibility'; END IF;
 INSERT INTO public.servico_pedidos(id,escola_id,aluno_id,matricula_id,servico_codigo,status,contexto) VALUES(p,s,a,m,'SERV_REMATRICULA','pending_payment',jsonb_build_object('origem','portal_rematricula','ano_letivo',2027,'matricula_destino_id',m));
 IF klasse_connect_private.renewal_sms_eligible(s,a,w) IS NULL OR klasse_connect_private.renewal_sms_invitation_source(s,a,w) IS NOT NULL THEN RAISE EXCEPTION 'pending payment contract'; END IF;
 UPDATE public.servico_pedidos SET status='granted' WHERE id=p;
 UPDATE public.matriculas SET numero_matricula='FIXTURE' WHERE id=m;
 IF klasse_connect_private.renewal_sms_eligible(s,a,w) IS NOT NULL THEN RAISE EXCEPTION 'completed renewal accepted'; END IF;
 DELETE FROM public.servico_pedidos WHERE id=p;
 DELETE FROM public.matriculas WHERE id=m;
END $$;
SET ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','20000000-0000-4000-8000-000000000002',false);
DO $$ BEGIN
 IF public.klasse_rematricula_eligible('10000000-0000-4000-8000-000000000001','40000000-0000-4000-8000-000000000012') IS DISTINCT FROM true THEN RAISE EXCEPTION 'owned eligibility failed'; END IF;
 IF public.klasse_rematricula_eligible('10000000-0000-4000-8000-000000000002','40000000-0000-4000-8000-000000000012') THEN RAISE EXCEPTION 'portal tenant leak'; END IF;
END $$;
SELECT set_config('request.jwt.claim.sub','20000000-0000-4000-8000-000000000001',false);
DO $$ BEGIN
 IF public.klasse_rematricula_eligible('10000000-0000-4000-8000-000000000001','40000000-0000-4000-8000-000000000012') IS DISTINCT FROM true
 OR public.klasse_rematricula_eligible('10000000-0000-4000-8000-000000000002','40000000-0000-4000-8000-000000000012')
 THEN RAISE EXCEPTION 'staff eligibility scope'; END IF;
END $$;
RESET ROLE;
DO $$
DECLARE s uuid:='10000000-0000-4000-8000-000000000001'; a uuid:='40000000-0000-4000-8000-000000000012'; w uuid:='c0000000-0000-4000-8000-000000000002';
BEGIN
 UPDATE public.matriculas SET status_fecho_origem='override_admin' WHERE escola_id=s AND aluno_id=a;
 IF klasse_connect_private.renewal_sms_eligible(s,a,w) IS NULL OR klasse_connect_private.renewal_sms_invitation_source(s,a,w) IS NOT NULL
 THEN RAISE EXCEPTION 'unratified historical RAA invitation'; END IF;
 UPDATE public.fixture_renewal_raa SET fonte_decisao='historico_documental_ratificado';
 IF klasse_connect_private.renewal_sms_invitation_source(s,a,w) IS NULL THEN RAISE EXCEPTION 'ratified historical RAA rejected'; END IF;
 UPDATE public.fixture_renewal_raa SET fonte_decisao=NULL;
 UPDATE public.matriculas SET status_fecho_origem=NULL WHERE escola_id=s AND aluno_id=a;
END $$;
-- Fail closed for an incomplete RAA result, explicit zero price, and a pending request.
DO $$
DECLARE s uuid:='10000000-0000-4000-8000-000000000001'; a uuid:='40000000-0000-4000-8000-000000000012'; w uuid:='c0000000-0000-4000-8000-000000000002';
BEGIN
 UPDATE public.fixture_renewal_raa SET decision='pendente';
 IF klasse_connect_private.renewal_sms_eligible(s,a,w) IS NOT NULL THEN RAISE EXCEPTION 'pending RAA accepted'; END IF;
 UPDATE public.fixture_renewal_raa SET decision='transitou';
 INSERT INTO public.financeiro_tabelas(id,escola_id,ano_letivo,classe_id,valor_confirmacao) VALUES
 ('c0000000-0000-4000-8000-000000000008',s,2027,'c0000000-0000-4000-8000-000000000004',0);
 IF klasse_connect_private.renewal_sms_eligible(s,a,w) IS NOT NULL THEN RAISE EXCEPTION 'explicit zero price accepted'; END IF;
 DELETE FROM public.financeiro_tabelas WHERE id='c0000000-0000-4000-8000-000000000008';
 INSERT INTO public.candidaturas(id,escola_id,aluno_id,ano_letivo,source,status,nome_candidato,dados_candidato)
 VALUES('c0000000-0000-4000-8000-000000000009',s,a,2027,'PORTAL_ALUNO_REMATRICULA','submetida','Fixture','{}');
 IF klasse_connect_private.renewal_sms_eligible(s,a,w) IS NOT NULL THEN RAISE EXCEPTION 'pending candidature accepted'; END IF;
 DELETE FROM public.candidaturas WHERE id='c0000000-0000-4000-8000-000000000009';
END $$;
-- No individual consent fixture: the school policy must discover the student.
UPDATE klasse_connect_private.sms_event_catalog SET implemented=true WHERE key='enrollment.renewal';
SET ROLE authenticated;
SELECT public.klasse_sms_automation_settings('10000000-0000-4000-8000-000000000001','enrollment.renewal',true);
RESET ROLE;
-- Start from the beginning; simulate bounded pages with the cooldown reset only in fixture.
DO $$
DECLARE s uuid:='10000000-0000-4000-8000-000000000001'; j uuid; i integer;
BEGIN
 FOR i IN 1..5 LOOP
   PERFORM klasse_connect_private.discover_renewal_sms(s);
   UPDATE klasse_connect_private.sms_renewal_scan SET next_scan_at=now()-interval '1 second' WHERE escola_id=s;
 END LOOP;
 SELECT id INTO j FROM klasse_connect_private.sms_outbox WHERE escola_id=s AND automation_event='enrollment.renewal';
 IF j IS NULL OR NOT klasse_connect_private.automation_still_valid(s,j) THEN RAISE EXCEPTION 'renewal discovery failed'; END IF;
 IF (SELECT count(*) FROM klasse_connect_private.sms_outbox WHERE escola_id=s AND automation_event='enrollment.renewal')<>1 THEN RAISE EXCEPTION 'duplicate'; END IF;
 PERFORM pg_temp.assert_candidate_start('enrollment.renewal');
 UPDATE public.rematricula_janelas SET ativa=false WHERE escola_id=s;
 IF klasse_connect_private.automation_still_valid(s,j) THEN RAISE EXCEPTION 'closed window allowed'; END IF;
 UPDATE public.rematricula_janelas SET ativa=true WHERE escola_id=s;
 INSERT INTO public.mensalidades(escola_id,aluno_id,ano_letivo,status,data_vencimento,valor_previsto,valor_pago_total,matricula_id,ano_referencia)
 VALUES(s,'40000000-0000-4000-8000-000000000012','2026','pendente',current_date-2,100,0,'50000000-0000-4000-8000-000000000012',2026);
 IF klasse_connect_private.automation_still_valid(s,j) THEN RAISE EXCEPTION 'new debt allowed'; END IF;
 IF has_function_privilege('authenticated','klasse_connect_private.discover_renewal_sms(uuid)','EXECUTE') THEN RAISE EXCEPTION 'discovery exposed'; END IF;
END $$;
-- Exercise the actual START branch; only the test fixture discards prior messages.
DELETE FROM klasse_connect_private.sms_outbox WHERE automation_event IS DISTINCT FROM 'enrollment.renewal';
UPDATE klasse_connect_private.school_modem SET active_gateway=NULL WHERE escola_id='10000000-0000-4000-8000-000000000001';
UPDATE klasse_connect_private.gateways SET last_seen_at=now(),modem_state='ready_for_test',modem_fingerprint=repeat('f',64) WHERE token_hash=repeat('c',64);
SET ROLE service_role;
DO $$
DECLARE x jsonb; j uuid; lease uuid;
BEGIN
 x:=public.klasse_sms_worker(repeat('c',64),'claim');
 j:=(x->'job'->>'id')::uuid;lease:=(x->'job'->>'lease')::uuid;
 IF j IS NULL OR lease IS NULL THEN RAISE EXCEPTION 'renewal lease missing'; END IF;
 x:=public.klasse_sms_worker(repeat('c',64),'start',j,lease);
 IF x->>'ok' IS DISTINCT FROM 'false' OR x ? 'job' THEN RAISE EXCEPTION 'stale renewal START leaked payload'; END IF;
 IF (SELECT state FROM klasse_connect_private.sms_outbox WHERE id=j) IS DISTINCT FROM 'not_sent' THEN RAISE EXCEPTION 'invalid renewal not canceled'; END IF;
END $$;
RESET ROLE;

-- A distinct later window may produce a new invitation for the same origin;
-- reopening the same window does not bypass idempotence. Only fixture shifts the daily quota.
DELETE FROM public.mensalidades WHERE aluno_id='40000000-0000-4000-8000-000000000012';
UPDATE klasse_connect_private.sms_outbox SET origin_day=origin_day-1 WHERE automation_event='enrollment.renewal';
UPDATE public.rematricula_janelas SET ativa=false WHERE escola_id='10000000-0000-4000-8000-000000000001';
INSERT INTO public.rematricula_janelas VALUES('c0000000-0000-4000-8000-000000000088','10000000-0000-4000-8000-000000000001',2027,true,now()-interval '1 minute',now()+interval '1 hour');
DO $$
DECLARE s uuid:='10000000-0000-4000-8000-000000000001'; i integer;
BEGIN
 FOR i IN 1..5 LOOP
   PERFORM klasse_connect_private.discover_renewal_sms(s);
   UPDATE klasse_connect_private.sms_renewal_scan SET next_scan_at=now()-interval '1 second' WHERE escola_id=s;
 END LOOP;
 IF (SELECT count(*) FROM klasse_connect_private.sms_outbox WHERE escola_id=s AND automation_event='enrollment.renewal')<>2 THEN RAISE EXCEPTION 'new window invitation missing'; END IF;
 IF (SELECT count(*) FROM klasse_connect_private.sms_outbox o WHERE o.escola_id=s AND o.automation_event='enrollment.renewal' AND klasse_connect_private.automation_still_valid(s,o.id))<>1 THEN RAISE EXCEPTION 'old window revived'; END IF;
 IF (SELECT count(*) FROM klasse_connect_private.sms_renewal_invites WHERE escola_id=s AND aluno_id='40000000-0000-4000-8000-000000000012')<>2 THEN RAISE EXCEPTION 'window identity invalid'; END IF;
END $$;
