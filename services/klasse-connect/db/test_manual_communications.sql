\set ON_ERROR_STOP on
-- Existing fixture has the full Connect SQL stack and synthetic tenants.
ALTER TABLE public.alunos ADD COLUMN IF NOT EXISTS nome text,ADD COLUMN IF NOT EXISTS nome_completo text;
ALTER TABLE public.turmas ADD COLUMN IF NOT EXISTS nome text;
CREATE TABLE IF NOT EXISTS public.cursos(id uuid PRIMARY KEY,escola_id uuid,nome text);
\ir manual_communications.sql
DO $$ BEGIN
 IF has_table_privilege('authenticated','klasse_connect_private.sms_manual_batches','SELECT')
 OR has_function_privilege('authenticated','klasse_connect_private.manual_sms_recipients(uuid,text,uuid,timestamptz)','EXECUTE')
 OR has_function_privilege('anon','public.klasse_sms_manual(uuid,text,text,uuid,text,text,uuid,text)','EXECUTE')
 OR has_table_privilege('authenticated','klasse_connect_private.sms_manual_pending','SELECT')
 OR EXISTS(SELECT 1 FROM klasse_connect_private.school_modem WHERE manual_sms_enabled)
 THEN RAISE EXCEPTION 'manual default or ACL'; END IF;
END $$;
BEGIN;
-- All test reservations and mutations roll back.
UPDATE public.anos_letivos SET ativo=false WHERE escola_id='10000000-0000-4000-8000-000000000001';
INSERT INTO public.anos_letivos(id,escola_id,ano,ativo,data_inicio) VALUES('a1000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000001',2027,true,current_date);
INSERT INTO public.cursos(id,escola_id,nome) VALUES('a1000000-0000-4000-8000-000000000002','10000000-0000-4000-8000-000000000001','Curso Manual');
INSERT INTO public.classes(id,escola_id,curso_id,numero,nome) VALUES('a1000000-0000-4000-8000-000000000003','10000000-0000-4000-8000-000000000001','a1000000-0000-4000-8000-000000000002',7,'Classe Manual');
INSERT INTO public.turmas(id,escola_id,curso_id,classe_id,session_id,ano_letivo_id,status_validacao,nome) VALUES('a1000000-0000-4000-8000-000000000004','10000000-0000-4000-8000-000000000001','a1000000-0000-4000-8000-000000000002','a1000000-0000-4000-8000-000000000003','a1000000-0000-4000-8000-000000000001','a1000000-0000-4000-8000-000000000001','ativo','Turma Manual');
INSERT INTO public.alunos(id,escola_id,telefone_responsavel,nome)
SELECT ('a2000000-0000-4000-8000-00000000000'||i)::uuid,'10000000-0000-4000-8000-000000000001',CASE WHEN i<=2 THEN '929555001' ELSE '92955500'||i END,'Aluno Manual '||i FROM generate_series(1,4) i;
INSERT INTO public.matriculas(id,escola_id,aluno_id,status,ativo,ano_letivo,turma_id,session_id)
SELECT ('a3000000-0000-4000-8000-00000000000'||i)::uuid,'10000000-0000-4000-8000-000000000001',('a2000000-0000-4000-8000-00000000000'||i)::uuid,'ativo',true,2027,'a1000000-0000-4000-8000-000000000004','a1000000-0000-4000-8000-000000000001' FROM generate_series(1,4) i;
-- Fourth student has no evidence and must be excluded.
INSERT INTO klasse_connect_private.sms_guardian_consent(escola_id,aluno_id,phone,evidence_id,recorded_at,expires_at)
SELECT escola_id,id,klasse_connect_private.angola_mobile(telefone_responsavel),gen_random_uuid(),now()-interval '1 day',now()+interval '1 day'
FROM public.alunos WHERE id IN ('a2000000-0000-4000-8000-000000000001','a2000000-0000-4000-8000-000000000002','a2000000-0000-4000-8000-000000000003');
UPDATE klasse_connect_private.school_modem SET automation_enabled=true,manual_sms_enabled=true,automation_daily_ceiling=500,automation_daily_limit=500,automation_priority_reserve_percent=0 WHERE escola_id='10000000-0000-4000-8000-000000000001';
INSERT INTO auth.users VALUES('a4000000-0000-4000-8000-000000000001');
INSERT INTO public.profiles VALUES('a4000000-0000-4000-8000-000000000001',NULL);
INSERT INTO public.escola_users VALUES('10000000-0000-4000-8000-000000000001','a4000000-0000-4000-8000-000000000001','k12','secretaria',NULL);
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','a4000000-0000-4000-8000-000000000001',true);

SAVEPOINT campaign_test;
RESET ROLE;
CREATE TABLE IF NOT EXISTS public.financeiro_campanhas_cobranca (
 id uuid PRIMARY KEY, escola_id uuid, nome text, canal text, status text, data_agendamento timestamptz,
 criado_por uuid, destinatarios_stats jsonb
);
GRANT SELECT,INSERT,UPDATE ON public.financeiro_campanhas_cobranca TO authenticated;
GRANT SELECT ON public.matriculas,public.alunos TO authenticated;
UPDATE public.escola_users SET papel='admin' WHERE user_id=auth.uid();
UPDATE klasse_connect_private.school_modem SET finance_sms_enabled=true WHERE escola_id='10000000-0000-4000-8000-000000000001';
INSERT INTO public.school_operating_profiles(school_id,status,finance_model,effective_from) VALUES('10000000-0000-4000-8000-000000000001','active','tuition',current_date-1);
INSERT INTO public.mensalidades(escola_id,aluno_id,ano_letivo,status,data_vencimento,valor_previsto,valor_pago_total)
SELECT escola_id,id,'2027','pendente',current_date-1,100,0 FROM public.alunos WHERE id::text LIKE 'a2000000-%';
SET LOCAL ROLE authenticated;
DO $$
DECLARE
 s uuid:='10000000-0000-4000-8000-000000000001';
 y uuid:='a1000000-0000-4000-8000-000000000001';
 k uuid:=gen_random_uuid(); targets jsonb; campaign jsonb;
BEGIN
 SELECT jsonb_agg(jsonb_build_object('matricula',id,'version',public.klasse_connect_finance(s,'preview',id)->>'contact_version') ORDER BY id)
 INTO targets FROM public.matriculas WHERE session_id=y AND id::text LIKE 'a3000000-%';
 BEGIN
  PERFORM public.klasse_sms_finance_campaign(s,y,k,'teste',jsonb_set(targets,'{3,version}','"invalid"'));
  RAISE EXCEPTION 'accepted changed contact';
 EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
 IF EXISTS(SELECT 1 FROM public.financeiro_campanhas_cobranca WHERE id=k) THEN RAISE EXCEPTION 'partial campaign'; END IF;
 campaign:=public.klasse_sms_finance_campaign(s,y,k,'teste',targets);
 IF (campaign#>>'{destinatarios_stats,total}')::int IS DISTINCT FROM 3 THEN RAISE EXCEPTION 'expected three unique contacts'; END IF;
 IF public.klasse_sms_finance_campaign(s,y,k,'teste',targets) IS DISTINCT FROM campaign THEN RAISE EXCEPTION 'campaign retry changed'; END IF;
END $$;
ROLLBACK TO SAVEPOINT campaign_test;
DO $$
DECLARE s uuid:='10000000-0000-4000-8000-000000000001'; t uuid:='a1000000-0000-4000-8000-000000000004'; p jsonb; a jsonb; k uuid:=gen_random_uuid(); search_result jsonb;
BEGIN
 IF public.klasse_sms_manual(s,'status','student')->>'enabled' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'manual status'; END IF;
 search_result:=public.klasse_sms_manual(s,'search','student',NULL,NULL,'Aluno Manual');
 IF jsonb_array_length(search_result->'items')<>4 OR search_result::text LIKE '%929555%' THEN RAISE EXCEPTION 'search privacy or scope'; END IF;
 IF jsonb_array_length(public.klasse_sms_manual(s,'search','course',NULL,NULL,'Curso Manual')->'items')<>1 THEN RAISE EXCEPTION 'course search'; END IF;
 IF public.klasse_sms_manual(s,'preview','class','a1000000-0000-4000-8000-000000000003','notice')->>'total' IS DISTINCT FROM '2' THEN RAISE EXCEPTION 'class preview'; END IF;
 IF public.klasse_sms_manual(s,'preview','course','a1000000-0000-4000-8000-000000000002','notice')->>'total' IS DISTINCT FROM '2' THEN RAISE EXCEPTION 'course preview'; END IF;
 IF public.klasse_sms_manual(s,'preview','student','a2000000-0000-4000-8000-000000000004','notice')->>'total' IS DISTINCT FROM '0' THEN RAISE EXCEPTION 'missing consent allowed'; END IF;
 p:=public.klasse_sms_manual(s,'preview','classroom',t,'notice');
 IF p->>'total' IS DISTINCT FROM '2' OR p->>'can_send' IS DISTINCT FROM 'true' OR p::text LIKE '%929555%' THEN RAISE EXCEPTION 'preview dedup or privacy'; END IF;
 BEGIN PERFORM public.klasse_sms_manual(s,'enqueue','classroom',t,'notice',NULL,k,repeat('0',64)); RAISE EXCEPTION 'stale preview accepted'; EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
 a:=public.klasse_sms_manual(s,'enqueue','classroom',t,'notice',NULL,k,p->>'preview');
 IF a->>'total' IS DISTINCT FROM '2' OR a->>'existing' IS DISTINCT FROM 'false' THEN RAISE EXCEPTION 'manual enqueue'; END IF;
 IF public.klasse_sms_manual(s,'enqueue','classroom',t,'notice',NULL,k,p->>'preview')->>'existing' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'manual replay'; END IF;
 IF jsonb_array_length(public.klasse_sms_manual(s,'history','student')->'items')<>1 THEN RAISE EXCEPTION 'manual history'; END IF;
 IF public.klasse_sms_manual(s,'preview','classroom',t,'notice')->>'total' IS DISTINCT FROM '0' THEN RAISE EXCEPTION 'duplicate template contact'; END IF;
 IF (public.klasse_sms_manual(s,'preview','classroom',t,'meeting')->>'remaining')::int<>(p->>'remaining')::int-2 THEN RAISE EXCEPTION 'shared budget'; END IF;
 BEGIN PERFORM public.klasse_sms_manual('10000000-0000-4000-8000-000000000002','search','student',NULL,NULL,'Aluno'); RAISE EXCEPTION 'cross tenant'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN PERFORM public.klasse_connect_manage(s,'issue','not allowed'); RAISE EXCEPTION 'secretaria gained modem privilege'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
RESET ROLE;
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','20000000-0000-4000-8000-000000000001',true);
DO $$ BEGIN
 IF jsonb_array_length(public.klasse_sms_manual('10000000-0000-4000-8000-000000000001','history','student')->'items')<>0 THEN RAISE EXCEPTION 'history actor leak'; END IF;
END $$;
SELECT set_config('request.jwt.claim.sub','a4000000-0000-4000-8000-000000000001',true);
RESET ROLE;
DO $$
DECLARE s uuid:='10000000-0000-4000-8000-000000000001'; j uuid;
BEGIN
 IF (SELECT count(*) FROM klasse_connect_private.sms_outbox WHERE origin_kind='manual')<>2 THEN RAISE EXCEPTION 'duplicate physical job'; END IF;
 SELECT id INTO j FROM klasse_connect_private.sms_outbox WHERE origin_kind='manual' AND origin_aluno='a2000000-0000-4000-8000-000000000001';
 IF j IS NULL OR NOT klasse_connect_private.manual_sms_still_valid(s,j) THEN RAISE EXCEPTION 'manual START predicate'; END IF;
 UPDATE klasse_connect_private.sms_outbox SET approved_by=NULL WHERE id=j;
 IF klasse_connect_private.manual_sms_still_valid(s,j) THEN RAISE EXCEPTION 'deleted actor allowed'; END IF;
 UPDATE klasse_connect_private.sms_outbox SET approved_by='a4000000-0000-4000-8000-000000000001' WHERE id=j;
 UPDATE klasse_connect_private.sms_guardian_consent SET revoked_at=now() WHERE escola_id=s AND aluno_id='a2000000-0000-4000-8000-000000000001';
 IF klasse_connect_private.manual_sms_still_valid(s,j) THEN RAISE EXCEPTION 'revoked consent START'; END IF;
 UPDATE public.escola_users SET papel='professor' WHERE escola_id=s AND user_id='a4000000-0000-4000-8000-000000000001';
 IF EXISTS(SELECT 1 FROM klasse_connect_private.sms_outbox o WHERE o.origin_kind='manual' AND klasse_connect_private.manual_sms_still_valid(s,o.id)) THEN RAISE EXCEPTION 'revoked role START'; END IF;
END $$;
SET LOCAL ROLE authenticated;
DO $$ BEGIN
 BEGIN PERFORM public.klasse_sms_manual('10000000-0000-4000-8000-000000000001','search','student',NULL,NULL,'Aluno'); RAISE EXCEPTION 'teacher manual access'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
RESET ROLE;
ROLLBACK;

-- Large audience: one explicit action, no commercial daily ceiling, bounded expansion.
BEGIN;
UPDATE public.anos_letivos SET ativo=false WHERE escola_id='10000000-0000-4000-8000-000000000001';
INSERT INTO public.anos_letivos(id,escola_id,ano,ativo,data_inicio) VALUES('b1000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000001',2027,true,current_date);
INSERT INTO public.cursos(id,escola_id,nome) VALUES('b1000000-0000-4000-8000-000000000002','10000000-0000-4000-8000-000000000001','Curso Grande');
INSERT INTO public.classes(id,escola_id,curso_id,numero,nome) VALUES('b1000000-0000-4000-8000-000000000003','10000000-0000-4000-8000-000000000001','b1000000-0000-4000-8000-000000000002',7,'Classe Grande');
INSERT INTO public.turmas(id,escola_id,curso_id,classe_id,session_id,ano_letivo_id,status_validacao,nome) VALUES('b1000000-0000-4000-8000-000000000004','10000000-0000-4000-8000-000000000001','b1000000-0000-4000-8000-000000000002','b1000000-0000-4000-8000-000000000003','b1000000-0000-4000-8000-000000000001','b1000000-0000-4000-8000-000000000001','ativo','Turma Grande');
INSERT INTO public.alunos(id,escola_id,telefone_responsavel,nome)
SELECT ('b2000000-0000-4000-8000-'||lpad(i::text,12,'0'))::uuid,'10000000-0000-4000-8000-000000000001','929'||lpad(i::text,6,'0'),'Aluno sintético '||i FROM generate_series(1,850) i;
INSERT INTO public.matriculas(id,escola_id,aluno_id,status,ativo,ano_letivo,turma_id,session_id)
SELECT ('b3000000-0000-4000-8000-'||lpad(i::text,12,'0'))::uuid,'10000000-0000-4000-8000-000000000001',('b2000000-0000-4000-8000-'||lpad(i::text,12,'0'))::uuid,'ativo',true,2027,'b1000000-0000-4000-8000-000000000004','b1000000-0000-4000-8000-000000000001' FROM generate_series(1,850) i;
INSERT INTO klasse_connect_private.sms_guardian_consent(escola_id,aluno_id,phone,evidence_id,recorded_at,expires_at)
SELECT escola_id,id,klasse_connect_private.angola_mobile(telefone_responsavel),gen_random_uuid(),now()-interval '1 day',now()+interval '1 day'
FROM public.alunos WHERE id::text LIKE 'b2000000-%';
UPDATE klasse_connect_private.school_modem SET automation_enabled=true,manual_sms_enabled=true,automation_daily_limit=NULL WHERE escola_id='10000000-0000-4000-8000-000000000001';
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','20000000-0000-4000-8000-000000000001',true);
DO $$
DECLARE s uuid:='10000000-0000-4000-8000-000000000001'; t uuid:='b1000000-0000-4000-8000-000000000004'; p jsonb; a jsonb; k uuid:=gen_random_uuid();
BEGIN
 p:=public.klasse_sms_manual(s,'preview','classroom',t,'notice');
 IF p->>'total' IS DISTINCT FROM '850' OR p->>'remaining' IS NOT NULL OR p->>'can_send' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'unlimited preview %',p; END IF;
 a:=public.klasse_sms_manual(s,'enqueue','classroom',t,'notice',NULL,k,p->>'preview');
 IF a->>'total' IS DISTINCT FROM '850' THEN RAISE EXCEPTION 'large batch rejected'; END IF;
 IF public.klasse_sms_manual(s,'enqueue','classroom',t,'notice',NULL,k,p->>'preview')->>'existing' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'large batch replay'; END IF;
 IF public.klasse_sms_manual(s,'preview','classroom',t,'notice')->>'total' IS DISTINCT FROM '0' THEN RAISE EXCEPTION 'pending target duplicate'; END IF;
 IF (public.klasse_sms_manual(s,'history','student')->'items'->0->>'pending')::int<>850 THEN RAISE EXCEPTION 'history missing deferred recipients'; END IF;
END $$;
RESET ROLE;
DO $$
DECLARE s uuid:='10000000-0000-4000-8000-000000000001'; before_count bigint; n integer; i integer; target uuid;
BEGIN
 IF (SELECT count(*) FROM klasse_connect_private.sms_outbox WHERE origin_kind='manual')<>20 OR (SELECT count(*) FROM klasse_connect_private.sms_manual_pending WHERE state='pending')<>830 THEN RAISE EXCEPTION 'initial expansion unbounded'; END IF;
 IF (SELECT pending FROM klasse_connect_private.sms_manual_backlog(s))<>830 OR (SELECT pending FROM klasse_connect_private.sms_manual_backlog('10000000-0000-4000-8000-000000000002'))<>0 THEN RAISE EXCEPTION 'backlog scope or count'; END IF;
 IF (klasse_connect_private.sms_school_health(s)->>'queue_pending')::bigint<850 THEN RAISE EXCEPTION 'Super Admin missing pending expansion'; END IF;
 IF has_function_privilege('authenticated','klasse_connect_private.sms_manual_backlog(uuid)','EXECUTE') THEN RAISE EXCEPTION 'backlog privilege leak'; END IF;
 before_count:=klasse_connect_private.sms_used_on_day(s,(statement_timestamp() AT TIME ZONE 'Africa/Luanda')::date);
 SELECT id INTO target FROM klasse_connect_private.sms_manual_pending WHERE state='pending' ORDER BY id LIMIT 1;
 UPDATE klasse_connect_private.sms_manual_pending SET expires_at=now()-interval '1 second' WHERE id=target;
 FOR i IN 1..42 LOOP
  n:=klasse_connect_private.expand_manual_sms(s);
  IF n>20 THEN RAISE EXCEPTION 'chunk exceeds technical bound'; END IF;
 END LOOP;
 IF (SELECT count(*) FROM klasse_connect_private.sms_outbox WHERE origin_kind='manual')<>849 OR EXISTS(SELECT 1 FROM klasse_connect_private.sms_manual_pending WHERE state='pending') OR (SELECT count(*) FROM klasse_connect_private.sms_manual_pending WHERE state='not_sent')<>1 THEN RAISE EXCEPTION 'expansion lost or duplicated contacts'; END IF;
 IF klasse_connect_private.sms_used_on_day(s,(statement_timestamp() AT TIME ZONE 'Africa/Luanda')::date)<>before_count THEN RAISE EXCEPTION 'reservation double-counted'; END IF;
 IF klasse_connect_private.expand_manual_sms(s)<>0 THEN RAISE EXCEPTION 'completed audience replayed'; END IF;
END $$;
ROLLBACK;
