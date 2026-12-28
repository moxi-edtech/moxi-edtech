DO $assert$
DECLARE s uuid:='00000000-0000-4000-8000-000000000001'; tracked uuid:='00000000-0000-4000-8000-000000000006';
 observed uuid:='00000000-0000-4000-8000-000000000052'; legacy uuid:='00000000-0000-4000-8000-000000000073';
 de uuid:='00000000-0000-4000-8000-000000000076'; u uuid:='00000000-0000-4000-8000-000000000009';
 other uuid:=gen_random_uuid(); enrollment uuid; f text; denied boolean; before_result jsonb; after_result jsonb;
BEGIN
 SELECT result INTO before_result FROM internal.qa_regulatory_legacy_result;
 IF before_result IS DISTINCT FROM jsonb_build_object('faltas_por_turma_disciplina',jsonb_build_object(de::text,jsonb_build_array(1,0,0)))
 THEN RAISE EXCEPTION 'Legacy baseline must count one non-justified absence: %',before_result; END IF;
 -- No leak across tenant, even privately; no new grant.
 PERFORM internal.academic_temporal_regulatory_assert_ready_v1(other,tracked);
 PERFORM internal.academic_temporal_regulatory_assert_ready_v1(s,legacy);
 IF internal.klasse_raw_resolve_raa_decreto_for_matricula(s,gen_random_uuid()) IS NOT NULL
 OR internal.klasse_raw_resolve_raa_progression_for_matricula_generic(s,gen_random_uuid())->>'decision'<>'pendente'
 THEN RAISE EXCEPTION 'Untracked absent-source legacy path changed'; END IF;
 PERFORM set_config('qa.school',s::text,true); PERFORM set_config('qa.actor',u::text,true);
 PERFORM set_config('qa.live','true',true); PERFORM set_config('qa.role','admin_escola',true);
 SET LOCAL ROLE authenticated;
 -- Exact public wrappers authorize; all three independent raw entry
 -- points refuse an unproved temporal enrollment before calculating.
 FOREACH enrollment IN ARRAY ARRAY[tracked,observed] LOOP
  FOREACH f IN ARRAY ARRAY['resolve_raa_decreto_for_matricula','resolve_raa_progression_for_matricula_generic','resolve_raa_eja_oficial','raa_faltas_atuais'] LOOP
   denied:=false;
   BEGIN EXECUTE format('SELECT public.%I($1,$2)',f) USING s,enrollment;
   EXCEPTION WHEN SQLSTATE 'PT409' THEN
    IF SQLERRM<>'TEMPORAL_REGULATORY_REQUIRES_RECONCILIATION' THEN RAISE; END IF;
    denied:=true;
   END;
   IF NOT denied THEN RAISE EXCEPTION 'Unproved attendance/curriculum used by %',f; END IF;
  END LOOP;
 END LOOP;
 SELECT public.raa_faltas_atuais(s,legacy) INTO after_result;
 IF after_result IS DISTINCT FROM before_result THEN RAISE EXCEPTION 'Legacy absence arithmetic changed'; END IF;
 -- Must not expose readiness to unauthorized caller; existing scope checks
 -- precede the new guard. Public absence reader retains the old auth check.
 PERFORM set_config('qa.actor',other::text,true); PERFORM set_config('qa.role','unauthorized',true);
 FOREACH f IN ARRAY ARRAY['resolve_raa_decreto_for_matricula','resolve_raa_progression_for_matricula_generic','resolve_raa_eja_oficial','raa_faltas_atuais'] LOOP
   denied:=false;
   BEGIN EXECUTE format('SELECT public.%I($1,$2)',f) USING s,tracked;
   EXCEPTION WHEN insufficient_privilege THEN denied:=true; END;
   IF NOT denied THEN RAISE EXCEPTION 'Unauthorized readiness leaked through %',f; END IF;
 END LOOP;
 RESET ROLE;
 IF EXISTS(SELECT 1 FROM unnest(ARRAY['anon','authenticated','service_role']) n(role_name)
  WHERE has_function_privilege(n.role_name,'internal.academic_temporal_regulatory_assert_ready_v1(uuid,uuid)','EXECUTE'))
 THEN RAISE EXCEPTION 'Private regulatory gate leaked'; END IF;
 IF (SELECT md5(pg_get_functiondef('internal.klasse_raw_resolve_raa_progression_for_matricula(uuid,uuid)'::regprocedure)))<>'6211091efb8ff1cbc3daa1116b5666af'
 THEN RAISE EXCEPTION 'Canonical ratified historical/authorized progression contract changed'; END IF;
END $assert$;
SELECT 'PASS actual scoped RAA absence/decree/generic/EJA guards, observed and moved refusal, original legacy absence count and historic core parity';
