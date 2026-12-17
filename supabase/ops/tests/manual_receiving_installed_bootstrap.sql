\set ON_ERROR_STOP on
\ir finance_validator_targeted_bootstrap.sql
\ir finance_validator_production_contract.sql
CREATE ROLE anon NOLOGIN;
CREATE ROLE service_role NOLOGIN;
CREATE SCHEMA internal;
CREATE SCHEMA cc_security;
-- Current catalog columns used by the installed queue. Existing finance fixture
-- supplies the fiscal allocator's other columns and synthetic records.
ALTER TABLE pagamentos ADD COLUMN evidence_url text, ADD COLUMN reference text, ADD COLUMN created_at timestamptz DEFAULT now();
ALTER TABLE mensalidades ADD COLUMN turma_id uuid;
ALTER TABLE pagamento_intents ADD COLUMN aluno_id uuid, ADD COLUMN amount numeric(12,0), ADD COLUMN method text, ADD COLUMN reference text, ADD COLUMN evidence_url text, ADD COLUMN created_at timestamptz DEFAULT now(), ADD COLUMN updated_at timestamptz DEFAULT now();
ALTER TABLE servico_pedidos ADD COLUMN aluno_id uuid, ADD COLUMN servico_codigo text, ADD COLUMN servico_nome text;
CREATE TABLE alunos(id uuid PRIMARY KEY, escola_id uuid, nome text, nome_completo text, profile_id uuid, usuario_auth_id uuid);
CREATE TABLE turmas(id uuid PRIMARY KEY, escola_id uuid, nome text, turma_codigo text, turma_code text, ano_letivo integer);
CREATE TABLE matriculas(id uuid PRIMARY KEY, escola_id uuid, aluno_id uuid, turma_id uuid, status text, ano_letivo integer);
CREATE TABLE profiles(user_id uuid, role text, escola_id uuid,current_escola_id uuid,created_at timestamptz DEFAULT now());
ALTER TABLE escola_users ADD COLUMN created_at timestamptz DEFAULT now();
CREATE TABLE escola_usuarios(user_id uuid, escola_id uuid, created_at timestamptz DEFAULT now());
CREATE TABLE encarregados(id uuid PRIMARY KEY, email text);
CREATE TABLE aluno_encarregados(aluno_id uuid, encarregado_id uuid);
-- Auth and polo helpers use synthetic actors and synthetic school membership.
-- We do not claim to clone auth, centre assignment, or unrelated production triggers.
CREATE FUNCTION auth.jwt() RETURNS jsonb LANGUAGE sql STABLE AS $$ SELECT coalesce(nullif(current_setting('request.jwt.claims',true),''),'{}')::jsonb $$;
CREATE FUNCTION public.current_user_role() RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public AS $$ SELECT coalesce((SELECT papel FROM escola_users WHERE user_id=auth.uid() LIMIT 1),'aluno') $$;
CREATE FUNCTION public.is_super_admin() RETURNS boolean LANGUAGE plpgsql STABLE AS $$ BEGIN RETURN public.check_super_admin_role(); END $$;
CREATE FUNCTION public.is_staff_escola(uuid) RETURNS boolean LANGUAGE plpgsql STABLE AS $$ BEGIN RETURN public.user_has_role_in_school($1,ARRAY['secretaria','financeiro','admin']); END $$;
CREATE FUNCTION public.portal_user_can_access_aluno(uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public AS $$ SELECT EXISTS(SELECT 1 FROM alunos WHERE id=$1 AND (profile_id=auth.uid() OR usuario_auth_id=auth.uid())) $$;
CREATE FUNCTION cc_security.allowed_aluno(uuid,uuid) RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT $1=public.current_tenant_escola_id() $$;
CREATE FUNCTION cc_security.allowed_turma(uuid,uuid,integer) RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT $1=public.current_tenant_escola_id() $$;
CREATE TYPE public.outbox_status AS ENUM ('pending','processing','sent','failed','dead');
CREATE TABLE outbox_events(id uuid DEFAULT gen_random_uuid() PRIMARY KEY,escola_id uuid,event_type text,dedupe_key text,idempotency_key text,payload jsonb,tenant_scope text,status outbox_status DEFAULT 'pending',created_at timestamptz DEFAULT now());
CREATE UNIQUE INDEX ux_outbox_escola_dedupe ON public.outbox_events USING btree (escola_id,dedupe_key);
CREATE TABLE admin_activity_events(id uuid DEFAULT gen_random_uuid() PRIMARY KEY,escola_id uuid,event_type text,event_family text,entity_type text,payload jsonb,dedupe_key text,action_label text,action_url text,created_at timestamptz DEFAULT now());
CREATE UNIQUE INDEX ux_admin_activity_events_dedupe ON public.admin_activity_events USING btree(escola_id,dedupe_key) WHERE dedupe_key IS NOT NULL;
ALTER TABLE outbox_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE admin_activity_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE alunos ENABLE ROW LEVEL SECURITY;
ALTER TABLE turmas ENABLE ROW LEVEL SECURITY;
ALTER TABLE matriculas ENABLE ROW LEVEL SECURITY;
DROP POLICY pagamentos_school_isolation ON pagamentos;
DROP POLICY mensalidades_school_isolation ON mensalidades;
DROP POLICY intents_school_isolation ON pagamento_intents;
DROP POLICY services_school_isolation ON servico_pedidos;
GRANT USAGE ON SCHEMA cc_security TO authenticated;
GRANT SELECT ON alunos,turmas,matriculas,encarregados,aluno_encarregados TO authenticated;
GRANT UPDATE ON pagamentos,pagamento_intents,mensalidades TO authenticated;
\ir manual_receiving_installed_snapshot.sql
\ir manual_receiving_installed_policies.sql
-- Capture the live finance definitions, not historical migration replay.
DO $$ BEGIN
 IF md5(pg_get_functiondef('public.validar_pagamento(uuid,boolean,text)'::regprocedure))<>'a7744312335aac27bc85aa26e073fbc9' THEN
   RAISE EXCEPTION 'INSTALLED_VALIDATOR_CHANGED';
 END IF;
END $$;
INSERT INTO alunos(id,escola_id,nome,profile_id) VALUES
 ('00000000-0000-4000-8000-000000000a12','00000000-0000-4000-8000-000000000a11','Synthetic alpha','00000000-0000-4000-8000-000000000a13'),
 ('00000000-0000-4000-8000-000000000b12','00000000-0000-4000-8000-000000000b11','Synthetic beta',NULL);
INSERT INTO escola_users(escola_id,user_id,papel) VALUES
 ('00000000-0000-4000-8000-000000000a11','00000000-0000-4000-8000-000000000a13','aluno'),
 ('00000000-0000-4000-8000-000000000a11','00000000-0000-4000-8000-000000000a99','admin_financeiro');
UPDATE servico_pedidos SET aluno_id='00000000-0000-4000-8000-000000000a12',servico_codigo='DOC',servico_nome='Documento';
UPDATE pagamento_intents SET aluno_id='00000000-0000-4000-8000-000000000a12',amount=500,method='transfer';
