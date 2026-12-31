-- Incremental follow-up to #892. Align the shared-lesson authority with
-- the existing timetable writer's Secretaria aliases. Never broaden the
-- restricted Pedagógico capability/class gates or change RLS/ACLs.
-- The revision writer was independently updated in production; the older
-- exact staging predecessor is reconciled without replaying that migration.
-- Verify/apply each target environment independently; no automatic deploy.
BEGIN;
SET LOCAL lock_timeout='5s';
DO $patch$
DECLARE
 v record; target regprocedure; previous pg_proc%ROWTYPE; afterwards pg_proc%ROWTYPE;
 definition text;
 old_roles constant text:=$r$('admin','admin_escola','staff_admin','admin_financeiro','admin_secretaria','diretor')$r$;
 new_roles constant text:=$r$('admin','admin_escola','staff_admin','admin_financeiro','admin_secretaria','diretor','secretaria','admin_secretario','secretaria_financeiro')$r$;
BEGIN
 FOR v IN SELECT * FROM (VALUES
  ('internal.assert_shared_lesson_school_scope(uuid)','6f97b571d4199ba8d3ee6ab9b4b4a682','bae42f13f336bbc91e14a13544949aea',1),
  ('public.upsert_quadro_horarios_versao_atomic(uuid,uuid,uuid,text,jsonb,boolean)','2fe2dfd2882592a0b04e315b0840b179','a598d0b754dc67541563145f7b2b2bf1',2)
 ) AS x(signature,predecessor,successor,anchors)
 LOOP
   target:=to_regprocedure(v.signature);
   IF target IS NULL THEN RAISE EXCEPTION 'SHARED_SECRETARIA_CONTRACT_MISSING: %',v.signature; END IF;
   SELECT * INTO STRICT previous FROM pg_proc WHERE oid=target;
   IF md5(previous.prosrc)=v.successor THEN CONTINUE; END IF;
   IF md5(previous.prosrc)<>v.predecessor OR
     (length(previous.prosrc)-length(replace(previous.prosrc,old_roles,'')))/length(old_roles)<>v.anchors
   THEN RAISE EXCEPTION 'SHARED_SECRETARIA_PREDECESSOR_DRIFT: %',v.signature; END IF;
   SELECT pg_get_functiondef(target) INTO STRICT definition;
   EXECUTE replace(definition,old_roles,new_roles);
   SELECT * INTO STRICT afterwards FROM pg_proc WHERE oid=target;
   IF md5(afterwards.prosrc)<>v.successor OR afterwards.proowner<>previous.proowner
     OR afterwards.proacl IS DISTINCT FROM previous.proacl OR afterwards.prosecdef<>previous.prosecdef
     OR afterwards.proconfig IS DISTINCT FROM previous.proconfig
   THEN RAISE EXCEPTION 'SHARED_SECRETARIA_CONTRACT_DRIFT: %',v.signature; END IF;
 END LOOP;
END $patch$;
COMMIT;
