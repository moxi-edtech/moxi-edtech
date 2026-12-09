-- Sandbox only. Run inside the same transaction as the SQL candidate
-- (omit the candidate's final COMMIT); rollback at the end.
DO $fixture$
DECLARE school uuid; actor uuid; other_school uuid; student uuid; other_student uuid; professor uuid;
BEGIN
 SELECT eu.escola_id,eu.user_id INTO STRICT school,actor FROM public.escola_users eu WHERE eu.papel='admin_escola' LIMIT 1;
 SELECT id INTO STRICT other_school FROM public.escolas WHERE id<>school LIMIT 1;
 SELECT user_id INTO STRICT professor FROM public.escola_users WHERE escola_id=school AND papel='professor' LIMIT 1;
 PERFORM set_config('test.school',school::text,true);
 PERFORM set_config('test.actor',actor::text,true);
 PERFORM set_config('test.professor',professor::text,true);
 PERFORM set_config('test.other_school',other_school::text,true);
 UPDATE public.escolas SET aluno_portal_enabled=true WHERE id IN(school,other_school);
 INSERT INTO public.alunos(escola_id,nome) VALUES(school,'Fixture Access Print') RETURNING id INTO student;
 INSERT INTO public.alunos(escola_id,nome) VALUES(other_school,'Fixture Other School') RETURNING id INTO other_student;
 PERFORM set_config('test.student',student::text,true);
 PERFORM set_config('test.other_student',other_student::text,true);
 PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',actor,'role','authenticated')::text,true);
END $fixture$;
SET LOCAL ROLE authenticated;
DO $tests$
DECLARE school uuid:=current_setting('test.school')::uuid; student uuid:=current_setting('test.student')::uuid;
 other_school uuid:=current_setting('test.other_school')::uuid; other_student uuid:=current_setting('test.other_student')::uuid; n integer;
BEGIN
 SELECT count(*) INTO n FROM public.request_liberar_acesso(school,ARRAY[student,student,other_student],'print') r
 WHERE r.aluno_id=student AND r.codigo_ativacao IS NULL AND NOT r.enfileirado;
 IF n<>1 THEN RAISE EXCEPTION 'PRINT_EXPECTED_ONE'; END IF;
 SELECT count(*) INTO n FROM public.request_liberar_acesso(school,ARRAY[other_student],'print');
 IF n<>0 THEN RAISE EXCEPTION 'CROSS_TENANT_LEAK'; END IF;
 BEGIN
  PERFORM public.request_liberar_acesso(other_school,ARRAY[other_student],'print');
  RAISE EXCEPTION 'OTHER_SCHOOL_UNEXPECTED_SUCCESS';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN
  PERFORM public.liberar_acesso_alunos_v2(school,ARRAY[student],'whatsapp');
  RAISE EXCEPTION 'DIRECT_WRITER_UNEXPECTED_SUCCESS';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN
  PERFORM public.request_liberar_acesso(school,ARRAY[student],'invalid');
  RAISE EXCEPTION 'INVALID_CHANNEL_UNEXPECTED_SUCCESS';
 EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
 PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',current_setting('test.professor'),'role','authenticated')::text,true);
 BEGIN
  PERFORM public.request_liberar_acesso(school,ARRAY[student],'print');
  RAISE EXCEPTION 'PROFESSOR_UNEXPECTED_SUCCESS';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',current_setting('test.actor'),'role','authenticated')::text,true);
END $tests$;
RESET ROLE;
DO $post$
DECLARE student uuid:=current_setting('test.student')::uuid;
BEGIN
 IF EXISTS(SELECT 1 FROM public.alunos a WHERE a.id=student AND (a.acesso_liberado OR a.codigo_ativacao IS NOT NULL)) THEN RAISE EXCEPTION 'PRINT_PREMATURE_ACCESS'; END IF;
 IF EXISTS(SELECT 1 FROM public.outbox_notificacoes o WHERE o.aluno_id=student) THEN RAISE EXCEPTION 'PRINT_NOTIFICATION_CREATED'; END IF;
 IF EXISTS(SELECT 1 FROM public.outbox_events o WHERE o.payload->>'aluno_id'=student::text) THEN RAISE EXCEPTION 'PRINT_EVENT_CREATED'; END IF;
END $post$;
UPDATE public.app_plan_limits SET max_alunos=0 WHERE plan=(SELECT plano_atual FROM public.escolas WHERE id=current_setting('test.school')::uuid);
SET LOCAL ROLE authenticated;
DO $quota$
BEGIN
 BEGIN
  PERFORM public.request_liberar_acesso(current_setting('test.school')::uuid,ARRAY[current_setting('test.student')::uuid],'print');
  RAISE EXCEPTION 'QUOTA_UNEXPECTED_SUCCESS';
 EXCEPTION WHEN raise_exception THEN
  IF SQLERRM<>'PLAN_LIMIT' THEN RAISE; END IF;
 END;
END $quota$;
RESET ROLE;
ROLLBACK;
