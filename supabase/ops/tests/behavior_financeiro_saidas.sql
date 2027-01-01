\set ON_ERROR_STOP on
BEGIN;
INSERT INTO public.escolas VALUES('11000000-0000-0000-0000-000000000001','k12'),('11000000-0000-0000-0000-000000000002','k12');
INSERT INTO auth.users SELECT ('21000000-0000-0000-0000-00000000000'||n)::uuid FROM generate_series(1,5) n;
INSERT INTO public.escola_users VALUES
 ('11000000-0000-0000-0000-000000000001','21000000-0000-0000-0000-000000000001','k12','financeiro'),
 ('11000000-0000-0000-0000-000000000001','21000000-0000-0000-0000-000000000002','k12','secretaria'),
 ('11000000-0000-0000-0000-000000000001','21000000-0000-0000-0000-000000000003','k12','diretor'),
 ('11000000-0000-0000-0000-000000000002','21000000-0000-0000-0000-000000000004','k12','financeiro'),
 ('11000000-0000-0000-0000-000000000001','21000000-0000-0000-0000-000000000005','k12','aluno');
INSERT INTO public.profiles SELECT id,NULL FROM auth.users;
INSERT INTO public.pagamentos(escola_id,day_key,valor_pago,metodo,status) VALUES
 ('11000000-0000-0000-0000-000000000001',(clock_timestamp() AT TIME ZONE 'Africa/Luanda')::date,20000,'cash','settled');
INSERT INTO storage.objects(bucket_id,name) VALUES
 ('billing-proofs','11000000-0000-0000-0000-000000000001/saidas/41000000-0000-0000-0000-000000000001.jpg'),
 ('billing-proofs','11000000-0000-0000-0000-000000000001/aluno/prova.jpg');
SET LOCAL ROLE authenticated;

-- Financeiro: registo, repetição, valores inválidos e comprovativo de outra escola.
SELECT set_config('request.jwt.claims','{"role":"authenticated","sub":"21000000-0000-0000-0000-000000000001"}',true);
DO $$
DECLARE e uuid:='11000000-0000-0000-0000-000000000001'; d date:=(clock_timestamp() AT TIME ZONE 'Africa/Luanda')::date; s public.financeiro_saidas; r uuid:='31000000-0000-0000-0000-000000000001';
BEGIN
 IF (SELECT count(*) FROM storage.objects)<>2 THEN RAISE EXCEPTION 'proof hidden from finance'; END IF;
 INSERT INTO storage.objects(bucket_id,name) VALUES('billing-proofs',e::text||'/saidas/novo.jpg');
 s:=public.financeiro_saida_registar(e,r,d,5000,'  Papel para a secretaria ','cash',e::text||'/saidas/41000000-0000-0000-0000-000000000001.jpg');
 IF s.motivo<>'Papel para a secretaria' OR s.criada_por<>'21000000-0000-0000-0000-000000000001' THEN RAISE EXCEPTION 'bad outflow'; END IF;
 IF (public.financeiro_saida_registar(e,r,d,5000,'Papel para a secretaria','cash')).id<>s.id THEN RAISE EXCEPTION 'duplicate outflow'; END IF;
 BEGIN PERFORM public.financeiro_saida_registar(e,r,d,6000,'Papel para a secretaria','cash'); RAISE EXCEPTION 'different replay accepted'; EXCEPTION WHEN unique_violation THEN NULL; END;
 PERFORM public.financeiro_saida_registar(e,gen_random_uuid(),d,70000,'Conta da luz','transfer');
 PERFORM public.financeiro_saida_registar(e,gen_random_uuid(),(date_trunc('month',d)-interval '1 day')::date,900,'Táxi do mês passado','cash');
 BEGIN PERFORM public.financeiro_saida_registar(e,gen_random_uuid(),d+1,10,'Amanhã','cash'); RAISE EXCEPTION 'future accepted'; EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
 BEGIN PERFORM public.financeiro_saida_registar(e,gen_random_uuid(),d,0,'Nada','cash'); RAISE EXCEPTION 'zero accepted'; EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
 BEGIN PERFORM public.financeiro_saida_registar(e,gen_random_uuid(),d,'NaN','Nada','cash'); RAISE EXCEPTION 'nan accepted'; EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
 BEGIN PERFORM public.financeiro_saida_registar(e,gen_random_uuid(),d,1.005,'Cêntimos','cash'); RAISE EXCEPTION 'fraction accepted'; EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
 BEGIN PERFORM public.financeiro_saida_registar(e,gen_random_uuid(),d,10,'Recibo alheio','cash','11000000-0000-0000-0000-000000000002/saidas/41000000-0000-0000-0000-000000000001.jpg'); RAISE EXCEPTION 'foreign proof accepted'; EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
 BEGIN PERFORM public.financeiro_saida_registar('11000000-0000-0000-0000-000000000002',gen_random_uuid(),d,10,'Outra escola','cash'); RAISE EXCEPTION 'cross tenant write'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN INSERT INTO public.financeiro_saidas(escola_id,request_id,dia,valor,motivo,metodo,criada_por) VALUES(e,gen_random_uuid(),d,1,'Directo','cash',auth.uid()); RAISE EXCEPTION 'direct insert'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN DELETE FROM public.financeiro_saidas; RAISE EXCEPTION 'direct delete'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN PERFORM public.financeiro_saidas_do_caixa(e,d); RAISE EXCEPTION 'internal total exposed'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 IF public.financeiro_saidas_do_mes(e,d)<>'{"total":75000.00,"quantidade":2}'::jsonb THEN RAISE EXCEPTION 'bad month total %',public.financeiro_saidas_do_mes(e,d); END IF;
END $$;

-- Secretaria: declara o caixa já com o desconto, sem ver nem registar saídas.
SELECT set_config('request.jwt.claims','{"role":"authenticated","sub":"21000000-0000-0000-0000-000000000002"}',true);
DO $$
DECLARE e uuid:='11000000-0000-0000-0000-000000000001'; d date:=(clock_timestamp() AT TIME ZONE 'Africa/Luanda')::date; f public.fecho_caixa;
BEGIN
 IF EXISTS(SELECT 1 FROM public.financeiro_saidas) THEN RAISE EXCEPTION 'secretary reads outflows'; END IF;
 IF (SELECT count(*) FROM storage.objects)<>1 THEN RAISE EXCEPTION 'secretary reads proofs'; END IF;
 BEGIN INSERT INTO storage.objects(bucket_id,name) VALUES('billing-proofs',e::text||'/saidas/x.jpg'); RAISE EXCEPTION 'secretary uploads'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN PERFORM public.financeiro_saidas_do_mes(e,d); RAISE EXCEPTION 'secretary reads total'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN PERFORM public.financeiro_saida_registar(e,gen_random_uuid(),d,10,'Sem permissão','cash'); RAISE EXCEPTION 'secretary writes'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 f:=public.financeiro_fecho_declarar_e_snapshot(e,d,15000,0,0,0);
 IF f.system_cash<>15000 OR f.system_cash_out<>5000 OR f.diferenca_especie<>0 OR f.system_transfer<>0 THEN RAISE EXCEPTION 'close ignores outflow'; END IF;
 IF (public.financeiro_fecho_variacao(e,d)->>'cash')::numeric<>0 THEN RAISE EXCEPTION 'phantom variation'; END IF;
END $$;

-- Saída tardia e anulação mexem na variação, nunca no que foi declarado.
SELECT set_config('request.jwt.claims','{"role":"authenticated","sub":"21000000-0000-0000-0000-000000000001"}',true);
DO $$
DECLARE e uuid:='11000000-0000-0000-0000-000000000001'; d date:=(clock_timestamp() AT TIME ZONE 'Africa/Luanda')::date; s public.financeiro_saidas; f public.fecho_caixa;
BEGIN
 s:=public.financeiro_saida_registar(e,gen_random_uuid(),d,300,'Táxi','cash');
 IF (public.financeiro_fecho_variacao(e,d)->>'cash')::numeric<>-300 THEN RAISE EXCEPTION 'late outflow unseen'; END IF;
 BEGIN PERFORM public.financeiro_saida_anular(e,s.id,' '); RAISE EXCEPTION 'void without reason'; EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
 s:=public.financeiro_saida_anular(e,s.id,'Lançada duas vezes');
 IF (public.financeiro_saida_anular(e,s.id,'Outra vez')).anulada_motivo<>'Lançada duas vezes' THEN RAISE EXCEPTION 'void rewritten'; END IF;
 IF (public.financeiro_fecho_variacao(e,d)->>'cash')::numeric<>0 THEN RAISE EXCEPTION 'void still counted'; END IF;
 SELECT * INTO f FROM public.fecho_caixa WHERE escola_id=e;
 IF f.system_cash<>15000 THEN RAISE EXCEPTION 'snapshot rewritten'; END IF;
 PERFORM public.financeiro_fecho_aprovar(e,f.id,'rejected','Recontar');
 PERFORM public.financeiro_saida_registar(e,gen_random_uuid(),d,1000,'Água','cash');
END $$;
SELECT set_config('request.jwt.claims','{"role":"authenticated","sub":"21000000-0000-0000-0000-000000000002"}',true);
DO $$ DECLARE f public.fecho_caixa; BEGIN
 f:=public.financeiro_fecho_regularizar('11000000-0000-0000-0000-000000000001',(clock_timestamp() AT TIME ZONE 'Africa/Luanda')::date,1,gen_random_uuid(),'Recontagem',14000,0,0,0);
 IF f.system_cash<>14000 OR f.system_cash_out<>6000 OR f.diferenca_especie<>0 THEN RAISE EXCEPTION 'correction ignores outflow'; END IF;
END $$;
-- Direcção lê e não regista; outra escola e aluno não vêem nada.
SELECT set_config('request.jwt.claims','{"role":"authenticated","sub":"21000000-0000-0000-0000-000000000003"}',true);
DO $$ BEGIN
 IF (SELECT count(*) FROM public.financeiro_saidas)<>5 THEN RAISE EXCEPTION 'director cannot read'; END IF;
 IF (SELECT array_agg(DISTINCT (storage.foldername(name))[2]) FROM storage.objects) IS DISTINCT FROM ARRAY['saidas'] THEN RAISE EXCEPTION 'director proof scope'; END IF;
 BEGIN PERFORM public.financeiro_saida_registar('11000000-0000-0000-0000-000000000001',gen_random_uuid(),current_date-1,10,'Direcção','cash'); RAISE EXCEPTION 'director writes'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
SELECT set_config('request.jwt.claims','{"role":"authenticated","sub":"21000000-0000-0000-0000-000000000004"}',true);
DO $$ BEGIN
 IF EXISTS(SELECT 1 FROM public.financeiro_saidas) OR EXISTS(SELECT 1 FROM storage.objects) THEN RAISE EXCEPTION 'cross tenant read'; END IF;
 BEGIN PERFORM public.financeiro_saida_anular('11000000-0000-0000-0000-000000000002',(SELECT '31000000-0000-0000-0000-000000000001'::uuid),'Alheia'); RAISE EXCEPTION 'missing accepted'; EXCEPTION WHEN no_data_found THEN NULL; END;
END $$;
SELECT set_config('request.jwt.claims','{"role":"authenticated","sub":"21000000-0000-0000-0000-000000000005"}',true);
DO $$ BEGIN IF EXISTS(SELECT 1 FROM public.financeiro_saidas) OR EXISTS(SELECT 1 FROM storage.objects) THEN RAISE EXCEPTION 'student reads'; END IF; END $$;
RESET ROLE;
DO $$ BEGIN
 IF (SELECT count(*) FROM public.audit_logs WHERE entity='financeiro_saidas' AND action='SAIDA_REGISTADA')<>5 OR (SELECT count(*) FROM public.audit_logs WHERE action='SAIDA_ANULADA')<>1 THEN RAISE EXCEPTION 'audit'; END IF;
END $$;
ROLLBACK;
