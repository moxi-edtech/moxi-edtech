-- Run in isolated PG17; canonical exact migration, no school data.
SELECT set_config('fixture.actor','a1000000-0000-4000-8000-000000000010',false),
 set_config('fixture.live','true',false),
 set_config('request.jwt.claims','{"role":"authenticated"}',false);
SET ROLE authenticated;
DO $$
BEGIN
 IF public.is_escola_admin('a1000000-0000-4000-8000-000000000001') THEN RAISE EXCEPTION 'DG incorrectly is admin'; END IF;
 BEGIN
  PERFORM public.horario_auto_configurar_cargas('a1000000-0000-4000-8000-000000000001','a1000000-0000-4000-8000-000000000021');
  RAISE EXCEPTION 'Legacy failure not reproduced';
 EXCEPTION WHEN raise_exception THEN
  IF SQLERRM <> 'Sem permissão para auto-configurar cargas.' THEN RAISE; END IF;
 END;
END $$;
RESET ROLE;
SELECT 'PASS exact legacy denial for admin_financeiro';
\ir ../candidates/horario_cargas_director_geral_authority_v1.sql
\ir ../candidates/horario_cargas_director_geral_authority_v1.sql

DO $$
DECLARE
 s uuid:='a1000000-0000-4000-8000-000000000001';
 other_s uuid:='a1000000-0000-4000-8000-000000000002';
 t uuid:='a1000000-0000-4000-8000-000000000021';
 other_t uuid:='a1000000-0000-4000-8000-000000000022';
 u uuid:='a1000000-0000-4000-8000-000000000010';
 membership uuid:='a1000000-0000-4000-8000-000000000011';
 target uuid:='a1000000-0000-4000-8000-000000000041';
 role_name text;
 row_count integer;
BEGIN
 IF md5((SELECT prosrc FROM pg_proc WHERE oid='public.is_escola_admin(uuid)'::regprocedure))<>'b2e482d8c748ab03bbc854db5b2b0299'
 OR has_function_privilege('anon','public.horario_auto_configurar_cargas(uuid,uuid,text,boolean)','EXECUTE')
 THEN RAISE EXCEPTION 'Generic helper or anon ACL altered'; END IF;
 FOREACH role_name IN ARRAY ARRAY['admin_financeiro','diretor'] LOOP
   UPDATE public.escola_users SET papel=role_name WHERE id=membership;
   UPDATE public.turma_disciplinas SET carga_horaria_semanal=NULL WHERE id=target;
   SET LOCAL ROLE authenticated;
   IF public.is_escola_admin(s) THEN RAISE EXCEPTION 'Generic admin leaked for %',role_name; END IF;
   SELECT count(*) INTO row_count FROM public.horario_auto_configurar_cargas(s,t,'preset_then_default',false);
   IF row_count<>1 THEN RAISE EXCEPTION 'Fill did not update exactly one for %: %',role_name,row_count; END IF;
   IF (SELECT count(*) FROM public.horario_auto_configurar_cargas(s,t))<>0 THEN RAISE EXCEPTION 'Fill not idempotent'; END IF;
   BEGIN PERFORM public.horario_auto_configurar_cargas(s,t,'preset_then_default',true); RAISE EXCEPTION 'Overwrite granted'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
   BEGIN PERFORM public.horario_auto_configurar_cargas(s,t,'preset_then_default',NULL); RAISE EXCEPTION 'Null overwrite granted'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
   BEGIN PERFORM public.horario_auto_configurar_cargas(s,t,'other',false); RAISE EXCEPTION 'Unknown strategy granted'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
   BEGIN PERFORM public.horario_auto_configurar_cargas(other_s,other_t); RAISE EXCEPTION 'Foreign school grant'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
   BEGIN PERFORM public.horario_auto_configurar_cargas(s,other_t); RAISE EXCEPTION 'Foreign class grant'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
   RESET ROLE;
   IF (SELECT carga_horaria_semanal FROM public.turma_disciplinas WHERE id=target) IS DISTINCT FROM 4
   OR (SELECT carga_horaria_semanal FROM public.turma_disciplinas WHERE id='a1000000-0000-4000-8000-000000000042') IS DISTINCT FROM 2
   OR EXISTS(SELECT FROM public.turma_disciplinas WHERE id IN ('a1000000-0000-4000-8000-000000000043','a1000000-0000-4000-8000-000000000044','a1000000-0000-4000-8000-000000000045','a1000000-0000-4000-8000-000000000046') AND carga_horaria_semanal IS NOT NULL)
   THEN RAISE EXCEPTION 'Class/tenant/load integrity damaged for %',role_name; END IF;
   RAISE NOTICE 'PASS % fill missing, preserve existing, no overwrite, foreign isolation, idempotent',role_name;
 END LOOP;
 FOREACH role_name IN ARRAY ARRAY['financeiro','professor','aluno','diretor_pedagogico','secretaria'] LOOP
   UPDATE public.escola_users SET papel=role_name WHERE id=membership;
   SET LOCAL ROLE authenticated;
   BEGIN PERFORM public.horario_auto_configurar_cargas(s,t); RAISE EXCEPTION 'Scope expanded to %',role_name; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
   RESET ROLE;
 END LOOP;
 UPDATE public.escola_users SET papel='financeiro' WHERE id=membership;
 PERFORM set_config('request.jwt.claims','{"role":"super_admin"}',true);
 SET LOCAL ROLE authenticated;
 BEGIN PERFORM public.horario_auto_configurar_cargas(s,t); RAISE EXCEPTION 'Unverified JWT global role granted'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 RESET ROLE;
 PERFORM set_config('request.jwt.claims','{"role":"authenticated"}',true);
 UPDATE public.escola_users SET papel='admin_financeiro' WHERE id=membership;
 INSERT INTO klasse_presence_private.school_staff_suspensions VALUES(s,u);
 SET LOCAL ROLE authenticated;
 BEGIN PERFORM public.horario_auto_configurar_cargas(s,t); RAISE EXCEPTION 'Suspended identity granted'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 RESET ROLE;
 DELETE FROM klasse_presence_private.school_staff_suspensions WHERE school_id=s AND user_id=u;
 INSERT INTO klasse_identity.membership_state VALUES(membership,true);
 SET LOCAL ROLE authenticated;
 BEGIN PERFORM public.horario_auto_configurar_cargas(s,t); RAISE EXCEPTION 'Blocked membership granted'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 RESET ROLE;
 DELETE FROM klasse_identity.membership_state WHERE membership_id=membership;
 PERFORM set_config('fixture.live','false',true);
 SET LOCAL ROLE authenticated;
 BEGIN PERFORM public.horario_auto_configurar_cargas(s,t); RAISE EXCEPTION 'Revoked session granted'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 RESET ROLE;
 PERFORM set_config('fixture.live','true',true);
 PERFORM set_config('fixture.rotation','true',true);
 SET LOCAL ROLE authenticated;
 BEGIN PERFORM public.horario_auto_configurar_cargas(s,t); RAISE EXCEPTION 'Rotation-required identity granted'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 RESET ROLE;
 PERFORM set_config('fixture.rotation','false',true);
 UPDATE public.escola_users SET papel='diretor' WHERE id=membership;
 UPDATE klasse_presence_private.institutional_staff_rollout SET enabled=false WHERE school_id=s;
 SET LOCAL ROLE authenticated;
 BEGIN PERFORM public.horario_auto_configurar_cargas(s,t); RAISE EXCEPTION 'Closed institutional rollout granted'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 RESET ROLE;
 UPDATE public.escola_users SET papel='admin' WHERE id=membership;
 SET LOCAL ROLE authenticated;
 IF NOT public.is_escola_admin(s) THEN RAISE EXCEPTION 'Legacy admin broken'; END IF;
 SELECT count(*) INTO row_count FROM public.horario_auto_configurar_cargas(s,t,'preset_then_default',true);
 IF row_count<>2 THEN RAISE EXCEPTION 'Legacy admin overwrite broken %',row_count; END IF;
 RESET ROLE;
 IF (SELECT carga_horaria_semanal FROM public.turma_disciplinas WHERE id='a1000000-0000-4000-8000-000000000042') <>4 THEN RAISE EXCEPTION 'Admin update not persisted'; END IF;
 RAISE NOTICE 'PASS legacy admin overwrite; negative roles, spoofed role, suspension, revocation, rotation and rollout';
END $$;
