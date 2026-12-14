-- Real canonical writers on a disposable PG17; synthetic session/polo prerequisites.
BEGIN;
INSERT INTO auth.users(id) VALUES('10000000-0000-4000-8000-000000000009');
INSERT INTO public.profiles(user_id,role) VALUES('10000000-0000-4000-8000-000000000009','diretor_pedagogico');
INSERT INTO public.escola_users VALUES('00000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000009','k12','diretor_pedagogico');
INSERT INTO auth.sessions(id,user_id) VALUES('10000000-0000-4000-8000-000000000099','10000000-0000-4000-8000-000000000009');
INSERT INTO klasse_presence_private.institutional_staff_rollout(school_id,enabled) VALUES('00000000-0000-4000-8000-000000000001',true);
INSERT INTO public.escola_polos VALUES
 ('90000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000001',true),
 ('90000000-0000-4000-8000-000000000002','00000000-0000-4000-8000-000000000001',true);
INSERT INTO public.escola_user_polos VALUES
 ('00000000-0000-4000-8000-000000000001','90000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000009');
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000009',true),set_config('test.sid','10000000-0000-4000-8000-000000000099',true),set_config('test.school','00000000-0000-4000-8000-000000000001',true);
DO $test$
DECLARE a uuid:='00000000-0000-4000-8000-000000000001'; b uuid:='00000000-0000-4000-8000-000000000002';
 r public.provas_pedagogicas; j jsonb; caps jsonb; data jsonb;
BEGIN
 caps:=public.klasse_institutional_membership_authority(a)->'capabilities';
 IF jsonb_array_length(caps)<>35 OR NOT caps ?& ARRAY['exams.author','academic.close','documents.academic.issue','academic.settings.manage','students.read','calendar.manage'] OR caps ?| ARRAY['finance.summary','access.manage','school.settings','enrolments.manage'] THEN RAISE EXCEPTION 'full academic bundle mismatch'; END IF;
 IF public.klasse_institutional_membership_authority(b) IS NOT NULL THEN RAISE EXCEPTION 'foreign authority'; END IF;
 IF EXISTS(SELECT 1 FROM public.alunos) OR EXISTS(SELECT 1 FROM public.matriculas) THEN RAISE EXCEPTION 'raw privacy boundary opened'; END IF;
 data:='{"ano_letivo_id":"20000000-0000-4000-8000-000000000001","curso_matriz_id":"70000000-0000-4000-8000-000000000001","trimestre":1,"titulo":"Prova sintética","duracao":90,"serie":"A","conteudo":[{"tipo":"discursiva","texto":"Pergunta sintética","linhas":2,"cotacao_cent":2000}]}';
 r:=public.provas_mutar(a,NULL,NULL,'criar',data);
 IF r.autor_id IS DISTINCT FROM auth.uid() OR r.estado<>'rascunho' THEN RAISE EXCEPTION 'authoring failed'; END IF;
 r:=public.provas_mutar(a,r.id,r.versao,'guardar',data||'{"titulo":"Prova revista"}');
 BEGIN PERFORM public.provas_mutar(a,r.id,r.versao-1,'guardar',data); RAISE EXCEPTION 'stale write'; EXCEPTION WHEN serialization_failure THEN NULL; END;
 r:=public.provas_mutar(a,r.id,r.versao,'aprovar',NULL);
 IF r.estado<>'aprovada' THEN RAISE EXCEPTION 'publication failed'; END IF;
 PERFORM set_config('test.full_proof',r.id::text,true);
 PERFORM set_config('test.full_version',r.versao::text,true);
 j:=public.provas_destinatarios(a,r.id,r.versao,'turmas',ARRAY[]::uuid[],NULL,0);
 IF jsonb_array_length(j->'items')<>2 THEN RAISE EXCEPTION 'polo projection failed: %',j; END IF;
 j:=public.provas_destinatarios(a,r.id,r.versao,'imprimir',ARRAY['80000000-0000-4000-8000-000000000001']::uuid[],NULL,0,5);
 IF jsonb_array_length(j->'items')<>5 OR (j->>'total')::integer<>42 OR j->>'snapshot' IS NULL THEN RAISE EXCEPTION 'nominal paging failed'; END IF;
 IF EXISTS(SELECT 1 FROM jsonb_array_elements(j->'items') x WHERE x ?| ARRAY['bi','nif','aluno_id','responsavel_financeiro_nif','telefone','email']) THEN RAISE EXCEPTION 'sensitive projection'; END IF;
 BEGIN PERFORM public.provas_destinatarios(a,r.id,r.versao,'imprimir',ARRAY['80000000-0000-4000-8000-000000000003']::uuid[],NULL,0,5); RAISE EXCEPTION 'foreign polo distribution'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN PERFORM public.provas_destinatarios(b,r.id,r.versao,'turmas',ARRAY[]::uuid[],NULL,0,5); RAISE EXCEPTION 'foreign school distribution'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 j:=public.klasse_save_academic_preferences_v1(a,'POR_AULA',75,'SIMPLIFICADO','{"componentes":[{"code":"MAC","peso":100,"ativo":true}]}',NULL,NULL,NULL);
 IF j->>'ok'<>'true' OR (j->>'frequencia_min_percent')::integer<>75 THEN RAISE EXCEPTION 'preferences failed'; END IF;
 PERFORM set_config('test.preferences_polo_enforced','true',true);
 BEGIN PERFORM public.klasse_save_academic_preferences_v1(a,'POR_AULA',80,'SIMPLIFICADO','{"componentes":[{"code":"MAC","peso":100,"ativo":true}]}',NULL,NULL,NULL); RAISE EXCEPTION 'partial-polo preferences accepted'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 PERFORM set_config('test.preferences_polo_enforced','false',true);
 BEGIN PERFORM public.klasse_save_academic_preferences_v1(a,'POR_AULA',101,'SIMPLIFICADO','{"componentes":[]}',NULL,NULL,NULL); RAISE EXCEPTION 'invalid preferences accepted'; EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
 BEGIN PERFORM public.klasse_save_academic_preferences_v1(b,'POR_AULA',75,'SIMPLIFICADO','{"componentes":[]}',NULL,NULL,NULL); RAISE EXCEPTION 'foreign preferences'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $test$;
RESET ROLE;
INSERT INTO public.escola_user_polos VALUES
 ('00000000-0000-4000-8000-000000000001','90000000-0000-4000-8000-000000000002','10000000-0000-4000-8000-000000000009');
-- Even with a stale legacy administrator link, the exact DP must use its own gate.
INSERT INTO public.escola_administradores VALUES
 ('00000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000009');
SET LOCAL ROLE authenticated;
DO $$ DECLARE a uuid:='00000000-0000-4000-8000-000000000001'; j jsonb; BEGIN
 PERFORM set_config('test.preferences_polo_enforced','true',true);
 BEGIN PERFORM public.klasse_save_academic_preferences_v1(a,'POR_AULA',80,'SIMPLIFICADO','{"componentes":[]}',NULL,NULL,NULL); RAISE EXCEPTION 'partial active classes accepted'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 PERFORM set_config('test.preferences_full_classes','true',true);
 j:=public.klasse_save_academic_preferences_v1(a,'POR_AULA',80,'SIMPLIFICADO','{"componentes":[{"code":"MAC","peso":100,"ativo":true}]}',NULL,NULL,NULL);
 IF (j->>'frequencia_min_percent')::integer IS DISTINCT FROM 80 THEN RAISE EXCEPTION 'full scope write denied'; END IF;
 PERFORM set_config('test.preferences_full_classes','false',true);
 PERFORM set_config('test.preferences_polo_enforced','false',true);
END $$;
RESET ROLE;
DO $$ BEGIN
 IF EXISTS(SELECT 1 FROM public.fixture_full_writer_baseline b JOIN pg_proc p ON p.oid=b.oid WHERE (b.proowner,b.proacl,b.prosecdef,b.pronargdefaults) IS DISTINCT FROM (p.proowner,p.proacl,p.prosecdef,p.pronargdefaults)) THEN RAISE EXCEPTION 'legacy owner/ACL/security/default drift'; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.audit_logs WHERE entity_id=current_setting('test.full_proof') AND actor_id='10000000-0000-4000-8000-000000000009' AND acao='PROVA_CRIAR') THEN RAISE EXCEPTION 'canonical audit missing'; END IF;
END $$;
UPDATE public.anos_letivos SET ativo=false WHERE id='20000000-0000-4000-8000-000000000001';
SET LOCAL ROLE authenticated;
DO $$ BEGIN
 BEGIN PERFORM public.provas_mutar('00000000-0000-4000-8000-000000000001',current_setting('test.full_proof')::uuid,current_setting('test.full_version')::integer,'duplicar',NULL); RAISE EXCEPTION 'inactive year write'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
RESET ROLE;
UPDATE klasse_presence_private.institutional_staff_rollout SET enabled=false;
SET LOCAL ROLE authenticated;
DO $$ BEGIN
 IF public.klasse_institutional_membership_authority('00000000-0000-4000-8000-000000000001') IS NOT NULL THEN RAISE EXCEPTION 'disabled rollout'; END IF;
 BEGIN PERFORM public.klasse_save_academic_preferences_v1('00000000-0000-4000-8000-000000000001','POR_AULA',75,'SIMPLIFICADO','{"componentes":[]}',NULL,NULL,NULL); RAISE EXCEPTION 'disabled DP used legacy administrator link'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
RESET ROLE;
UPDATE klasse_presence_private.institutional_staff_rollout SET enabled=true;
DELETE FROM auth.sessions WHERE user_id='10000000-0000-4000-8000-000000000009';
SET LOCAL ROLE authenticated;
DO $$ BEGIN
 IF public.klasse_institutional_membership_authority('00000000-0000-4000-8000-000000000001') IS NOT NULL THEN RAISE EXCEPTION 'revoked session'; END IF;
 BEGIN PERFORM public.klasse_save_academic_preferences_v1('00000000-0000-4000-8000-000000000001','POR_AULA',75,'SIMPLIFICADO','{"componentes":[]}',NULL,NULL,NULL); RAISE EXCEPTION 'revoked preferences'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
ROLLBACK;
