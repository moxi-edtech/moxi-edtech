-- Regressão da leitura de pagamentos em base DESCARTÁVEL (nunca remota):
--   createdb pag_test && psql -d pag_test -v ON_ERROR_STOP=1 -f supabase/ops/tests/pagamentos_rls.sql
-- portal_user_can_access_aluno é a função instalada. A função de papéis reproduz só a
-- expansão de secretaria; escola activa e super admin são versões reduzidas. Das
-- políticas restritivas, só a do comprovativo é reproduzida.
\set ON_ERROR_STOP 1
DO $$ BEGIN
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
CREATE TABLE pagamentos (id bigserial PRIMARY KEY, escola_id uuid, aluno_id uuid, status text DEFAULT 'pending', evidence_url text);
CREATE INDEX ON pagamentos (escola_id);
CREATE FUNCTION public.check_super_admin_role() RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER AS $$ SELECT EXISTS(SELECT 1 FROM public.super_admins WHERE user_id=auth.uid()) $$;
-- Escola activa: a do pedido (simula o JWT) ou a do primeiro vínculo.
CREATE FUNCTION public.current_tenant_escola_id() RETURNS uuid LANGUAGE sql STABLE SECURITY DEFINER AS
$$ SELECT coalesce(nullif(current_setting('test.escola', true),'')::uuid, (SELECT escola_id FROM public.escola_users WHERE user_id=auth.uid() ORDER BY escola_id LIMIT 1)) $$;
CREATE FUNCTION public.user_has_role_in_school(p_escola_id uuid, p_roles text[]) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER AS
$$ SELECT public.check_super_admin_role() OR EXISTS (SELECT 1 FROM public.escola_users WHERE escola_id=p_escola_id AND user_id=auth.uid()
   AND papel = ANY (p_roles || CASE WHEN 'secretaria'=ANY(p_roles) THEN ARRAY['admin_secretaria'] ELSE '{}' END)) $$;
CREATE FUNCTION public.portal_user_can_access_aluno(p_aluno_id uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  SELECT EXISTS (SELECT 1 FROM public.alunos a WHERE a.id = p_aluno_id AND (a.profile_id = auth.uid() OR a.usuario_auth_id = auth.uid()))
  OR EXISTS (SELECT 1 FROM public.aluno_encarregados ae JOIN public.encarregados e ON e.id = ae.encarregado_id
    WHERE ae.aluno_id = p_aluno_id AND lower(e.email) = lower(auth.jwt() ->> 'email'));
$$;
ALTER TABLE pagamentos ENABLE ROW LEVEL SECURITY;
CREATE POLICY manual_payment_evidence_read_scope ON pagamentos AS RESTRICTIVE FOR SELECT TO authenticated USING (
  evidence_url IS NULL OR check_super_admin_role()
  OR user_has_role_in_school(escola_id, ARRAY['secretaria','financeiro','secretaria_financeiro','admin_financeiro','admin_escola','admin','staff_admin'])
  OR (escola_id = current_tenant_escola_id() AND portal_user_can_access_aluno(aluno_id)));
CREATE POLICY pagamentos_update ON pagamentos FOR UPDATE TO authenticated
  USING (escola_id = current_tenant_escola_id() AND user_has_role_in_school(escola_id, ARRAY['admin_escola','secretaria','financeiro','admin']));
-- Política instalada antes da migração.
CREATE POLICY pagamentos_select ON pagamentos FOR SELECT TO authenticated USING (escola_id = current_tenant_escola_id());
GRANT SELECT, UPDATE ON pagamentos TO authenticated;

CREATE FUNCTION pg_temp.u(k int) RETURNS uuid LANGUAGE sql IMMUTABLE AS $$ SELECT ('00000000-0000-0000-0000-'||lpad(k::text,12,'0'))::uuid $$;
INSERT INTO alunos VALUES (pg_temp.u(101),pg_temp.u(1),pg_temp.u(11),NULL),(pg_temp.u(102),pg_temp.u(1),NULL,pg_temp.u(12)),(pg_temp.u(201),pg_temp.u(2),NULL,NULL);
INSERT INTO encarregados VALUES (pg_temp.u(900),'Pai@x.ao');
INSERT INTO aluno_encarregados VALUES (pg_temp.u(101),pg_temp.u(900)),(pg_temp.u(201),pg_temp.u(900));
INSERT INTO super_admins VALUES (pg_temp.u(99));
INSERT INTO escola_users SELECT pg_temp.u(e),pg_temp.u(k),p FROM (VALUES
 (1,11,'aluno'),(1,12,'aluno'),(1,13,'encarregado'),(1,14,'professor'),(1,15,'diretor_pedagogico'),
 (1,20,'secretaria'),(1,21,'financeiro'),(1,22,'admin_financeiro'),(1,23,'admin_escola'),(1,24,'diretor'),(1,25,'admin_secretaria'),
 (2,30,'financeiro'),(1,31,'professor'),(2,31,'financeiro')) v(e,k,p);
-- Escola 1: 2 do aluno 101, 3 do 102 (mais 1 com comprovativo). Escola 2: 4 do 201.
INSERT INTO pagamentos(escola_id,aluno_id) SELECT pg_temp.u(e),pg_temp.u(a) FROM (VALUES (1,101,2),(1,102,3),(2,201,4)) v(e,a,n), generate_series(1,n);
INSERT INTO pagamentos(escola_id,aluno_id,evidence_url) VALUES (pg_temp.u(1),pg_temp.u(102),'comprovativo.pdf');

CREATE FUNCTION pg_temp.vis(k int, em text DEFAULT '', esc int DEFAULT 0) RETURNS text LANGUAGE plpgsql AS $$
DECLARE r text; BEGIN
  PERFORM set_config('test.uid', CASE WHEN k=0 THEN '' ELSE pg_temp.u(k)::text END, true), set_config('test.email', em, true),
    set_config('test.escola', CASE WHEN esc=0 THEN '' ELSE pg_temp.u(esc)::text END, true);
  SET LOCAL ROLE authenticated;
  SELECT coalesce(string_agg(t.a||':'||t.n, ',' ORDER BY t.a),'-') INTO r FROM (SELECT right(aluno_id::text,3) a, count(*) n FROM public.pagamentos GROUP BY 1) t;
  RESET ROLE; RETURN r; END $$;
CREATE FUNCTION pg_temp.eq(got text, want text, msg text) RETURNS void LANGUAGE plpgsql AS
$$ BEGIN IF got IS DISTINCT FROM want THEN RAISE EXCEPTION 'FALHOU: % (obtido %, esperado %)', msg, got, want; END IF; RAISE NOTICE 'ok: %', msg; END $$;

SELECT pg_temp.eq(pg_temp.vis(14),'101:2,102:3','antes: professor lê a escola, menos comprovativos (falha reproduzida)');
SELECT pg_temp.eq(pg_temp.vis(11),'101:2,102:3','antes: aluno lê os colegas (falha reproduzida)');

\ir ../../migrations/20280326000400_pagamentos_leitura_por_papel.sql

SELECT pg_temp.eq(pg_temp.vis(0),'-','sem sessão não lê');
SELECT pg_temp.eq(pg_temp.vis(14),'-','professor não lê');
SELECT pg_temp.eq(pg_temp.vis(15),'-','director pedagógico não lê');
SELECT pg_temp.eq(pg_temp.vis(11),'101:2','aluno ligado por profile_id lê só o seu');
SELECT pg_temp.eq(pg_temp.vis(12),'102:4','aluno ligado por usuario_auth_id lê o seu, com comprovativo');
SELECT pg_temp.eq(pg_temp.vis(13,'pai@x.ao'),'101:2','encarregado lê só o educando da escola activa');
SELECT pg_temp.eq(pg_temp.vis(13,'outro@x.ao'),'-','encarregado sem ligação não lê');
SELECT pg_temp.eq(pg_temp.vis(20),'101:2,102:4','secretaria lê a escola');
SELECT pg_temp.eq(pg_temp.vis(21),'101:2,102:4','financeiro lê a escola');
SELECT pg_temp.eq(pg_temp.vis(22),'101:2,102:4','admin_financeiro lê a escola');
SELECT pg_temp.eq(pg_temp.vis(23),'101:2,102:4','admin_escola lê a escola');
SELECT pg_temp.eq(pg_temp.vis(25),'101:2,102:4','admin_secretaria lê a escola');
SELECT pg_temp.eq(pg_temp.vis(24),'101:2,102:3','director lê a escola, menos comprovativos, como antes');
SELECT pg_temp.eq(pg_temp.vis(21,'',2),'-','financeiro da escola 1 com escola 2 activa não lê');
SELECT pg_temp.eq(pg_temp.vis(31,'',1),'-','papel conta por escola: professor na 1 não lê');
SELECT pg_temp.eq(pg_temp.vis(31,'',2),'201:4','papel conta por escola: financeiro na 2 lê');
SELECT pg_temp.eq(pg_temp.vis(99,'',2),'201:4','super admin lê a escola activa, como antes');

DO $$ DECLARE n int; BEGIN
  PERFORM set_config('test.uid', pg_temp.u(20)::text, true), set_config('test.escola','',true);
  SET LOCAL ROLE authenticated;
  WITH x AS (UPDATE public.pagamentos SET status='settled' WHERE status='pending' RETURNING id) SELECT count(*) INTO n FROM x;
  RESET ROLE;
  PERFORM pg_temp.eq(n::text,'6','secretaria continua a actualizar pagamentos com RETURNING');
END $$;
