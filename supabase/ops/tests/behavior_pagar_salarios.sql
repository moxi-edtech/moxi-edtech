\set ON_ERROR_STOP on
-- Fixture sintética, nunca produção. Corre depois de behavior_funcionarios_salario.sql, que deixa a migração 872 aplicada.
CREATE TABLE IF NOT EXISTS public.professores(id uuid PRIMARY KEY,escola_id uuid);
ALTER TABLE public.professores ADD COLUMN IF NOT EXISTS profile_id uuid;
CREATE TABLE IF NOT EXISTS public.aulas(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),escola_id uuid);
ALTER TABLE public.aulas ADD COLUMN IF NOT EXISTS professor_id uuid,ADD COLUMN IF NOT EXISTS data date,ADD COLUMN IF NOT EXISTS inicio_real timestamptz,ADD COLUMN IF NOT EXISTS fim_real timestamptz;
\ir ../../migrations/20280326000873_pagar_salarios.sql
BEGIN;
INSERT INTO public.escolas VALUES('14000000-0000-0000-0000-000000000001','k12'),('14000000-0000-0000-0000-000000000002','k12');
INSERT INTO auth.users SELECT ('24000000-0000-0000-0000-00000000000'||n)::uuid FROM generate_series(1,5) n;
INSERT INTO public.escola_users VALUES
 ('14000000-0000-0000-0000-000000000001','24000000-0000-0000-0000-000000000001','k12','financeiro'),('14000000-0000-0000-0000-000000000001','24000000-0000-0000-0000-000000000002','k12','secretaria'),
 ('14000000-0000-0000-0000-000000000001','24000000-0000-0000-0000-000000000003','k12','diretor'),('14000000-0000-0000-0000-000000000001','24000000-0000-0000-0000-000000000004','k12','professor'),
 ('14000000-0000-0000-0000-000000000002','24000000-0000-0000-0000-000000000005','k12','financeiro');
INSERT INTO public.profiles(user_id,nome) SELECT id,'Pessoa '||right(id::text,1) FROM auth.users WHERE id::text LIKE '24%';
INSERT INTO public.professores(id,escola_id,profile_id) VALUES('44000000-0000-0000-0000-000000000004','14000000-0000-0000-0000-000000000001','24000000-0000-0000-0000-000000000004');
INSERT INTO public.aulas(escola_id,professor_id,data,inicio_real,fim_real) SELECT '14000000-0000-0000-0000-000000000001','44000000-0000-0000-0000-000000000004',m,m+time '08:00',m+time '09:30'
 FROM (SELECT date_trunc('month',clock_timestamp() AT TIME ZONE 'Africa/Luanda')::date m) x;
CREATE FUNCTION pg_temp.entrar(n int) RETURNS void LANGUAGE sql AS $$ SELECT set_config('request.jwt.claims',format('{"sub":"24000000-0000-0000-0000-00000000000%s"}',n),true) $$;
SET LOCAL ROLE authenticated;
SELECT pg_temp.entrar(1);
DO $$
DECLARE e uuid:='14000000-0000-0000-0000-000000000001'; g uuid:='34000000-0000-0000-0000-000000000001'; t uuid:='34000000-0000-0000-0000-000000000004'; x uuid:='34000000-0000-0000-0000-000000000005';
 d date:=(clock_timestamp() AT TIME ZONE 'Africa/Luanda')::date; m date:=date_trunc('month',clock_timestamp() AT TIME ZONE 'Africa/Luanda')::date;
 r1 uuid:='54000000-0000-0000-0000-000000000001'; linhas jsonb; s uuid; r jsonb;
BEGIN
 PERFORM public.funcionario_salario_guardar(e,g,0,NULL,'Guarda',NULL,NULL,NULL,'mes',80000,(m-interval '2 month')::date);
 PERFORM public.funcionario_salario_guardar(e,t,0,'24000000-0000-0000-0000-000000000004',NULL,NULL,NULL,NULL,'hora',2000,m);
 PERFORM public.funcionario_salario_guardar(e,x,0,NULL,'Saiu Antes',NULL,NULL,m-1,'mes',50000,(m-interval '2 month')::date);
 r:=public.salarios_do_mes(e,m);
 IF r->>'total'<>'2' OR r#>>'{linhas,0,nome}'<>'Guarda' OR (r#>>'{linhas,1,horas}')::numeric<>1.5 THEN RAISE EXCEPTION 'bad payroll %',r; END IF;
 IF public.salarios_do_mes(e,(m-interval '1 month')::date)->>'total'<>'2' THEN RAISE EXCEPTION 'previous month ignores leaver'; END IF;
 linhas:=jsonb_build_array(jsonb_build_object('id',g,'valor',75000,'horas',NULL),jsonb_build_object('id',t,'valor',3000,'horas',1.5));
 s:=public.salarios_pagar(e,r1,m,d,'cash',linhas);
 IF public.salarios_pagar(e,r1,m,d,'cash',linhas)<>s THEN RAISE EXCEPTION 'paid twice'; END IF;
 BEGIN PERFORM public.salarios_pagar(e,r1,m,d,'cash',jsonb_build_array(jsonb_build_object('id',g,'valor',78000,'horas',NULL))); RAISE EXCEPTION 'different replay'; EXCEPTION WHEN unique_violation THEN NULL; END;
 BEGIN PERFORM public.salarios_pagar(e,gen_random_uuid(),m,d,'cash',jsonb_build_array(jsonb_build_object('id',g,'valor',1,'horas',NULL))); RAISE EXCEPTION 'double payment'; EXCEPTION WHEN unique_violation THEN NULL; END;
 IF (SELECT count(*) FROM public.financeiro_saidas WHERE escola_id=e)<>1 OR NOT EXISTS(SELECT 1 FROM public.financeiro_saidas WHERE id=s AND valor=78000 AND motivo LIKE 'Salários de % de 2%') THEN RAISE EXCEPTION 'bad outflow'; END IF;
 IF (public.salarios_do_mes(e,m)#>>'{linhas,0,pago,valor}')::numeric<>75000 THEN RAISE EXCEPTION 'not marked paid'; END IF;
 -- Pessoa de outra escola, quem já tinha saído, horas trocadas, repetidos e valores inválidos.
 BEGIN PERFORM public.salarios_pagar(e,gen_random_uuid(),m,d,'cash',jsonb_build_array(jsonb_build_object('id',x,'valor',1,'horas',NULL))); RAISE EXCEPTION 'leaver paid'; EXCEPTION WHEN no_data_found THEN NULL; END;
 BEGIN PERFORM public.salarios_pagar(e,gen_random_uuid(),(m-interval '1 month')::date,d,'cash',jsonb_build_array(jsonb_build_object('id',g,'valor',1,'horas',3))); RAISE EXCEPTION 'hours on monthly'; EXCEPTION WHEN no_data_found THEN NULL; END;
 BEGIN PERFORM public.salarios_pagar(e,gen_random_uuid(),(m-interval '1 month')::date,d,'cash',linhas->0||jsonb_build_array(linhas->0)); RAISE EXCEPTION 'repeated person'; EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
 BEGIN PERFORM public.salarios_pagar(e,gen_random_uuid(),(m-interval '1 month')::date,d,'cash',jsonb_build_array(jsonb_build_object('id',g,'valor',0))); RAISE EXCEPTION 'zero'; EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
 BEGIN PERFORM public.salarios_pagar(e,gen_random_uuid(),(m+interval '1 month')::date,d,'cash',linhas); RAISE EXCEPTION 'future month'; EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
 BEGIN PERFORM count(*) FROM public.escola_salario_pagamentos; RAISE EXCEPTION 'direct read'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 -- Anular a saída volta a deixar por pagar; depois pode pagar-se outra vez, mas não com o pedido anulado.
 PERFORM public.financeiro_saida_anular(e,s,'Valor errado');
 IF public.salarios_do_mes(e,m)#>'{linhas,0,pago}'<>'null'::jsonb THEN RAISE EXCEPTION 'void still paid'; END IF;
 BEGIN PERFORM public.salarios_pagar(e,r1,m,d,'cash',linhas); RAISE EXCEPTION 'voided replay'; EXCEPTION WHEN unique_violation THEN NULL; END;
 PERFORM public.salarios_pagar(e,gen_random_uuid(),m,d,'transfer',linhas);
END $$;
SELECT pg_temp.entrar(3);
DO $$ BEGIN
 IF public.salarios_do_mes('14000000-0000-0000-0000-000000000001',date_trunc('month',clock_timestamp() AT TIME ZONE 'Africa/Luanda')::date)->>'gere'<>'false' THEN RAISE EXCEPTION 'director manages'; END IF;
 BEGIN PERFORM public.salarios_pagar('14000000-0000-0000-0000-000000000001',gen_random_uuid(),'2026-01-01',current_date,'cash','[]'); RAISE EXCEPTION 'director pays'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
DO $$ DECLARE n int; BEGIN FOREACH n IN ARRAY ARRAY[2,4,5] LOOP PERFORM pg_temp.entrar(n);
 BEGIN PERFORM public.salarios_do_mes('14000000-0000-0000-0000-000000000001','2026-01-01'); RAISE EXCEPTION 'leak to %',n; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN PERFORM public.salarios_pagar('14000000-0000-0000-0000-000000000001',gen_random_uuid(),'2026-01-01',current_date,'cash','[]'); RAISE EXCEPTION '% pays',n; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END LOOP; END $$;
RESET ROLE;
DO $$ BEGIN
 IF (SELECT count(*) FROM public.audit_logs WHERE action='SAIDA_REGISTADA' AND escola_id='14000000-0000-0000-0000-000000000001')<>2
  OR EXISTS(SELECT 1 FROM public.audit_logs WHERE escola_id='14000000-0000-0000-0000-000000000001' AND (details ? 'valor' OR details ? 'motivo')) THEN RAISE EXCEPTION 'audit'; END IF;
END $$;
ROLLBACK;
