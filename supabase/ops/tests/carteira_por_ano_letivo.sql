-- Ensaio numa base local vazia, com dados sintéticos. Nunca correr numa base real.
-- psql -v ON_ERROR_STOP=1 -d <base descartável> -f carteira_por_ano_letivo.sql
\set ON_ERROR_STOP on
DO $$ BEGIN
  IF to_regclass('public.matriculas') IS NOT NULL THEN RAISE EXCEPTION 'a base não está vazia'; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='anon') THEN CREATE ROLE anon; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='authenticated') THEN CREATE ROLE authenticated; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='service_role') THEN CREATE ROLE service_role; END IF;
END $$;
CREATE SCHEMA auth; CREATE SCHEMA internal;
GRANT USAGE ON SCHEMA auth TO authenticated;
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('t.uid', true), '')::uuid $$;
CREATE FUNCTION auth.role() RETURNS text LANGUAGE sql STABLE AS $$ SELECT 'authenticated'::text $$;
CREATE TABLE matriculas(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), escola_id uuid, aluno_id uuid, turma_id uuid, ano_letivo int, numero_matricula text, status text, ativo boolean, updated_at timestamptz DEFAULT now());
CREATE TABLE mensalidades(escola_id uuid, aluno_id uuid, ano_letivo text, status text, valor_previsto numeric, valor numeric, valor_pago_total numeric, data_vencimento date);
CREATE TABLE alunos(id uuid, escola_id uuid, nome_completo text, nome text, responsavel text, telefone_responsavel text);
CREATE TABLE turmas(id uuid, escola_id uuid, nome text, classe_id uuid, curso_id uuid);
CREATE TABLE classes(id uuid, escola_id uuid, nome text, curso_id uuid);
CREATE TABLE cursos(id uuid, escola_id uuid, nome text);
CREATE TABLE financeiro_cobranca_cases(escola_id uuid, aluno_id uuid, status_operacional text, UNIQUE (escola_id, aluno_id));
CREATE TABLE escola_users(escola_id uuid, user_id uuid, papel text);
CREATE FUNCTION pode_consultar_financeiro(p uuid) RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT EXISTS (SELECT 1 FROM public.escola_users WHERE escola_id = p AND user_id = auth.uid() AND papel = 'financeiro') $$;
-- Estado anterior mínimo, para a migração o substituir.
CREATE MATERIALIZED VIEW internal.mv_financeiro_carteira_alunos AS SELECT 1 x;
CREATE FUNCTION get_financeiro_carteira_alunos_for_current_user() RETURNS TABLE(x int) LANGUAGE sql AS 'SELECT 1';
CREATE VIEW vw_financeiro_carteira_alunos AS SELECT * FROM get_financeiro_carteira_alunos_for_current_user();

\set e '\'00000000-0000-0000-0000-0000000000e1\''
\set f '\'00000000-0000-0000-0000-0000000000e2\''
INSERT INTO alunos SELECT ('00000000-0000-0000-0000-00000000000'||n)::uuid, :e, 'Aluno '||n, null, 'Enc', '9' FROM generate_series(1,5) n;
INSERT INTO alunos VALUES ('00000000-0000-0000-0000-000000000009', :f, 'Outra escola', null, null, null);
INSERT INTO matriculas(escola_id, aluno_id, ano_letivo, status, ativo) VALUES
 (:e,'00000000-0000-0000-0000-000000000001',2025,'concluido',false),(:e,'00000000-0000-0000-0000-000000000001',2026,'ativo',true),
 (:e,'00000000-0000-0000-0000-000000000002',2025,'concluido',false),
 (:e,'00000000-0000-0000-0000-000000000003',2025,'concluido',false),
 (:e,'00000000-0000-0000-0000-000000000004',2026,'anulado',false),(:e,'00000000-0000-0000-0000-000000000004',2026,'ativo',true),
 (:e,'00000000-0000-0000-0000-000000000005',2026,'ativo',true),
 (:f,'00000000-0000-0000-0000-000000000009',2026,'ativo',true);
INSERT INTO mensalidades VALUES
 (:e,'00000000-0000-0000-0000-000000000001','2025','pendente',100,null,40,current_date-60),
 (:e,'00000000-0000-0000-0000-000000000001','2026','pago',100,null,100,current_date-10),
 (:e,'00000000-0000-0000-0000-000000000002','2025','pago_parcial',100,null,10,current_date-40),
 (:e,'00000000-0000-0000-0000-000000000003','2025','pago',100,null,100,current_date-40),
 (:e,'00000000-0000-0000-0000-000000000004','2026','pendente',100,null,0,current_date-5),
 (:f,'00000000-0000-0000-0000-000000000009','2026','pendente',100,null,0,current_date-5);
INSERT INTO financeiro_cobranca_cases VALUES (:e,'00000000-0000-0000-0000-000000000002','promessa');
INSERT INTO escola_users VALUES (:e,'00000000-0000-0000-0000-0000000000a1','financeiro'),(:e,'00000000-0000-0000-0000-0000000000a2','professor');

\ir ../../migrations/20280326000860_carteira_por_ano_letivo.sql

REFRESH MATERIALIZED VIEW CONCURRENTLY internal.mv_financeiro_carteira_alunos;
SET ROLE authenticated;
SET t.uid = '00000000-0000-0000-0000-0000000000a1';
DO $$ DECLARE r text; BEGIN
  SELECT string_agg(right(aluno_id::text,1)||':'||ano_letivo||':'||status_financeiro||':'||valor_em_atraso||':'||situacao, ' ' ORDER BY aluno_id, ano_letivo) INTO r FROM vw_financeiro_carteira_alunos;
  ASSERT r = '1:2025:atrasado:60:novo 1:2026:regular:0:novo 2:2025:atrasado:90:promessa 4:2026:atrasado:100:novo 5:2026:sem_lancamentos:0:novo', r;
END $$;
SET t.uid = '00000000-0000-0000-0000-0000000000a2';
DO $$ BEGIN ASSERT (SELECT count(*) FROM vw_financeiro_carteira_alunos) = 0, 'professor não vê dívidas'; END $$;
RESET ROLE;
DO $$ BEGIN
  ASSERT NOT has_table_privilege('anon','public.vw_financeiro_carteira_alunos','SELECT');
  ASSERT NOT has_table_privilege('authenticated','internal.mv_financeiro_carteira_alunos','SELECT');
  ASSERT NOT has_function_privilege('anon','public.get_financeiro_carteira_alunos_for_current_user()','EXECUTE');
  RAISE NOTICE 'OK';
END $$;
