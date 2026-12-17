-- Test canonical writer with the same identity constraint as production.
INSERT INTO public.escolas VALUES('10000000-0000-4000-8000-000000000001','ativa',true,false,true,'{}');
INSERT INTO public.anos_letivos(id,escola_id,ano,ativo,data_inicio,data_fim) VALUES
('10000000-0000-4000-8000-000000000002','10000000-0000-4000-8000-000000000001',2025,true,'2025-09-01','2026-08-31');
INSERT INTO public.school_education_offerings(id,escola_id,course_id,education_level,status) VALUES('10000000-0000-4000-8000-000000000003','10000000-0000-4000-8000-000000000001',NULL,'Ensino técnico','active');
INSERT INTO public.periodos_letivos(id,escola_id,ano_letivo_id,data_inicio,data_fim,peso,offering_id,tipo,numero,updated_at) VALUES
('10000000-0000-4000-8000-000000000004','10000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000002','2025-09-01','2025-12-20',100,'10000000-0000-4000-8000-000000000003','TRIMESTRE',1,NULL),
('10000000-0000-4000-8000-000000000005','10000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000002','2025-09-01','2025-12-20',100,NULL,'TRIMESTRE',2,NULL);
SELECT set_config('fixture.tenant','10000000-0000-4000-8000-000000000001',false),set_config('fixture.actor','10000000-0000-4000-8000-000000000006',false),set_config('fixture.role','admin',false),set_config('fixture.live','true',false);
SET ROLE authenticated;
DO $$
DECLARE s uuid:='10000000-0000-4000-8000-000000000001';
 p jsonb:='{"id":"10000000-0000-4000-8000-000000000004","ano_letivo_id":"10000000-0000-4000-8000-000000000002","offering_id":"10000000-0000-4000-8000-000000000003","tipo":"TRIMESTRE","numero":1,"data_inicio":"2025-09-01","data_fim":"2025-12-20","peso":100,"expected_updated_at":null,"trava_notas_em":"2025-12-25T00:00:00Z","motivo":"Ajuste confirmado"}';
BEGIN
 BEGIN PERFORM public.upsert_bulk_periodos_letivos(s,jsonb_build_array(p-'expected_updated_at')); RAISE EXCEPTION 'blind update'; EXCEPTION WHEN check_violation THEN IF SQLERRM<>'ACADEMIC_DEADLINE_VERSION_REQUIRED' THEN RAISE; END IF; END;
 BEGIN PERFORM public.upsert_bulk_periodos_letivos(s,jsonb_build_array(p||'{"offering_id":null}')); RAISE EXCEPTION 'wrong scope'; EXCEPTION WHEN check_violation THEN NULL; END;
 BEGIN PERFORM public.upsert_bulk_periodos_letivos(s,jsonb_build_array(p||'{"trava_notas_em":"2025-12-19T22:00:00Z"}')); RAISE EXCEPTION 'bad local date'; EXCEPTION WHEN check_violation THEN IF SQLERRM<>'ACADEMIC_DEADLINE_INVALID' THEN RAISE; END IF; END;
 BEGIN PERFORM public.upsert_bulk_periodos_letivos(s,jsonb_build_array(p,p||'{"peso":99}')); RAISE EXCEPTION 'partial mutation'; EXCEPTION WHEN check_violation THEN NULL; END;
 PERFORM public.upsert_bulk_periodos_letivos(s,jsonb_build_array(p));
 BEGIN PERFORM public.upsert_bulk_periodos_letivos(s,jsonb_build_array(p||'{"trava_notas_em":"2025-12-26T00:00:00Z"}')); RAISE EXCEPTION 'stale write'; EXCEPTION WHEN serialization_failure THEN IF SQLERRM<>'ACADEMIC_DEADLINE_CONFLICT' THEN RAISE; END IF; END;
 PERFORM set_config('fixture.role','admin_financeiro',false);
 BEGIN PERFORM public.upsert_bulk_periodos_letivos(s,jsonb_build_array(p)); RAISE EXCEPTION 'finance role wrote deadline'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
RESET ROLE;
DO $$ BEGIN
 IF (SELECT trava_notas_em FROM public.periodos_letivos WHERE id='10000000-0000-4000-8000-000000000004') IS DISTINCT FROM '2025-12-25T00:00:00Z'::timestamptz OR
    (SELECT trava_notas_em FROM public.periodos_letivos WHERE id='10000000-0000-4000-8000-000000000005') IS NOT NULL OR
    (SELECT count(*) FROM public.audit_logs WHERE escola_id='10000000-0000-4000-8000-000000000001')<>1 THEN RAISE EXCEPTION 'scope or audit regression'; END IF;
END $$;
SELECT 'deadline_writer_passed';
-- Official year: preserve the three common IDs and source provenance.
INSERT INTO public.escolas VALUES('20000000-0000-4000-8000-000000000001','ativa',true,false,true,'{}');
INSERT INTO public.anos_letivos(id,escola_id,ano,ativo,data_inicio,data_fim) VALUES
('20000000-0000-4000-8000-000000000002','20000000-0000-4000-8000-000000000001',2026,true,'2026-09-01','2027-08-31');
INSERT INTO public.calendarios_oficiais_anos VALUES(2026,'PUBLICADO','v1','2026-09-01','2027-08-31');
INSERT INTO public.calendario_templates(id,ano_base,calendario_canonico_ano,estado,is_oficial,versao_documento,data_inicio,data_fim) VALUES('20000000-0000-4000-8000-000000000003',2026,2026,'PUBLICADO',true,'v1','2026-09-01','2027-08-31');
INSERT INTO public.calendario_template_items(id,template_id,tipo,numero,data_inicio,data_fim,peso) VALUES
('20000000-0000-4000-8000-000000000011','20000000-0000-4000-8000-000000000003','PERIODO_LETIVO',1,'2026-09-01','2026-12-20',33),
('20000000-0000-4000-8000-000000000012','20000000-0000-4000-8000-000000000003','PERIODO_LETIVO',2,'2027-01-04','2027-03-31',33),
('20000000-0000-4000-8000-000000000013','20000000-0000-4000-8000-000000000003','PERIODO_LETIVO',3,'2027-04-12','2027-07-31',34);
INSERT INTO public.periodos_letivos(id,escola_id,ano_letivo_id,data_inicio,data_fim,peso,offering_id,tipo,numero,updated_at,source_template_id,source_item_id,source_version)
SELECT gen_random_uuid(),'20000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000002',data_inicio,data_fim,peso,NULL,'TRIMESTRE',numero,NULL,template_id,id,'v1' FROM public.calendario_template_items WHERE template_id='20000000-0000-4000-8000-000000000003';
SELECT set_config('fixture.tenant','20000000-0000-4000-8000-000000000001',false),set_config('fixture.role','admin',false);
-- Fixture read is test-only; the write path retains the real role gate.
GRANT SELECT ON public.periodos_letivos TO authenticated;
SET ROLE authenticated;
DO $$
DECLARE s uuid:='20000000-0000-4000-8000-000000000001'; p jsonb;
BEGIN
 SELECT to_jsonb(x) INTO STRICT p FROM public.periodos_letivos x WHERE escola_id=s AND numero=1;
 p:=p||jsonb_build_object('expected_updated_at',p->'updated_at','motivo','Ajuste do director','trava_notas_em','2026-12-20T23:30:00Z');
 PERFORM public.upsert_bulk_periodos_letivos(s,jsonb_build_array(p));
 BEGIN PERFORM public.upsert_bulk_periodos_letivos(s,jsonb_build_array(p)); RAISE EXCEPTION 'official stale version accepted'; EXCEPTION WHEN serialization_failure THEN NULL; END;
END $$;
RESET ROLE;
DO $$ BEGIN
 IF (SELECT count(*) FROM public.audit_logs WHERE escola_id='20000000-0000-4000-8000-000000000001')<>1 THEN RAISE EXCEPTION 'official audit missing'; END IF;
END $$;
SELECT 'official_deadline_passed';
