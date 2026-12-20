-- Run only on a newly created disposable PostgreSQL database, before the observability P0 migration.
\set ON_ERROR_STOP on
CREATE ROLE authenticated;
CREATE ROLE anon;
CREATE SCHEMA auth;
CREATE SCHEMA klasse_super_admin_private;
CREATE SCHEMA klasse_presence_private;
CREATE TABLE klasse_presence_private.user_presence(user_id uuid PRIMARY KEY, last_seen_at timestamptz NOT NULL);
REVOKE ALL ON SCHEMA klasse_super_admin_private FROM PUBLIC, anon;
GRANT USAGE ON SCHEMA klasse_super_admin_private TO authenticated;
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS
$$ SELECT nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
CREATE TABLE auth.users(id uuid PRIMARY KEY, deleted_at timestamptz, banned_until timestamptz);
CREATE TABLE auth.sessions(id uuid PRIMARY KEY, user_id uuid NOT NULL, not_after timestamptz);
CREATE FUNCTION public.klasse_auth_session_live() RETURNS boolean LANGUAGE sql STABLE AS
$$ SELECT EXISTS (
  SELECT 1 FROM auth.sessions s
  JOIN auth.users u ON u.id = s.user_id
  WHERE s.id = nullif(current_setting('request.jwt.claim.session_id', true), '')::uuid
    AND s.user_id = auth.uid()
    AND u.deleted_at IS NULL
    AND (u.banned_until IS NULL OR u.banned_until <= now())
    AND (s.not_after IS NULL OR s.not_after > now())
) $$;
GRANT USAGE ON SCHEMA auth TO authenticated;
GRANT SELECT ON auth.users, auth.sessions TO authenticated;
GRANT UPDATE ON auth.sessions TO authenticated;

CREATE TABLE public.escolas(id uuid PRIMARY KEY, nome text NOT NULL, status text DEFAULT 'ativa', tenant_type text NOT NULL DEFAULT 'k12');
CREATE TABLE public.profiles(user_id uuid PRIMARY KEY, nome text, role text, deleted_at timestamptz, current_escola_id uuid, escola_id uuid);
CREATE TABLE public.escola_users(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), escola_id uuid NOT NULL, user_id uuid NOT NULL, papel text NOT NULL, tenant_type text NOT NULL DEFAULT 'k12', UNIQUE(escola_id, user_id));
CREATE TABLE public.audit_logs(id bigserial PRIMARY KEY, escola_id uuid, action text, acao text, portal text, actor_id uuid, user_id uuid, actor_role text, command_center_source text, tabela text, registro_id text, entity text, entity_id text, details jsonb, meta jsonb, created_at timestamptz DEFAULT now());
CREATE TABLE public.admin_activity_events(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), escola_id uuid NOT NULL, occurred_at timestamptz NOT NULL DEFAULT now(), event_type text NOT NULL, event_family text NOT NULL, actor_id uuid, actor_role text, entity_type text, entity_id text, payload jsonb DEFAULT '{}'::jsonb, source_audit_log_id bigint, dedupe_key text, created_at timestamptz NOT NULL DEFAULT now());
CREATE UNIQUE INDEX ux_admin_activity_events_dedupe ON public.admin_activity_events(escola_id, dedupe_key) WHERE dedupe_key IS NOT NULL;
CREATE TABLE public.avaliacoes(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), escola_id uuid, turma_disciplina_id uuid, created_at timestamptz DEFAULT now());
CREATE TABLE public.turma_disciplinas_professores(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), escola_id uuid, turma_id uuid, disciplina_id uuid, professor_id uuid, created_at timestamptz DEFAULT now());
CREATE TABLE public.notas(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), escola_id uuid, avaliacao_id uuid, matricula_id uuid, valor numeric, created_at timestamptz DEFAULT now(), updated_at timestamptz DEFAULT now());
CREATE TABLE public.pagamentos(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), escola_id uuid, mensalidade_id uuid, valor_pago numeric NOT NULL, status text DEFAULT 'concluido', created_at timestamptz DEFAULT now());
CREATE TABLE public.mensalidades(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), escola_id uuid, aluno_id uuid);
CREATE TABLE public.matriculas(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), escola_id uuid, aluno_id uuid, created_at timestamptz DEFAULT now());
CREATE TABLE public.documentos_emitidos(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), escola_id uuid, aluno_id uuid, tipo text, created_at timestamptz DEFAULT now());
CREATE TABLE public.horario_eventos(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), escola_id uuid, turma_id uuid, tipo text, created_by uuid, created_at timestamptz DEFAULT now());

INSERT INTO auth.users(id) VALUES
 ('00000000-0000-4000-8000-0000000000a0'),
 ('00000000-0000-4000-8000-0000000000a1'),
 ('00000000-0000-4000-8000-0000000000a2'),
 ('00000000-0000-4000-8000-0000000000a3'),
 ('00000000-0000-4000-8000-0000000000a4'),
 ('00000000-0000-4000-8000-0000000000a5'),
 ('00000000-0000-4000-8000-0000000000a6'),
 ('00000000-0000-4000-8000-0000000000a7'),
 ('00000000-0000-4000-8000-0000000000a8'),
 ('00000000-0000-4000-8000-0000000000a9'),
 ('00000000-0000-4000-8000-0000000000aa');
INSERT INTO auth.sessions(id, user_id, not_after) VALUES
 ('00000000-0000-4000-8000-0000000000b0', '00000000-0000-4000-8000-0000000000a0', now() + interval '1 day');
INSERT INTO public.escolas(id, nome, tenant_type) VALUES
 ('10000000-0000-4000-8000-000000000001', 'Escola P0', 'k12'),
 ('10000000-0000-4000-8000-000000000002', 'Escola Outra', 'k12'),
 ('10000000-0000-4000-8000-000000000003', 'Centro Formação', 'formacao'),
 ('10000000-0000-4000-8000-000000000004', 'Escola Uniões', 'k12'),
 ('10000000-0000-4000-8000-000000000005', 'Escola Ingestão', 'k12');
INSERT INTO public.profiles(user_id, nome, role, current_escola_id) VALUES
 ('00000000-0000-4000-8000-0000000000a0', 'Super Global', 'super_admin', NULL),
 ('00000000-0000-4000-8000-0000000000a1', 'Ana Professora', 'professor', '10000000-0000-4000-8000-000000000001'),
 ('00000000-0000-4000-8000-0000000000a2', 'Bruno Secretario', 'secretaria', '10000000-0000-4000-8000-000000000001'),
 ('00000000-0000-4000-8000-0000000000a3', 'Carla Financeiro', 'financeiro', '10000000-0000-4000-8000-000000000001'),
 ('00000000-0000-4000-8000-0000000000a4', 'Duarte Admin', 'admin', NULL),
 ('00000000-0000-4000-8000-0000000000a5', 'Eva Aluna', 'aluno', NULL),
 ('00000000-0000-4000-8000-0000000000a6', 'Fábio Formando', 'formando', NULL),
 ('00000000-0000-4000-8000-0000000000a7', 'Gabriela Encarregada', 'encarregado', NULL),
 ('00000000-0000-4000-8000-0000000000a8', 'Helena Formação', 'formacao_admin', '10000000-0000-4000-8000-000000000003'),
 ('00000000-0000-4000-8000-0000000000a9', 'Ivo Tenant Errado', 'formacao_admin', '10000000-0000-4000-8000-000000000003'),
 ('00000000-0000-4000-8000-0000000000aa', 'Joana Papel Errado', 'professor', '10000000-0000-4000-8000-000000000003');
INSERT INTO public.escola_users(escola_id, user_id, papel, tenant_type) VALUES
 ('10000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-0000000000a1', 'professor', 'k12'),
 ('10000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-0000000000a2', 'secretaria', 'k12'),
 ('10000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-0000000000a3', 'financeiro', 'k12'),
 ('10000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-0000000000a4', 'admin', 'k12'),
 ('10000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-0000000000a5', 'aluno', 'k12'),
 ('10000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-0000000000a6', 'formando', 'k12'),
 ('10000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-0000000000a7', 'encarregado', 'k12'),
 ('10000000-0000-4000-8000-000000000003', '00000000-0000-4000-8000-0000000000a8', 'formacao_admin', 'formacao'),
 ('10000000-0000-4000-8000-000000000003', '00000000-0000-4000-8000-0000000000a9', 'formacao_admin', 'k12'),
 ('10000000-0000-4000-8000-000000000003', '00000000-0000-4000-8000-0000000000aa', 'professor', 'formacao');
INSERT INTO public.audit_logs(escola_id, action, acao, portal, actor_id, command_center_source, created_at) VALUES
 ('10000000-0000-4000-8000-000000000001', 'login', 'LOGIN', 'auth', '00000000-0000-4000-8000-0000000000a1', NULL, now() - interval '10 minutes'),
 ('10000000-0000-4000-8000-000000000001', 'PAGE_VIEW', 'PAGE_VIEW', 'secretaria', '00000000-0000-4000-8000-0000000000a2', 'portal_report', now() - interval '8 minutes'),
 ('10000000-0000-4000-8000-000000000001', 'login', 'LOGIN', 'auth', '00000000-0000-4000-8000-0000000000a3', NULL, now() - interval '5 days');
INSERT INTO public.audit_logs(escola_id, action, portal, actor_id, command_center_source, tabela, entity, details, created_at) VALUES
 ('10000000-0000-4000-8000-000000000001', 'HTTP_404_PAGE', 'professor', '00000000-0000-4000-8000-0000000000a1', 'server_operation', 'http_404', '/api/professor/pauta', '{"status":404}', now() - interval '1 minute'),
 ('10000000-0000-4000-8000-000000000001', 'HTTP_404_PAGE', 'professor', '00000000-0000-4000-8000-0000000000a1', 'server_operation', 'http_404', '/api/professor/pauta', '{"status":404}', now() - interval '3 minutes'),
 ('10000000-0000-4000-8000-000000000001', 'HTTP_404_PAGE', 'professor', '00000000-0000-4000-8000-0000000000a1', 'server_operation', 'http_404', '/api/professor/profile', '{"status":404}', now() - interval '5 minutes'),
 ('10000000-0000-4000-8000-000000000001', 'HTTP_404_PAGE', 'professor', '00000000-0000-4000-8000-0000000000a1', 'server_operation', 'http_404', '/api/professor/pauta', '{"status":404}', now() - interval '1 day 1 hour'),
 ('10000000-0000-4000-8000-000000000001', 'HTTP_404_PAGE', 'professor', '00000000-0000-4000-8000-0000000000a1', 'server_operation', 'http_404', '/api/secret?token=abc', '{"status":404}', now() - interval '2 minutes'),
 ('10000000-0000-4000-8000-000000000002', 'HTTP_404_PAGE', 'professor', '00000000-0000-4000-8000-0000000000a1', 'server_operation', 'http_404', '/api/professor/pauta', '{"status":404}', now() - interval '1 minute');
INSERT INTO public.audit_logs(escola_id, actor_id, action, portal, details, created_at) VALUES
 ('10000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-0000000000a1', 'PAGAMENTO_REGISTRADO', 'financeiro', '{}', now() - interval '20 minutes'),
 ('10000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-0000000000a1', 'NOTA_LANCADA_BATCH', 'professor', '{"turma_id":"t-1","inserted_count":1,"updated_count":2}', now() - interval '15 minutes'),
 ('10000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-0000000000a2', 'MATRICULA_STATUS_ATUALIZADO', 'secretaria', '{}', now() - interval '10 minutes'),
 ('10000000-0000-4000-8000-000000000001', '30000000-0000-4000-8000-0000000000ff', 'FREQUENCIA_UPSERT_BATCH', 'professor', '{"turma_id":"t-f1","inserted_count":2,"updated_count":1}', now() - interval '7 minutes'),
 ('10000000-0000-4000-8000-000000000004', '00000000-0000-4000-8000-0000000000a1', 'NOTA_LANCADA_BATCH', 'professor', '{"turma_id":"audit-turma-nota","inserted_count":1,"updated_count":2}', now() - interval '20 minutes'),
 ('10000000-0000-4000-8000-000000000004', '00000000-0000-4000-8000-0000000000a1', 'FREQUENCIA_UPSERT_BATCH', 'professor', '{"turma_id":"audit-turma-freq","inserted_count":2,"updated_count":1}', now() - interval '18 minutes');
INSERT INTO public.admin_activity_events(escola_id, occurred_at, event_type, event_family, actor_id, actor_role, entity_type, entity_id, payload) VALUES
 ('10000000-0000-4000-8000-000000000001', now() - interval '20 minutes', 'PAGAMENTO_REGISTRADO', 'financeiro', '00000000-0000-4000-8000-0000000000a1', 'professor', 'pagamento', 'pay-1', '{"aluno_id":"al-1"}'),
 ('10000000-0000-4000-8000-000000000001', now() - interval '15 minutes', 'NOTA_LANCADA_BATCH', 'academico', '00000000-0000-4000-8000-0000000000a1', 'professor', 'avaliacao', 'aval-1', '{"turma_id":"t-1","inserted_count":1,"updated_count":2}'),
 ('10000000-0000-4000-8000-000000000001', now() - interval '7 minutes', 'FREQUENCIA_UPSERT_BATCH', 'academico', '30000000-0000-4000-8000-0000000000ff', 'professor', 'frequencias', 'freq-1', '{"turma_id":"t-f1","inserted_count":2,"updated_count":1}'),
 ('10000000-0000-4000-8000-000000000001', now() - interval '12 minutes', 'MATRICULA_MASSA', 'secretaria', NULL, NULL, 'matriculas', NULL, '{"success_count":2}'),
 ('10000000-0000-4000-8000-000000000001', now() - interval '11 minutes', 'DOCUMENTO_EMITIDO', 'documentos', '30000000-0000-4000-8000-0000000000ff', NULL, 'documento', 'doc-1', '{"aluno_id":"al-3"}'),
 ('10000000-0000-4000-8000-000000000001', now() - interval '10 minutes', 'MATRICULA_STATUS_ATUALIZADO', 'secretaria', '00000000-0000-4000-8000-0000000000a2', 'secretaria', 'matricula', 'mat-2', '{"aluno_id":"al-2"}'),
 ('10000000-0000-4000-8000-000000000001', now() - interval '1 day 2 hours', 'PAGAMENTO_REGISTRADO', 'financeiro', '00000000-0000-4000-8000-0000000000a2', 'secretaria', 'pagamento', 'pay-old', '{}'),
 ('10000000-0000-4000-8000-000000000001', now() - interval '15 days', 'PAGAMENTO_REGISTRADO', 'financeiro', '00000000-0000-4000-8000-0000000000a1', 'professor', 'pagamento', 'pay-15d', '{}'),
 ('10000000-0000-4000-8000-000000000001', now() - interval '45 days', 'PAGAMENTO_REGISTRADO', 'financeiro', '00000000-0000-4000-8000-0000000000a4', 'admin', 'pagamento', 'pay-45d', '{}'),
 ('10000000-0000-4000-8000-000000000002', now() - interval '5 minutes', 'PAGAMENTO_REGISTRADO', 'financeiro', '00000000-0000-4000-8000-0000000000a1', 'professor', 'pagamento', 'pay-x', '{}'),
 ('10000000-0000-4000-8000-000000000004', now() - interval '19 minutes', 'NOTA_LANCADA_BATCH', 'academico', '00000000-0000-4000-8000-0000000000a2', 'secretaria', 'avaliacao', 'aval-feed', '{"turma_id":"feed-turma-nota"}'),
 ('10000000-0000-4000-8000-000000000004', now() - interval '17 minutes', 'FREQUENCIA_UPSERT_BATCH', 'academico', '00000000-0000-4000-8000-0000000000a2', 'secretaria', 'frequencias', 'freq-feed', '{"turma_id":"feed-turma-freq"}');
INSERT INTO public.turma_disciplinas_professores(id, escola_id, turma_id, disciplina_id, professor_id, created_at) VALUES
 ('20000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000001', '70000000-0000-4000-8000-000000000001', gen_random_uuid(), gen_random_uuid(), now() - interval '30 minutes'),
 ('20000000-0000-4000-8000-000000000002', '10000000-0000-4000-8000-000000000001', '70000000-0000-4000-8000-000000000002', gen_random_uuid(), gen_random_uuid(), now() - interval '1 day 3 hours'),
 ('20000000-0000-4000-8000-000000000003', '10000000-0000-4000-8000-000000000004', '70000000-0000-4000-8000-000000000003', gen_random_uuid(), gen_random_uuid(), now() - interval '16 minutes');
INSERT INTO public.avaliacoes(id, escola_id, turma_disciplina_id, created_at) VALUES
 ('40000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000001', now() - interval '20 minutes'),
 ('40000000-0000-4000-8000-000000000002', '10000000-0000-4000-8000-000000000004', '20000000-0000-4000-8000-000000000003', now() - interval '16 minutes');
INSERT INTO public.notas(escola_id, avaliacao_id, matricula_id, valor, created_at, updated_at) VALUES
 ('10000000-0000-4000-8000-000000000001', '40000000-0000-4000-8000-000000000001', gen_random_uuid(), 14, now() - interval '19 minutes', now() - interval '19 minutes'),
 ('10000000-0000-4000-8000-000000000004', '40000000-0000-4000-8000-000000000002', gen_random_uuid(), 15, now() - interval '15 minutes', now() - interval '15 minutes');
INSERT INTO klasse_presence_private.user_presence(user_id, last_seen_at) VALUES
 ('00000000-0000-4000-8000-0000000000a1', now() - interval '1 minute'),
 ('00000000-0000-4000-8000-0000000000a2', now() - interval '2 minutes'),
 ('00000000-0000-4000-8000-0000000000a3', now() - interval '3 minutes');
INSERT INTO public.mensalidades(id, escola_id, aluno_id) VALUES
 ('50000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000001', '60000000-0000-4000-8000-000000000001');
INSERT INTO public.pagamentos(escola_id, mensalidade_id, valor_pago, created_at) VALUES
 ('10000000-0000-4000-8000-000000000001', '50000000-0000-4000-8000-000000000001', 1000, now() - interval '18 minutes'),
 ('10000000-0000-4000-8000-000000000001', '50000000-0000-4000-8000-000000000001', 500, now() - interval '1 day 4 hours');
INSERT INTO public.matriculas(escola_id, aluno_id, created_at) VALUES
 ('10000000-0000-4000-8000-000000000001', '60000000-0000-4000-8000-000000000001', now() - interval '17 minutes'),
 ('10000000-0000-4000-8000-000000000001', '60000000-0000-4000-8000-000000000002', now() - interval '16 minutes'),
 ('10000000-0000-4000-8000-000000000001', '60000000-0000-4000-8000-000000000003', now() - interval '1 day 5 hours');
INSERT INTO public.documentos_emitidos(escola_id, aluno_id, tipo, created_at) VALUES
 ('10000000-0000-4000-8000-000000000001', '60000000-0000-4000-8000-000000000003', 'declaracao', now() - interval '14 minutes');
INSERT INTO public.horario_eventos(escola_id, turma_id, tipo, created_by, created_at) VALUES
 ('10000000-0000-4000-8000-000000000001', '70000000-0000-4000-8000-000000000001', 'PUBLISH', '00000000-0000-4000-8000-0000000000a4', now() - interval '13 minutes'),
 ('10000000-0000-4000-8000-000000000001', '70000000-0000-4000-8000-000000000002', 'DRAFT_SAVE', '00000000-0000-4000-8000-0000000000a4', now() - interval '12 minutes'),
 ('10000000-0000-4000-8000-000000000001', '70000000-0000-4000-8000-000000000002', 'PUBLISH', '00000000-0000-4000-8000-0000000000a4', now() - interval '1 day 6 hours');
