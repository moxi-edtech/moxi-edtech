\set ON_ERROR_STOP on
-- Run after fixture in a disposable database.
SELECT set_config('request.jwt.claims','{"sub":"00000000-0000-4000-8000-000000000051","escola_id":"00000000-0000-4000-8000-000000000001"}',false);
SET ROLE authenticated;
DO $test$
DECLARE s uuid:='00000000-0000-4000-8000-000000000001'; y uuid:='00000000-0000-4000-8000-000000000031'; j jsonb;
BEGIN
 j:=public.curriculo_install_orchestrated(s,'esg_puniv_cej',y,false,false,NULL,NULL,NULL);
 IF j->>'code'<>'CURRICULO_JA_CONFIGURADO' THEN RAISE EXCEPTION 'expected protected draft: %',j; END IF;
 PERFORM set_config('fixture.fail_class','00000000-0000-4000-8000-000000000022',true);
 BEGIN
  PERFORM public.curriculo_install_orchestrated(s,'esg_puniv_cej',y,true,false,NULL,NULL,NULL);
  RAISE EXCEPTION 'EXPECTED_ROLLBACK_NOT_RAISED';
 EXCEPTION WHEN raise_exception THEN
  IF SQLERRM NOT LIKE 'PUBLISH: fixture validation failure%' THEN RAISE; END IF;
 END;
 IF (SELECT count(*) FROM public.curso_curriculos WHERE escola_id=s AND status='draft')<>2 THEN RAISE EXCEPTION 'partial publication survived'; END IF;
 PERFORM set_config('fixture.fail_class','',true);
 BEGIN
  PERFORM public.curriculo_install_orchestrated(s,'esg_puniv_cej',y,true,false,NULL,'{"classes":["12ª Classe"]}',NULL);
  RAISE EXCEPTION 'MISSING_CLASS_ACCEPTED';
 EXCEPTION WHEN raise_exception THEN
  IF SQLERRM<>'CURRICULO_CLASSES_PENDENTES' THEN RAISE; END IF;
 END;
END $test$;
RESET ROLE;
SELECT set_config('request.jwt.claims','{"sub":"00000000-0000-4000-8000-000000000052","escola_id":"00000000-0000-4000-8000-000000000001"}',false);
SET ROLE authenticated;
DO $$ BEGIN
 BEGIN
  PERFORM public.curriculo_install_orchestrated('00000000-0000-4000-8000-000000000001','esg_puniv_cej','00000000-0000-4000-8000-000000000031',true,false,NULL,NULL,NULL);
  RAISE EXCEPTION 'PROFESSOR_ALLOWED';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
RESET ROLE;
SELECT set_config('request.jwt.claims','{"sub":"00000000-0000-4000-8000-000000000053","escola_id":"00000000-0000-4000-8000-000000000002"}',false);
SET ROLE authenticated;
DO $$ BEGIN
 BEGIN
  PERFORM public.curriculo_install_orchestrated('00000000-0000-4000-8000-000000000001','esg_puniv_cej','00000000-0000-4000-8000-000000000031',true,false,NULL,NULL,NULL);
  RAISE EXCEPTION 'CROSS_TENANT_ALLOWED';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN
  PERFORM public.curriculo_ensure_editable_class('00000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000011','00000000-0000-4000-8000-000000000021','00000000-0000-4000-8000-000000000031');
  RAISE EXCEPTION 'CROSS_TENANT_DRAFT_ALLOWED';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
RESET ROLE;
SELECT 'PASS: reinstall protection, rollback across classes, missing class, role denial and cross-tenant denial';
