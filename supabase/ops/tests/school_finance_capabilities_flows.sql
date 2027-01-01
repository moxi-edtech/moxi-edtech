-- Complete flows with the real functions, on a disposable copy of the full schema, after the cases.
\set ON_ERROR_STOP on
SET session_replication_role=replica;
INSERT INTO auth.users(id,email) SELECT ('a1000000-0000-4000-8000-00000000000'||n)::uuid,'sec'||n||'@example.test' FROM generate_series(1,4) n;
INSERT INTO auth.users(id,email) SELECT ('a2000000-0000-4000-8000-00000000000'||n)::uuid,'aluno'||n||'@example.test' FROM generate_series(1,4) n;
INSERT INTO public.profiles(user_id,nome,email,role,escola_id,current_escola_id) SELECT ('a1000000-0000-4000-8000-00000000000'||n)::uuid,'Secretaria','sec'||n||'@example.test','secretaria',qa.school(n),qa.school(n) FROM generate_series(1,4) n;
INSERT INTO public.profiles(user_id,nome,email,role,escola_id,current_escola_id) SELECT ('a2000000-0000-4000-8000-00000000000'||n)::uuid,'Aluno','aluno'||n||'@example.test','aluno',qa.school(n),qa.school(n) FROM generate_series(1,4) n;
INSERT INTO public.escola_users(escola_id,user_id,papel) SELECT qa.school(n),('a1000000-0000-4000-8000-00000000000'||n)::uuid,'secretaria' FROM generate_series(1,4) n;
INSERT INTO public.escola_users(escola_id,user_id,papel) SELECT qa.school(n),('a2000000-0000-4000-8000-00000000000'||n)::uuid,'aluno' FROM generate_series(1,4) n;
INSERT INTO auth.sessions(id,user_id,created_at) SELECT ('7'||k||'000000-0000-4000-8000-00000000000'||n)::uuid,('a'||k||'000000-0000-4000-8000-00000000000'||n)::uuid,now() FROM generate_series(1,4) n,generate_series(1,2) k;
UPDATE public.alunos a SET usuario_auth_id=('a2000000-0000-4000-8000-00000000000'||n)::uuid,profile_id=('a2000000-0000-4000-8000-00000000000'||n)::uuid FROM generate_series(1,4) n WHERE a.id=qa.id('11',n);
INSERT INTO public.candidaturas(id,escola_id,status,nome_candidato,curso_id,classe_id,ano_letivo,turma_preferencial_id,dados_candidato,source,protocolo_publico)
 SELECT qa.id('5'||k,n),qa.school(n),'submetida','Candidato '||k,qa.id('c0',n),qa.id('d1',n),extract(year FROM now())::int,qa.id('f0',n),
  jsonb_build_object('nome_completo','Candidato '||k||n,'sexo','F','data_nascimento','2015-01-01','bi_numero','00'||k||n||'QA','telefone','92300000'||k||n),'secretaria','P'||k||n FROM generate_series(1,4) n,generate_series(1,2) k;
SET session_replication_role=origin;
CREATE FUNCTION qa.login(k int,n int) RETURNS void LANGUAGE plpgsql AS $$
BEGIN PERFORM set_config('request.jwt.claims',jsonb_build_object('sub','a'||k||'000000-0000-4000-8000-00000000000'||n,'role','authenticated','session_id','7'||k||'000000-0000-4000-8000-00000000000'||n,
 'app_metadata',jsonb_build_object('escola_id',qa.school(n)),'escola_id',qa.school(n))::text,false); END; $$;
CREATE FUNCTION qa.checkout(k int,n int,p_pay jsonb DEFAULT '{"metodo_pagamento":"CASH"}') RETURNS jsonb LANGUAGE sql AS $$
 SELECT public.admissao_checkout_financeiro_v1(qa.school(n),qa.id('5'||k,n),qa.id('f0',n),p_pay,'qa-'||k||'-'||n,NULL,false,NULL,'{}','{}',(SELECT updated_at FROM public.candidaturas WHERE id=qa.id('5'||k,n)),false);
$$;
SELECT qa.login(1,1);
SELECT qa.ok(public.current_tenant_escola_id()=qa.school(1),'secretaria session of school 1');
SET ROLE authenticated;
CREATE TEMP TABLE r AS SELECT 1 n,qa.checkout(1,1) x;
RESET ROLE;
SELECT qa.ok(x->>'payment_status'='settled' AND (x->>'valor_total')::numeric=4000,'private enrolment charges the fee as before') FROM r WHERE n=1;
SELECT qa.ok((SELECT count(*)>=8 FROM public.mensalidades WHERE matricula_id=(x->>'matricula_id')::uuid),'private enrolment still generates the year') FROM r WHERE n=1;
SELECT qa.login(1,2);
SET ROLE authenticated;
INSERT INTO r SELECT 2,qa.checkout(1,2);
SELECT qa.fails($$SELECT qa.checkout(2,2,'{"metodo_pagamento":"CASH","amount":4000}')$$,'ADMISSION_CHECKOUT_AMOUNT_MISMATCH');
RESET ROLE;
SELECT qa.ok(x->>'payment_status'='not_required' AND x->>'pagamento_id' IS NULL AND x->>'matricula_id' IS NOT NULL
 AND NOT EXISTS(SELECT 1 FROM public.pagamentos WHERE escola_id=qa.school(2)) AND NOT EXISTS(SELECT 1 FROM public.mensalidades WHERE escola_id=qa.school(2)),'public enrolment without any charge') FROM r WHERE n=2;
SELECT qa.ok((SELECT status='ativo' AND numero_matricula IS NOT NULL FROM public.matriculas WHERE id=(x->>'matricula_id')::uuid),'the public student is really enrolled') FROM r WHERE n=2;
SELECT qa.login(1,3);
SET ROLE authenticated;
INSERT INTO r SELECT 3,qa.checkout(1,3);
RESET ROLE;
SELECT qa.ok(x->>'payment_status'='settled' AND (x->>'valor_total')::numeric=4000 AND NOT EXISTS(SELECT 1 FROM public.mensalidades WHERE escola_id=qa.school(3)),'authorised public school charges only the enrolment fee') FROM r WHERE n=3;
SELECT qa.ok((public.emitir_recibo_servicos((x->>'pagamento_id')::uuid)->>'ok')::boolean,'receipt of the one-off payment') FROM r WHERE n=3;
SELECT qa.login(1,2);
SET ROLE authenticated;
SELECT qa.ok(NOT EXISTS(SELECT 1 FROM public.pagamentos WHERE escola_id=qa.school(3)) AND NOT EXISTS(SELECT 1 FROM public.matriculas WHERE escola_id=qa.school(1)),'no row of another school is visible');
RESET ROLE;

-- Re-enrolment. The academic decision is a declared double: this file tests the financial rules only.
CREATE OR REPLACE FUNCTION public.resolve_raa_progression_for_matricula(p_escola_id uuid,p_matricula_id uuid) RETURNS jsonb LANGUAGE sql AS $$SELECT '{"decision":"transitou","destino":"proxima_etapa"}'::jsonb$$;
SET session_replication_role=replica;
UPDATE public.matriculas SET status='concluido',ativo=false WHERE id IN (SELECT qa.id('21',n) FROM generate_series(1,4) n);
-- A monthly fee older than the change to the public profile: kept as history, no longer a block.
INSERT INTO public.mensalidades(id,escola_id,aluno_id,matricula_id,turma_id,ano_letivo,mes_referencia,ano_referencia,valor,valor_previsto,valor_pago_total,status,data_vencimento)
 SELECT qa.id('61',n),qa.school(n),qa.id('11',n),qa.id('21',n),qa.id('f0',n),extract(year FROM now())::text,11,extract(year FROM now())::int,30000,30000,0,'pendente',current_date-10 FROM generate_series(1,3) n;
INSERT INTO public.rematricula_janelas(escola_id,ano_letivo,data_inicio,data_fim,ativa) SELECT qa.school(n),extract(year FROM now())::int+1,now()-interval '1 day',now()+interval '9 days',true FROM generate_series(1,3) n;
SET session_replication_role=origin;
SELECT qa.login(2,1);
SET ROLE authenticated;
SELECT qa.fails($$SELECT public.aluno_iniciar_rematricula(qa.id('21',1))$$,'REMATRICULA_DEBT_REQUIRED');
RESET ROLE;
SELECT qa.login(2,2);
SET ROLE authenticated;
INSERT INTO r SELECT 12,public.aluno_iniciar_rematricula(qa.id('21',2));
SELECT qa.ok((SELECT (x->>'payment_required')='false' AND x->>'pedido_id' IS NULL FROM r WHERE n=12),'public student re-enrols without payment, with old tuition debt');
SELECT qa.ok(public.aluno_iniciar_rematricula(qa.id('21',2))->>'candidatura_id'=(SELECT x->>'candidatura_id' FROM r WHERE n=12),'asking again reuses the same request');
SELECT qa.fails($$SELECT public.aluno_iniciar_rematricula(qa.id('21',3))$$,'matrícula de origem não encontrada');
RESET ROLE;
SELECT qa.ok(NOT EXISTS(SELECT 1 FROM public.servico_pedidos WHERE escola_id=qa.school(2)) AND NOT EXISTS(SELECT 1 FROM public.pagamento_intents WHERE escola_id=qa.school(2)),'no order or payment request was created');
SELECT qa.login(2,3);
SET ROLE authenticated;
INSERT INTO r SELECT 14,public.aluno_iniciar_rematricula(qa.id('21',3));
RESET ROLE;
SELECT qa.ok((x->>'valor_total')::numeric=3000 AND x->>'pagamento_intent_id' IS NOT NULL,'authorised public school asks only for the re-enrolment fee') FROM r WHERE n=14;

-- The desk always opens an order; without charge it is free and complete.
SET session_replication_role=replica;
UPDATE public.anos_letivos SET ativo=(id=qa.id('b1',2)) WHERE escola_id=qa.school(2);
SET session_replication_role=origin;
CREATE FUNCTION qa.order_ctx(n int) RETURNS jsonb LANGUAGE sql AS $$SELECT jsonb_build_object('origem_matricula_id',qa.id('21',n),'ano_letivo_id',qa.id('b1',n),'destino_turma_id',qa.id('f1',n))$$;
SELECT qa.login(1,2);
INSERT INTO public.servico_pedidos(id,escola_id,aluno_id,matricula_id,servico_escola_id,status,servico_codigo,servico_nome,valor_cobrado,contexto)
 VALUES(qa.id('81',2),qa.school(2),qa.id('11',2),qa.id('21',2),qa.id('90',2),'granted','SERV_REMATRICULA','Rematrícula',0,qa.order_ctx(2));
SET ROLE authenticated;
INSERT INTO r SELECT 15,public.finalizar_rematricula_balcao(qa.school(2),qa.id('11',2),qa.id('21',2),qa.id('b1',2),qa.id('f1',2),qa.id('81',2));
RESET ROLE;
SELECT qa.ok((x->>'ok')::boolean AND (SELECT status='ativo' FROM public.matriculas WHERE id=(x->>'matricula_id')::uuid),'desk re-enrolment without charge is complete') FROM r WHERE n=15;
SELECT qa.ok((SELECT count(*)=1 FROM public.mensalidades WHERE escola_id=qa.school(2)),'re-enrolment creates no monthly fee');
-- A private school may not use a zero order.
INSERT INTO public.servico_pedidos(id,escola_id,aluno_id,matricula_id,servico_escola_id,status,servico_codigo,servico_nome,valor_cobrado,contexto)
 VALUES(qa.id('81',1),qa.school(1),qa.id('13',1),NULL,qa.id('90',1),'pending_payment','SERV_REMATRICULA','Rematrícula',0,qa.order_ctx(1));
SELECT qa.fails($$SELECT public._assert_rematricula_payment_proof(qa.school(1),qa.id('13',1),NULL,qa.id('b1',1),qa.id('f1',1),qa.id('81',1),extract(year FROM now())::int+1,NULL)$$,'REMATRICULA_');
SELECT set_config('request.jwt.claims','',false);
