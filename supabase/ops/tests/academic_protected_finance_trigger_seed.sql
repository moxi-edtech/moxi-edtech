-- Four fictitious learners, two parallel classes, one canonical price.
DO $seed$
DECLARE s uuid:='00000000-0000-4000-8000-000000000001'; y uuid:='00000000-0000-4000-8000-000000000002';
 src uuid:='00000000-0000-4000-8000-000000000250'; dst uuid:='00000000-0000-4000-8000-000000000251'; cl uuid:='00000000-0000-4000-8000-000000000222'; course uuid:='00000000-0000-4000-8000-000000000100';
 m1 uuid:='00000000-0000-4000-8000-000000000252'; a1 uuid:='00000000-0000-4000-8000-000000000253';
 m2 uuid:='00000000-0000-4000-8000-000000000254'; a2 uuid:='00000000-0000-4000-8000-000000000255';
 m3 uuid:='00000000-0000-4000-8000-000000000256'; a3 uuid:='00000000-0000-4000-8000-000000000257';
 m4 uuid:='00000000-0000-4000-8000-000000000258'; a4 uuid:='00000000-0000-4000-8000-000000000259';
 paid uuid:='00000000-0000-4000-8000-000000000260'; partial uuid:='00000000-0000-4000-8000-000000000261'; clean uuid:='00000000-0000-4000-8000-000000000262';
 external uuid:='00000000-0000-4000-8000-000000000263'; legacy uuid:='00000000-0000-4000-8000-000000000264'; race uuid:='00000000-0000-4000-8000-000000000265';
 price uuid:='00000000-0000-4000-8000-000000000266'; payment uuid:='00000000-0000-4000-8000-000000000267';
 alloc uuid:='00000000-0000-4000-8000-000000000268'; company uuid:='00000000-0000-4000-8000-000000000269';
 fiscal_inv uuid:='00000000-0000-4000-8000-000000000270'; fiscal_receipt uuid:='00000000-0000-4000-8000-000000000271';
 intent uuid:='00000000-0000-4000-8000-000000000272'; paid_payment uuid:=gen_random_uuid(); legacy_payment uuid:=gen_random_uuid(); race_payment uuid:=gen_random_uuid();
 yr int:=extract(year from statement_timestamp()); due date:=(statement_timestamp() AT TIME ZONE 'Africa/Luanda')::date;
BEGIN
 IF to_regclass('internal.academic_class_membership_events_v1') IS NOT NULL OR to_regclass('internal.academic_exam_identity_events_v1') IS NOT NULL OR to_regclass('internal.academic_different_class_grade_reviews_v1') IS NOT NULL THEN RAISE EXCEPTION 'Standalone fixture unexpectedly loaded historical candidates'; END IF;
 INSERT INTO public.anos_letivos VALUES(y,s,yr,true,NULL);
 INSERT INTO public.classes(id,escola_id,numero) VALUES(cl,s,11);
 INSERT INTO klasse_presence_private.institutional_staff_rollout(school_id,enabled,pedagogical_students_enabled,pedagogical_class_organization_enabled) VALUES(s,true,true,true);
 INSERT INTO public.turmas(id,escola_id,session_id,ano_letivo_id,ano_letivo,status_validacao,status_fecho,classe_id,curso_id)
 VALUES(src,s,y,y,yr,'ativo','ABERTO',cl,course),(dst,s,y,y,yr,'ativo','ABERTO',cl,course);
 INSERT INTO public.matriculas(id,escola_id,aluno_id,turma_id,session_id,ano_letivo,ativo,status)
 VALUES(m1,s,a1,src,y,yr,true,'ativo'),(m2,s,a2,src,y,yr,true,'ativo'),(m3,s,a3,src,y,yr,true,'ativo'),(m4,s,a4,src,y,yr,true,'ativo');
 INSERT INTO public.financeiro_tabelas VALUES(price,s,yr,course,cl,y,80);
 INSERT INTO public.fiscal_escola_bindings VALUES(gen_random_uuid(),s,company);
 INSERT INTO public.fiscal_documentos VALUES(fiscal_inv,company,1,'FT','emitido',80,'{"fixture":"invoice"}'),(fiscal_receipt,company,2,'RC','emitido',30,'{"fixture":"receipt"}');
 INSERT INTO public.fiscal_documento_itens VALUES(gen_random_uuid(),company,fiscal_inv,1,'Propina',80);
 INSERT INTO public.fiscal_documentos_eventos VALUES(gen_random_uuid(),company,fiscal_inv,'emitido','{}');
 INSERT INTO public.fiscal_agt_submission_documentos VALUES(gen_random_uuid(),company,fiscal_inv,'validated','[]');
 INSERT INTO public.mensalidades(id,escola_id,aluno_id,matricula_id,turma_id,ano_letivo,status,valor,valor_previsto,valor_pago_total,valor_original,
 desconto_aplicado,tabela_id,data_vencimento,status_fiscal,fiscal_documento_id)
 VALUES(paid,s,a1,m1,src,yr::text,'pago',80,80,80,80,0,price,due,'pending',NULL),
 (partial,s,a1,m1,src,yr::text,'pago_parcial',80,80,30,80,0,price,due,'ok',fiscal_inv),
 (clean,s,a1,m1,src,yr::text,'pendente',80,80,0,80,0,price,due,'pending',NULL),
 (external,s,a2,m2,src,yr::text,'pendente',80,80,0,80,0,price,due,'pending',NULL),
 (legacy,s,a3,m3,src,yr::text,'pago_parcial',80,80,20,80,0,price,due,'pending',NULL),
 (race,s,a4,m4,src,yr::text,'pago_parcial',80,80,10,80,0,price,due,'pending',NULL);
 INSERT INTO public.pagamento_intents VALUES(intent,s,a1,'settled',jsonb_build_object('mensalidade_id',partial),30);
 INSERT INTO public.pagamentos VALUES(payment,s,a1,partial,30,'settled',intent,fiscal_receipt,'{"fixture":"payment"}',now()),(paid_payment,s,a1,paid,80,'settled',NULL,NULL,'{"fixture":"paid"}',now()),(legacy_payment,s,a3,legacy,20,'settled',NULL,NULL,'{"fixture":"legacy"}',now()),(race_payment,s,a4,race,10,'settled',NULL,NULL,'{"fixture":"race"}',now());
 INSERT INTO public.financeiro_pagamento_alocacoes VALUES(alloc,s,payment,partial,fiscal_inv,30,30,0,'aplicacao',NULL),(gen_random_uuid(),s,paid_payment,paid,NULL,80,NULL,NULL,'aplicacao',NULL),(gen_random_uuid(),s,legacy_payment,legacy,NULL,20,NULL,NULL,'aplicacao',NULL),(gen_random_uuid(),s,race_payment,race,NULL,10,NULL,NULL,'aplicacao',NULL);
 INSERT INTO public.financeiro_recibo_alocacoes VALUES(gen_random_uuid(),s,payment,fiscal_receipt,alloc,fiscal_inv,30,30,0);
 INSERT INTO public.documentos_emitidos VALUES(gen_random_uuid(),s,a1,partial,'{"fixture":"receipt"}');
 INSERT INTO public.financeiro_cobrancas VALUES(gen_random_uuid(),s,a1,partial,'sent','fixture');
 INSERT INTO public.payment_references VALUES(gen_random_uuid(),s,external,'active','fixture-only',80);
END $seed$;
