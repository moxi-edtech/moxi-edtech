\set ON_ERROR_STOP on
-- SQL mock models the deployed Auth bootstrap and role sync. Real GoTrue HTTP remains a release gate.
SET ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','20000000-0000-0000-0000-000000000001',false);
DO $$
DECLARE v jsonb; v_id uuid; v_event uuid;
BEGIN
 v:=public.student_integrity_register('10000000-0000-0000-0000-000000000001','{"nome":"Nova Identidade","email":"synthetic@example.invalid","data_nascimento":"2013-01-01","bi_numero":"ZZ-999"}');
 v_id:=(v->>'id')::uuid; v_event:=(v->>'event_id')::uuid;
 IF v_id IS NULL OR v_event IS NULL THEN RAISE EXCEPTION 'registration did not create durable job'; END IF;
 v:=public.student_integrity_register('10000000-0000-0000-0000-000000000001','{"nome":"Nova Identidade","email":"synthetic@example.invalid","data_nascimento":"2013-01-01","bi_numero":"ZZ999"}');
 IF (v->>'id')::uuid IS DISTINCT FROM v_id OR (v->>'event_id')::uuid IS DISTINCT FROM v_event OR NOT (v->>'reused')::boolean THEN RAISE EXCEPTION 'registration replay mismatch'; END IF;
 BEGIN
   PERFORM public.student_integrity_edit('10000000-0000-0000-0000-000000000001',v_id,'{"nome":"Nome Alterado","bi_numero":"AB 123"}');
   RAISE EXCEPTION 'edit should have failed' USING ERRCODE='XX000';
 EXCEPTION WHEN SQLSTATE 'P0001' THEN IF SQLERRM NOT IN ('IDENTITY_REVIEW_REQUIRED','STUDENT_IDENTITY_CONFLICT') THEN RAISE; END IF; END;
 IF (SELECT nome FROM public.alunos WHERE id=v_id)<>'Nova Identidade' THEN RAISE EXCEPTION 'partial name edit escaped rollback'; END IF;
 BEGIN
   PERFORM public.student_integrity_edit('10000000-0000-0000-0000-000000000002',v_id,'{"telefone":"123"}');
   RAISE EXCEPTION 'cross tenant edit accepted' USING ERRCODE='XX000';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 PERFORM public.student_integrity_edit('10000000-0000-0000-0000-000000000001',v_id,'{"telefone":"123"}');
 IF (SELECT telefone FROM public.alunos WHERE id=v_id)<>'123' THEN RAISE EXCEPTION 'valid edit failed'; END IF;
END $$;
RESET ROLE;
DO $$ DECLARE r internal.student_integrity_auth_requests%ROWTYPE; BEGIN
 SELECT * INTO STRICT r FROM internal.student_integrity_auth_requests;
 IF (SELECT count(*) FROM public.outbox_events WHERE event_type='auth_provision_student_registration')<>1 THEN RAISE EXCEPTION 'duplicate Auth event'; END IF;
 INSERT INTO auth.users VALUES('90000000-0000-0000-0000-000000000009',r.email,jsonb_build_object('student_integrity_event_id',r.event_id,'student_integrity_aluno_id',r.aluno_id),NULL);
 PERFORM set_config('test.event_id',r.event_id::text,false);
 IF NOT EXISTS(SELECT 1 FROM public.profiles WHERE user_id='90000000-0000-0000-0000-000000000009' AND role='encarregado' AND escola_id IS NULL) THEN RAISE EXCEPTION 'live bootstrap not modeled'; END IF;
 -- A marker alone cannot convert a previously assigned or globally privileged profile.
 BEGIN
   UPDATE public.profiles SET escola_id='10000000-0000-0000-0000-000000000002' WHERE user_id='90000000-0000-0000-0000-000000000009';
   PERFORM public.student_integrity_auth_bind(r.event_id,'90000000-0000-0000-0000-000000000009');
   RAISE EXCEPTION 'cross-tenant profile takeover accepted' USING ERRCODE='XX000';
 EXCEPTION WHEN SQLSTATE 'P0001' THEN IF SQLERRM<>'AUTH_IDENTITY_CONFLICT' THEN RAISE; END IF; END;
 BEGIN
   UPDATE public.profiles SET global_role='admin' WHERE user_id='90000000-0000-0000-0000-000000000009';
   PERFORM public.student_integrity_auth_bind(r.event_id,'90000000-0000-0000-0000-000000000009');
   RAISE EXCEPTION 'global profile takeover accepted' USING ERRCODE='XX000';
 EXCEPTION WHEN SQLSTATE 'P0001' THEN IF SQLERRM<>'AUTH_IDENTITY_CONFLICT' THEN RAISE; END IF; END;
END $$;
SET ROLE service_role;
DO $$ DECLARE v jsonb; e uuid:=current_setting('test.event_id')::uuid; BEGIN
 v:=public.student_integrity_auth_context(e);
 IF v->>'user_id'<>'90000000-0000-0000-0000-000000000009' THEN RAISE EXCEPTION 'marker recovery failed'; END IF;
 v:=public.student_integrity_auth_bind(e,'90000000-0000-0000-0000-000000000009');
 IF NOT (v->>'ok')::boolean THEN RAISE EXCEPTION 'Auth bind failed'; END IF;
 PERFORM public.student_integrity_auth_bind(e,'90000000-0000-0000-0000-000000000009');
END $$;
RESET ROLE;
DO $$ BEGIN
 IF (SELECT count(*) FROM public.alunos WHERE profile_id='90000000-0000-0000-0000-000000000009' AND usuario_auth_id=profile_id)<>1 OR (SELECT count(*) FROM public.escola_users WHERE user_id='90000000-0000-0000-0000-000000000009')<>1 THEN RAISE EXCEPTION 'Auth links not atomic'; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.profiles WHERE user_id='90000000-0000-0000-0000-000000000009' AND role='aluno' AND escola_id='10000000-0000-0000-0000-000000000001' AND current_escola_id=escola_id) THEN RAISE EXCEPTION 'Auth bootstrap profile was not safely bound'; END IF;
 IF NOT EXISTS(SELECT 1 FROM auth.users WHERE id='90000000-0000-0000-0000-000000000009' AND raw_app_meta_data->>'role'='aluno' AND raw_app_meta_data->>'student_integrity_event_id'=current_setting('test.event_id')) THEN RAISE EXCEPTION 'role sync lost reservation marker'; END IF;
 IF has_function_privilege('authenticated','public.student_integrity_auth_bind(uuid,uuid)','EXECUTE') THEN RAISE EXCEPTION 'Auth bind exposed to school'; END IF;
 PERFORM set_config('test.case_id',(SELECT id::text FROM internal.student_integrity_cases WHERE reason='academic_evidence' LIMIT 1),false);
END $$;
SET ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','20000000-0000-0000-0000-000000000002',false);
DO $$ DECLARE v_id uuid; v_id2 uuid; BEGIN
 v_id:=public.student_integrity_request_evidence(current_setting('test.case_id')::uuid,'academic');
 v_id2:=public.student_integrity_request_evidence(current_setting('test.case_id')::uuid,'academic');
 IF v_id IS NULL OR v_id IS DISTINCT FROM v_id2 THEN RAISE EXCEPTION 'evidence request not idempotent'; END IF;
 PERFORM set_config('test.evidence_id',v_id::text,false);
END $$;
SELECT set_config('request.jwt.claim.sub','20000000-0000-0000-0000-000000000003',false);
DO $$ BEGIN
 BEGIN
  PERFORM public.student_integrity_school_evidence(current_setting('test.evidence_id')::uuid);
  RAISE EXCEPTION 'evidence exposed to unauthorized user' USING ERRCODE='XX000';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
SELECT set_config('request.jwt.claim.sub','20000000-0000-0000-0000-000000000001',false);
DO $$ DECLARE v jsonb; BEGIN
 v:=public.student_integrity_school_evidence(current_setting('test.evidence_id')::uuid);
 IF v->>'kind'<>'academic' THEN RAISE EXCEPTION 'wrong evidence kind'; END IF;
 v:=public.student_integrity_submit_evidence(current_setting('test.evidence_id')::uuid,'Pauta original localizada e confirmada','PAUTA-SINTETICA-1');
 IF NOT (v->>'ok')::boolean THEN RAISE EXCEPTION 'evidence not saved'; END IF;
END $$;
RESET ROLE;
DO $$ BEGIN
 IF (SELECT count(*) FROM public.notifications WHERE tipo='student_evidence')<>1 THEN RAISE EXCEPTION 'duplicate notification'; END IF;
 IF (SELECT count(*) FROM public.notas)<>2 THEN RAISE EXCEPTION 'evidence modified historical grades'; END IF;
 IF (SELECT count(*) FROM internal.student_integrity_evidence WHERE status='received')<>1 THEN RAISE EXCEPTION 'evidence not received'; END IF;
 IF internal.student_integrity_evidence_summary('10000000-0000-0000-0000-000000000001',current_setting('test.case_id')::uuid) IS DISTINCT FROM '[{"kind":"academic","status":"received"}]'::jsonb THEN RAISE EXCEPTION 'evidence state missing from case summary'; END IF;
 IF internal.student_integrity_evidence_summary('10000000-0000-0000-0000-000000000002',current_setting('test.case_id')::uuid) IS DISTINCT FROM '[]'::jsonb THEN RAISE EXCEPTION 'cross-school evidence state leaked'; END IF;
END $$;
