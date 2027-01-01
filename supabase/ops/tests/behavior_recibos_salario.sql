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
