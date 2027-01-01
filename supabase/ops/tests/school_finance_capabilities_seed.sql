-- Synthetic schools only. Runs on the small fixture (CI) and on a disposable copy of the full schema.
SET session_replication_role=replica;
INSERT INTO auth.users(id,email) SELECT ('a0000000-0000-4000-8000-00000000000'||n)::uuid,'qa'||n||'@example.test' FROM generate_series(1,2) n;
INSERT INTO public.profiles(user_id,nome,email,role) VALUES('a0000000-0000-4000-8000-000000000001','QA Central','qa1@example.test','super_admin');
INSERT INTO auth.sessions(id,user_id,created_at) VALUES('70000000-0000-4000-8000-000000000001','a0000000-0000-4000-8000-000000000001',now());
INSERT INTO public.escolas(id,nome,slug,status) SELECT ('e0000000-0000-4000-8000-00000000000'||n)::uuid,'Escola QA '||n,'escola-qa-'||n,'ativa' FROM generate_series(1,6) n;
INSERT INTO public.anos_letivos(id,escola_id,ano,data_inicio,data_fim,ativo)
 SELECT ('b'||y||'000000-0000-4000-8000-00000000000'||n)::uuid,('e0000000-0000-4000-8000-00000000000'||n)::uuid,extract(year FROM now())::int+y,make_date(extract(year FROM now())::int+y,1,5),make_date(extract(year FROM now())::int+y,11,28),y=0
 FROM generate_series(1,6) n,generate_series(0,1) y;
INSERT INTO public.cursos(id,escola_id,codigo,nome) SELECT ('c0000000-0000-4000-8000-00000000000'||n)::uuid,('e0000000-0000-4000-8000-00000000000'||n)::uuid,'EB','Ensino base' FROM generate_series(1,6) n;
INSERT INTO public.classes(id,escola_id,curso_id,nome,numero)
 SELECT ('d'||c||'000000-0000-4000-8000-00000000000'||n)::uuid,('e0000000-0000-4000-8000-00000000000'||n)::uuid,('c0000000-0000-4000-8000-00000000000'||n)::uuid,c||'ª',c FROM generate_series(1,6) n,generate_series(1,2) c;
INSERT INTO public.turmas(id,escola_id,nome,ano_letivo,ano_letivo_id,session_id,curso_id,classe_id,capacidade_maxima,turno)
 SELECT ('f'||y||'000000-0000-4000-8000-00000000000'||n)::uuid,('e0000000-0000-4000-8000-00000000000'||n)::uuid,'T'||y,extract(year FROM now())::int+y,('b'||y||'000000-0000-4000-8000-00000000000'||n)::uuid,
  ('b'||y||'000000-0000-4000-8000-00000000000'||n)::uuid,('c0000000-0000-4000-8000-00000000000'||n)::uuid,('d'||(y+1)||'000000-0000-4000-8000-00000000000'||n)::uuid,40,'M'
 FROM generate_series(1,6) n,generate_series(0,1) y;
-- Every school has old prices, public ones included: prices alone may never create a charge.
INSERT INTO public.financeiro_tabelas(escola_id,ano_letivo,session_id,valor_matricula,valor_confirmacao,valor_mensalidade,dia_vencimento)
 SELECT ('e0000000-0000-4000-8000-00000000000'||n)::uuid,extract(year FROM now())::int+y,('b'||y||'000000-0000-4000-8000-00000000000'||n)::uuid,4000,3000,30000,5 FROM generate_series(1,6) n,generate_series(0,1) y;
INSERT INTO public.servicos_escola(id,escola_id,codigo,nome,valor_base,ativo)
 SELECT ('90000000-0000-4000-8000-00000000000'||n)::uuid,('e0000000-0000-4000-8000-00000000000'||n)::uuid,'SERV_REMATRICULA','Rematrícula',3000,true FROM generate_series(1,6) n;
INSERT INTO public.alunos(id,escola_id,nome) SELECT ('1'||k||'000000-0000-4000-8000-00000000000'||n)::uuid,('e0000000-0000-4000-8000-00000000000'||n)::uuid,'Aluno '||k FROM generate_series(1,6) n,generate_series(1,4) k;
SET session_replication_role=origin;
