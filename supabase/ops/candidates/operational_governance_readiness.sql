-- Align the installed readiness guard with the already-authorized school director.
BEGIN;
DO $readiness_patch$
DECLARE v text; b text; n text;
BEGIN
 SELECT pg_get_functiondef(oid),prosrc INTO STRICT v,b FROM pg_proc
 WHERE oid='public.get_school_operational_readiness(uuid,integer)'::regprocedure;
 IF md5(b)<>'dd5b07f3b56d69007a773699b27c30a9' THEN RAISE EXCEPTION 'GOVERNANCE_READINESS_SOURCE_DRIFT'; END IF;
 n:=replace(v,'''secretaria'',''admin_financeiro''','''secretaria'',''admin_financeiro'',''diretor''');
 IF n=v THEN RAISE EXCEPTION 'GOVERNANCE_READINESS_ANCHOR_DRIFT'; END IF;
 EXECUTE n;
END $readiness_patch$;
COMMIT;
