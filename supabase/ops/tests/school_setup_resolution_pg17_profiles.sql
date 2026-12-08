DO $$
DECLARE s uuid:=gen_random_uuid(); other uuid:=gen_random_uuid(); y uuid:=gen_random_uuid(); c1 uuid:=gen_random_uuid(); c2 uuid:=gen_random_uuid(); o1 uuid:=gen_random_uuid(); o2 uuid:=gen_random_uuid(); prof uuid:=gen_random_uuid(); wrong uuid:=gen_random_uuid(); j jsonb;
BEGIN
 INSERT INTO public.escolas VALUES(s,'ativa',true,false,true,'{}'),(other,'ativa',true,false,true,'{}');
 INSERT INTO public.anos_letivos(id,escola_id,ano,ativo,data_inicio,data_fim) VALUES(y,s,2026,true,'2026-09-01','2027-08-31');
 INSERT INTO public.cursos VALUES(c1,s,'Regular'),(c2,s,'Técnico');
 INSERT INTO public.turmas(id,escola_id,ano_letivo,session_id,curso_id) VALUES(gen_random_uuid(),s,2026,y,c1),(gen_random_uuid(),s,2026,y,c2);
 INSERT INTO public.calendario_templates(id,ano_base,calendario_canonico_ano,estado,is_oficial,versao_documento,data_inicio,data_fim,subsistema,nome)
 VALUES(prof,2026,2026,'PUBLICADO',true,'v1','2026-09-01','2027-08-31','REGULAR_ADULTOS','Regular'),
 (wrong,2026,2026,'PUBLICADO',true,'v1','2026-09-01','2027-08-31','TECNICO_PROFISSIONAL','Técnico');
 INSERT INTO public.school_education_offerings(id,escola_id,course_id,education_level,status,education_subsystem,calendar_profile_id)
 VALUES(o1,s,c1,'regular','active','REGULAR_ADULTOS',wrong),(o2,s,c2,'tecnico','active','TECNICO_PROFISSIONAL',wrong);
 INSERT INTO public.school_offering_med_year_profiles VALUES(s,o1,y,prof);
 INSERT INTO public.calendario_template_items(id,template_id,tipo,numero,data_inicio,data_fim,nome,grade_codes)
 VALUES(gen_random_uuid(),prof,'CONSELHO_CLASSE',NULL,'2027-07-12','2027-07-15','Classificação e conselhos',ARRAY['12']),
 (gen_random_uuid(),wrong,'PUBLICACAO_PAUTA',NULL,'2027-08-26','2027-08-27','Exame especial',NULL);
 j:=klasse_private.school_operational_readiness_core(s,2026,true);
 IF (j->'metrics'->>'cursos_sem_perfil_med')::int<>1 OR NOT EXISTS(
  SELECT 1 FROM jsonb_array_elements(j->'resolution'->'official_profiles') p
  WHERE p->>'curso_id'=c1::text AND p->>'profile_id'=prof::text AND p->'activities'->0->>'tipo'='CONSELHO_CLASSE'
 ) OR NOT EXISTS(
  SELECT 1 FROM jsonb_array_elements(j->'resolution'->'official_profiles') p
  WHERE p->>'curso_id'=c2::text AND p->>'issue'='OFFICIAL_PROFILE_MISSING_OR_INVALID' AND p->'activities'='[]'::jsonb
 ) THEN RAISE EXCEPTION 'annual profile resolution mismatch: %',j; END IF;
 IF klasse_private.school_operational_readiness_core(s,2026) ? 'resolution' THEN RAISE EXCEPTION 'summary leaked profile details'; END IF;
 UPDATE public.school_offering_med_year_profiles SET calendar_profile_id=wrong WHERE offering_id=o1;
 j:=klasse_private.school_operational_readiness_core(s,2026,true);
 IF (j->'metrics'->>'cursos_sem_perfil_med')::int<>2 THEN RAISE EXCEPTION 'wrong subsystem accepted'; END IF;
END $$;
SELECT 'annual_med_profile_resolution_passed';
