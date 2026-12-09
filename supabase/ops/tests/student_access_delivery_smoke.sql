-- Sandbox only. Run inside the same transaction as the incremental SQL migration
-- (omit the migration's final COMMIT); rollback at the end.
DO $fixture$
DECLARE school uuid; actor uuid; other_school uuid; student uuid; other_student uuid; professor uuid; actor_session uuid:=gen_random_uuid(); professor_session uuid:=gen_random_uuid(); remote_student uuid;
BEGIN
 SELECT eu.escola_id,eu.user_id INTO STRICT school,actor FROM public.escola_users eu WHERE eu.papel='admin_escola' LIMIT 1;
 SELECT id INTO STRICT other_school FROM public.escolas WHERE id<>school LIMIT 1;
 SELECT user_id INTO STRICT professor FROM public.escola_users WHERE escola_id=school AND papel='professor' LIMIT 1;
 PERFORM set_config('test.school',school::text,true);
 PERFORM set_config('test.actor',actor::text,true);
 PERFORM set_config('test.professor',professor::text,true);
 INSERT INTO auth.sessions(id,user_id,created_at,updated_at) VALUES(actor_session,actor,now(),now()),(professor_session,professor,now(),now());
 PERFORM set_config('test.actor_session',actor_session::text,true);
 PERFORM set_config('test.professor_session',professor_session::text,true);
 PERFORM set_config('test.other_school',other_school::text,true);
 UPDATE public.escolas SET aluno_portal_enabled=true WHERE id IN(school,other_school);
 INSERT INTO public.alunos(escola_id,nome) VALUES(school,'Fixture Access Print') RETURNING id INTO student;
 INSERT INTO public.alunos(escola_id,nome) VALUES(other_school,'Fixture Other School') RETURNING id INTO other_student;
 INSERT INTO public.alunos(escola_id,nome,bi_numero,email,responsavel_contato) VALUES(school,'Fixture Access Remote','000000000LA000','fixture-access@example.invalid','900000000') RETURNING id INTO remote_student;
 PERFORM set_config('test.remote_student',remote_student::text,true);
 PERFORM set_config('test.student',student::text,true);
 PERFORM set_config('test.other_student',other_student::text,true);
 PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',actor,'role','authenticated','session_id',actor_session)::text,true);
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
 PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',current_setting('test.professor'),'role','authenticated','session_id',current_setting('test.professor_session'))::text,true);
 BEGIN
  PERFORM public.request_liberar_acesso(school,ARRAY[student],'print');
  RAISE EXCEPTION 'PROFESSOR_UNEXPECTED_SUCCESS';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',current_setting('test.actor'),'role','authenticated','session_id',current_setting('test.actor_session'))::text,true);
 -- A direct writer must not manufacture release flags or activation codes.
 BEGIN
  UPDATE public.alunos SET acesso_liberado=true WHERE id=student AND escola_id=school;
  IF FOUND THEN RAISE EXCEPTION 'DIRECT_FLAG_UNEXPECTED_SUCCESS'; END IF;
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN
  UPDATE public.alunos SET codigo_ativacao='UNAUTHORIZED' WHERE id=student AND escola_id=school;
  IF FOUND THEN RAISE EXCEPTION 'DIRECT_CODE_UNEXPECTED_SUCCESS'; END IF;
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 -- Missing live session must fail even with otherwise authorized identity.
 PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',current_setting('test.actor'),'role','authenticated')::text,true);
 BEGIN
  PERFORM public.request_liberar_acesso(school,ARRAY[student],'print');
  RAISE EXCEPTION 'REVOKED_SESSION_UNEXPECTED_SUCCESS';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',current_setting('test.actor'),'role','authenticated','session_id',current_setting('test.actor_session'))::text,true);
END $tests$;
RESET ROLE;
DO $post$
DECLARE student uuid:=current_setting('test.student')::uuid;
BEGIN
 IF EXISTS(SELECT 1 FROM public.alunos a WHERE a.id=student AND (a.acesso_liberado OR a.codigo_ativacao IS NOT NULL)) THEN RAISE EXCEPTION 'PRINT_PREMATURE_ACCESS'; END IF;
 IF EXISTS(SELECT 1 FROM public.outbox_notificacoes o WHERE o.aluno_id=student) THEN RAISE EXCEPTION 'PRINT_NOTIFICATION_CREATED'; END IF;
 IF EXISTS(SELECT 1 FROM public.outbox_events o WHERE o.payload->>'aluno_id'=student::text) THEN RAISE EXCEPTION 'PRINT_EVENT_CREATED'; END IF;
END $post$;
SET LOCAL ROLE authenticated;
DO $remote$
DECLARE school uuid:=current_setting('test.school')::uuid; remote_student uuid:=current_setting('test.remote_student')::uuid;
 student uuid:=current_setting('test.student')::uuid; first_request uuid; repeated_request uuid; email_request uuid; n integer;
BEGIN
 SELECT request_id INTO STRICT first_request FROM public.request_liberar_acesso(school,ARRAY[remote_student,remote_student],'whatsapp') WHERE enfileirado;
 SELECT request_id INTO STRICT repeated_request FROM public.request_liberar_acesso(school,ARRAY[remote_student],'whatsapp') WHERE enfileirado;
 IF first_request<>repeated_request THEN RAISE EXCEPTION 'WHATSAPP_RETRY_DUPLICATED'; END IF;
 SELECT request_id INTO STRICT email_request FROM public.request_liberar_acesso(school,ARRAY[remote_student],'email') WHERE enfileirado;
 IF first_request=email_request THEN RAISE EXCEPTION 'CHANNELS_COLLAPSED'; END IF;
 SELECT count(*) INTO n FROM public.request_liberar_acesso(school,ARRAY[student],'email');
 IF n<>0 THEN RAISE EXCEPTION 'MISSING_BI_OR_CONTACT_UNEXPECTED_SUCCESS'; END IF;
END $remote$;
RESET ROLE;
DO $remote_post$
DECLARE remote_student uuid:=current_setting('test.remote_student')::uuid; n integer;
BEGIN
 IF NOT EXISTS(SELECT 1 FROM public.alunos WHERE id=remote_student AND NOT acesso_liberado AND codigo_ativacao IS NOT NULL) THEN RAISE EXCEPTION 'REMOTE_ACCESS_PREMATURE'; END IF;
 SELECT count(*) INTO n FROM public.outbox_notificacoes WHERE aluno_id=remote_student AND status='pending' AND payload->>'delivery_contract'='2';
 IF n<>2 THEN RAISE EXCEPTION 'REMOTE_NOTIFICATION_COUNT_%',n; END IF;
 SELECT count(*) INTO n FROM public.outbox_events WHERE payload->>'aluno_id'=remote_student::text AND payload->>'delivery_contract'='2';
 IF n<>2 THEN RAISE EXCEPTION 'REMOTE_EVENT_COUNT_%',n; END IF;
END $remote_post$;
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
