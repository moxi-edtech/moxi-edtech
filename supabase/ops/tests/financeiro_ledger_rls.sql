-- Regressão da leitura de financeiro_ledger em base DESCARTÁVEL (nunca remota):
--   createdb ledger_test && psql -d ledger_test -v ON_ERROR_STOP=1 -f supabase/ops/tests/financeiro_ledger_rls.sql
-- portal_user_can_access_aluno é a função instalada. user_has_role_in_school,
-- current_tenant_escola_id e is_super_admin são versões reduzidas; as políticas
-- restritivas não são reproduzidas.
\set ON_ERROR_STOP 1
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='anon') THEN CREATE ROLE anon; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='authenticated') THEN CREATE ROLE authenticated; END IF;
END $$;
CREATE SCHEMA auth;
GRANT USAGE ON SCHEMA auth TO authenticated;
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('test.uid', true),'')::uuid $$;
CREATE FUNCTION auth.jwt() RETURNS jsonb LANGUAGE sql STABLE AS $$ SELECT jsonb_build_object('email', current_setting('test.email', true)) $$;
CREATE TABLE escola_users (escola_id uuid, user_id uuid, papel text);
CREATE TABLE alunos (id uuid PRIMARY KEY, escola_id uuid, profile_id uuid, usuario_auth_id uuid);
CREATE TABLE encarregados (id uuid PRIMARY KEY, email text);
CREATE TABLE aluno_encarregados (aluno_id uuid, encarregado_id uuid);
CREATE TABLE super_admins (user_id uuid);
CREATE TABLE financeiro_ledger (id bigserial PRIMARY KEY, escola_id uuid, aluno_id uuid, valor numeric);
CREATE INDEX ON financeiro_ledger (escola_id, aluno_id);
CREATE FUNCTION public.is_super_admin() RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER AS $$ SELECT EXISTS(SELECT 1 FROM public.super_admins WHERE user_id=auth.uid()) $$;
CREATE FUNCTION public.current_tenant_escola_id() RETURNS uuid LANGUAGE sql STABLE SECURITY DEFINER AS $$ SELECT escola_id FROM public.escola_users WHERE user_id=auth.uid() ORDER BY escola_id LIMIT 1 $$;
CREATE FUNCTION public.user_has_role_in_school(p_escola_id uuid, p_roles text[]) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER AS
$$ SELECT EXISTS (SELECT 1 FROM public.escola_users WHERE escola_id=p_escola_id AND user_id=auth.uid() AND papel=ANY(p_roles)) $$;
CREATE FUNCTION public.portal_user_can_access_aluno(p_aluno_id uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  SELECT EXISTS (SELECT 1 FROM public.alunos a WHERE a.id = p_aluno_id AND (a.profile_id = auth.uid() OR a.usuario_auth_id = auth.uid()))
  OR EXISTS (SELECT 1 FROM public.aluno_encarregados ae JOIN public.encarregados e ON e.id = ae.encarregado_id
    WHERE ae.aluno_id = p_aluno_id AND lower(e.email) = lower(auth.jwt() ->> 'email'));
$$;
ALTER TABLE escola_users ENABLE ROW LEVEL SECURITY;
CREATE POLICY own ON escola_users FOR SELECT TO authenticated USING (user_id = auth.uid());
ALTER TABLE financeiro_ledger ENABLE ROW LEVEL SECURITY;
-- Política instalada antes da migração.
CREATE POLICY financeiro_ledger_select ON financeiro_ledger FOR SELECT TO authenticated USING (
  (SELECT is_super_admin()) OR escola_id = (SELECT current_tenant_escola_id())
  OR EXISTS (SELECT 1 FROM escola_users eu WHERE eu.escola_id = financeiro_ledger.escola_id AND eu.user_id = (SELECT auth.uid())));
-- Política do histórico de migrações, com o nome antigo.
CREATE POLICY "Acesso Ledger por Escola" ON financeiro_ledger FOR ALL
  USING (escola_id IN (SELECT escola_id FROM escola_users WHERE user_id = auth.uid()));
GRANT SELECT ON escola_users, financeiro_ledger TO authenticated;
-- Trigger reduzido, com os direitos do chamador como no histórico de migrações.
CREATE TABLE pagamentos (escola_id uuid, aluno_id uuid, valor numeric);
CREATE FUNCTION public.fn_sync_financeiro_ledger() RETURNS trigger LANGUAGE plpgsql SET search_path = public AS
$$ BEGIN INSERT INTO public.financeiro_ledger(escola_id,aluno_id,valor) VALUES (NEW.escola_id,NEW.aluno_id,NEW.valor); RETURN NEW; END $$;
CREATE TRIGGER t AFTER INSERT ON pagamentos FOR EACH ROW EXECUTE FUNCTION public.fn_sync_financeiro_ledger();
GRANT INSERT ON pagamentos TO authenticated;

CREATE FUNCTION pg_temp.u(k int) RETURNS uuid LANGUAGE sql IMMUTABLE AS $$ SELECT ('00000000-0000-0000-0000-'||lpad(k::text,12,'0'))::uuid $$;
-- Escolas 1 e 2. Alunos: 101 e 102 na escola 1; 201 na escola 2.
INSERT INTO alunos VALUES (pg_temp.u(101),pg_temp.u(1),pg_temp.u(11),NULL),(pg_temp.u(102),pg_temp.u(1),NULL,pg_temp.u(12)),(pg_temp.u(201),pg_temp.u(2),NULL,NULL);
INSERT INTO encarregados VALUES (pg_temp.u(900),'Pai@x.ao');
INSERT INTO aluno_encarregados VALUES (pg_temp.u(101),pg_temp.u(900)),(pg_temp.u(201),pg_temp.u(900));
INSERT INTO super_admins VALUES (pg_temp.u(99));
INSERT INTO escola_users SELECT pg_temp.u(e),pg_temp.u(k),p FROM (VALUES
 (1,11,'aluno'),(1,12,'aluno'),(1,13,'encarregado'),(1,14,'professor'),(1,15,'diretor_pedagogico'),
 (1,20,'secretaria'),(1,21,'financeiro'),(1,22,'admin_financeiro'),(1,23,'admin_escola'),(1,24,'diretor'),
 (2,30,'financeiro'),(1,31,'professor'),(2,31,'financeiro')) v(e,k,p);
-- Escola 1: 2 linhas do aluno 101, 3 do 102. Escola 2: 4 do 201.
INSERT INTO financeiro_ledger(escola_id,aluno_id,valor)
SELECT pg_temp.u(e),pg_temp.u(a),1 FROM (VALUES (1,101,2),(1,102,3),(2,201,4)) v(e,a,n), generate_series(1,n);

CREATE FUNCTION pg_temp.vis(k int, em text DEFAULT '') RETURNS text LANGUAGE plpgsql AS $$
DECLARE r text; BEGIN
  PERFORM set_config('test.uid', CASE WHEN k=0 THEN '' ELSE pg_temp.u(k)::text END, true), set_config('test.email', em, true);
  SET LOCAL ROLE authenticated;
  SELECT coalesce(string_agg(t.a||':'||t.n, ',' ORDER BY t.a),'-') INTO r FROM (SELECT right(aluno_id::text,3) a, count(*) n FROM public.financeiro_ledger GROUP BY 1) t;
  RESET ROLE; RETURN r; END $$;
CREATE FUNCTION pg_temp.eq(got text, want text, msg text) RETURNS void LANGUAGE plpgsql AS
$$ BEGIN IF got IS DISTINCT FROM want THEN RAISE EXCEPTION 'FALHOU: % (obtido %, esperado %)', msg, got, want; END IF; RAISE NOTICE 'ok: %', msg; END $$;

SELECT pg_temp.eq(pg_temp.vis(14),'101:2,102:3','antes: professor lê toda a escola (falha reproduzida)');
SELECT pg_temp.eq(pg_temp.vis(11),'101:2,102:3','antes: aluno lê os colegas (falha reproduzida)');

\ir ../../migrations/20280326000300_financeiro_ledger_leitura_por_papel.sql

SELECT pg_temp.eq(pg_temp.vis(0),'-','sem sessão não lê');
SELECT pg_temp.eq(pg_temp.vis(14),'-','professor não lê');
SELECT pg_temp.eq(pg_temp.vis(15),'-','director pedagógico não lê');
SELECT pg_temp.eq(pg_temp.vis(11),'101:2','aluno ligado por profile_id lê só o seu');
SELECT pg_temp.eq(pg_temp.vis(12),'102:3','aluno ligado por usuario_auth_id lê só o seu');
SELECT pg_temp.eq(pg_temp.vis(13,'pai@x.ao'),'101:2','encarregado lê o educando da sua escola e não ganha acesso a outra');
SELECT pg_temp.eq(pg_temp.vis(13,'outro@x.ao'),'-','encarregado sem ligação não lê');
SELECT pg_temp.eq(pg_temp.vis(20),'101:2,102:3','secretaria lê a escola');
SELECT pg_temp.eq(pg_temp.vis(21),'101:2,102:3','financeiro lê a escola');
SELECT pg_temp.eq(pg_temp.vis(22),'101:2,102:3','admin_financeiro lê a escola');
SELECT pg_temp.eq(pg_temp.vis(23),'101:2,102:3','admin_escola lê a escola');
SELECT pg_temp.eq(pg_temp.vis(24),'101:2,102:3','director lê a escola');
SELECT pg_temp.eq(pg_temp.vis(30),'201:4','financeiro da escola 2 não lê a escola 1');
SELECT pg_temp.eq(pg_temp.vis(31),'201:4','papel conta por escola: professor na 1, financeiro na 2');
SELECT pg_temp.eq(pg_temp.vis(99),'101:2,102:3,201:4','super admin mantém acesso');
SELECT pg_temp.eq((SELECT string_agg(policyname||'/'||cmd,',') FROM pg_policies WHERE tablename='financeiro_ledger'),'financeiro_ledger_select/SELECT','fica uma só política permissiva, apenas de leitura');

DO $$ BEGIN
  PERFORM set_config('test.uid', pg_temp.u(20)::text, true);
  SET LOCAL ROLE authenticated;
  INSERT INTO public.pagamentos VALUES (pg_temp.u(1), pg_temp.u(101), 5);
  BEGIN
    INSERT INTO public.financeiro_ledger(escola_id,aluno_id,valor) VALUES (pg_temp.u(1), pg_temp.u(101), 5);
    RAISE EXCEPTION 'FALHOU: escrita directa no ledger foi aceite';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  RESET ROLE;
END $$;
SELECT pg_temp.eq(pg_temp.vis(20),'101:3,102:3','trigger continua a gravar e a escrita directa é recusada');
