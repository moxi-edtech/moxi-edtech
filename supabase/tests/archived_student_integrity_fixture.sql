-- Disposable PostgreSQL 17 fixture. Includes only the referenced production columns.
CREATE ROLE anon NOLOGIN;
CREATE ROLE authenticated NOLOGIN;
CREATE ROLE service_role NOLOGIN BYPASSRLS;
CREATE SCHEMA auth;
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$
 SELECT nullif(current_setting('request.jwt.claim.sub',true),'')::uuid
$$;
GRANT USAGE ON SCHEMA auth TO authenticated,service_role;
CREATE TABLE public.profiles(user_id uuid PRIMARY KEY, role text, deleted_at timestamptz);
INSERT INTO public.profiles VALUES
 ('00000000-0000-4000-8000-000000000001','super_admin',NULL),
 ('00000000-0000-4000-8000-000000000002','secretaria',NULL),
 ('00000000-0000-4000-8000-000000000003','super_admin',now());
CREATE TABLE public.alunos(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),escola_id uuid,nome text,nome_completo text,data_nascimento date,bi_numero text,numero_documento text,deleted_at timestamptz,telefone text,numero_processo text);
CREATE TABLE public.matriculas(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),escola_id uuid NOT NULL,aluno_id uuid NOT NULL REFERENCES public.alunos(id),turma_id uuid,session_id uuid,ano_letivo integer,ativo boolean,status text);
CREATE TABLE public.mensalidades(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),escola_id uuid,aluno_id uuid NOT NULL REFERENCES public.alunos(id),matricula_id uuid REFERENCES public.matriculas(id),turma_id uuid,ano_letivo text,ano_referencia integer,mes_referencia smallint,valor numeric,valor_previsto numeric,valor_pago_total numeric,status text,fiscal_documento_id uuid);
CREATE TABLE public.pagamento_intents(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),escola_id uuid NOT NULL,aluno_id uuid NOT NULL,amount numeric,status text,servico_pedido_id uuid);
CREATE TABLE public.pagamentos(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),escola_id uuid NOT NULL,aluno_id uuid REFERENCES public.alunos(id),mensalidade_id uuid REFERENCES public.mensalidades(id),pagamento_intent_id uuid REFERENCES public.pagamento_intents(id),valor_pago numeric,status text,conciliado boolean);
CREATE TABLE public.notas(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),escola_id uuid NOT NULL,matricula_id uuid NOT NULL REFERENCES public.matriculas(id),avaliacao_id uuid NOT NULL,valor numeric,is_isento boolean,metadata jsonb);
CREATE TABLE public.historico_anos(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),escola_id uuid NOT NULL,aluno_id uuid NOT NULL,matricula_id uuid,turma_id uuid,ano_letivo integer,ano_letivo_id uuid,resultado_final text,media_geral numeric,status_final text);
CREATE TABLE public.historico_disciplinas(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),historico_ano_id uuid NOT NULL REFERENCES public.historico_anos(id),disciplina_id uuid,media_final numeric,resultado text,nota_final numeric,status_final text,notas_detalhe jsonb,faltas_totais integer);
CREATE TABLE public.documentos_emitidos(id uuid PRIMARY KEY,aluno_id uuid,escola_id uuid,print_count integer);
INSERT INTO public.alunos(id,escola_id,nome,data_nascimento,bi_numero,numero_documento,deleted_at) VALUES
 ('10000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000001','Niclénio Teste','2015-12-18','A111',NULL,NULL),
 ('10000000-0000-4000-8000-000000000002','20000000-0000-4000-8000-000000000001','NICLENIO TESTE','2015-12-18','B222',NULL,now()),
 ('10000000-0000-4000-8000-000000000003','20000000-0000-4000-8000-000000000001','Histórico Único','2012-01-01','C333',NULL,now()),
 ('10000000-0000-4000-8000-000000000004','20000000-0000-4000-8000-000000000002','Histórico Único','2012-01-01','C333',NULL,NULL),
 ('10000000-0000-4000-8000-000000000005','20000000-0000-4000-8000-000000000001','Documento Conflito','2014-02-02','D 444',NULL,now()),
 ('10000000-0000-4000-8000-000000000006','20000000-0000-4000-8000-000000000001','Nome Diferente','2014-03-02',NULL,'D-444',NULL);
INSERT INTO public.matriculas(id,escola_id,aluno_id,ano_letivo,ativo,status)
 SELECT ('30000000-0000-4000-8000-'||right(id::text,12))::uuid,escola_id,id,2025,false,'concluido' FROM public.alunos;
INSERT INTO public.mensalidades(id,escola_id,aluno_id,matricula_id,ano_letivo,ano_referencia,mes_referencia,valor,valor_previsto,valor_pago_total,status)
 SELECT ('40000000-0000-4000-8000-'||right(id::text,12))::uuid,escola_id,aluno_id,id,'2025',2025,9,2500,2500,0,'pendente' FROM public.matriculas;
INSERT INTO public.pagamentos(id,escola_id,aluno_id,mensalidade_id,valor_pago,status,conciliado)
 VALUES('50000000-0000-4000-8000-000000000002','20000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000002','40000000-0000-4000-8000-000000000002',2500,'settled',false);
INSERT INTO public.notas(id,escola_id,matricula_id,avaliacao_id,valor,is_isento)
 VALUES('60000000-0000-4000-8000-000000000002','20000000-0000-4000-8000-000000000001','30000000-0000-4000-8000-000000000002','70000000-0000-4000-8000-000000000001',12,false);
INSERT INTO public.historico_anos(id,escola_id,aluno_id,matricula_id,ano_letivo,media_geral)
 VALUES('80000000-0000-4000-8000-000000000002','20000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000002','30000000-0000-4000-8000-000000000002',2025,12);
INSERT INTO public.documentos_emitidos VALUES('90000000-0000-4000-8000-000000000002','10000000-0000-4000-8000-000000000002','20000000-0000-4000-8000-000000000001',1);
GRANT SELECT,INSERT,UPDATE ON public.alunos,public.matriculas,public.mensalidades,public.notas,public.pagamentos,public.pagamento_intents,public.historico_anos,public.historico_disciplinas,public.documentos_emitidos TO authenticated,service_role;
