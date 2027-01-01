-- Ensaio numa base local vazia, com dados sintéticos. Nunca correr numa base real.
-- psql -v ON_ERROR_STOP=1 -d <base descartável> -f propinas_do_mes_por_turma.sql
\set ON_ERROR_STOP on
DO $$ BEGIN
  IF to_regclass('public.matriculas') IS NOT NULL THEN RAISE EXCEPTION 'a base não está vazia'; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='anon') THEN CREATE ROLE anon; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='authenticated') THEN CREATE ROLE authenticated; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='service_role') THEN CREATE ROLE service_role; END IF;
END $$;
CREATE SCHEMA auth;
GRANT USAGE ON SCHEMA auth TO authenticated;
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('t.uid', true), '')::uuid $$;
CREATE FUNCTION auth.role() RETURNS text LANGUAGE sql STABLE AS $$ SELECT 'authenticated'::text $$;
CREATE TABLE matriculas(id uuid PRIMARY KEY, escola_id uuid, aluno_id uuid, turma_id uuid, session_id uuid);
CREATE TABLE mensalidades(escola_id uuid, aluno_id uuid, matricula_id uuid, status text, valor_previsto numeric, valor numeric, valor_pago_total numeric, data_vencimento date);
CREATE TABLE turmas(id uuid, escola_id uuid, nome text, classe_id uuid);
CREATE TABLE classes(id uuid, escola_id uuid, nome text);
CREATE TABLE escola_users(escola_id uuid, user_id uuid, papel text);
CREATE FUNCTION pode_consultar_financeiro(p uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER AS $$ SELECT EXISTS (SELECT 1 FROM public.escola_users WHERE escola_id = p AND user_id = auth.uid() AND papel IN ('financeiro', 'diretor')) $$;
CREATE FUNCTION u(n text) RETURNS uuid LANGUAGE sql IMMUTABLE AS $$ SELECT ('00000000-0000-0000-0000-' || lpad(n, 12, '0'))::uuid $$;

INSERT INTO classes VALUES (u('c1'), u('e1'), '7.ª Classe');
INSERT INTO turmas VALUES (u('71'), u('e1'), '7A', u('c1')), (u('72'), u('e1'), '7B', u('c1'));
INSERT INTO matriculas VALUES
 (u('1'), u('e1'), u('a1'), u('71'), u('26')), (u('2'), u('e1'), u('a2'), u('72'), u('26')),
 (u('3'), u('e1'), u('a3'), u('72'), u('26')), (u('4'), u('e1'), u('a4'), u('71'), u('25')),
 (u('5'), u('e2'), u('a5'), u('71'), u('26'));
INSERT INTO mensalidades VALUES
 (u('e1'), u('a1'), u('1'), 'pago', 100, null, 100, '2026-10-05'),
 (u('e1'), u('a1'), u('1'), 'pendente', 100, null, 0, '2026-11-05'),
 (u('e1'), u('a2'), u('2'), 'pago_parcial', null, 100, 30, '2026-10-31'),
 (u('e1'), u('a3'), u('3'), 'pendente', 100, null, 0, '2026-10-01'),
 (u('e1'), u('a3'), u('3'), 'cancelado', 900, null, 0, '2026-10-01'),
 (u('e1'), u('a4'), u('4'), 'pendente', 500, null, 0, '2026-10-01'),
 (u('e1'), u('a1'), u('1'), 'pendente', 100, null, 0, '2099-01-05'),
 (u('e2'), u('a5'), u('5'), 'pendente', 700, null, 0, '2026-10-01');
INSERT INTO escola_users VALUES (u('e1'), u('f1'), 'financeiro'), (u('e1'), u('f2'), 'diretor'), (u('e1'), u('f3'), 'professor');

\ir ../../migrations/20280326000870_propinas_do_mes_por_turma.sql

GRANT EXECUTE ON FUNCTION u(text) TO authenticated;
CREATE FUNCTION ver(ano text, mes date) RETURNS text LANGUAGE sql AS $$
  SELECT string_agg(concat_ws(':', turma_nome, alunos, alunos_em_atraso, previsto_total, pago_total, em_atraso_total), ' ')
  FROM public.get_propinas_do_mes_por_turma(public.u('e1'), public.u(ano), mes) $$;
SET ROLE authenticated;
SET t.uid = '00000000-0000-0000-0000-0000000000f1';
DO $$ BEGIN
  ASSERT ver('26', '2026-10-20') = '7B:2:2:200.00:30.00:170.00 7A:1:0:100.00:100.00:0.00', ver('26', '2026-10-20');
  ASSERT ver('25', '2026-10-01') = '7A:1:1:500.00:0.00:500.00', 'outro ano lectivo';
  ASSERT ver('26', '2099-01-01') = '7A:1:0:100.00:0.00:0.00', 'o que ainda não venceu não está em atraso';
  ASSERT (SELECT count(*) FROM get_propinas_do_mes_por_turma(u('e2'), u('26'), '2026-10-01')) = 0, 'outra escola';
END $$;
SET t.uid = '00000000-0000-0000-0000-0000000000f2';
DO $$ BEGIN ASSERT ver('26', '2026-10-01') IS NOT NULL, 'o Director-Geral consulta'; END $$;
SET t.uid = '00000000-0000-0000-0000-0000000000f3';
DO $$ BEGIN ASSERT ver('26', '2026-10-01') IS NULL, 'professor não vê valores'; END $$;
RESET ROLE;
DO $$ BEGIN
  ASSERT NOT has_function_privilege('anon', 'public.get_propinas_do_mes_por_turma(uuid,uuid,date)', 'EXECUTE');
  RAISE NOTICE 'OK';
END $$;
