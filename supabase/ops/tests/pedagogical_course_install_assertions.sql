-- Assertions run only on the disposable PG17 fixture.
SELECT set_config('test.actor','10000000-0000-4000-8000-000000000001',false),set_config('test.sid','11000000-0000-4000-8000-000000000001',false),set_config('test.school','00000000-0000-4000-8000-000000000001',false);
SET ROLE authenticated;
DO $$ DECLARE s uuid:='00000000-0000-4000-8000-000000000001'; y uuid:='20000000-0000-4000-8000-000000000001'; BEGIN
 IF has_function_privilege(current_user,'klasse_private.curriculo_install_core_v1(uuid,text,uuid,boolean,boolean,jsonb,jsonb,text)','EXECUTE') OR has_function_privilege(current_user,'klasse_private.ensure_k12_course_offering_core_v1(uuid,uuid,text)','EXECUTE') THEN RAISE EXCEPTION 'private core exposed'; END IF;
 IF has_table_privilege(current_user,'public.school_education_offerings','INSERT,UPDATE,DELETE') THEN RAISE EXCEPTION 'direct offering write exposed'; END IF;
 BEGIN INSERT INTO public.cursos(escola_id,codigo,nome) VALUES(s,'DIRECT','Direct'); RAISE EXCEPTION 'direct course insert accepted'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN PERFORM public.curriculo_install_orchestrated(s,'test_offering_ok',y,false,false,NULL,jsonb_build_object('classes',jsonb_build_array('10ª Classe')),NULL); RAISE EXCEPTION 'legacy bypass accepted'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN PERFORM public.klasse_pedagogical_course_install_v1('00000000-0000-4000-8000-000000000002','test_offering_ok',y,'["10ª Classe"]'); RAISE EXCEPTION 'cross tenant accepted'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN PERFORM public.klasse_pedagogical_course_install_v1(s,'test_offering_ok','20000000-0000-4000-8000-000000000002','["10ª Classe"]'); RAISE EXCEPTION 'inactive year accepted'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN PERFORM public.klasse_pedagogical_course_install_v1(s,'test_offering_ok',y,'["10ª Classe","10ª Classe"]'); RAISE EXCEPTION 'duplicate grade accepted'; EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
 BEGIN PERFORM public.klasse_pedagogical_course_install_v1(s,'test_offering_missing',y,'["10ª Classe"]'); RAISE EXCEPTION 'missing MED profile accepted'; EXCEPTION WHEN raise_exception THEN IF SQLERRM NOT LIKE 'OFFICIAL_CALENDAR_PROFILE_NOT_UNIQUE:%' THEN RAISE; END IF; END;
END $$;
RESET ROLE;
DO $$ BEGIN
 IF EXISTS(SELECT 1 FROM public.cursos WHERE curriculum_key='test_offering_missing') OR EXISTS(SELECT 1 FROM public.school_education_offerings) OR EXISTS(SELECT 1 FROM public.disciplinas_catalogo) OR EXISTS(SELECT 1 FROM public.curso_matriz) OR EXISTS(SELECT 1 FROM public.curso_curriculos) THEN RAISE EXCEPTION 'missing MED rollback failed'; END IF;
END $$;
SET ROLE authenticated;
DO $$ DECLARE r jsonb; BEGIN
 r:=public.klasse_pedagogical_course_install_v1('00000000-0000-4000-8000-000000000001','test_offering_ok','20000000-0000-4000-8000-000000000001','["10ª Classe"]');
 IF r->>'ok' IS DISTINCT FROM 'true' OR r->>'offering_id' IS NULL OR r->'applied'->>'status' IS DISTINCT FROM 'draft' THEN RAISE EXCEPTION 'install result invalid %',r; END IF;
END $$;
RESET ROLE;
DO $$ BEGIN
 IF (SELECT count(*) FROM public.cursos WHERE curriculum_key='test_offering_ok')<>1
 OR (SELECT count(*) FROM public.curso_curriculos WHERE status='draft')<>1
 OR (SELECT count(*) FROM public.curso_matriz)<>1
 OR (SELECT count(*) FROM public.school_education_offerings WHERE status='active')<>1
 OR (SELECT count(*) FROM public.audit_logs WHERE action='PEDAGOGICAL_COURSE_INSTALLED')<>1
 THEN RAISE EXCEPTION 'successful installation not complete'; END IF;
END $$;
SET ROLE authenticated;
DO $$ BEGIN
 BEGIN PERFORM public.klasse_pedagogical_course_install_v1('00000000-0000-4000-8000-000000000001','test_offering_ok','20000000-0000-4000-8000-000000000001','["10ª Classe"]'); RAISE EXCEPTION 'reinstall accepted'; EXCEPTION WHEN SQLSTATE 'PT409' THEN NULL; END;
END $$;
RESET ROLE;
INSERT INTO public.calendario_templates(ano_base,subsistema,calendario_canonico_ano,data_inicio,data_fim,versao_documento,is_oficial,estado) VALUES(2026,'geral',2026,'2026-09-01','2027-07-31','v1',true,'PUBLICADO');
SET ROLE authenticated;
DO $$ BEGIN
 BEGIN PERFORM public.klasse_pedagogical_course_install_v1('00000000-0000-4000-8000-000000000001','test_offering_duplicate','20000000-0000-4000-8000-000000000001','["10ª Classe"]'); RAISE EXCEPTION 'ambiguous MED profile accepted'; EXCEPTION WHEN raise_exception THEN IF SQLERRM NOT LIKE 'OFFICIAL_CALENDAR_PROFILE_NOT_UNIQUE:%' THEN RAISE; END IF; END;
END $$;
RESET ROLE;
DO $$ BEGIN
 IF EXISTS(SELECT 1 FROM public.cursos WHERE curriculum_key='test_offering_duplicate') OR (SELECT count(*) FROM public.school_education_offerings)<>1 OR (SELECT count(*) FROM public.curso_matriz)<>1 THEN RAISE EXCEPTION 'ambiguous MED rollback failed'; END IF;
END $$;
DELETE FROM public.calendario_templates WHERE id NOT IN (SELECT calendar_profile_id FROM public.school_education_offerings);
UPDATE cc_security.enforced_schools SET enabled=true;
SET ROLE authenticated;
DO $$ BEGIN
 BEGIN PERFORM public.klasse_pedagogical_course_install_v1('00000000-0000-4000-8000-000000000001','test_offering_duplicate','20000000-0000-4000-8000-000000000001','["10ª Classe"]'); RAISE EXCEPTION 'enforced polo accepted'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
RESET ROLE;
UPDATE cc_security.enforced_schools SET enabled=false;
DELETE FROM auth.sessions WHERE id='11000000-0000-4000-8000-000000000001';
SET ROLE authenticated;
DO $$ BEGIN
 BEGIN PERFORM public.klasse_pedagogical_course_install_v1('00000000-0000-4000-8000-000000000001','test_offering_duplicate','20000000-0000-4000-8000-000000000001','["10ª Classe"]'); RAISE EXCEPTION 'revoked session accepted'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
RESET ROLE;
-- Legacy installation must still use the original core and public signature.
SELECT set_config('test.actor','10000000-0000-4000-8000-000000000003',false),set_config('test.sid','11000000-0000-4000-8000-000000000003',false);
SET ROLE authenticated;
DO $$ DECLARE r jsonb; BEGIN
 r:=public.curriculo_install_orchestrated('00000000-0000-4000-8000-000000000001','test_offering_legacy','20000000-0000-4000-8000-000000000001',false,false,NULL,jsonb_build_object('classes',jsonb_build_array('10ª Classe')),NULL);
 IF r->>'ok' IS DISTINCT FROM 'true' OR r->'applied'->>'status' IS DISTINCT FROM 'draft' THEN RAISE EXCEPTION 'legacy draft regression %',r; END IF;
END $$;
RESET ROLE;
SELECT 'PASS: atomic course + MED, missing/ambiguous rollback, direct DML fence, tenant, active year, duplicate, enforced polo, revoked session and legacy draft';
