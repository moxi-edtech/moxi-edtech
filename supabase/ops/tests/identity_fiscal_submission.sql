\set ON_ERROR_STOP on
BEGIN;
SELECT set_config('fixture.company','80000000-0000-0000-0000-000000000001',true);
SELECT set_config('fixture.school','20000000-0000-0000-0000-000000000001',true);
SELECT set_config('fixture.actor','10000000-0000-0000-0000-000000000001',true);
SELECT set_config('fixture.live','yes',true),set_config('fixture.operator','yes',true);
INSERT INTO public.fiscal_empresa_users VALUES
 ('80000000-0000-0000-0000-000000000001','10000000-0000-0000-0000-000000000001','operator'),
 ('80000000-0000-0000-0000-000000000001','10000000-0000-0000-0000-000000000002','operator');
INSERT INTO public.fiscal_escola_bindings VALUES('20000000-0000-0000-0000-000000000001','80000000-0000-0000-0000-000000000001',CURRENT_DATE,NULL,true);
SET ROLE authenticated;
SELECT public.test_fiscal_issue('81000000-0000-0000-0000-000000000001','80000000-0000-0000-0000-000000000001','10000000-0000-0000-0000-000000000001');
DO $$ BEGIN
 BEGIN
  PERFORM public.fiscal_autorizar_submissao_sod('81000000-0000-0000-0000-000000000001','80000000-0000-0000-0000-000000000001','self');
  RAISE EXCEPTION 'SELF_SUBMISSION_ALLOWED';
 EXCEPTION WHEN insufficient_privilege THEN IF SQLERRM NOT LIKE '%SOD_FISCAL_SELF_SUBMISSION' THEN RAISE; END IF; END;
 BEGIN
  PERFORM public.test_fiscal_issue('81000000-0000-0000-0000-000000000002','80000000-0000-0000-0000-000000000001','10000000-0000-0000-0000-000000000002');
  RAISE EXCEPTION 'ISSUER_SPOOF_ALLOWED';
 EXCEPTION WHEN insufficient_privilege THEN IF SQLERRM NOT LIKE '%SOD_FISCAL_ISSUER_MISMATCH' THEN RAISE; END IF; END;
 BEGIN
  INSERT INTO public.fiscal_documentos VALUES('81000000-0000-0000-0000-000000000002','80000000-0000-0000-0000-000000000001','emitido',NULL,NULL);
  RAISE EXCEPTION 'DIRECT_ISSUE_ALLOWED';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN
  INSERT INTO public.fiscal_documentos_eventos(empresa_id,documento_id,tipo_evento,payload) VALUES('80000000-0000-0000-0000-000000000001','81000000-0000-0000-0000-000000000001','SUBMISSAO_AUTORIZADA','{}');
  RAISE EXCEPTION 'DIRECT_EVENT_ALLOWED';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
RESET ROLE;
SELECT set_config('fixture.actor','',true);
INSERT INTO public.fiscal_documentos(id,empresa_id,status) VALUES('81000000-0000-0000-0000-000000000002','80000000-0000-0000-0000-000000000001','emitido');
INSERT INTO public.fiscal_agt_submissions VALUES
 ('82000000-0000-0000-0000-000000000001','80000000-0000-0000-0000-000000000001','prepared',NULL,NULL,0),
 ('82000000-0000-0000-0000-000000000002','80000000-0000-0000-0000-000000000001','prepared',NULL,NULL,0);
INSERT INTO public.fiscal_agt_submission_documentos(empresa_id,submission_id,documento_id,document_no,validation_status) VALUES
 ('80000000-0000-0000-0000-000000000001','82000000-0000-0000-0000-000000000001','81000000-0000-0000-0000-000000000001','FR 1','pending'),
 ('80000000-0000-0000-0000-000000000001','82000000-0000-0000-0000-000000000002','81000000-0000-0000-0000-000000000002','FR 2','pending');
-- Even trusted role cannot fabricate results without persisted validation.
DO $$ DECLARE typ text; BEGIN
 FOREACH typ IN ARRAY ARRAY['SUBMETIDO','AGT_VALIDADO','AGT_REJEITADO'] LOOP
  BEGIN
   INSERT INTO public.fiscal_documentos_eventos(empresa_id,documento_id,tipo_evento,payload) VALUES('80000000-0000-0000-0000-000000000001','81000000-0000-0000-0000-000000000001',typ,'{}');
   RAISE EXCEPTION 'FAKE_TRANSPORT_ALLOWED';
  EXCEPTION WHEN check_violation THEN IF SQLERRM NOT LIKE '%SOD_AGT_TRANSPORT_NOT_VERIFIED' THEN RAISE; END IF; END;
 END LOOP;
END $$;
SELECT set_config('fixture.actor','10000000-0000-0000-0000-000000000002',true);
SET ROLE authenticated;
DO $$ BEGIN
 BEGIN
  PERFORM public.fiscal_autorizar_submissao_sod('81000000-0000-0000-0000-000000000002','80000000-0000-0000-0000-000000000001','unknown');
  RAISE EXCEPTION 'UNKNOWN_ISSUER_ALLOWED';
 EXCEPTION WHEN insufficient_privilege THEN IF SQLERRM NOT LIKE '%SOD_FISCAL_ISSUER_UNVERIFIED' THEN RAISE; END IF; END;
 BEGIN
  PERFORM public.fiscal_autorizar_submissao_sod('81000000-0000-0000-0000-000000000001','80000000-0000-0000-0000-000000000002','foreign');
  RAISE EXCEPTION 'CROSS_COMPANY_ALLOWED';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
SELECT set_config('fixture.live','no',true);
DO $$ BEGIN
 BEGIN
  PERFORM public.fiscal_autorizar_submissao_sod('81000000-0000-0000-0000-000000000001','80000000-0000-0000-0000-000000000001','stale');
  RAISE EXCEPTION 'STALE_CHECKER_ALLOWED';
 EXCEPTION WHEN insufficient_privilege THEN IF SQLERRM NOT LIKE '%SOD_FISCAL_SUBMISSION_DENIED' THEN RAISE; END IF; END;
END $$;
SELECT set_config('fixture.live','yes',true);
SELECT public.fiscal_autorizar_submissao_sod('81000000-0000-0000-0000-000000000001','80000000-0000-0000-0000-000000000001','Independent checker');
DO $$ BEGIN
 BEGIN
  PERFORM public.fiscal_autorizar_submissao_sod('81000000-0000-0000-0000-000000000001','80000000-0000-0000-0000-000000000001','retry');
  RAISE EXCEPTION 'DUPLICATE_AUTHORIZATION_ALLOWED';
 EXCEPTION WHEN unique_violation THEN NULL; END;
END $$;
RESET ROLE;
DO $$ BEGIN
 BEGIN
  UPDATE public.fiscal_documentos_eventos SET tipo_evento='AGT_VALIDADO' WHERE documento_id='81000000-0000-0000-0000-000000000001';
  RAISE EXCEPTION 'EVENT_FORGERY_ALLOWED';
 EXCEPTION WHEN insufficient_privilege THEN IF SQLERRM NOT LIKE '%SOD_FISCAL_EVENT_IMMUTABLE' THEN RAISE; END IF; END;
 BEGIN
  DELETE FROM public.fiscal_documentos_eventos WHERE documento_id='81000000-0000-0000-0000-000000000001';
  RAISE EXCEPTION 'EVENT_DELETE_ALLOWED';
 EXCEPTION WHEN insufficient_privilege THEN IF SQLERRM NOT LIKE '%SOD_FISCAL_EVENT_IMMUTABLE' THEN RAISE; END IF; END;
END $$;
-- Actual service-only installed result writer, with synthetic external result.
-- Both previously authorized and autonomous machine-origin docs remain valid.
SELECT set_config('fixture.actor','',true);
SELECT set_config('request.jwt.claim.role','service_role',true);
UPDATE public.fiscal_agt_submissions SET status='submitted',request_id='fixture-response',submitted_at=now(),attempt_count=1;
SET ROLE service_role;
SELECT public.fiscal_agt_record_document_result('82000000-0000-0000-0000-000000000001','FR 1','valid','[]','obterEstado');
SELECT public.fiscal_agt_record_document_result('82000000-0000-0000-0000-000000000002','FR 2','invalid','[]','obterEstado');
RESET ROLE;
DO $$ BEGIN
 IF (SELECT count(*) FROM public.fiscal_documentos_eventos WHERE tipo_evento='SUBMISSAO_AUTORIZADA' AND created_by='10000000-0000-0000-0000-000000000002' AND submission_checker_id=created_by AND payload->>'transmission_status'='not_confirmed')<>1 THEN RAISE EXCEPTION 'CHECKER_OR_TRANSPORT_PROVENANCE_WRONG'; END IF;
 IF (SELECT count(*) FROM public.fiscal_documentos_eventos WHERE tipo_evento IN ('AGT_VALIDADO','AGT_REJEITADO'))<>2 THEN RAISE EXCEPTION 'AUTOMATIC_RESULT_REGRESSION'; END IF;
 IF has_function_privilege('authenticated','public.fiscal_agt_record_document_result(uuid,text,text,jsonb,text)','EXECUTE') THEN RAISE EXCEPTION 'RESULT_WRITER_EXPOSED'; END IF;
END $$;
ROLLBACK;
SELECT 'PASS fiscal boundary: independent RPC, immutable authorization, prepared queue and existing service-only AGT result writer' AS result;
