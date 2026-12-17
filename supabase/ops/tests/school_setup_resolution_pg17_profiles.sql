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
-- Synthetic authorization predicates, actual RLS evaluation in two schools.
INSERT INTO public.escolas VALUES
('30000000-0000-4000-8000-000000000001','ativa',true,false,true,'{}'),
('30000000-0000-4000-8000-000000000002','ativa',true,false,true,'{}');
INSERT INTO public.anos_letivos(id,escola_id,ano,ativo) VALUES
('30000000-0000-4000-8000-000000000011','30000000-0000-4000-8000-000000000001',2026,true),
('30000000-0000-4000-8000-000000000012','30000000-0000-4000-8000-000000000002',2026,true),
('30000000-0000-4000-8000-000000000013','30000000-0000-4000-8000-000000000001',2027,false);
INSERT INTO public.school_education_offerings(id,escola_id,course_id,status) VALUES
('30000000-0000-4000-8000-000000000021','30000000-0000-4000-8000-000000000001','30000000-0000-4000-8000-000000000031','active'),
('30000000-0000-4000-8000-000000000022','30000000-0000-4000-8000-000000000001','30000000-0000-4000-8000-000000000032','active'),
('30000000-0000-4000-8000-000000000023','30000000-0000-4000-8000-000000000002','30000000-0000-4000-8000-000000000033','active');
INSERT INTO public.school_offering_med_year_profiles VALUES
('30000000-0000-4000-8000-000000000001','30000000-0000-4000-8000-000000000021','30000000-0000-4000-8000-000000000011',gen_random_uuid()),
('30000000-0000-4000-8000-000000000001','30000000-0000-4000-8000-000000000022','30000000-0000-4000-8000-000000000011',gen_random_uuid()),
('30000000-0000-4000-8000-000000000002','30000000-0000-4000-8000-000000000023','30000000-0000-4000-8000-000000000012',gen_random_uuid()),
('30000000-0000-4000-8000-000000000001','30000000-0000-4000-8000-000000000021','30000000-0000-4000-8000-000000000013',gen_random_uuid());
INSERT INTO public.turmas(id,escola_id,ano_letivo,session_id,ano_letivo_id,curso_id,diretor_turma_id) VALUES
('30000000-0000-4000-8000-000000000041','30000000-0000-4000-8000-000000000001',2026,'30000000-0000-4000-8000-000000000011','30000000-0000-4000-8000-000000000011','30000000-0000-4000-8000-000000000031','30000000-0000-4000-8000-000000000061');
INSERT INTO public.matriculas(escola_id,ano_letivo,ativo,session_id,turma_id,aluno_id) VALUES
('30000000-0000-4000-8000-000000000001',2026,true,'30000000-0000-4000-8000-000000000011','30000000-0000-4000-8000-000000000041','30000000-0000-4000-8000-000000000051');
INSERT INTO public.professores(escola_id,id,profile_id) VALUES
('30000000-0000-4000-8000-000000000001','30000000-0000-4000-8000-000000000061','30000000-0000-4000-8000-000000000062');
SELECT set_config('fixture.tenant','30000000-0000-4000-8000-000000000001',false),set_config('fixture.actor','30000000-0000-4000-8000-000000000051',false),set_config('fixture.role','aluno',false),set_config('fixture.live','true',false);
SET ROLE authenticated;
DO $$ BEGIN
 IF (SELECT count(*) FROM public.school_offering_med_year_profiles)<>1 THEN RAISE EXCEPTION 'student annual profile RLS mismatch'; END IF;
 IF EXISTS(SELECT 1 FROM public.school_offering_med_year_profiles WHERE ano_letivo_id<>'30000000-0000-4000-8000-000000000011' OR offering_id<>'30000000-0000-4000-8000-000000000021') THEN RAISE EXCEPTION 'annual profile scope leak'; END IF;
 PERFORM set_config('fixture.actor','30000000-0000-4000-8000-000000000062',false);
 PERFORM set_config('fixture.role','professor',false);
 IF (SELECT count(*) FROM public.school_offering_med_year_profiles)<>1 THEN RAISE EXCEPTION 'teacher annual profile RLS mismatch'; END IF;
 PERFORM set_config('fixture.live','false',false);
 IF EXISTS(SELECT 1 FROM public.school_offering_med_year_profiles) THEN RAISE EXCEPTION 'revoked session read profile'; END IF;
END $$;
RESET ROLE;
SELECT 'annual_med_portal_rls_passed';

-- Exercise the actual patched writers with a disposable official profile.
DO $$
DECLARE profile_name text; base_year int:=2034; s uuid; y uuid:=gen_random_uuid(); c uuid:=gen_random_uuid(); cl uuid:=gen_random_uuid(); t uuid:=gen_random_uuid(); o uuid:=gen_random_uuid(); tpl uuid:=gen_random_uuid(); item uuid:=gen_random_uuid(); p uuid:=gen_random_uuid(); td uuid:=gen_random_uuid(); a uuid:=gen_random_uuid(); m uuid:=gen_random_uuid(); bad uuid:=gen_random_uuid(); snapshot jsonb; today date:=(now() AT TIME ZONE 'Africa/Luanda')::date;
BEGIN
 FOREACH profile_name IN ARRAY ARRAY['PRE_ESCOLAR','REGULAR_ADULTOS','TECNICO_PROFISSIONAL','SECUNDARIO_PEDAGOGICO'] LOOP
 base_year:=base_year+1;
 s:=gen_random_uuid(); y:=gen_random_uuid(); c:=gen_random_uuid(); cl:=gen_random_uuid(); t:=gen_random_uuid(); o:=gen_random_uuid(); tpl:=gen_random_uuid(); item:=gen_random_uuid(); p:=gen_random_uuid(); td:=gen_random_uuid(); a:=gen_random_uuid(); m:=gen_random_uuid(); bad:=gen_random_uuid();
 INSERT INTO public.escolas VALUES(s,'ativa',true,false,true,'{}');
 INSERT INTO public.anos_letivos(id,escola_id,ano,ativo,data_inicio,data_fim) VALUES(y,s,base_year,true,today-60,today+60);
 INSERT INTO public.calendarios_oficiais_anos VALUES(base_year,'PUBLICADO','fixture-med-v1',today-60,today+60);
 INSERT INTO public.cursos VALUES(c,s,'Regular');
 INSERT INTO public.turmas(id,escola_id,ano_letivo,session_id,curso_id,classe_id,ano_letivo_id) VALUES(t,s,base_year,y,c,cl,y);
 INSERT INTO public.school_education_offerings(id,escola_id,course_id,status,education_subsystem) VALUES(o,s,c,'active',profile_name);
 INSERT INTO public.calendario_templates(id,ano_base,calendario_canonico_ano,estado,is_oficial,versao_documento,data_inicio,data_fim,subsistema) VALUES(tpl,base_year,base_year,'PUBLICADO',true,'fixture-med-v1',today-60,today+60,profile_name);
 INSERT INTO public.calendario_template_items(id,template_id,tipo,numero,data_inicio,data_fim,peso) VALUES(item,tpl,'PERIODO_LETIVO',1,today-20,today+20,100);
 INSERT INTO public.periodos_letivos(id,escola_id,ano_letivo_id,data_inicio,data_fim,peso,tipo,numero,source_template_id,source_item_id,source_version) VALUES(p,s,y,today-20,today+20,100,'TRIMESTRE',1,tpl,item,'fixture-med-v1');
 INSERT INTO public.turma_disciplinas(id,escola_id,turma_id) VALUES(td,s,t);
 INSERT INTO public.matriculas(id,escola_id,ano_letivo,ativo,session_id,turma_id) VALUES(m,s,base_year,true,y,t);
 PERFORM set_config('fixture.tenant',s::text,false);PERFORM set_config('fixture.actor',gen_random_uuid()::text,false);PERFORM set_config('fixture.role','admin',false);PERFORM set_config('fixture.live','true',false);
 BEGIN INSERT INTO public.avaliacoes VALUES(a,s,td,p,base_year,1);RAISE EXCEPTION 'missing binding assessment accepted'; EXCEPTION WHEN check_violation THEN IF SQLERRM<>'ACADEMIC_MED_PROFILE_NOT_RECONCILED' THEN RAISE; END IF; END;
 BEGIN INSERT INTO public.pautas_oficiais(escola_id,turma_id,periodo_letivo_id,status) VALUES(s,t,p,'PROCESSING');RAISE EXCEPTION 'missing binding publication accepted';EXCEPTION WHEN check_violation THEN IF SQLERRM<>'ACADEMIC_MED_PROFILE_NOT_RECONCILED' THEN RAISE; END IF; END;
 BEGIN PERFORM public.finalizar_matricula_blindada(s,m);RAISE EXCEPTION 'missing binding finalization accepted';EXCEPTION WHEN check_violation THEN IF SQLERRM<>'ACADEMIC_MED_PROFILE_NOT_RECONCILED' THEN RAISE; END IF; END;
 INSERT INTO public.school_offering_med_year_profiles VALUES(s,o,y,tpl);
 IF internal.med_class_profile_id(s,t,y,p) IS DISTINCT FROM tpl THEN RAISE EXCEPTION 'valid profile rejected'; END IF;
 snapshot:=klasse_private.school_operational_readiness_core(s,base_year,true);
 IF NOT EXISTS(SELECT 1 FROM jsonb_array_elements(snapshot->'resolution'->'official_profiles') f
   CROSS JOIN LATERAL jsonb_array_elements(f->'grade_deadlines') d
   WHERE f->>'offering_id'=o::text AND d->>'period_id'=p::text AND d->>'source_item_id'=item::text
   AND d->>'authority'='shared_term' AND (d->>'prazo_efectivo_em')::timestamptz=public.academic_grade_deadline(today+20,NULL))
 THEN RAISE EXCEPTION 'OFFER_DEADLINE_PROVENANCE_MISMATCH %',snapshot->'resolution'->'official_profiles'; END IF;

 INSERT INTO public.avaliacoes VALUES(a,s,td,p,base_year,1);
 INSERT INTO public.notas(escola_id,avaliacao_id,matricula_id,valor) VALUES(s,a,m,12);
 INSERT INTO public.pautas_oficiais(escola_id,turma_id,periodo_letivo_id,status) VALUES(s,t,p,'PROCESSING');
 INSERT INTO public.pauta_conclusoes(escola_id,turma_disciplina_id,periodo_letivo_id) VALUES(s,td,p);
 IF (public.finalizar_matricula_blindada(s,m)->>'status') IS DISTINCT FROM 'incompleto' THEN RAISE EXCEPTION 'gradeengine completeness bypass'; END IF;
 INSERT INTO public.school_education_offerings(id,escola_id,course_id,status,education_subsystem) VALUES(bad,s,c,'active',profile_name);
 IF internal.med_class_profile_id(s,t,y,p) IS NOT NULL THEN RAISE EXCEPTION 'ambiguous active offering accepted';END IF;
 snapshot:=klasse_private.school_operational_readiness_core(s,base_year,true);
 IF EXISTS(SELECT 1 FROM jsonb_array_elements(snapshot->'resolution'->'official_profiles') f WHERE f->>'curso_id'=c::text AND jsonb_array_length(f->'grade_deadlines')>0)
 THEN RAISE EXCEPTION 'AMBIGUOUS_OFFER_DEADLINE_ACCEPTED'; END IF;
 BEGIN INSERT INTO public.notas(escola_id,avaliacao_id,matricula_id,valor) VALUES(s,a,m,13);RAISE EXCEPTION 'ambiguous grade accepted';EXCEPTION WHEN check_violation THEN IF SQLERRM<>'ACADEMIC_MED_PROFILE_NOT_RECONCILED' THEN RAISE; END IF; END;
 END LOOP;
END $$;
SELECT 'med_profile_writers_all_four_passed';
