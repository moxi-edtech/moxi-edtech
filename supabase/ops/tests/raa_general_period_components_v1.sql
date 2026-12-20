-- Isolated PG17 fixture for the installed helper; no real student data.
DO $test$
DECLARE s jsonb:='{"tipo":"trimestral","estado":"resolvido","regras":{"raa_profile":"exam_class"},"formula":{"raa_106_26_periods":{"1":[{"code":"MAC","peso":50},{"code":"NPT","peso":50}],"2":[{"code":"MAC","peso":50},{"code":"NPT","peso":50}],"3":[{"code":"MAC","peso":100}]}}}'::jsonb;
BEGIN
 IF internal.raa_general_period_components_v1(s,1) IS DISTINCT FROM ARRAY['MAC','NPT'] OR
    internal.raa_general_period_components_v1(s,3) IS DISTINCT FROM ARRAY['MAC'] OR
    internal.raa_general_period_components_v1('{}'::jsonb,3) IS NOT NULL
 THEN RAISE EXCEPTION 'RAA_PERIOD_COMPONENTS_WRONG'; END IF;
 BEGIN
  PERFORM internal.raa_general_period_components_v1(s,4);
  RAISE EXCEPTION 'invalid period accepted';
 EXCEPTION WHEN check_violation THEN NULL; END;
 BEGIN
  PERFORM internal.raa_general_period_components_v1(jsonb_set(s,'{regras,raa_profile}','"transition"'),3);
  RAISE EXCEPTION 'transition MAC-only accepted';
 EXCEPTION WHEN check_violation THEN NULL; END;
END $test$;
