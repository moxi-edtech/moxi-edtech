BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL search_path='';
DO $rollback$
DECLARE r record;
BEGIN
  FOR r IN SELECT * FROM internal.school_finance_free_renewal_previous_v1 LOOP
    IF md5(pg_get_functiondef(r.signature::regprocedure)) IS DISTINCT FROM r.installed_md5 THEN
      RAISE EXCEPTION 'FREE_RENEWAL_ROLLBACK_DRIFT: %',r.signature;
    END IF;
  END LOOP;
  FOR r IN SELECT * FROM internal.school_finance_free_renewal_previous_v1 LOOP
    EXECUTE r.definition;
  END LOOP;
END $rollback$;
DROP FUNCTION klasse_connect_private.renewal_sms_eligible(uuid,uuid,uuid,boolean,boolean);
DROP TABLE internal.school_finance_free_renewal_previous_v1;
COMMIT;
