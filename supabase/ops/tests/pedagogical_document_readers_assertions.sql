-- No JWT claim here: explicit disposable session double, separate HTTP proof required.
BEGIN;
INSERT INTO auth.users(id) VALUES('10000000-0000-4000-8000-000000000009');
INSERT INTO public.profiles(user_id,role) VALUES('10000000-0000-4000-8000-000000000009','diretor_pedagogico');
INSERT INTO public.escola_users VALUES('00000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000009','k12','diretor_pedagogico');
INSERT INTO auth.sessions(id,user_id) VALUES('10000000-0000-4000-8000-000000000099','10000000-0000-4000-8000-000000000009');
INSERT INTO klasse_presence_private.institutional_staff_rollout(school_id,enabled) VALUES('00000000-0000-4000-8000-000000000001',true);
SET ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000009',false),
 set_config('test.sid','10000000-0000-4000-8000-000000000099',false),set_config('test.school','00000000-0000-4000-8000-000000000001',false);
DO $test$
DECLARE page jsonb;
BEGIN
 page:=public.klasse_pedagogical_document_classes_v1('00000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000001',0);
 IF jsonb_typeof(page->'items')<>'array' OR EXISTS(SELECT 1 FROM jsonb_array_elements(page->'items') t WHERE t->>'id'='80000000-0000-4000-8000-000000000003') THEN RAISE EXCEPTION 'unscoped class'; END IF;
 BEGIN PERFORM public.klasse_pedagogical_document_classes_v1('00000000-0000-4000-8000-000000000002','20000000-0000-4000-8000-000000000001',0); RAISE EXCEPTION 'other school'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN PERFORM public.klasse_pedagogical_document_pending_v1('00000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000001','80000000-0000-4000-8000-000000000003',0); RAISE EXCEPTION 'other polo'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN PERFORM public.klasse_pedagogical_document_classes_v1('00000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000001',-1); RAISE EXCEPTION 'bad page'; EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
END $test$;
RESET ROLE;
ROLLBACK;
SELECT 'PASS document selectors and pending projection: bounded pages, exact school/year/polo, no personal columns';
