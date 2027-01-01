\set ON_ERROR_STOP on
-- Fixture sintética, nunca produção. Corre depois de bootstrap_fecho_diario_secretaria.sql.
BEGIN;
ALTER TABLE public.profiles ADD COLUMN nome text;
CREATE FUNCTION public.klasse_auth_session_live() RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT coalesce(current_setting('test.session_dead',true),'')<>'1' $$;
\ir ../../migrations/20280326000872_funcionarios_salario.sql
BEGIN;
INSERT INTO public.escolas VALUES('13000000-0000-0000-0000-000000000001','k12'),('13000000-0000-0000-0000-000000000002','k12'),('13000000-0000-0000-0000-000000000003','k12');
INSERT INTO auth.users SELECT ('23000000-0000-0000-0000-00000000000'||n)::uuid FROM generate_series(1,9) n;
INSERT INTO public.escola_users SELECT '13000000-0000-0000-0000-000000000001',('23000000-0000-0000-0000-00000000000'||n)::uuid,'k12',p
 FROM (VALUES(1,'admin_financeiro'),(2,'financeiro'),(3,'secretaria'),(4,'diretor'),(5,'professor'),(6,'admin'),(7,'aluno')) v(n,p);
INSERT INTO public.escola_users VALUES('13000000-0000-0000-0000-000000000002','23000000-0000-0000-0000-000000000008','k12','admin_escola'),('13000000-0000-0000-0000-000000000003','23000000-0000-0000-0000-000000000009','k12','admin');
INSERT INTO public.profiles(user_id,nome) SELECT id,'Pessoa '||right(id::text,1) FROM auth.users WHERE id::text LIKE '23%';
CREATE FUNCTION pg_temp.entrar(n int) RETURNS void LANGUAGE sql AS $$ SELECT set_config('request.jwt.claims',format('{"sub":"23000000-0000-0000-0000-00000000000%s"}',n),true) $$;
SET LOCAL ROLE authenticated;

SELECT pg_temp.entrar(1);
DO $$
DECLARE e uuid:='13000000-0000-0000-0000-000000000001'; g uuid:='33000000-0000-0000-0000-000000000001'; t uuid:='33000000-0000-0000-0000-000000000005'; prof uuid:='23000000-0000-0000-0000-000000000005';
 m date:=date_trunc('month',clock_timestamp() AT TIME ZONE 'Africa/Luanda')::date; r jsonb; l jsonb;
BEGIN
 r:=public.funcionarios_salario_listar(e);
 IF r->>'pessoas'<>'6' OR r->>'porDefinir'<>'6' OR r->>'gere'<>'true' THEN RAISE EXCEPTION 'bad directory %',r; END IF;
 -- Guarda sem conta, com repetição e conflito.
 PERFORM public.funcionario_salario_guardar(e,g,0,NULL,' Guarda Nocturno ','Guarda',m-400,NULL,'mes',80000,(m-interval '2 month')::date);
 PERFORM public.funcionario_salario_guardar(e,g,0,NULL,'Guarda Nocturno','Guarda',m-400,NULL,'mes',80000,(m-interval '2 month')::date);
 BEGIN PERFORM public.funcionario_salario_guardar(e,g,0,NULL,'Outro Nome','Guarda',m-400,NULL,NULL,NULL,NULL); RAISE EXCEPTION 'overwrite accepted'; EXCEPTION WHEN unique_violation THEN NULL; END;
 -- Aumento futuro não muda o mês actual; aumento deste mês muda e guarda o anterior.
 PERFORM public.funcionario_salario_guardar(e,g,1,NULL,'Guarda Nocturno','Guarda',m-400,NULL,'mes',120000,(m+interval '1 month')::date);
 PERFORM public.funcionario_salario_guardar(e,g,2,NULL,'Guarda Nocturno','Guarda',m-400,NULL,'mes',90000,m);
 BEGIN PERFORM public.funcionario_salario_guardar(e,g,2,NULL,'Guarda Nocturno','Guarda',m-400,NULL,'mes',95000,m); RAISE EXCEPTION 'stale accepted'; EXCEPTION WHEN unique_violation THEN NULL; END;
 -- Professor à hora, pela conta que já existe.
 PERFORM public.funcionario_salario_guardar(e,t,0,prof,'nome ignorado',NULL,NULL,NULL,'hora',2500.50,m);
 r:=public.funcionarios_salario_listar(e);
 IF r->>'pessoas'<>'7' OR r->>'porDefinir'<>'5' OR r->>'porHora'<>'1' OR (r->>'porMes')::numeric<>90000 THEN RAISE EXCEPTION 'bad totals %',r; END IF;
 l:=public.funcionarios_salario_listar(e,'guarda')->'linhas'->0;
 IF l->>'nome'<>'Guarda Nocturno' OR (l#>>'{salario,valor}')::numeric<>90000 OR jsonb_array_length(l->'historico')<>3 OR l->>'versao'<>'3' THEN RAISE EXCEPTION 'bad person %',l; END IF;
 IF public.funcionarios_salario_listar(e,'pessoa 5')#>>'{linhas,0,nome}'<>'Pessoa 5' THEN RAISE EXCEPTION 'name duplicated'; END IF;
 -- Corrigir o início: muda de mês, a repetição não faz nada e o que estava errado deixa de contar.
 PERFORM public.funcionario_salario_guardar(e,t,1,prof,NULL,NULL,NULL,NULL,'hora',2500.50,(m+interval '1 month')::date,m);
 PERFORM public.funcionario_salario_guardar(e,t,1,prof,NULL,NULL,NULL,NULL,'hora',2500.50,(m+interval '1 month')::date,m);
 l:=public.funcionarios_salario_listar(e,'pessoa 5')->'linhas'->0;
 IF l->>'versao'<>'2' OR jsonb_array_length(l->'historico')<>1 OR (l#>>'{historico,0,desde}')::date<>(m+interval '1 month')::date OR l->'salario'<>'null'::jsonb THEN RAISE EXCEPTION 'start not moved %',l; END IF;
 PERFORM public.funcionario_salario_guardar(e,t,2,prof,NULL,NULL,NULL,NULL,'hora',2600,m,(m+interval '1 month')::date);
 l:=public.funcionarios_salario_listar(e,'pessoa 5')->'linhas'->0;
 IF jsonb_array_length(l->'historico')<>1 OR (l#>>'{salario,valor}')::numeric<>2600 THEN RAISE EXCEPTION 'start not brought forward %',l; END IF;
 -- Saída: some dos actuais e do total, continua consultável.
 PERFORM public.funcionario_salario_guardar(e,g,3,NULL,'Guarda Nocturno','Guarda',m-400,m-1,NULL,NULL,NULL);
 r:=public.funcionarios_salario_listar(e,'','sairam');
 IF r->>'encontrados'<>'1' OR (r->>'porMes')::numeric<>0 OR (r#>>'{linhas,0,salario,valor}')::numeric<>90000 THEN RAISE EXCEPTION 'bad leaver %',r; END IF;
 BEGIN PERFORM public.funcionario_salario_guardar(e,gen_random_uuid(),0,NULL,'Datas Trocadas',NULL,m,m-1,NULL,NULL,NULL); RAISE EXCEPTION 'bad dates'; EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
 BEGIN PERFORM public.funcionario_salario_guardar(e,gen_random_uuid(),0,NULL,'Sem Tipo',NULL,NULL,NULL,NULL,100,m); RAISE EXCEPTION 'no type'; EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
 BEGIN PERFORM public.funcionario_salario_guardar(e,gen_random_uuid(),0,NULL,'Salário NaN',NULL,NULL,NULL,'mes','NaN',m); RAISE EXCEPTION 'nan'; EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
 BEGIN PERFORM public.funcionario_salario_guardar(e,gen_random_uuid(),0,NULL,'A meio do mês',NULL,NULL,NULL,'mes',100,m+4); RAISE EXCEPTION 'mid month'; EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
 BEGIN PERFORM public.funcionario_salario_guardar(e,gen_random_uuid(),0,'23000000-0000-0000-0000-000000000007',NULL,NULL,NULL,NULL,NULL,NULL,NULL); RAISE EXCEPTION 'student as staff'; EXCEPTION WHEN no_data_found THEN NULL; END;
 BEGIN PERFORM public.funcionario_salario_guardar(e,gen_random_uuid(),0,'23000000-0000-0000-0000-000000000008',NULL,NULL,NULL,NULL,NULL,NULL,NULL); RAISE EXCEPTION 'foreign staff'; EXCEPTION WHEN no_data_found THEN NULL; END;
 BEGIN PERFORM public.funcionarios_salario_listar('13000000-0000-0000-0000-000000000002'); RAISE EXCEPTION 'cross tenant read'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN PERFORM count(*) FROM public.escola_funcionario_salarios; RAISE EXCEPTION 'direct read'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
-- Não vêem: secretaria, professor, admin antigo e aluno.
DO $$ DECLARE n int; BEGIN
 FOREACH n IN ARRAY ARRAY[3,5,6,7] LOOP
  PERFORM pg_temp.entrar(n);
  BEGIN PERFORM public.funcionarios_salario_listar('13000000-0000-0000-0000-000000000001'); RAISE EXCEPTION 'leak to %',n; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 END LOOP;
 -- Director da escola consulta e não altera.
 PERFORM pg_temp.entrar(4);
 IF public.funcionarios_salario_listar('13000000-0000-0000-0000-000000000001')->>'gere'<>'false' THEN RAISE EXCEPTION 'director manages'; END IF;
 BEGIN PERFORM public.funcionario_salario_guardar('13000000-0000-0000-0000-000000000001',gen_random_uuid(),0,NULL,'Não Pode',NULL,NULL,NULL,NULL,NULL,NULL); RAISE EXCEPTION 'director writes'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 -- O Financeiro vê e altera por padrão.
 PERFORM pg_temp.entrar(2);
 IF public.funcionarios_salario_listar('13000000-0000-0000-0000-000000000001')->>'gere'<>'true' THEN RAISE EXCEPTION 'finance locked out'; END IF;
 PERFORM public.funcionario_salario_guardar('13000000-0000-0000-0000-000000000001',gen_random_uuid(),0,NULL,'Limpeza da Manhã','Limpeza',NULL,NULL,NULL,NULL,NULL);
 -- Escola só com o perfil antigo: esse perfil gere. Sessão terminada não vê nada.
 PERFORM pg_temp.entrar(9);
 IF public.salarios_acesso('13000000-0000-0000-0000-000000000003') IS DISTINCT FROM 'gere' THEN RAISE EXCEPTION 'school without manager'; END IF;
 PERFORM set_config('test.session_dead','1',true);
 IF public.salarios_acesso('13000000-0000-0000-0000-000000000003') IS NOT NULL THEN RAISE EXCEPTION 'dead session'; END IF;
END $$;
RESET ROLE;
DO $$ BEGIN
 IF EXISTS(SELECT 1 FROM public.audit_logs WHERE entity ='escola_funcionarios' AND details<>'{}'::jsonb) THEN RAISE EXCEPTION 'salary in audit'; END IF;
 IF (SELECT count(*) FROM public.audit_logs WHERE action='FUNCIONARIO_GUARDADO')<>8 THEN RAISE EXCEPTION 'audit count'; END IF;
END $$;
ROLLBACK;
