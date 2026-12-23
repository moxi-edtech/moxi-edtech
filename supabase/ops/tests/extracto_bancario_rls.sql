-- Regressão em base DESCARTÁVEL (nunca remota). A partir da raiz do repositório:
--   createdb ext_test && psql -d ext_test -v ON_ERROR_STOP=1 -f supabase/ops/tests/extracto_bancario_rls.sql
-- Fixture mínima: papéis e sessão reduzidos ao que a migração usa.
\set ON_ERROR_STOP 1
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='anon') THEN CREATE ROLE anon; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='authenticated') THEN CREATE ROLE authenticated; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='service_role') THEN CREATE ROLE service_role; END IF;
END $$;
CREATE SCHEMA auth; GRANT USAGE ON SCHEMA auth TO authenticated;
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('test.uid', true),'')::uuid $$;
CREATE TABLE escola_users (escola_id uuid, user_id uuid, papel text);
CREATE FUNCTION public.current_tenant_escola_id() RETURNS uuid LANGUAGE sql STABLE SECURITY DEFINER AS $$ SELECT escola_id FROM public.escola_users WHERE user_id=auth.uid() LIMIT 1 $$;
CREATE FUNCTION public.user_has_role_in_school(p_escola_id uuid, p_roles text[]) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER AS
$$ SELECT EXISTS (SELECT 1 FROM public.escola_users WHERE escola_id=p_escola_id AND user_id=auth.uid() AND papel=ANY(p_roles)) $$;
CREATE TABLE alunos (id uuid, escola_id uuid, nome text, bi_numero text, telefone_responsavel text);
CREATE TABLE turmas (id uuid, nome text);
CREATE TABLE matriculas (aluno_id uuid, escola_id uuid, turma_id uuid, status text);
CREATE TABLE mensalidades (id uuid, aluno_id uuid, escola_id uuid, mes_referencia int, ano_referencia int, valor numeric, status text, data_vencimento date);
CREATE TABLE audit_logs (escola_id uuid, actor_id uuid, action text, entity text, entity_id text, portal text, details jsonb);
CREATE TABLE financeiro_transacoes_importadas (id uuid DEFAULT gen_random_uuid(), escola_id uuid, import_id uuid, referencia text, valor numeric, status text DEFAULT 'pendente', match_confianca int, aluno_match_details jsonb, updated_at timestamptz);
ALTER TABLE financeiro_transacoes_importadas ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Can view own school transactions" ON financeiro_transacoes_importadas FOR SELECT TO authenticated USING (escola_id = current_tenant_escola_id());
GRANT ALL ON financeiro_transacoes_importadas TO authenticated;

\ir ../../migrations/20280326000500_extracto_bancario_por_papel.sql

\set A '''aaaaaaaa-0000-0000-0000-000000000000'''
\set B '''bbbbbbbb-0000-0000-0000-000000000000'''
\set SEC '''aaaaaaaa-0000-0000-0000-000000000001'''
\set PROF '''aaaaaaaa-0000-0000-0000-000000000002'''
\set DIR '''aaaaaaaa-0000-0000-0000-000000000003'''
\set FINB '''bbbbbbbb-0000-0000-0000-000000000001'''
\set AL '''aaaaaaaa-0000-0000-0000-0000000000a1'''
INSERT INTO escola_users VALUES (:A,:SEC,'secretaria'),(:A,:PROF,'professor'),(:A,:DIR,'diretor'),(:B,:FINB,'financeiro');
INSERT INTO alunos VALUES (:AL,:A,'Aluno','BI1',NULL);
INSERT INTO mensalidades VALUES (gen_random_uuid(),:AL,:A,10,2026,100,'pendente','2026-10-05'),(gen_random_uuid(),:AL,:A,9,2026,100,'pendente','2026-09-05');
INSERT INTO financeiro_transacoes_importadas(escola_id,referencia,valor) VALUES (:A,'BI1',100),(:B,'X',5);

CREATE FUNCTION pg_temp.check(ok boolean, msg text) RETURNS void LANGUAGE plpgsql AS
$$ BEGIN IF ok IS NOT TRUE THEN RAISE EXCEPTION 'FALHOU: %', msg; END IF; RAISE NOTICE 'ok: %', msg; END $$;
CREATE FUNCTION pg_temp.codigo(q text) RETURNS text LANGUAGE plpgsql AS $$ DECLARE n int; BEGIN EXECUTE q; GET DIAGNOSTICS n = ROW_COUNT; RETURN n::text; EXCEPTION WHEN OTHERS THEN RETURN SQLSTATE; END $$;

SET ROLE authenticated;
SELECT set_config('test.uid',:PROF,false);
SELECT pg_temp.check((SELECT count(*) FROM financeiro_transacoes_importadas)=0,'professor não lê o extracto');
SELECT pg_temp.check(pg_temp.codigo('UPDATE financeiro_transacoes_importadas SET status=''ignorado''')='0','professor não altera');
SELECT pg_temp.check(pg_temp.codigo('DELETE FROM financeiro_transacoes_importadas')='0','professor não apaga');
SELECT pg_temp.check(pg_temp.codigo('INSERT INTO financeiro_transacoes_importadas(escola_id,valor) VALUES (''aaaaaaaa-0000-0000-0000-000000000000'',1)')='42501','professor não insere');
SELECT pg_temp.check(pg_temp.codigo('SELECT conciliar_transacoes_auto_match(''aaaaaaaa-0000-0000-0000-000000000000'')')='42501','professor não pede sugestões');
SELECT set_config('test.uid',:DIR,false);
SELECT pg_temp.check((SELECT count(*) FROM financeiro_transacoes_importadas)=1,'diretor lê o extracto da sua escola');
SELECT pg_temp.check(pg_temp.codigo('UPDATE financeiro_transacoes_importadas SET status=''ignorado''')='0','diretor não altera');
SELECT set_config('test.uid',:FINB,false);
SELECT pg_temp.check((SELECT count(*)=1 AND bool_and(escola_id=:B) FROM financeiro_transacoes_importadas),'financeiro da escola B só lê a sua');
SELECT pg_temp.check(pg_temp.codigo('SELECT conciliar_transacoes_auto_match(''aaaaaaaa-0000-0000-0000-000000000000'')')='42501','financeiro da escola B não mexe na escola A');
SELECT set_config('test.uid','',false);
SELECT pg_temp.check(pg_temp.codigo('SELECT conciliar_transacoes_auto_match(''aaaaaaaa-0000-0000-0000-000000000000'')')='42501','sem sessão é recusado');
SELECT set_config('test.uid',:SEC,false);
SELECT pg_temp.check((conciliar_transacoes_auto_match(:A)->>'matched_count')='1','secretaria obtém sugestões');
SELECT pg_temp.check((SELECT match_confianca=95 AND aluno_match_details#>>'{mensalidadesPendentes,0,mes}'='9' FROM financeiro_transacoes_importadas),'sugestão traz a propina mais antiga primeiro');
SELECT pg_temp.check(pg_temp.codigo('INSERT INTO financeiro_transacoes_importadas(escola_id,valor) VALUES (''aaaaaaaa-0000-0000-0000-000000000000'',1)')='1','secretaria importa');
SELECT pg_temp.check(pg_temp.codigo('INSERT INTO financeiro_transacoes_importadas(escola_id,valor) VALUES (''bbbbbbbb-0000-0000-0000-000000000000'',1)')='42501','secretaria não importa para outra escola');
RESET ROLE;
SELECT pg_temp.check(NOT has_function_privilege('anon','conciliar_transacoes_auto_match(uuid,uuid)','execute'),'anon sem EXECUTE');
