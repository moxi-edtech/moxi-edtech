BEGIN;
SELECT set_config('fixture.actor','a7000000-0000-4000-8000-000000000020',true),set_config('fixture.tenant','a7000000-0000-4000-8000-000000000001',true),set_config('fixture.live','true',true),set_config('fixture.role','diretor_pedagogico',true);
INSERT INTO public.cursos(id,escola_id,nome,course_code) VALUES('a7000000-0000-4000-8000-000000000010','a7000000-0000-4000-8000-000000000001','Curso teste','TST');
INSERT INTO public.classes(id,escola_id,curso_id,nome,ano_letivo_id,numero) VALUES('a7000000-0000-4000-8000-000000000011','a7000000-0000-4000-8000-000000000001','a7000000-0000-4000-8000-000000000010','8ª Classe','a7000000-0000-4000-8000-000000000003',8);
-- Real MED guard: provide the exact canonical annual profile and period.
INSERT INTO public.calendarios_oficiais_anos(ano_base,estado,versao_documento,data_inicio,data_fim)
 VALUES(2026,'PUBLICADO','fixture-classes-v1',current_date-20,current_date+20)
 ON CONFLICT(ano_base) DO UPDATE SET estado=excluded.estado,versao_documento=excluded.versao_documento,data_inicio=excluded.data_inicio,data_fim=excluded.data_fim;
INSERT INTO public.calendario_templates(id,ano_base,calendario_canonico_ano,estado,is_oficial,versao_documento,data_inicio,data_fim,subsistema)
 VALUES('a7000000-0000-4000-8000-000000000081',2026,2026,'PUBLICADO',true,'fixture-classes-v1',current_date-20,current_date+20,'REGULAR_ADULTOS');
INSERT INTO public.calendario_template_items(id,template_id,tipo,numero,data_inicio,data_fim,peso)
 VALUES('a7000000-0000-4000-8000-000000000082','a7000000-0000-4000-8000-000000000081','PERIODO_LETIVO',1,current_date-20,current_date+20,100);
INSERT INTO public.school_education_offerings(id,escola_id,course_id,status,education_subsystem)
 VALUES('a7000000-0000-4000-8000-000000000083','a7000000-0000-4000-8000-000000000001','a7000000-0000-4000-8000-000000000010','active','REGULAR_ADULTOS');
INSERT INTO public.school_offering_med_year_profiles VALUES('a7000000-0000-4000-8000-000000000001','a7000000-0000-4000-8000-000000000083','a7000000-0000-4000-8000-000000000003','a7000000-0000-4000-8000-000000000081');
INSERT INTO public.periodos_letivos(id,escola_id,ano_letivo_id,tipo,numero,data_inicio,data_fim,peso,source_template_id,source_item_id,source_version)
 VALUES('a7000000-0000-4000-8000-000000000080','a7000000-0000-4000-8000-000000000001','a7000000-0000-4000-8000-000000000003','TRIMESTRE',1,current_date-20,current_date+20,100,'a7000000-0000-4000-8000-000000000081','a7000000-0000-4000-8000-000000000082','fixture-classes-v1');
SET LOCAL ROLE authenticated;
DO $$ DECLARE s uuid:='a7000000-0000-4000-8000-000000000001'; c uuid:='a7000000-0000-4000-8000-000000000010'; p jsonb:='{"turmas":[{"classeId":"a7000000-0000-4000-8000-000000000011","turno":"M","quantidade":1}],"poloId":"a7000000-0000-4000-8000-000000000025","capacidadeMaxima":35}'; n int;
BEGIN
 BEGIN PERFORM public.gerar_turmas_from_curriculo(s,c,2026,p,'gate-closed');RAISE EXCEPTION 'CREATE_GATE';EXCEPTION WHEN insufficient_privilege THEN NULL;END;
 UPDATE public.turmas SET nome='forbidden' WHERE escola_id=s; GET DIAGNOSTICS n=ROW_COUNT; IF n<>0 THEN RAISE EXCEPTION 'EDIT_GATE';END IF;
END $$;
RESET ROLE;
UPDATE klasse_presence_private.institutional_staff_rollout SET pedagogical_classes_enabled=true WHERE school_id='a7000000-0000-4000-8000-000000000001';
SET LOCAL ROLE authenticated;
DO $$
DECLARE s uuid:='a7000000-0000-4000-8000-000000000001'; c uuid:='a7000000-0000-4000-8000-000000000010'; p jsonb:='{"turmas":[{"classeId":"a7000000-0000-4000-8000-000000000011","turno":"M","quantidade":1}],"poloId":"a7000000-0000-4000-8000-000000000025","capacidadeMaxima":35}'; r jsonb; t uuid; n int;
BEGIN
 BEGIN PERFORM public.gerar_turmas_from_curriculo(s,c,2026,p-'poloId','missing-polo');RAISE EXCEPTION 'MISSING_POLO';EXCEPTION WHEN insufficient_privilege THEN NULL;END;
 BEGIN PERFORM public.gerar_turmas_from_curriculo(s,c,2026,jsonb_set(p,'{poloId}',to_jsonb(gen_random_uuid())), 'bad-polo');RAISE EXCEPTION 'FOREIGN_POLO';EXCEPTION WHEN insufficient_privilege THEN NULL;END;
 BEGIN PERFORM public.gerar_turmas_from_curriculo('a7000000-0000-4000-8000-000000000002',c,2026,p,'foreign');RAISE EXCEPTION 'FOREIGN_SCHOOL';EXCEPTION WHEN insufficient_privilege THEN NULL;END;
 r:=public.gerar_turmas_from_curriculo(s,c,2026,p,'valid');
 IF (r->>'turmas_criadas')::int<>1 OR (r->>'turma_disciplinas_criadas')::int<>1 THEN RAISE EXCEPTION 'CREATE_FAILED %',r;END IF;
 t:=(r->'turmas'->0->>'id')::uuid;
 IF public.gerar_turmas_from_curriculo(s,c,2026,p,'valid') IS DISTINCT FROM r THEN RAISE EXCEPTION 'IDEMPOTENCY_FAILED';END IF;
 IF NOT EXISTS(SELECT 1 FROM public.turmas WHERE escola_id=s AND id=t AND turma_codigo='TST-8-M-A' AND capacidade_maxima=35) THEN RAISE EXCEPTION 'CREATED_IDENTITY_MISSING';END IF;
 UPDATE public.turmas SET nome='Turma ajustada',sala='Sala 3',capacidade_maxima=40 WHERE escola_id=s AND id=t;GET DIAGNOSTICS n=ROW_COUNT;IF n<>1 THEN RAISE EXCEPTION 'EDIT_FAILED';END IF;
 BEGIN UPDATE public.turmas SET turno='N' WHERE escola_id=s AND id=t;RAISE EXCEPTION 'RAW_CONTEXT_UPDATE';EXCEPTION WHEN insufficient_privilege THEN NULL;END;
 BEGIN UPDATE public.turmas SET regime_docencia='monodocencia' WHERE escola_id=s AND id=t;RAISE EXCEPTION 'RAW_REGIME_UPDATE';EXCEPTION WHEN insufficient_privilege THEN NULL;END;
 BEGIN INSERT INTO public.turmas(id,escola_id,curso_id,classe_id,ano_letivo,ano_letivo_id,session_id,nome,turno) VALUES(gen_random_uuid(),s,c,'a7000000-0000-4000-8000-000000000011',2026,'a7000000-0000-4000-8000-000000000003','a7000000-0000-4000-8000-000000000003','raw','M');RAISE EXCEPTION 'RAW_CREATE';EXCEPTION WHEN insufficient_privilege THEN NULL;END;
 DELETE FROM public.turmas WHERE escola_id=s AND id=t;GET DIAGNOSTICS n=ROW_COUNT;IF n<>0 THEN RAISE EXCEPTION 'RAW_DELETE';END IF;
 IF NOT EXISTS(SELECT 1 FROM public.turmas WHERE escola_id=s AND id=t AND updated_by=auth.uid()) THEN RAISE EXCEPTION 'EDIT_ACTOR_NOT_RECORDED'; END IF;
 r:=public.gerar_turmas_from_curriculo(s,c,2026,jsonb_set(p,'{turmas,0,quantidade}','2'::jsonb),'expand-renamed');
 IF (r->>'turmas_criadas')::int<>1 OR NOT EXISTS(SELECT 1 FROM public.turmas WHERE escola_id=s AND turma_codigo='TST-8-M-B') OR (SELECT count(*) FROM public.turmas WHERE escola_id=s AND turma_codigo='TST-8-M-A')<>1 THEN RAISE EXCEPTION 'RENAMED_CLASS_DUPLICATED %',r; END IF;
 PERFORM set_config('test.created_class',t::text,true);
END $$;
RESET ROLE;
DO $$ DECLARE t uuid:=current_setting('test.created_class')::uuid; s uuid:='a7000000-0000-4000-8000-000000000001';
BEGIN
 IF NOT EXISTS(SELECT 1 FROM public.escola_turma_polos WHERE escola_id=s AND turma_id=t AND polo_id='a7000000-0000-4000-8000-000000000025') THEN RAISE EXCEPTION 'POLO_MISSING'; END IF;
 IF (SELECT count(*) FROM public.avaliacoes a JOIN public.turma_disciplinas td ON td.id=a.turma_disciplina_id WHERE td.turma_id=t)<>3 THEN RAISE EXCEPTION 'ASSESSMENTS_MISSING';END IF;
 IF EXISTS(SELECT 1 FROM public.avaliacoes a JOIN public.turma_disciplinas td ON td.id=a.turma_disciplina_id WHERE td.turma_id='a7000000-0000-4000-8000-000000000005') THEN RAISE EXCEPTION 'OUTSIDE_POLO_ASSESSMENT';END IF;
END $$;
INSERT INTO public.matriculas(escola_id,ano_letivo,ativo,turma_id,status) SELECT 'a7000000-0000-4000-8000-000000000001',2026,true,current_setting('test.created_class')::uuid,'ativo' FROM generate_series(1,2);
SET LOCAL ROLE authenticated;
DO $$ BEGIN
 BEGIN UPDATE public.turmas SET capacidade_maxima=1 WHERE id=current_setting('test.created_class')::uuid;RAISE EXCEPTION 'CAPACITY_UNDERFLOW';EXCEPTION WHEN check_violation THEN NULL;END;
END $$;
RESET ROLE;
SELECT set_config('fixture.live','false',true);
SET LOCAL ROLE authenticated;
DO $$ DECLARE n int;
BEGIN UPDATE public.turmas SET nome='revoked' WHERE id=current_setting('test.created_class')::uuid;GET DIAGNOSTICS n=ROW_COUNT;IF n<>0 THEN RAISE EXCEPTION 'REVOKED_UPDATE';END IF;END $$;
RESET ROLE;
ROLLBACK;
SELECT 'PASS DP classes: gate, scope, canonical hydration and assessments, idempotency, metadata edits and raw DML protection';
