BEGIN;
INSERT INTO auth.users(id) VALUES('10000000-0000-4000-8000-000000000009');
INSERT INTO public.profiles(user_id,role) VALUES('10000000-0000-4000-8000-000000000009','diretor_pedagogico');
INSERT INTO public.escola_users VALUES('00000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000009','k12','diretor_pedagogico');
INSERT INTO auth.sessions(id,user_id) VALUES('10000000-0000-4000-8000-000000000099','10000000-0000-4000-8000-000000000009');
INSERT INTO klasse_presence_private.institutional_staff_rollout(school_id,enabled) VALUES('00000000-0000-4000-8000-000000000001',true);
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000009',true),set_config('test.sid','10000000-0000-4000-8000-000000000099',true),set_config('test.school','00000000-0000-4000-8000-000000000001',true);
DO $$ BEGIN
 BEGIN PERFORM public.klasse_pedagogical_agenda_event_v1('00000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000001','Reunião',NULL,'2026-10-01T08:00:00Z',NULL,'professores');
 RAISE EXCEPTION 'partial polo can create school-wide event'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
RESET ROLE;
CREATE OR REPLACE FUNCTION cc_security.allowed_turma(uuid,uuid,integer) RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT true $$;
SET LOCAL ROLE authenticated;
DO $test$
DECLARE a uuid:='00000000-0000-4000-8000-000000000001'; y uuid:='20000000-0000-4000-8000-000000000001'; j jsonb;
BEGIN
 j:=public.klasse_pedagogical_agenda_event_v1(a,y,' Reunião pedagógica ','Plano de trabalho','2026-10-01T08:00:00Z','2026-10-01T10:00:00Z','responsaveis');
 IF j->>'titulo'<>'Reunião pedagógica' OR j->>'escola_id'<>a::text THEN RAISE EXCEPTION 'canonical event failed'; END IF;
 PERFORM set_config('test.agenda_event',j->>'id',true);
 BEGIN INSERT INTO public.events(escola_id,titulo,inicio_at,publico_alvo) VALUES(a,'Sem auditoria','2026-10-01T08:00:00Z','todos'); RAISE EXCEPTION 'direct event write'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN PERFORM public.klasse_pedagogical_agenda_event_v1(a,y,'Fora do ano',NULL,'2025-10-01T08:00:00Z',NULL,'todos'); RAISE EXCEPTION 'cross-year event'; EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
 BEGIN PERFORM public.klasse_pedagogical_agenda_event_v1(a,y,'Evento inválido',NULL,'2026-10-01T08:00:00Z',NULL,'financeiro'); RAISE EXCEPTION 'financial audience'; EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
 BEGIN PERFORM public.klasse_pedagogical_agenda_event_v1('00000000-0000-4000-8000-000000000002',y,'Outra escola',NULL,'2026-10-01T08:00:00Z',NULL,'todos'); RAISE EXCEPTION 'cross-tenant event'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 IF jsonb_array_length(public.klasse_pedagogical_agenda_page_v1(a,y,0)->'items')<>1 THEN RAISE EXCEPTION 'event not readable'; END IF;
END $test$;
RESET ROLE;
DO $$ BEGIN IF NOT EXISTS(SELECT 1 FROM public.audit_logs WHERE entity_id=current_setting('test.agenda_event') AND action='ACADEMIC_AGENDA_EVENT_CREATED' AND actor_id='10000000-0000-4000-8000-000000000009') THEN RAISE EXCEPTION 'atomic audit missing'; END IF; END $$;
INSERT INTO public.events(escola_id,titulo,inicio_at,publico_alvo)
 SELECT '00000000-0000-4000-8000-000000000001','Evento '||n,'2026-11-01T08:00:00Z','todos' FROM generate_series(1,54) n;
SET LOCAL ROLE authenticated;
DO $$ DECLARE first jsonb; last jsonb; BEGIN
 first:=public.klasse_pedagogical_agenda_page_v1('00000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000001',0);
 last:=public.klasse_pedagogical_agenda_page_v1('00000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000001',50);
 IF jsonb_array_length(first->'items')<>50 OR first->>'nextOffset'<>'50' OR jsonb_array_length(last->'items')<>5 OR last->'nextOffset'<>'null'::jsonb THEN RAISE EXCEPTION 'agenda paging contract'; END IF;
END $$;
RESET ROLE;
UPDATE public.anos_letivos SET ativo=false WHERE id='20000000-0000-4000-8000-000000000001';
SET LOCAL ROLE authenticated;
DO $$ BEGIN
 IF jsonb_array_length(public.klasse_pedagogical_agenda_page_v1('00000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000001',0)->'items')<>50 THEN RAISE EXCEPTION 'historical agenda missing'; END IF;
 BEGIN PERFORM public.klasse_pedagogical_agenda_event_v1('00000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000001','Ano fechado',NULL,'2026-10-01T08:00:00Z',NULL,'todos'); RAISE EXCEPTION 'closed-year writer'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
RESET ROLE;
DELETE FROM auth.sessions WHERE user_id='10000000-0000-4000-8000-000000000009';
SET LOCAL ROLE authenticated;
DO $$ BEGIN
 BEGIN PERFORM public.klasse_pedagogical_agenda_page_v1('00000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000001',0); RAISE EXCEPTION 'revoked read'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
RESET ROLE;
-- Existing Director-General membership keeps its direct event writer.
INSERT INTO auth.sessions(id,user_id) VALUES('10000000-0000-4000-8000-000000000098','10000000-0000-4000-8000-000000000003');
SELECT set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000003',true),set_config('test.sid','10000000-0000-4000-8000-000000000098',true);
SET LOCAL ROLE authenticated;
INSERT INTO public.events(escola_id,titulo,inicio_at,publico_alvo) VALUES('00000000-0000-4000-8000-000000000001','Legado preservado','2026-10-01T08:00:00Z','todos');
RESET ROLE;
ROLLBACK;
SELECT 'PASS: agenda canonical insert/audit, exact school/year/polo, audiences, pagination, historical read, direct-write denial, revocation and legacy regression';
