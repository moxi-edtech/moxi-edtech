-- Regressão em base DESCARTÁVEL (nunca remota). A partir da raiz do repositório:
--   createdb imp_test && psql -d imp_test -v ON_ERROR_STOP=1 -f supabase/ops/tests/importar_extracto_atomico.sql
\set ON_ERROR_STOP 1
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='anon') THEN CREATE ROLE anon; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='authenticated') THEN CREATE ROLE authenticated; END IF;
END $$;
CREATE SCHEMA auth; GRANT USAGE ON SCHEMA auth TO authenticated;
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('test.uid', true),'')::uuid $$;
CREATE TABLE escola_users (escola_id uuid, user_id uuid, papel text);
CREATE FUNCTION public.current_tenant_escola_id() RETURNS uuid LANGUAGE sql STABLE SECURITY DEFINER AS $$ SELECT escola_id FROM public.escola_users WHERE user_id=auth.uid() LIMIT 1 $$;
CREATE FUNCTION public.user_has_role_in_school(e uuid, p text[]) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER AS
$$ SELECT EXISTS (SELECT 1 FROM public.escola_users WHERE escola_id=e AND user_id=auth.uid() AND papel=ANY(p)) $$;
CREATE FUNCTION public.klasse_auth_session_live() RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT true $$;
CREATE SCHEMA klasse_private; GRANT USAGE ON SCHEMA klasse_private TO authenticated;
CREATE FUNCTION klasse_private.is_pedagogical_principal() RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT false $$;
CREATE FUNCTION klasse_private.pedagogical_domain_restricted(uuid) RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT true $$;
CREATE TABLE escolas (id uuid PRIMARY KEY);
CREATE TABLE audit_logs (escola_id uuid, actor_id uuid, action text, entity text, entity_id text, portal text, details jsonb);
CREATE TABLE conciliacao_uploads (id uuid PRIMARY KEY, escola_id uuid NOT NULL, file_name text NOT NULL, file_path text NOT NULL, file_size_kb int, banco text, conta text, status text, uploaded_by uuid, processed_at timestamptz);
CREATE TABLE financeiro_transacoes_importadas (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), escola_id uuid NOT NULL, import_id uuid, chave_movimento text, data date NOT NULL, descricao text, referencia text, valor numeric NOT NULL, tipo text NOT NULL, banco text NOT NULL, conta text, status text NOT NULL, match_confianca int, raw_data jsonb);
CREATE UNIQUE INDEX ON financeiro_transacoes_importadas (escola_id, chave_movimento);
ALTER TABLE financeiro_transacoes_importadas ENABLE ROW LEVEL SECURITY;
CREATE POLICY t ON financeiro_transacoes_importadas TO authenticated USING (escola_id = current_tenant_escola_id());
GRANT ALL ON ALL TABLES IN SCHEMA public TO authenticated;

\ir ../../migrations/20280326000700_importar_extracto_atomico.sql

\set A '''aaaaaaaa-0000-0000-0000-000000000000'''
\set B '''bbbbbbbb-0000-0000-0000-000000000000'''
INSERT INTO escolas VALUES (:A),(:B);
INSERT INTO escola_users VALUES (:A,'aaaaaaaa-0000-0000-0000-000000000001','secretaria'),(:A,'aaaaaaaa-0000-0000-0000-000000000002','diretor'),(:B,'bbbbbbbb-0000-0000-0000-000000000001','financeiro');

CREATE FUNCTION pg_temp.check(ok boolean, msg text) RETURNS void LANGUAGE plpgsql AS
$$ BEGIN IF ok IS NOT TRUE THEN RAISE EXCEPTION 'FALHOU: %', msg; END IF; RAISE NOTICE 'ok: %', msg; END $$;
-- m(linha, valor, saldo): mesma data e descrição. i(ficheiro, movimentos): grava.
CREATE FUNCTION pg_temp.m(l int, v numeric, s numeric DEFAULT NULL) RETURNS jsonb LANGUAGE sql AS
$$ SELECT jsonb_build_object('linha',l,'data','2026-12-10','descricao','TRF PROPINA','referencia','','valor',v,'saldo',s) $$;
CREATE FUNCTION pg_temp.i(f text, ms jsonb, resp jsonb DEFAULT NULL, conta text DEFAULT '', banco text DEFAULT 'BAI', escola uuid DEFAULT 'aaaaaaaa-0000-0000-0000-000000000000') RETURNS jsonb LANGUAGE sql AS
$$ SELECT public.importar_extracto_bancario(escola, jsonb_build_object('sha256',encode(sha256(f::bytea),'hex'),'nome',f,'caminho',f,'tamanho_kb',1,'banco',banco,'conta',conta), ms, resp, true) $$;
CREATE FUNCTION pg_temp.n() RETURNS bigint LANGUAGE sql AS $$ SELECT count(*) FROM public.financeiro_transacoes_importadas $$;

SET ROLE authenticated;
SELECT set_config('test.uid','aaaaaaaa-0000-0000-0000-000000000001',false);

-- Crédito, débito e novo crédito voltam ao mesmo saldo.
SELECT pg_temp.check(pg_temp.i('f1', jsonb_build_array(pg_temp.m(2,25000,125000)))->>'importados'='1','primeiro crédito entra');
SELECT pg_temp.i('f2', jsonb_build_array(pg_temp.m(2,-25000,100000), pg_temp.m(3,25000,125000))) AS r \gset
SELECT pg_temp.check((:'r')::jsonb->>'ok'='false' AND (:'r')::jsonb#>>'{duvidas,0,linha}'='3' AND jsonb_array_length((:'r')::jsonb->'duvidas')=1 AND pg_temp.n()=1,'segundo crédito com o mesmo saldo é perguntado e nada é gravado');
SELECT pg_temp.check(pg_temp.i('f2', jsonb_build_array(pg_temp.m(2,-25000,100000), pg_temp.m(3,25000,125000)), jsonb_build_object('estado',(:'r')::jsonb->>'estado','novos','[3]'::jsonb))->>'importados'='2' AND pg_temp.n()=3,'confirmado como novo, entra');
SELECT pg_temp.check(pg_temp.i('f2', jsonb_build_array(pg_temp.m(2,-25000,100000), pg_temp.m(3,25000,125000)), jsonb_build_object('estado',(:'r')::jsonb->>'estado','novos','[3]'::jsonb)) = '{"ok":true,"importados":0,"repetidos":2}' AND pg_temp.n()=3,'repetir a mesma resposta não duplica');
SELECT pg_temp.check(pg_temp.i('f1', jsonb_build_array(pg_temp.m(2,25000,125000)))->>'repetidos'='1' AND pg_temp.n()=3,'o mesmo ficheiro não pergunta nem grava');

-- Sem saldo.
SELECT pg_temp.check(pg_temp.i('g1', jsonb_build_array(pg_temp.m(2,700), pg_temp.m(3,700)))->>'importados'='2','duas linhas iguais no mesmo ficheiro entram');
SELECT pg_temp.check(pg_temp.i('g1', jsonb_build_array(pg_temp.m(2,700), pg_temp.m(3,700)))->>'repetidos'='2','mesmo ficheiro sem saldo não pergunta');
SELECT pg_temp.check(jsonb_array_length(pg_temp.i('g2', jsonb_build_array(pg_temp.m(2,700,1), pg_temp.m(3,700,2), pg_temp.m(4,700,3)))->'duvidas')=2,'com e sem saldo comparam-se');

-- O mesmo conteúdo em contas diferentes são movimentos diferentes.
SELECT pg_temp.check(pg_temp.i('g1', jsonb_build_array(pg_temp.m(2,700), pg_temp.m(3,700)), NULL, '', 'BFA')->>'importados'='2','mesmo conteúdo noutro banco entra');
SELECT pg_temp.check(pg_temp.i('c1', jsonb_build_array(pg_temp.m(2,650)), NULL, '111-1')->>'importados'='1' AND pg_temp.i('c1', jsonb_build_array(pg_temp.m(2,650)), NULL, '222-2')->>'importados'='1','mesmo conteúdo noutra conta entra');
SELECT pg_temp.check(pg_temp.i('c1', jsonb_build_array(pg_temp.m(2,650)), NULL, '111 1')->>'repetidos'='1' AND pg_temp.i('c1', jsonb_build_array(pg_temp.m(2,650)), NULL, '222-2')->>'repetidos'='1','repetir em cada conta não duplica, escrita com ou sem traço');
SELECT pg_temp.check(pg_temp.i('c1', jsonb_build_array(pg_temp.m(2,650)))->>'ok'='false','mesmo conteúdo sem indicar a conta é perguntado');

-- Conta.
SELECT pg_temp.check(pg_temp.i('h1', jsonb_build_array(pg_temp.m(2,800)), NULL, '0001-22')->>'importados'='1','conta escrita com traço');
SELECT pg_temp.check(pg_temp.i('h2', jsonb_build_array(pg_temp.m(2,800)), NULL, '0001 22')->>'ok'='false','a mesma conta escrita de outra forma é comparada');
SELECT pg_temp.check(pg_temp.i('h3', jsonb_build_array(pg_temp.m(2,800)))->>'ok'='false','sem conta, é comparada');
SELECT pg_temp.check(pg_temp.i('h4', jsonb_build_array(pg_temp.m(2,800)), NULL, '999')->>'importados'='1','outra conta não é comparada');

-- Resposta desactualizada ou inválida.
SELECT pg_temp.i('k1', jsonb_build_array(pg_temp.m(2,900)));
SELECT pg_temp.i('k2', jsonb_build_array(pg_temp.m(2,900))) AS r \gset
SELECT pg_temp.i('k3', jsonb_build_array(pg_temp.m(2,900))) AS r3 \gset
SELECT pg_temp.i('k3', jsonb_build_array(pg_temp.m(2,900)), jsonb_build_object('estado',(:'r3')::jsonb->>'estado','novos','[2]'::jsonb));
SELECT pg_temp.check(pg_temp.i('k2', jsonb_build_array(pg_temp.m(2,900)), jsonb_build_object('estado',(:'r')::jsonb->>'estado','novos','[2]'::jsonb))->>'ok'='false','se algo mudou entretanto, volta a perguntar');
SELECT pg_temp.check(pg_temp.i('k2', jsonb_build_array(pg_temp.m(2,900)), jsonb_build_object('estado',(pg_temp.i('k2', jsonb_build_array(pg_temp.m(2,900))))->>'estado','novos','[]'::jsonb))->>'importados'='0','nenhum é novo');
SELECT pg_temp.check(pg_temp.i('k2', jsonb_build_array(pg_temp.m(2,900)))='{"ok":true,"importados":0,"repetidos":1}','a resposta «já existe» fica guardada e não se pergunta outra vez');
SELECT pg_temp.check(pg_temp.i('k2', jsonb_build_array(pg_temp.m(2,900)), NULL, '', 'BFA')->>'importados'='1','a resposta só vale para essa conta');
SELECT pg_temp.check(public.importar_extracto_bancario('aaaaaaaa-0000-0000-0000-000000000000', jsonb_build_object('sha256',encode(sha256('k9'),'hex'),'nome','k9','caminho','k9','banco','BAI'), jsonb_build_array(pg_temp.m(2,900)), jsonb_build_object('estado',pg_temp.i('k9', jsonb_build_array(pg_temp.m(2,900)))->>'estado','novos','[]'::jsonb), false)->>'ok'='true' AND pg_temp.i('k9', jsonb_build_array(pg_temp.m(2,900)))->>'ok'='false','comparar sem gravar não guarda a resposta');
SELECT pg_temp.i('k8', jsonb_build_array(pg_temp.m(2,900), pg_temp.m(3,900))) AS r8 \gset
SELECT pg_temp.check(pg_temp.i('k8', jsonb_build_array(pg_temp.m(2,900), pg_temp.m(3,900)), jsonb_build_object('estado',(:'r8')::jsonb->>'estado','novos','[3]'::jsonb))->>'importados'='1' AND pg_temp.i('k8', jsonb_build_array(pg_temp.m(2,900), pg_temp.m(3,900)))='{"ok":true,"importados":0,"repetidos":2}','resposta mista: a nova entra e nenhuma volta a ser perguntada');
DO $$ BEGIN PERFORM pg_temp.i('k9', jsonb_build_array(pg_temp.m(2,900)), jsonb_build_object('estado',(pg_temp.i('k9', jsonb_build_array(pg_temp.m(2,900))))->>'estado','novos','[77]'::jsonb)); RAISE EXCEPTION 'aceitou';
EXCEPTION WHEN invalid_parameter_value THEN RAISE NOTICE 'ok: escolha fora das dúvidas é recusada'; END $$;

-- Desfazer uma resposta dada por engano.
SELECT chave_movimento AS chave, pg_temp.n() AS antes FROM vw_financeiro_extracto_repetidos WHERE ficheiro='k2' \gset
SELECT pg_temp.check((SELECT data='2026-12-10' AND valor=900 AND banco='BAI' AND descricao='TRF PROPINA' FROM vw_financeiro_extracto_repetidos WHERE chave_movimento=:'chave'),'a escola vê o que marcou como repetido');
SELECT public.recuperar_movimento_repetido(:A, :'chave')->>'id' AS rid \gset
SELECT pg_temp.check(pg_temp.n()=:antes+1 AND (SELECT status='pendente' AND tipo='credito' AND valor=900 AND banco='BAI' FROM financeiro_transacoes_importadas WHERE id=:'rid'),'desfazer: o pagamento entra por conciliar');
SELECT pg_temp.check(NOT EXISTS (SELECT 1 FROM vw_financeiro_extracto_repetidos WHERE chave_movimento=:'chave'),'sai da lista de repetidos');
SELECT pg_temp.check(public.recuperar_movimento_repetido(:A, :'chave')->>'id'=:'rid' AND pg_temp.n()=:antes+1,'desfazer duas vezes não duplica');
SELECT pg_temp.check(pg_temp.i('k2', jsonb_build_array(pg_temp.m(2,900)))='{"ok":true,"importados":0,"repetidos":1}' AND pg_temp.n()=:antes+1,'importar outra vez o ficheiro não duplica nem pergunta');
SELECT pg_temp.check((SELECT count(*)=1 AND bool_and(actor_id=auth.uid() AND details->>'decidido_por' IS NOT NULL AND details->>'decidido_em' IS NOT NULL) FROM audit_logs WHERE action='CONCILIACAO_EXTRATO_REPETIDO_DESFEITO' AND entity_id=:'rid'),'fica registado quem desfez e quem tinha decidido');
DO $$ BEGIN PERFORM public.recuperar_movimento_repetido('aaaaaaaa-0000-0000-0000-000000000000','x'); RAISE EXCEPTION 'aceitou'; EXCEPTION WHEN no_data_found THEN RAISE NOTICE 'ok: chave desconhecida é recusada'; END $$;
SELECT chave_movimento AS outra FROM vw_financeiro_extracto_repetidos LIMIT 1 \gset

-- Permissões.
SELECT set_config('test.uid','aaaaaaaa-0000-0000-0000-000000000002',false);
DO $$ BEGIN PERFORM pg_temp.i('p1', jsonb_build_array(pg_temp.m(2,1))); RAISE EXCEPTION 'aceitou'; EXCEPTION WHEN insufficient_privilege THEN RAISE NOTICE 'ok: director recusado'; END $$;
SELECT set_config('test.uid','bbbbbbbb-0000-0000-0000-000000000001',false);
DO $$ BEGIN PERFORM pg_temp.i('p1', jsonb_build_array(pg_temp.m(2,1))); RAISE EXCEPTION 'aceitou'; EXCEPTION WHEN insufficient_privilege THEN RAISE NOTICE 'ok: outra escola recusada'; END $$;
SELECT pg_temp.check(NOT EXISTS (SELECT 1 FROM vw_financeiro_extracto_repetidos),'outra escola não vê os repetidos');
SELECT set_config('test.outra',:'outra',false);
DO $$ BEGIN PERFORM public.recuperar_movimento_repetido('aaaaaaaa-0000-0000-0000-000000000000',current_setting('test.outra')); RAISE EXCEPTION 'aceitou'; EXCEPTION WHEN insufficient_privilege THEN RAISE NOTICE 'ok: outra escola não desfaz'; END $$;
DO $$ BEGIN PERFORM public.recuperar_movimento_repetido('bbbbbbbb-0000-0000-0000-000000000000',current_setting('test.outra')); RAISE EXCEPTION 'aceitou'; EXCEPTION WHEN no_data_found THEN RAISE NOTICE 'ok: nem com a sua própria escola indicada'; END $$;
SELECT pg_temp.check(pg_temp.i('f1', jsonb_build_array(pg_temp.m(2,25000,125000)), NULL, '', 'BAI', :B)->>'importados'='1','a mesma transferência noutra escola não é comparada');
RESET ROLE;
SELECT pg_temp.check(NOT has_function_privilege('anon','public.importar_extracto_bancario(uuid,jsonb,jsonb,jsonb,boolean)','execute'),'anónimo sem acesso');
SELECT pg_temp.check(NOT has_function_privilege('anon','public.recuperar_movimento_repetido(uuid,text)','execute') AND NOT has_table_privilege('anon','vw_financeiro_extracto_repetidos','select'),'anónimo não vê nem desfaz repetidos');
SELECT pg_temp.check((SELECT count(*) FROM conciliacao_uploads)=(SELECT count(DISTINCT import_id) FROM financeiro_transacoes_importadas) AND (SELECT count(*) FROM audit_logs WHERE action IN ('CONCILIACAO_EXTRATO_UPLOAD','CONCILIACAO_EXTRATO_REPETIDO_DESFEITO'))=(SELECT count(*) FROM conciliacao_uploads),'um registo e uma auditoria por importação');
