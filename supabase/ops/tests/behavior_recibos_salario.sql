\set ON_ERROR_STOP on
-- Fixture sintética, nunca produção. Corre depois de behavior_pagar_salarios.sql, que deixa a migração 873 aplicada.
\ir ../../migrations/20280326000874_recibos_salario.sql
BEGIN;
INSERT INTO public.escolas VALUES('15000000-0000-0000-0000-000000000001','k12'),('15000000-0000-0000-0000-000000000002','k12');
INSERT INTO auth.users SELECT ('25000000-0000-0000-0000-00000000000'||n)::uuid FROM generate_series(1,5) n;
INSERT INTO public.escola_users VALUES
 ('15000000-0000-0000-0000-000000000001','25000000-0000-0000-0000-000000000001','k12','financeiro'),('15000000-0000-0000-0000-000000000001','25000000-0000-0000-0000-000000000002','k12','secretaria'),
 ('15000000-0000-0000-0000-000000000001','25000000-0000-0000-0000-000000000003','k12','diretor'),('15000000-0000-0000-0000-000000000001','25000000-0000-0000-0000-000000000004','k12','professor'),
 ('15000000-0000-0000-0000-000000000002','25000000-0000-0000-0000-000000000005','k12','financeiro');
INSERT INTO public.profiles(user_id,nome) SELECT id,'Pessoa '||right(id::text,1) FROM auth.users WHERE id::text LIKE '25%';
CREATE FUNCTION pg_temp.entrar(n int) RETURNS void LANGUAGE sql AS $$ SELECT set_config('request.jwt.claims',format('{"sub":"25000000-0000-0000-0000-00000000000%s"}',n),true) $$;
SET LOCAL ROLE authenticated;
SELECT pg_temp.entrar(1);
DO $$
DECLARE e uuid:='15000000-0000-0000-0000-000000000001'; g uuid:='35000000-0000-0000-0000-000000000001'; t uuid:='35000000-0000-0000-0000-000000000004';
 d date:=(clock_timestamp() AT TIME ZONE 'Africa/Luanda')::date; m date:=date_trunc('month',clock_timestamp() AT TIME ZONE 'Africa/Luanda')::date; s uuid; r jsonb;
BEGIN
 PERFORM public.funcionario_salario_guardar(e,g,0,NULL,'Guarda','Vigilante',NULL,NULL,'mes',80000,m);
 PERFORM public.funcionario_salario_guardar(e,t,0,'25000000-0000-0000-0000-000000000004',NULL,NULL,NULL,NULL,'hora',2000,m);
 IF public.salarios_recibos(e,m)<>'{"total":0,"recibos":[]}' THEN RAISE EXCEPTION 'receipt before payment'; END IF;
 s:=public.salarios_pagar(e,gen_random_uuid(),m,d,'cash',jsonb_build_array(jsonb_build_object('id',g,'valor',75000,'horas',NULL),jsonb_build_object('id',t,'valor',3000,'horas',1.5)));
 -- Corrigir o salário depois de pagar não altera o recibo.
 PERFORM public.funcionario_salario_guardar(e,g,1,NULL,'Guarda','Vigilante',NULL,NULL,'mes',99000,m,m);
 r:=public.salarios_recibos(e,m);
 IF r->>'total'<>'2' OR r#>>'{recibos,0,nome}'<>'Guarda' OR (r#>>'{recibos,0,valor}')::numeric<>80000 OR (r#>>'{recibos,0,pago}')::numeric<>75000 OR r#>>'{recibos,0,metodo}'<>'cash'
  OR (r#>>'{recibos,0,dia}')::date<>d OR r#>>'{recibos,1,tipo}'<>'hora' OR (r#>>'{recibos,1,horas}')::numeric<>1.5 OR r#>>'{recibos,1,papel}'<>'professor' THEN RAISE EXCEPTION 'bad receipts %',r; END IF;
 r:=public.salarios_recibos(e,m,t);
 IF r->>'total'<>'1' OR r#>>'{recibos,0,id}'<>t::text THEN RAISE EXCEPTION 'bad single receipt %',r; END IF;
 IF public.salarios_recibos(e,(m-interval '1 month')::date)->>'total'<>'0' THEN RAISE EXCEPTION 'wrong month'; END IF;
 BEGIN PERFORM public.salarios_recibos(e,m+1); RAISE EXCEPTION 'invalid month'; EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
 -- Anulado não tem recibo; pago outra vez, o recibo traz o novo salário.
 PERFORM public.financeiro_saida_anular(e,s,'Valor errado');
 IF public.salarios_recibos(e,m)->>'total'<>'0' THEN RAISE EXCEPTION 'void receipt'; END IF;
 PERFORM public.salarios_pagar(e,gen_random_uuid(),m,d,'transfer',jsonb_build_array(jsonb_build_object('id',g,'valor',99000,'horas',NULL)));
 IF (public.salarios_recibos(e,m)#>>'{recibos,0,valor}')::numeric<>99000 THEN RAISE EXCEPTION 'old salary'; END IF;
END $$;
-- Subsídios, Segurança Social e imposto: os números de um recibo real, em Kz.
DO $$
DECLARE e uuid:='15000000-0000-0000-0000-000000000001'; p uuid:='35000000-0000-0000-0000-000000000009'; m date:=(date_trunc('month',clock_timestamp() AT TIME ZONE 'Africa/Luanda')-interval '1 month')::date;
 d date:=(clock_timestamp() AT TIME ZONE 'Africa/Luanda')::date; v int; extra jsonb:='{"nif":"006195026LA043","inss":"006227998","descontaInss":true,"alimentacao":1800,"transporte":1508.95}'; linha jsonb; r jsonb; req uuid:=gen_random_uuid(); s uuid;
BEGIN
 PERFORM public.funcionario_salario_guardar(e,p,0,NULL,'Com Descontos',NULL,NULL,NULL,'mes',200000,m,NULL,extra);
 PERFORM public.funcionario_salario_guardar(e,p,0,NULL,'Com Descontos',NULL,NULL,NULL,'mes',200000,m,NULL,extra);
 -- Quem não envia os campos novos não os apaga.
 PERFORM public.funcionario_salario_guardar(e,p,1,NULL,'Com Descontos','Finanças',NULL,NULL,NULL,NULL,NULL);
 r:=public.funcionarios_salario_listar(e,'com desc')#>'{linhas,0}';
 IF r->>'nif'<>'006195026LA043' OR r->>'descontaInss'<>'true' OR (r->>'alimentacao')::numeric<>1800 OR r->>'versao'<>'2' THEN RAISE EXCEPTION 'extras lost %',r; END IF;
 BEGIN PERFORM public.funcionario_salario_guardar(e,p,2,NULL,'Com Descontos',NULL,NULL,NULL,NULL,NULL,NULL,NULL,'{"alimentacao":-1}'); RAISE EXCEPTION 'negative subsidy'; EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
 SELECT x INTO r FROM jsonb_array_elements(public.salarios_do_mes(e,m)->'linhas') x WHERE x->>'id'=p::text;
 IF (r->>'dias')::int NOT BETWEEN 20 AND 23 OR r->'anterior'<>'null'::jsonb THEN RAISE EXCEPTION 'bad suggestion %',r; END IF;
 -- 200000 + 15×1800 + 15×1508,95 = 249634,25; 3% = 7489,03
 linha:=jsonb_build_object('id',p,'horas',NULL,'salario',200000,'dias',15,'imposto',19528,'valor',222617.22);
 BEGIN PERFORM public.salarios_pagar(e,gen_random_uuid(),m,d,'transfer',jsonb_build_array(linha||'{"valor":230106.25}')); RAISE EXCEPTION 'wrong net'; EXCEPTION WHEN object_not_in_prerequisite_state THEN NULL; END;
 BEGIN PERFORM public.salarios_pagar(e,gen_random_uuid(),m,d,'transfer',jsonb_build_array(linha||'{"imposto":-5}')); RAISE EXCEPTION 'negative tax'; EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
 s:=public.salarios_pagar(e,req,m,d,'transfer',jsonb_build_array(linha));
 IF public.salarios_pagar(e,req,m,d,'transfer',jsonb_build_array(linha))<>s THEN RAISE EXCEPTION 'paid twice'; END IF;
 BEGIN PERFORM public.salarios_pagar(e,req,m,d,'transfer',jsonb_build_array(linha||'{"imposto":19000,"valor":223145.22}')); RAISE EXCEPTION 'different replay'; EXCEPTION WHEN unique_violation THEN NULL; END;
 IF (SELECT valor FROM public.financeiro_saidas WHERE id=s)<>222617.22 THEN RAISE EXCEPTION 'outflow is not net'; END IF;
 r:=public.salarios_recibos(e,m,p)#>'{recibos,0}';
 IF (r->>'salario')::numeric<>200000 OR (r->>'alimentacao')::numeric<>27000 OR (r->>'transporte')::numeric<>22634.25 OR (r->>'seguranca_social')::numeric<>7489.03 OR (r->>'imposto')::numeric<>19528 OR (r->>'pago')::numeric<>222617.22 OR r->>'inss'<>'006227998'
  THEN RAISE EXCEPTION 'bad breakdown %',r; END IF;
 SELECT x INTO r FROM jsonb_array_elements(public.salarios_do_mes(e,(m+interval '1 month')::date)->'linhas') x WHERE x->>'id'=p::text;
 IF (r#>>'{anterior,ganho}')::numeric<>249634.25 OR (r#>>'{anterior,imposto}')::numeric<>19528 THEN RAISE EXCEPTION 'no tax suggestion %',r; END IF;
 BEGIN PERFORM public.salario_contas(1,1,1,1,true,0); RAISE EXCEPTION 'internal function exposed'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
SELECT pg_temp.entrar(3);
DO $$ BEGIN
 IF public.salarios_recibos('15000000-0000-0000-0000-000000000001',date_trunc('month',clock_timestamp() AT TIME ZONE 'Africa/Luanda')::date)->>'total'<>'1' THEN RAISE EXCEPTION 'director cannot read'; END IF;
END $$;
DO $$ DECLARE n int; BEGIN FOREACH n IN ARRAY ARRAY[2,4,5] LOOP PERFORM pg_temp.entrar(n);
 BEGIN PERFORM public.salarios_recibos('15000000-0000-0000-0000-000000000001','2026-01-01'); RAISE EXCEPTION 'leak to %',n; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END LOOP; END $$;
SELECT pg_temp.entrar(5);
DO $$ BEGIN
 IF public.salarios_recibos('15000000-0000-0000-0000-000000000002',date_trunc('month',clock_timestamp() AT TIME ZONE 'Africa/Luanda')::date,'35000000-0000-0000-0000-000000000001')->>'total'<>'0' THEN RAISE EXCEPTION 'other school receipt'; END IF;
END $$;
ROLLBACK;
