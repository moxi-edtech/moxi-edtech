-- Regressão em base DESCARTÁVEL (nunca remota). A partir da raiz do repositório:
--   createdb funcoes_test && psql -d funcoes_test -v ON_ERROR_STOP=1 -f supabase/ops/tests/autorizacao_funcoes_internas.sql
\set ON_ERROR_STOP 1
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='anon') THEN CREATE ROLE anon; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='authenticated') THEN CREATE ROLE authenticated; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='service_role') THEN CREATE ROLE service_role BYPASSRLS; END IF;
END $$;
-- Sessão simulada: test.uid, test.escola (activa), test.vinculo, test.papel, test.sessao.
CREATE SCHEMA auth; GRANT USAGE ON SCHEMA auth TO authenticated;
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('test.uid',true),'')::uuid $$;
CREATE FUNCTION current_tenant_escola_id() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('test.escola',true),'')::uuid $$;
CREATE FUNCTION klasse_auth_session_live() RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT coalesce(current_setting('test.sessao',true),'')='viva' $$;
CREATE FUNCTION user_has_role_in_school(e uuid, p text[]) RETURNS boolean LANGUAGE sql STABLE AS
$$ SELECT current_setting('test.papel',true)='super_admin' OR (e::text=current_setting('test.vinculo',true) AND current_setting('test.papel',true)=ANY(p)) $$;

CREATE TYPE notificacao_prioridade AS ENUM ('info');
CREATE TABLE notificacoes (destinatario_id uuid);
CREATE FUNCTION inserir_notificacao(uuid, uuid, d uuid, text, text, notificacao_prioridade, text, text) RETURNS void LANGUAGE sql SECURITY DEFINER AS $$ INSERT INTO public.notificacoes VALUES (d) $$;
CREATE FUNCTION update_escola_slug(uuid, text) RETURNS void LANGUAGE sql SECURITY DEFINER AS $$ SELECT $$;
CREATE FUNCTION matricular_lista_alunos(uuid, uuid, integer, uuid[]) RETURNS json LANGUAGE sql SECURITY DEFINER AS $$ SELECT '{}'::json $$;
-- Como os triggers de eventos reais: SECURITY DEFINER do mesmo dono.
CREATE TABLE eventos (id uuid); GRANT INSERT ON eventos TO authenticated;
CREATE FUNCTION ev() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER AS $$ BEGIN PERFORM public.inserir_notificacao(NULL,NULL,NEW.id,'t','c','info',NULL,NULL); RETURN NEW; END $$;
CREATE TRIGGER ev AFTER INSERT ON eventos FOR EACH ROW EXECUTE FUNCTION ev();

CREATE TABLE cursos (id uuid, escola_id uuid);
CREATE TABLE professores (id uuid, escola_id uuid, profile_id uuid);
CREATE TABLE curso_professor_responsavel (escola_id uuid, curso_id uuid, professor_id uuid, created_by uuid, updated_by uuid, updated_at timestamptz DEFAULT now(),
  CONSTRAINT curso_professor_responsavel_pkey PRIMARY KEY (escola_id, curso_id));
CREATE TABLE documentos_sequencia (escola_id uuid PRIMARY KEY, ultimo_numero int, updated_at timestamptz DEFAULT now());
ALTER TABLE documentos_sequencia ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_select ON documentos_sequencia FOR SELECT TO authenticated USING (escola_id = current_tenant_escola_id());
CREATE POLICY tenant_write ON documentos_sequencia FOR INSERT TO authenticated WITH CHECK (escola_id = current_tenant_escola_id());
CREATE POLICY tenant_update ON documentos_sequencia FOR UPDATE TO authenticated USING (escola_id = current_tenant_escola_id());
CREATE POLICY klasse_live_session_guard ON documentos_sequencia AS RESTRICTIVE TO authenticated USING (klasse_auth_session_live()) WITH CHECK (klasse_auth_session_live());
GRANT SELECT, INSERT, UPDATE ON documentos_sequencia TO authenticated, service_role;

\ir ../../migrations/20280326000910_autorizacao_funcoes_internas.sql

-- Como a declaração pedida pelo aluno e os recibos automáticos.
CREATE FUNCTION documento_do_aluno(e uuid) RETURNS int LANGUAGE sql SECURITY DEFINER AS $$ SELECT public.next_documento_numero(e) $$;
INSERT INTO cursos VALUES ('c0000000-0000-0000-0000-00000000000a','aaaaaaaa-0000-0000-0000-000000000000'),('c0000000-0000-0000-0000-00000000000b','bbbbbbbb-0000-0000-0000-000000000000');
INSERT INTO professores VALUES ('d0000000-0000-0000-0000-00000000000a','aaaaaaaa-0000-0000-0000-000000000000','e0000000-0000-0000-0000-00000000000a'),('d0000000-0000-0000-0000-00000000000b','bbbbbbbb-0000-0000-0000-000000000000','e0000000-0000-0000-0000-00000000000b');

CREATE FUNCTION pg_temp.check(ok boolean, msg text) RETURNS void LANGUAGE plpgsql AS
$$ BEGIN IF ok IS NOT TRUE THEN RAISE EXCEPTION 'FALHOU: %', msg; END IF; RAISE NOTICE 'ok: %', msg; END $$;
CREATE FUNCTION pg_temp.sessao(papel text, activa text, vinculo text, viva text DEFAULT 'viva', uid text DEFAULT 'f0000000-0000-0000-0000-000000000001') RETURNS void LANGUAGE sql AS
$$ SELECT set_config('test.papel',papel,false), set_config('test.escola',activa,false), set_config('test.vinculo',vinculo,false), set_config('test.sessao',viva,false), set_config('test.uid',uid,false) $$;
-- true se correu, false se recusado por permissão.
CREATE FUNCTION pg_temp.corre(q text) RETURNS boolean LANGUAGE plpgsql AS
$$ BEGIN EXECUTE q; RETURN true; EXCEPTION WHEN insufficient_privilege THEN RETURN false; END $$;
\set A '''aaaaaaaa-0000-0000-0000-000000000000'''
\set B '''bbbbbbbb-0000-0000-0000-000000000000'''
CREATE FUNCTION pg_temp.resp(s text) RETURNS text LANGUAGE sql AS
$$ SELECT format('SELECT * FROM public.set_curso_professor_responsavel(%L,%L,%L,%L)', repeat(s,8)||'-0000-0000-0000-000000000000','c0000000-0000-0000-0000-00000000000'||s,'d0000000-0000-0000-0000-00000000000'||s,'f0000000-0000-0000-0000-0000000000ff') $$;
SET ROLE authenticated;

-- Funções sem uso na aplicação.
SELECT pg_temp.sessao('admin', :A, :A);
SELECT pg_temp.check(NOT pg_temp.corre($q$SELECT public.inserir_notificacao(NULL,NULL,NULL,'t','c','info',NULL,NULL)$q$), 'aviso directo recusado');
SELECT pg_temp.check(NOT pg_temp.corre($q$SELECT public.update_escola_slug(NULL,'x')$q$), 'endereço da escola recusado');
SELECT pg_temp.check(NOT pg_temp.corre($q$SELECT public.matricular_lista_alunos(NULL,NULL,2026,'{}')$q$), 'matrícula em lista recusada');
INSERT INTO eventos VALUES ('f0000000-0000-0000-0000-000000000009');
RESET ROLE;
SELECT pg_temp.check((SELECT count(*) FROM notificacoes)=1, 'os avisos dos eventos continuam');
SET ROLE authenticated;

-- Professor responsável.
SELECT pg_temp.sessao(p, :A, :A), pg_temp.check(pg_temp.corre(pg_temp.resp('a')), p||' define na própria escola'), pg_temp.check(NOT pg_temp.corre(pg_temp.resp('b')), p||' recusado noutra escola')
FROM unnest(ARRAY['admin_escola','admin','staff_admin','admin_financeiro','admin_secretaria','diretor','diretor_pedagogico']) p;
SELECT pg_temp.sessao(p, :A, :A), pg_temp.check(NOT pg_temp.corre(pg_temp.resp('a')), p||' não define') FROM unnest(ARRAY['professor','aluno','secretaria','financeiro','']) p;
SELECT pg_temp.sessao('diretor', :A, :A, ''), pg_temp.check(NOT pg_temp.corre(pg_temp.resp('a')), 'sessão revogada não define');
SELECT pg_temp.sessao('super_admin', '', '', 'viva', ''), pg_temp.check(NOT pg_temp.corre(pg_temp.resp('a')), 'sem utilizador não define');
SELECT pg_temp.sessao('super_admin', '', ''), pg_temp.check(pg_temp.corre(pg_temp.resp('b')), 'Super Admin define');
RESET ROLE;
SELECT pg_temp.check(bool_and(created_by='f0000000-0000-0000-0000-000000000001' AND updated_by=created_by) AND count(*)=2, 'o autor é o da sessão') FROM curso_professor_responsavel;
SET ROLE authenticated;
SELECT pg_temp.sessao('diretor', :A, :A), pg_temp.check((SELECT professor_id IS NULL FROM set_curso_professor_responsavel(:A,'c0000000-0000-0000-0000-00000000000a',NULL)), 'retirar o professor funciona');

-- Numeração.
SELECT pg_temp.sessao(p, :A, :A), pg_temp.check(next_documento_numero(:A)=n, p||' recebe o número '||n)
FROM unnest(ARRAY['admin','staff_admin','admin_escola','admin_financeiro','admin_secretaria','admin_secretario','diretor','diretor_pedagogico','secretaria','secretaria_financeiro','financeiro']) WITH ORDINALITY u(p,n);
SELECT pg_temp.sessao('secretaria', :A, :A), pg_temp.check(NOT pg_temp.corre('SELECT public.next_documento_numero(''bbbbbbbb-0000-0000-0000-000000000000'')'), 'secretaria recusada noutra escola');
SELECT pg_temp.sessao('secretaria', :A, :A, ''), pg_temp.check(NOT pg_temp.corre('SELECT public.next_documento_numero(''aaaaaaaa-0000-0000-0000-000000000000'')'), 'sessão revogada não gasta números');
SELECT pg_temp.sessao(p, :A, :A), pg_temp.check(NOT pg_temp.corre('SELECT public.next_documento_numero(''aaaaaaaa-0000-0000-0000-000000000000'')'), p||' não gasta números') FROM unnest(ARRAY['professor','aluno']) p;
SELECT pg_temp.sessao('aluno', :A, :A);
WITH u AS (UPDATE documentos_sequencia SET ultimo_numero=999 RETURNING 1) SELECT pg_temp.check(count(*)=0, 'aluno não altera a tabela') FROM u;
SELECT pg_temp.check(documento_do_aluno(:A)=12, 'o documento pedido pelo aluno continua a ter número');
RESET ROLE;
SELECT pg_temp.sessao('', '', '', '', '');
SELECT pg_temp.check(documento_do_aluno(:A)=13, 'o recibo automático, sem sessão, continua a ter número');
SET ROLE service_role;
SELECT pg_temp.check(next_documento_numero(:B)=1, 'o servidor continua a numerar');
RESET ROLE;
SELECT pg_temp.check(NOT has_function_privilege('anon',f,'execute'), 'anónimo sem acesso: '||f) FROM unnest(ARRAY[
  'inserir_notificacao(uuid,uuid,uuid,text,text,notificacao_prioridade,text,text)','update_escola_slug(uuid,text)','matricular_lista_alunos(uuid,uuid,integer,uuid[])',
  'set_curso_professor_responsavel(uuid,uuid,uuid,uuid)','next_documento_numero(uuid)']) f;
