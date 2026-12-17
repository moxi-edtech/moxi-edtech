-- Incremental correction: restore the Secretary's existing timetable
-- authority on the replacement CAS surface. No role aliases or RLS changes.
BEGIN;
SET LOCAL lock_timeout='3s';
DO $patch$
DECLARE sig text; predecessor text; definition text; old_roles text:=$r$'admin','admin_escola','staff_admin','admin_financeiro','admin_secretaria','diretor'$r$;
 new_roles text:=$r$'admin','admin_escola','staff_admin','admin_financeiro','admin_secretaria','diretor','secretaria','admin_secretario','secretaria_financeiro'$r$;
BEGIN
 FOR sig,predecessor IN SELECT * FROM (VALUES
 ('public.pedagogical_timetable_editor_v1(uuid,uuid,uuid)','18f654cdd6277e0b707b17ec26473655'),
 ('public.upsert_quadro_horarios_versao_atomic(uuid,uuid,uuid,text,jsonb,boolean)','e8c4a15b97afbe6808e513cf9d9e5c7d')) AS x(sig,hash)
 LOOP
  IF (SELECT md5(btrim(prosrc)) FROM pg_proc WHERE oid=to_regprocedure(sig)) IS DISTINCT FROM predecessor THEN
   RAISE EXCEPTION 'TIMETABLE_SECRETARIA_PREDECESSOR_CHANGED: %',sig;
  END IF;
  SELECT pg_get_functiondef(to_regprocedure(sig)) INTO STRICT definition;
  IF strpos(definition,old_roles)=0 THEN RAISE EXCEPTION 'TIMETABLE_SECRETARIA_PATCH_MISSING'; END IF;
  EXECUTE replace(definition,old_roles,new_roles);
 END LOOP;
END $patch$;
COMMIT;
