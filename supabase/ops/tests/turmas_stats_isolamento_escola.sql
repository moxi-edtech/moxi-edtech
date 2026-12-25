-- Regressão em base DESCARTÁVEL (nunca remota). A partir da raiz do repositório:
--   createdb stats_test && psql -d stats_test -v ON_ERROR_STOP=1 -f supabase/ops/tests/turmas_stats_isolamento_escola.sql
\set ON_ERROR_STOP 1
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='anon') THEN CREATE ROLE anon; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='authenticated') THEN CREATE ROLE authenticated; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='service_role') THEN CREATE ROLE service_role; END IF;
END $$;
-- Sessão simulada: test.escola (activa), test.papel, test.sessao, test.polo.
CREATE FUNCTION current_tenant_escola_id() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('test.escola',true),'')::uuid $$;
CREATE FUNCTION is_super_admin() RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT coalesce(current_setting('test.papel',true),'')='super_admin' $$;
CREATE FUNCTION klasse_auth_session_live() RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT coalesce(current_setting('test.sessao',true),'')='viva' $$;
CREATE FUNCTION user_has_role_in_school(e uuid, p text[]) RETURNS boolean LANGUAGE sql STABLE AS
$$ SELECT public.is_super_admin() OR (e::text = ANY (string_to_array(current_setting('test.vinculos',true),',')) AND current_setting('test.papel',true)=ANY(p)) $$;
CREATE SCHEMA cc_security;
CREATE FUNCTION cc_security.allowed_turma(uuid, t uuid, integer) RETURNS boolean LANGUAGE sql STABLE AS
$$ SELECT coalesce(current_setting('test.polo',true),'')='' OR t::text=current_setting('test.polo') $$;
CREATE TABLE periodos_letivos (id uuid, escola_id uuid, data_inicio date, data_fim date);
CREATE TABLE turmas (id uuid, escola_id uuid, turno text, ano_letivo int);
CREATE TABLE frequencia_status_periodo (escola_id uuid, turma_id uuid, periodo_letivo_id uuid, percentual_presenca numeric, abaixo_minimo boolean);
CREATE TABLE aggregates_pedagogico (escola_id uuid, turma_id uuid, periodo_letivo_id uuid, disciplina_id uuid, media_geral numeric);
CREATE TABLE horario_slots (id uuid, escola_id uuid, turno_id text, dia_semana int, inicio time, fim time, retired_at timestamptz);
CREATE TABLE horario_versoes (id uuid, turma_id uuid, status text);
CREATE TABLE quadro_horarios (id uuid, escola_id uuid, slot_id uuid, versao_id uuid, professor_id uuid);
CREATE TABLE candidaturas (escola_id uuid, turma_preferencial_id uuid, status text);

\ir ../../migrations/20280326000900_turmas_stats_isolamento_escola.sql

INSERT INTO turmas VALUES
  ('a1000000-0000-0000-0000-000000000000','aaaaaaaa-0000-0000-0000-000000000000','M',2026),
  ('a2000000-0000-0000-0000-000000000000','aaaaaaaa-0000-0000-0000-000000000000','M',2026),
  ('b1000000-0000-0000-0000-000000000000','bbbbbbbb-0000-0000-0000-000000000000','M',2026);
INSERT INTO aggregates_pedagogico VALUES
  ('aaaaaaaa-0000-0000-0000-000000000000','a1000000-0000-0000-0000-000000000000',NULL,gen_random_uuid(),14),
  ('aaaaaaaa-0000-0000-0000-000000000000','a1000000-0000-0000-0000-000000000000',NULL,gen_random_uuid(),10),
  ('bbbbbbbb-0000-0000-0000-000000000000','b1000000-0000-0000-0000-000000000000',NULL,gen_random_uuid(),17);
INSERT INTO frequencia_status_periodo VALUES
  ('aaaaaaaa-0000-0000-0000-000000000000','a1000000-0000-0000-0000-000000000000',NULL,80,false),
  ('aaaaaaaa-0000-0000-0000-000000000000','a1000000-0000-0000-0000-000000000000',NULL,40,true);
INSERT INTO candidaturas VALUES ('aaaaaaaa-0000-0000-0000-000000000000','a1000000-0000-0000-0000-000000000000','pendente');

CREATE FUNCTION pg_temp.check(ok boolean, msg text) RETURNS void LANGUAGE plpgsql AS
$$ BEGIN IF ok IS NOT TRUE THEN RAISE EXCEPTION 'FALHOU: %', msg; END IF; RAISE NOTICE 'ok: %', msg; END $$;
CREATE FUNCTION pg_temp.sessao(papel text, activa text, vinculos text, viva boolean DEFAULT true, polo text DEFAULT '') RETURNS void LANGUAGE sql AS
$$ SELECT set_config('test.papel',papel,false), set_config('test.escola',activa,false), set_config('test.vinculos',vinculos,false),
     set_config('test.sessao',CASE WHEN viva THEN 'viva' ELSE '' END,false), set_config('test.polo',polo,false) $$;
-- Turmas devolvidas, ou -1 se recusado.
CREATE FUNCTION pg_temp.ler(e uuid) RETURNS int LANGUAGE plpgsql AS
$$ DECLARE n int; BEGIN SELECT count(*) INTO n FROM public.get_turmas_pedagogico_stats(e); RETURN n;
   EXCEPTION WHEN insufficient_privilege THEN RETURN -1; END $$;
\set A '''aaaaaaaa-0000-0000-0000-000000000000'''
\set B '''bbbbbbbb-0000-0000-0000-000000000000'''
\set AB '''aaaaaaaa-0000-0000-0000-000000000000,bbbbbbbb-0000-0000-0000-000000000000'''
SET ROLE authenticated;

SELECT pg_temp.sessao(p, :A, :A), pg_temp.check(pg_temp.ler(:A)=2, p||' lê a própria escola'), pg_temp.check(pg_temp.ler(:B)=-1, p||' recusado noutra escola')
FROM unnest(ARRAY['admin','staff_admin','admin_escola','admin_financeiro','admin_secretaria','admin_secretario','diretor','diretor_pedagogico','secretaria','secretaria_financeiro','financeiro']) p;
SELECT pg_temp.sessao(p, :A, :A), pg_temp.check(pg_temp.ler(:A)=-1, p||' recusado'), pg_temp.check(pg_temp.ler(:B)=-1, p||' recusado noutra escola')
FROM unnest(ARRAY['professor','aluno','encarregado','formacao_admin','']) p;

SELECT pg_temp.sessao('diretor', :A, :AB), pg_temp.check(pg_temp.ler(:B)=-1, 'com dois vínculos, só a escola activa');
SELECT pg_temp.sessao('diretor', :B, :A), pg_temp.check(pg_temp.ler(:B)=-1, 'escola activa sem vínculo não chega');
SELECT pg_temp.sessao('diretor', :A, :A, false), pg_temp.check(pg_temp.ler(:A)=-1, 'sessão revogada recusada');
SELECT pg_temp.sessao('diretor', '', :A), pg_temp.check(pg_temp.ler(:A)=-1, 'sem escola activa recusado');
SELECT pg_temp.sessao('diretor', :A, :A), pg_temp.check(pg_temp.ler(NULL)=-1, 'escola nula recusada');
SELECT pg_temp.sessao('super_admin', '', ''), pg_temp.check(pg_temp.ler(:B)=1, 'Super Admin mantém o acesso');
SELECT pg_temp.sessao('secretaria', :A, :A, true, 'a2000000-0000-0000-0000-000000000000'), pg_temp.check(pg_temp.ler(:A)=1, 'com pólo, só as turmas do pólo');

SELECT pg_temp.sessao('diretor', :A, :A);
SELECT pg_temp.check((media_presenca, media_notas, alunos_abaixo_presenca, candidatos_espera) = (60, 12, 1, 1), 'o cálculo não muda')
FROM public.get_turmas_pedagogico_stats(:A) WHERE turma_id='a1000000-0000-0000-0000-000000000000';
RESET ROLE;
SELECT pg_temp.check(NOT has_function_privilege('anon','public.get_turmas_pedagogico_stats(uuid)','execute')
  AND NOT has_function_privilege('service_role','public.get_turmas_pedagogico_stats(uuid)','execute')
  AND has_function_privilege('authenticated','public.get_turmas_pedagogico_stats(uuid)','execute'), 'só authenticated executa');
