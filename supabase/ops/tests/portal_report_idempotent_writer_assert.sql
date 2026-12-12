\set ON_ERROR_STOP on
BEGIN;
DO $$
BEGIN
  IF has_function_privilege('anon','public.klasse_record_portal_report_v1(uuid,uuid,text,text,text)','EXECUTE')
    OR has_function_privilege('authenticated','public.klasse_record_portal_report_v1(uuid,uuid,text,text,text)','EXECUTE')
    OR NOT has_function_privilege('service_role','public.klasse_record_portal_report_v1(uuid,uuid,text,text,text)','EXECUTE')
  THEN RAISE EXCEPTION 'invalid writer grants'; END IF;
END $$;
SET LOCAL ROLE service_role;
DO $$
DECLARE actor uuid := '00000000-0000-4000-8000-000000000021';
  school_a uuid := '00000000-0000-4000-8000-000000000022';
  school_b uuid := '00000000-0000-4000-8000-000000000023';
BEGIN
  ASSERT public.klasse_record_portal_report_v1(actor,school_a,'secretaria','home','secretaria');
  ASSERT NOT public.klasse_record_portal_report_v1(actor,school_a,'secretaria','home','secretaria');
  ASSERT public.klasse_record_portal_report_v1(actor,school_b,'secretaria','home','secretaria');
  ASSERT public.klasse_record_portal_report_v1(actor,school_a,'secretaria','turmas_list','secretaria');
  ASSERT public.klasse_record_portal_report_v1(actor,NULL,'super_admin','home','super_admin');
  ASSERT NOT public.klasse_record_portal_report_v1(actor,NULL,'super_admin','home','super_admin');
  INSERT INTO public.audit_logs(action,actor_id,escola_id,portal,entity)
    VALUES ('PROFESSOR_SENHA_REDEFINIDA',actor,school_a,'secretaria','teachers'),
           ('PROFESSOR_SENHA_REDEFINIDA',actor,school_a,'secretaria','teachers');
  ASSERT (SELECT count(*) FROM public.audit_logs WHERE actor_id=actor AND command_center_source='portal_report')=4;
  ASSERT (SELECT count(*) FROM public.audit_logs WHERE actor_id=actor AND action='PROFESSOR_SENHA_REDEFINIDA')=2;
END $$;
ROLLBACK;
