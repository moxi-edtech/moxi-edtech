-- Execute in isolated PG17 after period helper and summary are installed.
DO $test$
DECLARE f jsonb:='{"raa_profile":"exam_class","raa_106_26_periods":{"1":[{"code":"MAC","peso":50},{"code":"NPT","peso":50}],"2":[{"code":"MAC","peso":50},{"code":"NPT","peso":50}],"3":[{"code":"MAC","peso":100}]}}';
 r jsonb;
BEGIN
 r:=internal.raa_general_period_summary_v1(f,1,'{"MAC":0,"NPT":16,"NPP":20}');
 IF r->>'score'<>'8' OR r->>'expected'<>'2' OR r->>'missing'<>'0' OR r->'notes' ? 'NPP' THEN RAISE EXCEPTION 'RAA_SUMMARY_WRONG'; END IF;
 r:=internal.raa_general_period_summary_v1(f,1,'{"MAC":10.1,"NPT":10.9}');
 IF (r->>'score')::numeric IS DISTINCT FROM 11 THEN RAISE EXCEPTION 'RAA_ROUNDING_TIE_WRONG'; END IF;
 r:=internal.raa_general_period_summary_v1(f,1,'{"MAC":10.1,"NPT":10.8}');
 IF (r->>'score')::numeric IS DISTINCT FROM 10 THEN RAISE EXCEPTION 'RAA_ROUNDING_BELOW_TIE_WRONG'; END IF;
 r:=internal.raa_general_period_summary_v1(f,1,'{"MAC":10}');
 IF r->>'score' IS NOT NULL OR r->>'missing'<>'1' THEN RAISE EXCEPTION 'RAA_INCOMPLETE_SCORE'; END IF;
 r:=internal.raa_general_period_summary_v1(f,3,'{"MAC":12,"NPT":20,"NPP":20}');
 IF (r->>'score')::numeric IS DISTINCT FROM 12 OR r->>'expected'<>'1' OR r->'notes' ? 'NPT' THEN RAISE EXCEPTION 'RAA_EXAM_COMPONENT_WRONG'; END IF;
 r:=internal.raa_general_period_summary_v1(f,2,'{"MAC":12,"PT":14,"NPT":null}');
 IF r->>'score'<>'13' THEN RAISE EXCEPTION 'RAA_ALIAS_WRONG'; END IF;
 BEGIN
  PERFORM internal.raa_general_period_summary_v1(f,2,'{"MAC":12,"PT":14,"NPT":16}');
  RAISE EXCEPTION 'RAA_ALIAS_CONFLICT_ACCEPTED';
 EXCEPTION WHEN check_violation THEN NULL; END;
 r:=internal.raa_general_period_summary_v1(f,3,'{"MAC":12.4}');
 IF (r->>'score')::numeric IS DISTINCT FROM 12.4 THEN RAISE EXCEPTION 'RAA_MAC3_PREMATURE_ROUNDING'; END IF;
 IF internal.raa_general_period_summary_v1('{}',1,'{"MAC":12}') IS NOT NULL THEN RAISE EXCEPTION 'RAA_LEGACY_CHANGED'; END IF;
 IF internal.raa_general_period_summary_v1(f,NULL,NULL) IS NOT NULL THEN RAISE EXCEPTION 'RAA_ABSENT_INSTRUMENT_INVENTED'; END IF;
END $test$;
