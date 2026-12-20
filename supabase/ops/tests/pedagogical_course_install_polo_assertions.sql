-- Run only on the disposable PostgreSQL 17 fixture after approved p667.
SELECT set_config('test.actor','10000000-0000-4000-8000-000000000001',false),set_config('test.sid','11000000-0000-4000-8000-000000000001',false),set_config('test.school','00000000-0000-4000-8000-000000000001',false);
SET ROLE authenticated;
DO $$ DECLARE s uuid:='00000000-0000-4000-8000-000000000001'; y uuid:='20000000-0000-4000-8000-000000000001'; BEGIN
 IF (SELECT count(*) FROM public.escola_users)<>1
 OR EXISTS(SELECT 1 FROM public.escola_users WHERE user_id<>auth.uid())
 OR has_table_privilege(current_user,'public.escola_users','INSERT,UPDATE,DELETE')
 THEN RAISE EXCEPTION 'fixture membership scope or read-only ACL mismatch'; END IF;
 IF public.curriculo_self_service_allowed_v1(s) IS DISTINCT FROM false OR NOT public.klasse_pedagogical_course_install_allowed_v1(s) THEN RAISE EXCEPTION 'installer readiness widened general gate or denied complete scope'; END IF;
 IF public.klasse_pedagogical_course_install_allowed_v1('00000000-0000-4000-8000-000000000002') THEN RAISE EXCEPTION 'cross-tenant readiness accepted'; END IF;
 IF has_function_privilege(current_user,'klasse_private.pedagogical_course_install_context_allowed_v1(uuid,uuid,text,uuid)','EXECUTE')
 OR has_table_privilege(current_user,'klasse_private.pedagogical_course_install_context','SELECT,INSERT,UPDATE,DELETE') THEN RAISE EXCEPTION 'context ACL exposed'; END IF;
 BEGIN INSERT INTO public.disciplinas_catalogo(escola_id,nome) VALUES(s,'Direct forbidden'); RAISE EXCEPTION 'direct catalogue insert accepted'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN PERFORM public.klasse_pedagogical_course_install_v1(s,'test_polo_fail',y,'["10ª Classe"]'); RAISE EXCEPTION 'missing MED accepted'; EXCEPTION WHEN raise_exception THEN IF SQLERRM NOT LIKE 'OFFICIAL_CALENDAR_PROFILE_NOT_UNIQUE:%' THEN RAISE; END IF; END;
END $$;
RESET ROLE;
DO $$ BEGIN
 IF EXISTS(SELECT 1 FROM public.cursos WHERE curriculum_key='test_polo_fail') OR EXISTS(SELECT 1 FROM public.disciplinas_catalogo WHERE nome='Disciplina POLOB') OR EXISTS(SELECT 1 FROM klasse_private.pedagogical_course_install_context) THEN RAISE EXCEPTION 'failed installation left mutations/context'; END IF;
END $$;
SET ROLE authenticated;
DO $$ DECLARE r jsonb; BEGIN
 r:=public.klasse_pedagogical_course_install_v1('00000000-0000-4000-8000-000000000001','test_polo_ok','20000000-0000-4000-8000-000000000001','["10ª Classe"]');
 IF r->>'ok' IS DISTINCT FROM 'true' OR r->>'offering_id' IS NULL OR r->'applied'->>'status' IS DISTINCT FROM 'draft' THEN RAISE EXCEPTION 'polo install result invalid %',r; END IF;
 IF public.curriculo_self_service_allowed_v1('00000000-0000-4000-8000-000000000001') IS DISTINCT FROM false THEN RAISE EXCEPTION 'general gate changed'; END IF;
END $$;
RESET ROLE;
DO $$ DECLARE c uuid; BEGIN
 SELECT id INTO STRICT c FROM public.cursos WHERE curriculum_key='test_polo_ok';
 IF (SELECT count(*) FROM public.curso_curriculos WHERE curso_id=c AND status='draft')<>1
 OR (SELECT count(*) FROM public.curso_matriz WHERE curso_id=c)<>1
 OR (SELECT count(*) FROM public.school_education_offerings WHERE course_id=c AND status='active')<>1
 OR (SELECT count(*) FROM public.disciplinas_catalogo WHERE nome='Disciplina POLOA')<>1
 OR EXISTS(SELECT 1 FROM klasse_private.pedagogical_course_install_context)
 THEN RAISE EXCEPTION 'polo installation incomplete'; END IF;
END $$;
-- Test a restricted writer without installer context, not just authenticated ACL.
SET ROLE klasse_curriculum_writer;
DO $$ BEGIN
 IF klasse_private.pedagogical_course_install_context_allowed_v1('00000000-0000-4000-8000-000000000001',NULL,NULL,NULL)
 THEN RAISE EXCEPTION 'context survived installer'; END IF;
 BEGIN INSERT INTO public.disciplinas_catalogo(escola_id,nome) VALUES('00000000-0000-4000-8000-000000000001','Outside installer'); RAISE EXCEPTION 'writer insert outside install accepted'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
RESET ROLE;
-- Partial coverage, including an active newly added pole with no classes.
DELETE FROM public.escola_user_polos WHERE user_id='10000000-0000-4000-8000-000000000001' AND polo_id='50000000-0000-4000-8000-000000000002';
SET ROLE authenticated;
DO $$ BEGIN
 IF public.klasse_pedagogical_course_install_allowed_v1('00000000-0000-4000-8000-000000000001') THEN RAISE EXCEPTION 'partial coverage accepted'; END IF;
 BEGIN PERFORM public.klasse_pedagogical_course_install_v1('00000000-0000-4000-8000-000000000001','test_polo_denied','20000000-0000-4000-8000-000000000001','["10ª Classe"]'); RAISE EXCEPTION 'partial install accepted'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
RESET ROLE;
INSERT INTO public.escola_user_polos VALUES('00000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000001','50000000-0000-4000-8000-000000000002');
INSERT INTO public.escola_polos(escola_id,id,ativo) VALUES('00000000-0000-4000-8000-000000000001','50000000-0000-4000-8000-000000000003',true);
SET ROLE authenticated;
DO $$ BEGIN IF public.klasse_pedagogical_course_install_allowed_v1('00000000-0000-4000-8000-000000000001') THEN RAISE EXCEPTION 'new empty pole omitted'; END IF; END $$;
RESET ROLE;
UPDATE public.escola_polos SET ativo=false WHERE id='50000000-0000-4000-8000-000000000003';
SET ROLE authenticated;
DO $$ BEGIN IF NOT public.klasse_pedagogical_course_install_allowed_v1('00000000-0000-4000-8000-000000000001') THEN RAISE EXCEPTION 'inactive unassigned pole should not block'; END IF; END $$;
RESET ROLE;
INSERT INTO public.turmas(id,escola_id,session_id,ano_letivo_id,ano_letivo) VALUES('60000000-0000-4000-8000-000000000099','00000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000001',2026);
SET ROLE authenticated;
DO $$ BEGIN IF public.klasse_pedagogical_course_install_allowed_v1('00000000-0000-4000-8000-000000000001') THEN RAISE EXCEPTION 'unallocated class accepted'; END IF; END $$;
RESET ROLE;
DELETE FROM public.turmas WHERE id='60000000-0000-4000-8000-000000000099';
DELETE FROM auth.sessions WHERE id='11000000-0000-4000-8000-000000000001';
SET ROLE authenticated;
DO $$ BEGIN
 IF public.klasse_pedagogical_course_install_allowed_v1('00000000-0000-4000-8000-000000000001') THEN RAISE EXCEPTION 'revoked readiness accepted'; END IF;
 IF EXISTS(SELECT 1 FROM public.escola_users) THEN RAISE EXCEPTION 'revoked direct membership read accepted'; END IF;
 BEGIN PERFORM public.klasse_pedagogical_course_install_v1('00000000-0000-4000-8000-000000000001','test_polo_denied','20000000-0000-4000-8000-000000000001','["10ª Classe"]'); RAISE EXCEPTION 'revoked install accepted'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
RESET ROLE;
DO $$ BEGIN
 IF EXISTS(SELECT 1 FROM public.cursos WHERE curriculum_key='test_polo_denied') OR EXISTS(SELECT 1 FROM klasse_private.pedagogical_course_install_context) THEN RAISE EXCEPTION 'denial left mutations'; END IF;
END $$;
SELECT 'PASS: full polo scope installs draft + MED, partial/orphan/revoked denied, context removed, general gate unchanged';
