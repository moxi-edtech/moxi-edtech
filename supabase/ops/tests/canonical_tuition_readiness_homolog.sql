-- Homologation only. Run PRE section, candidate, POST section in ONE transaction.
-- Do not run on production; do not replay historical migrations.
-- PRE:
BEGIN;
DO $fixture$
DECLARE u uuid; sid uuid:=gen_random_uuid();
BEGIN
 SELECT eu.user_id INTO STRICT u FROM public.escola_users eu JOIN public.escolas e ON e.id=eu.escola_id
 WHERE e.id='4089c237-b2f8-4317-b2d5-8a9db07284af' AND e.nome='KLASSE Homologação Alfa' AND eu.papel='admin_financeiro';
 IF NOT EXISTS(SELECT 1 FROM public.escolas WHERE id='bc4c3a28-d60d-43e7-b8f7-24604fe3dfce' AND nome='KLASSE Homologação Beta') THEN RAISE EXCEPTION 'synthetic Beta missing'; END IF;
 INSERT INTO auth.sessions(id,user_id,created_at,updated_at,not_after) VALUES(sid,u,now(),now(),now()+interval '10 minutes');
 PERFORM set_config('test.tuition_uid',u::text,true);
 PERFORM set_config('test.tuition_sid',sid::text,true);
 PERFORM set_config('test.tuition_claims',jsonb_build_object('sub',u,'role','authenticated','session_id',sid,'escola_id','4089c237-b2f8-4317-b2d5-8a9db07284af')::text,true);
END $fixture$;
CREATE TEMP TABLE tuition_before AS SELECT klasse_private.school_operational_readiness_core('4089c237-b2f8-4317-b2d5-8a9db07284af',2026,true) j;
-- psql only; for API-based homologation concatenate the referenced candidate at this point.
\ir ../../migrations/20280206000100_canonical_tuition_readiness.sql
-- POST:
DO $parity$
DECLARE j jsonb; old jsonb;
BEGIN
 SELECT tuition_before.j INTO old FROM tuition_before;
 j:=klasse_private.school_operational_readiness_core('4089c237-b2f8-4317-b2d5-8a9db07284af',2026,true);
 IF j->'metrics' IS DISTINCT FROM old->'metrics' OR j->'resolution'->'prices' IS DISTINCT FROM old->'resolution'->'prices' THEN RAISE EXCEPTION 'readiness contract changed'; END IF;
 IF has_function_privilege('authenticated','klasse_private.school_tuition_readiness_rows(uuid,integer)','EXECUTE') OR has_function_privilege('anon','public.get_school_tuition_readiness(uuid,integer)','EXECUTE') THEN RAISE EXCEPTION 'ACL regression'; END IF;
END $parity$;
SELECT set_config('request.jwt.claim.sub',current_setting('test.tuition_uid'),true),set_config('request.jwt.claims',current_setting('test.tuition_claims'),true);
SET LOCAL ROLE authenticated;
DO $auth$
DECLARE j jsonb;
BEGIN
 j:=public.get_school_tuition_readiness('4089c237-b2f8-4317-b2d5-8a9db07284af',2026);
 IF j->>'ok' IS DISTINCT FROM 'true' OR jsonb_array_length(j->'items')<>0 THEN RAISE EXCEPTION 'own school failed'; END IF;
 BEGIN PERFORM public.get_school_tuition_readiness('bc4c3a28-d60d-43e7-b8f7-24604fe3dfce',2026); RAISE EXCEPTION 'cross tenant accepted'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN PERFORM public.get_classes_sem_preco('bc4c3a28-d60d-43e7-b8f7-24604fe3dfce',2026); RAISE EXCEPTION 'legacy cross tenant accepted'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $auth$;
RESET ROLE;
ROLLBACK;
SELECT 'canonical_tuition_structural_acl_rollback_passed' AS result;
