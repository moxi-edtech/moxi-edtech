-- Disposable PostgreSQL regression for class correction + monthly fee reconciliation.
-- Runs only in CI, never in a connected school database.
\set ON_ERROR_STOP on
BEGIN;

CREATE ROLE anon;
CREATE ROLE authenticated;
CREATE ROLE service_role;
CREATE SCHEMA internal;
CREATE FUNCTION public.check_super_admin_role() RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT coalesce(current_setting('klasse.fixture_super_admin',true)='on',false) $$;
CREATE FUNCTION public.is_super_admin() RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT false $$;
CREATE SCHEMA auth;
CREATE TABLE public.alunos(id uuid PRIMARY KEY, escola_id uuid NOT NULL, usuario_auth_id uuid, profile_id uuid);
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS
$$ SELECT nullif(current_setting('klasse.fixture_actor',true),'')::uuid $$;
CREATE FUNCTION public.current_tenant_escola_id() RETURNS uuid LANGUAGE sql STABLE AS
$$ SELECT nullif(current_setting('klasse.fixture_school',true),'')::uuid $$;
CREATE FUNCTION public.user_has_role_in_school(uuid,text[]) RETURNS boolean LANGUAGE sql STABLE AS
$$ SELECT $1 = public.current_tenant_escola_id()
          AND current_setting('klasse.fixture_allowed',true) = 'on' $$;
CREATE FUNCTION public.canonicalize_matricula_status_text(text) RETURNS text
LANGUAGE sql IMMUTABLE AS $$ SELECT lower($1) $$;
CREATE FUNCTION public.turma_transfer_academic_evidence_v1(uuid) RETURNS jsonb
LANGUAGE sql STABLE AS $$ SELECT '{"has_evidence":false}'::jsonb $$;

CREATE FUNCTION public.klasse_percentagem_bolsa_parcial(p_periodos jsonb,p_mes date) RETURNS numeric
LANGUAGE sql STABLE SET search_path TO 'pg_catalog' AS $$
 SELECT coalesce((SELECT (item->>'percentagem')::numeric FROM jsonb_array_elements(p_periodos) WITH ORDINALITY p(item,n)
 WHERE (item->>'inicio')::date<=date_trunc('month',p_mes)::date ORDER BY n DESC LIMIT 1),0)
$$;
CREATE TABLE public.turmas(
 id uuid PRIMARY KEY, escola_id uuid NOT NULL, nome text,
 classe_id uuid, curso_id uuid, ano_letivo int, session_id uuid,
 ano_letivo_id uuid, status_validacao text, capacidade_maxima int);
CREATE TABLE public.matriculas(
 id uuid PRIMARY KEY, escola_id uuid NOT NULL, aluno_id uuid NOT NULL,
 turma_id uuid NOT NULL, session_id uuid NOT NULL, ano_letivo int NOT NULL,
 ativo boolean NOT NULL, status text NOT NULL, data_inicio_financeiro date,
 percentagem_desconto numeric DEFAULT 0, bolsa_integral boolean DEFAULT false, bolsa_parcial_percentagem numeric DEFAULT 0, bolsa_parcial_periodos jsonb DEFAULT '[]'::jsonb, updated_at timestamptz, updated_by uuid);
CREATE TABLE public.anos_letivos(
 id uuid PRIMARY KEY, escola_id uuid, ano int, ativo boolean);
CREATE TABLE public.financeiro_tabelas(
 id uuid PRIMARY KEY, escola_id uuid, ano_letivo int,
 curso_id uuid, classe_id uuid, session_id uuid,
 valor_mensalidade numeric, updated_at timestamptz, created_at timestamptz);
CREATE TABLE public.mensalidades(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), escola_id uuid,
 aluno_id uuid, matricula_id uuid, turma_id uuid, ano_letivo text,
 status text, valor numeric, valor_previsto numeric, valor_original numeric,
 valor_pago_total numeric, desconto_aplicado numeric, tabela_id uuid, updated_at timestamptz, fiscal_documento_id uuid, status_fiscal text, bolsa_isencao_integral boolean DEFAULT false, data_vencimento date);
CREATE TABLE public.balcao_pauta_turma_correction_nonce(
 escola_id uuid, matricula_id uuid, actor_id uuid,
 turma_origem_id uuid, turma_destino_id uuid);
CREATE TABLE public.notas(id uuid,matricula_id uuid);
CREATE TABLE public.notas_avaliacoes(id uuid,matricula_id uuid);
CREATE TABLE public.melhoria_nota_pedidos(id uuid,matricula_id uuid);
CREATE TABLE public.pautas_oficiais(id uuid,turma_id uuid);
CREATE TABLE public.pagamentos(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),aluno_id uuid,escola_id uuid,
 mensalidade_id uuid, status text, valor_pago numeric);
CREATE TABLE public.financeiro_cobrancas(id uuid,aluno_id uuid,escola_id uuid,mensalidade_id uuid,status text);
CREATE TABLE public.financeiro_contratos(
 id uuid, matricula_id uuid, escola_id uuid, desconto_percentual numeric);
CREATE TABLE public.financeiro_lancamentos(id uuid,matricula_id uuid);
CREATE TABLE public.exame_resultados(id uuid,matricula_id uuid);
CREATE TABLE public.frequencia_status_periodo(id uuid,matricula_id uuid);
CREATE TABLE public.documentos_emitidos(id uuid, escola_id uuid, aluno_id uuid, mensalidade_id uuid);
CREATE TABLE public.pagamento_intents(id uuid, escola_id uuid, aluno_id uuid, meta jsonb, status text);
CREATE TABLE public.financeiro_pagamento_alocacoes(id uuid, escola_id uuid, mensalidade_id uuid,natureza text);
CREATE TABLE public.payment_references(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),school_id uuid,obligation_id uuid,amount numeric,status text);
CREATE TABLE public.finance_payment_intents(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),escola_id uuid,mensalidade_id uuid,status text);
CREATE TABLE public.audit_logs(
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 escola_id uuid, actor_id uuid, action text, entity text, entity_id text,
 portal text, details jsonb, before jsonb, after jsonb, created_at timestamptz DEFAULT now());
CREATE TABLE public.fixture_ledger(
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 mensalidade_id uuid, delta numeric);
CREATE FUNCTION public.fixture_guard_monthly() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NEW.turma_id IS DISTINCT FROM
     (SELECT m.turma_id FROM public.matriculas m WHERE m.id=NEW.matricula_id)
 THEN RAISE EXCEPTION 'Monthly class must follow current enrollment'; END IF;
 IF NEW.valor_pago_total IS DISTINCT FROM OLD.valor_pago_total
   OR (OLD.status IN ('pago','cancelado') AND NEW IS DISTINCT FROM OLD)
 THEN RAISE EXCEPTION 'Paid/cancelled monthly cannot be modified'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER fixture_monthly_guard BEFORE UPDATE ON public.mensalidades
FOR EACH ROW EXECUTE FUNCTION public.fixture_guard_monthly();

CREATE FUNCTION public.fixture_ledger_adjustment() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NEW.valor IS DISTINCT FROM OLD.valor THEN
   INSERT INTO public.fixture_ledger(mensalidade_id,delta)
   VALUES(NEW.id,NEW.valor-OLD.valor);
 END IF;
 RETURN NULL;
END $$;
CREATE TRIGGER fixture_ledger AFTER UPDATE ON public.mensalidades
FOR EACH ROW EXECUTE FUNCTION public.fixture_ledger_adjustment();

-- Nonce must surround the enrollment update.
CREATE FUNCTION public.fixture_enrollment_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NEW.turma_id IS DISTINCT FROM OLD.turma_id AND NOT EXISTS (
   SELECT 1 FROM public.balcao_pauta_turma_correction_nonce n
   WHERE n.matricula_id=NEW.id AND n.escola_id=NEW.escola_id
     AND n.turma_origem_id=OLD.turma_id AND n.turma_destino_id=NEW.turma_id
 ) THEN RAISE EXCEPTION 'Missing authorized academic correction nonce'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER fixture_enrollment_guard BEFORE UPDATE OF turma_id ON public.matriculas
FOR EACH ROW EXECUTE FUNCTION public.fixture_enrollment_guard();

COMMIT;

BEGIN;
SELECT set_config('klasse.fixture_actor','22222222-2222-2222-2222-222222222222',true);
SELECT set_config('klasse.fixture_school','11111111-1111-1111-1111-111111111111',true);
SELECT set_config('klasse.fixture_allowed','on',true);

INSERT INTO public.anos_letivos VALUES
 ('44444444-4444-4444-4444-444444444444','11111111-1111-1111-1111-111111111111',2026,true);
INSERT INTO public.turmas VALUES
 ('55555555-5555-5555-5555-555555555555','11111111-1111-1111-1111-111111111111','ESG-8',
  '77777777-7777-7777-7777-777777777777','99999999-9999-9999-9999-999999999999',
  2026,'44444444-4444-4444-4444-444444444444','44444444-4444-4444-4444-444444444444','ativo',40),
 ('66666666-6666-6666-6666-666666666666','11111111-1111-1111-1111-111111111111','ESG-9',
  '88888888-8888-8888-8888-888888888888','99999999-9999-9999-9999-999999999999',
  2026,'44444444-4444-4444-4444-444444444444','44444444-4444-4444-4444-444444444444','ativo',40),
 ('ffffffff-ffff-ffff-ffff-ffffffffffff','11111111-1111-1111-1111-111111111111','ESG-10-no-price',
  '12121212-1212-1212-1212-121212121212','99999999-9999-9999-9999-999999999999',
  2026,'44444444-4444-4444-4444-444444444444','44444444-4444-4444-4444-444444444444','ativo',40);
INSERT INTO public.matriculas
 (id,escola_id,aluno_id,turma_id,session_id,ano_letivo,ativo,status,data_inicio_financeiro)
 VALUES
 ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa','11111111-1111-1111-1111-111111111111',
 '33333333-3333-3333-3333-333333333333','55555555-5555-5555-5555-555555555555',
 '44444444-4444-4444-4444-444444444444',2026,true,'ativo','2026-09-01'),
 ('dddddddd-dddd-dddd-dddd-dddddddddddd','11111111-1111-1111-1111-111111111111',
 'eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee','55555555-5555-5555-5555-555555555555',
 '44444444-4444-4444-4444-444444444444',2026,true,'ativo','2026-09-01');
INSERT INTO public.financeiro_tabelas
(id,escola_id,ano_letivo,curso_id,classe_id,session_id,valor_mensalidade,updated_at,created_at)
 VALUES
 ('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb','11111111-1111-1111-1111-111111111111',2026,
 '99999999-9999-9999-9999-999999999999','77777777-7777-7777-7777-777777777777',
 '44444444-4444-4444-4444-444444444444',4000,now(),now()),
 ('cccccccc-cccc-cccc-cccc-cccccccccccc','11111111-1111-1111-1111-111111111111',2026,
 '99999999-9999-9999-9999-999999999999','88888888-8888-8888-8888-888888888888',
 '44444444-4444-4444-4444-444444444444',5000,now(),now());

INSERT INTO public.mensalidades
(escola_id,aluno_id,matricula_id,turma_id,ano_letivo,status,valor,valor_previsto,valor_original,valor_pago_total,desconto_aplicado,tabela_id)
SELECT '11111111-1111-1111-1111-111111111111','33333333-3333-3333-3333-333333333333',
 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa','55555555-5555-5555-5555-555555555555',
 '2026','pendente',4000,4000,4000,0,0,CASE WHEN n=1 THEN NULL ELSE 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb'::uuid END
FROM generate_series(1,8) AS n;
WITH paid AS (
 INSERT INTO public.mensalidades
(escola_id,aluno_id,matricula_id,turma_id,ano_letivo,status,valor,valor_previsto,valor_original,valor_pago_total,desconto_aplicado,tabela_id)
SELECT '11111111-1111-1111-1111-111111111111','33333333-3333-3333-3333-333333333333',
 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa','55555555-5555-5555-5555-555555555555',
 '2026','pago',4000,4000,4000,4000,0,'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb'
FROM generate_series(1,2) RETURNING id
)
INSERT INTO public.pagamentos(aluno_id,escola_id,mensalidade_id,status,valor_pago)
SELECT '33333333-3333-3333-3333-333333333333','11111111-1111-1111-1111-111111111111',
id,'settled',4000 FROM paid;
INSERT INTO public.mensalidades
(escola_id,aluno_id,matricula_id,turma_id,ano_letivo,status,valor,valor_previsto,valor_original,valor_pago_total,desconto_aplicado,tabela_id)
VALUES
('11111111-1111-1111-1111-111111111111','33333333-3333-3333-3333-333333333333',
 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa','55555555-5555-5555-5555-555555555555',
 '2026','cancelado',4000,4000,4000,0,0,'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb'),
('11111111-1111-1111-1111-111111111111','33333333-3333-3333-3333-333333333333',
 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa','55555555-5555-5555-5555-555555555555',
 '2026','pendente',3900,3900,4000,0,100,'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb');
WITH reserved AS (
 INSERT INTO public.mensalidades
(escola_id,aluno_id,matricula_id,turma_id,ano_letivo,status,valor,valor_previsto,valor_original,valor_pago_total,desconto_aplicado,tabela_id)
VALUES
('11111111-1111-1111-1111-111111111111','33333333-3333-3333-3333-333333333333',
 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa','55555555-5555-5555-5555-555555555555',
 '2026','pendente',4000,4000,4000,0,0,'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb')
 RETURNING id
)
INSERT INTO public.pagamento_intents(id,escola_id,aluno_id,meta,status)
SELECT gen_random_uuid(),'11111111-1111-1111-1111-111111111111',
'33333333-3333-3333-3333-333333333333',jsonb_build_object('mensalidade_id',id),'settled'
FROM reserved;
-- Enrollment used to assert that missing target pricing rolls back cleanly.
INSERT INTO public.mensalidades
(escola_id,aluno_id,matricula_id,turma_id,ano_letivo,status,valor,valor_previsto,valor_original,valor_pago_total,desconto_aplicado,tabela_id)
VALUES
('11111111-1111-1111-1111-111111111111','eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee',
 'dddddddd-dddd-dddd-dddd-dddddddddddd','55555555-5555-5555-5555-555555555555',
 '2026','pendente',4000,4000,4000,0,0,'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb');


-- A separate pupil entered in Primary 6 instead of Secondary 7, within 2026.
-- Different courses, same school and academic session; one untouched fee.
INSERT INTO public.turmas
 (id,escola_id,nome,classe_id,curso_id,ano_letivo,session_id,ano_letivo_id,status_validacao,capacidade_maxima)
VALUES
 ('16161616-1616-4161-8161-161616161616','11111111-1111-1111-1111-111111111111','EP-6ª Classe-M-A',
  '18181818-1818-4181-8181-181818181818','20202020-2020-4202-8202-202020202020',2026,
  '44444444-4444-4444-4444-444444444444','44444444-4444-4444-4444-444444444444','ativo',40),
 ('17171717-1717-4171-8171-171717171717','11111111-1111-1111-1111-111111111111','ESG-7ª Classe-T-A',
  '19191919-1919-4191-8191-191919191919','21212121-2121-4212-8212-212121212121',2026,
  '44444444-4444-4444-4444-444444444444','44444444-4444-4444-4444-444444444444','ativo',40);
INSERT INTO public.matriculas
 (id,escola_id,aluno_id,turma_id,session_id,ano_letivo,ativo,status,data_inicio_financeiro)
VALUES
 ('14141414-1414-4141-8414-141414141414','11111111-1111-1111-1111-111111111111',
  '25252525-2525-4252-8252-252525252525','16161616-1616-4161-8161-161616161616',
  '44444444-4444-4444-4444-444444444444',2026,true,'ativo','2026-09-01');
INSERT INTO public.financeiro_tabelas
 (id,escola_id,ano_letivo,curso_id,classe_id,session_id,valor_mensalidade,updated_at,created_at)
VALUES
 ('23232323-2323-4232-8232-232323232323','11111111-1111-1111-1111-111111111111',2026,
  '20202020-2020-4202-8202-202020202020','18181818-1818-4181-8181-181818181818',
  '44444444-4444-4444-4444-444444444444',3000,now(),now()),
 ('24242424-2424-4242-8242-242424242424','11111111-1111-1111-1111-111111111111',2026,
  '21212121-2121-4212-8212-212121212121','19191919-1919-4191-8191-191919191919',
  '44444444-4444-4444-4444-444444444444',4000,now(),now());
INSERT INTO public.mensalidades
 (escola_id,aluno_id,matricula_id,turma_id,ano_letivo,status,valor,valor_previsto,valor_original,valor_pago_total,desconto_aplicado,tabela_id)
VALUES
 ('11111111-1111-1111-1111-111111111111','25252525-2525-4252-8252-252525252525',
  '14141414-1414-4141-8414-141414141414','16161616-1616-4161-8161-161616161616',
  '2026','pendente',3000,3000,3000,0,0,'23232323-2323-4232-8232-232323232323');

COMMIT;
\ir ../proposals/atomic_enrollment_tuition_sync.sql

BEGIN;
SELECT set_config('klasse.fixture_actor','22222222-2222-2222-2222-222222222222',true);
SELECT set_config('klasse.fixture_school','11111111-1111-1111-1111-111111111111',true);
SELECT set_config('klasse.fixture_allowed','on',true);

DO $case$
DECLARE
 v_denied boolean := false;
BEGIN
 PERFORM set_config('klasse.fixture_allowed','off',true);
 BEGIN
  PERFORM public.retificar_classe_matricula(
   'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa','66666666-6666-6666-6666-666666666666',
   'Correcao de classe documentada',true);
 EXCEPTION WHEN others THEN
  IF SQLERRM LIKE 'AUTH:%' THEN v_denied := true; ELSE RAISE; END IF;
 END;
 IF NOT v_denied THEN RAISE EXCEPTION 'Unauthorized reprice permitted'; END IF;
 PERFORM set_config('klasse.fixture_allowed','on',true);

 PERFORM set_config('klasse.fixture_school','31313131-3131-3131-3131-313131313131',true);
 v_denied := false;
 BEGIN
  PERFORM public.retificar_classe_matricula(
   'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa','66666666-6666-6666-6666-666666666666',
   'Correcao de classe documentada',true);
 EXCEPTION WHEN others THEN
  IF SQLERRM LIKE 'DATA:%' THEN v_denied := true; ELSE RAISE; END IF;
 END;
 IF NOT v_denied THEN RAISE EXCEPTION 'Cross-school reprice permitted'; END IF;
 PERFORM set_config('klasse.fixture_school','11111111-1111-1111-1111-111111111111',true);

 BEGIN
  PERFORM public.retificar_classe_matricula(
   'dddddddd-dddd-dddd-dddd-dddddddddddd','ffffffff-ffff-ffff-ffff-ffffffffffff',
   'Teste de falta de tarifa de destino',true);
  RAISE EXCEPTION 'Missing price did not stop class correction';
 EXCEPTION WHEN sqlstate 'P1051' THEN NULL;
 END;
 IF (SELECT turma_id FROM public.matriculas WHERE id='dddddddd-dddd-dddd-dddd-dddddddddddd')
    IS DISTINCT FROM '55555555-5555-5555-5555-555555555555'::uuid
 THEN RAISE EXCEPTION 'Missing price changed enrollment before failure'; END IF;

 PERFORM public.retificar_classe_matricula(
  'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa','66666666-6666-6666-6666-666666666666',
  'Correcao de classe documentada',true);

 IF (SELECT turma_id FROM public.matriculas WHERE id='aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa')
    IS DISTINCT FROM '66666666-6666-6666-6666-666666666666'::uuid
 THEN RAISE EXCEPTION 'Enrollment class change missing'; END IF;
 IF (SELECT count(*) FROM public.mensalidades
     WHERE matricula_id='aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'
       AND status='pendente' AND valor=5000
       AND tabela_id='cccccccc-cccc-cccc-cccc-cccccccccccc'::uuid
       AND turma_id='66666666-6666-6666-6666-666666666666'::uuid) <> 8
 THEN RAISE EXCEPTION 'Unpaid tuition repricing failed'; END IF;
 IF (SELECT count(*) FROM public.mensalidades
     WHERE matricula_id='aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'
       AND status='pago' AND valor=4000 AND valor_pago_total=4000) <> 2
 THEN RAISE EXCEPTION 'Settled months were overwritten'; END IF;
 IF (SELECT count(*) FROM public.mensalidades
     WHERE matricula_id='aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'
       AND status='cancelado' AND valor=4000) <> 1
 THEN RAISE EXCEPTION 'Cancelled month was overwritten'; END IF;
 IF (SELECT count(*) FROM public.mensalidades
     WHERE matricula_id='aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'
       AND status='pendente' AND valor IN (3900,4000)) <> 2
 THEN RAISE EXCEPTION 'Custom/authorized unpaid months were overwritten'; END IF;
 IF (SELECT count(*) FROM public.pagamentos WHERE status='settled' AND valor_pago=4000) <> 2
 THEN RAISE EXCEPTION 'Payments altered'; END IF;
 IF (SELECT count(*) FROM public.fixture_ledger WHERE delta=1000) <> 8
 THEN RAISE EXCEPTION 'Append-only ledger did not record 8 adjustments'; END IF;
 IF (SELECT sum(delta) FROM public.fixture_ledger) <> 8000
 THEN RAISE EXCEPTION 'Ledger adjustment sum incorrect'; END IF;
 IF (SELECT count(*) FROM public.audit_logs
     WHERE action='MATRICULA_CLASSE_RETIFICADA'
       AND details->>'mensalidades_reprecificadas'='8'
       AND details->>'mensalidades_para_revisao'='2') <> 1
 THEN RAISE EXCEPTION 'Audit lacks repricing and manual review counts'; END IF;
 IF EXISTS (SELECT 1 FROM public.balcao_pauta_turma_correction_nonce)
 THEN RAISE EXCEPTION 'Academic correction nonce leaked'; END IF;
END $case$;

-- The grade-6 to grade-7 cross-course correction must write a single record
-- and resolve the SECONDARY tariff (never reuse the PRIMARY course table).
DO $bridge$
BEGIN
 PERFORM public.retificar_classe_matricula(
  '14141414-1414-4141-8414-141414141414',
  '17171717-1717-4171-8171-171717171717',
  'Matrícula corrigida de sexta para sétima classe',true);
 IF NOT EXISTS (
  SELECT 1 FROM public.matriculas m
  WHERE m.id='14141414-1414-4141-8414-141414141414'
    AND m.turma_id='17171717-1717-4171-8171-171717171717'
    AND m.session_id='44444444-4444-4444-4444-444444444444'
    AND m.ano_letivo=2026
 ) THEN RAISE EXCEPTION 'Sixth to seventh cross-course correction failed'; END IF;
 IF NOT EXISTS (
  SELECT 1 FROM public.mensalidades mn
  WHERE mn.matricula_id='14141414-1414-4141-8414-141414141414'
    AND mn.status='pendente' AND mn.valor=4000
    AND mn.tabela_id='24242424-2424-4242-8242-242424242424'
    AND mn.turma_id='17171717-1717-4171-8171-171717171717'
 ) THEN RAISE EXCEPTION 'Secondary first-cycle tuition was not selected'; END IF;
 IF (SELECT COUNT(*) FROM public.fixture_ledger WHERE delta=1000) <> 9
 THEN RAISE EXCEPTION 'Expected exactly one additional cross-course ledger adjustment'; END IF;
 IF NOT EXISTS (
   SELECT 1 FROM public.audit_logs a
   WHERE a.action='MATRICULA_CLASSE_RETIFICADA'
     AND a.entity_id='14141414-1414-4141-8414-141414141414'
     AND a.details->>'mensalidades_reprecificadas'='1'
 ) THEN RAISE EXCEPTION 'Cross-course audit missing'; END IF;
END $bridge$;

-- Same-class direct update exercises the shared trigger independently of RPC.
INSERT INTO public.turmas
(id,escola_id,nome,classe_id,curso_id,ano_letivo,session_id,ano_letivo_id,status_validacao,capacidade_maxima)
SELECT '35353535-3535-4535-8535-353535353535',escola_id,'ESG-8 B',classe_id,curso_id,ano_letivo,session_id,ano_letivo_id,status_validacao,capacidade_maxima
FROM public.turmas WHERE id='55555555-5555-5555-5555-555555555555';
INSERT INTO public.balcao_pauta_turma_correction_nonce VALUES
('11111111-1111-1111-1111-111111111111','dddddddd-dddd-dddd-dddd-dddddddddddd','22222222-2222-2222-2222-222222222222','55555555-5555-5555-5555-555555555555','35353535-3535-4535-8535-353535353535');
UPDATE public.matriculas SET turma_id='35353535-3535-4535-8535-353535353535' WHERE id='dddddddd-dddd-dddd-dddd-dddddddddddd';
DO $same$
BEGIN
 IF NOT EXISTS (SELECT 1 FROM public.mensalidades WHERE matricula_id='dddddddd-dddd-dddd-dddd-dddddddddddd' AND turma_id='35353535-3535-4535-8535-353535353535' AND valor=4000 AND status='pendente')
 THEN RAISE EXCEPTION 'Same-class transfer did not preserve price and synchronize turma'; END IF;
 IF (SELECT count(*) FROM public.fixture_ledger WHERE delta=1000)<>9
 THEN RAISE EXCEPTION 'Same-class move generated a price adjustment'; END IF;
 IF has_function_privilege('authenticated','internal.sync_matricula_financeiro_turma_v1()','EXECUTE')
 OR has_function_privilege('anon','internal.sync_matricula_financeiro_turma_v1()','EXECUTE')
 OR has_function_privilege('service_role','internal.sync_matricula_financeiro_turma_v1()','EXECUTE')
 THEN RAISE EXCEPTION 'Internal trigger function exposed'; END IF;
 IF (SELECT count(*) FROM public.audit_logs WHERE action='MATRICULA_FINANCEIRO_REVISAO_NECESSARIA' AND portal='super_admin')<>2
 THEN RAISE EXCEPTION 'Protected unpaid title diagnostics missing'; END IF;
END $same$;

DO $protected$
DECLARE v_id uuid; v_denied boolean; v_school constant uuid:='11111111-1111-1111-1111-111111111111';
 v_student constant uuid:='33333333-3333-3333-3333-333333333333';
BEGIN
 IF (SELECT count(*) FROM internal.mensalidade_transfer_holds WHERE escola_id=v_school)<>2 THEN
   RAISE EXCEPTION 'Expected durable holds for discounted and evidence-bearing titles'; END IF;
 FOR v_id IN SELECT mensalidade_id FROM internal.mensalidade_transfer_holds WHERE escola_id=v_school LOOP
   IF (public.financeiro_estado_cobranca_mensalidade(v_school,v_student,v_id)->>'bloqueada')::boolean IS DISTINCT FROM true
   THEN RAISE EXCEPTION 'Hold missing from scoped read'; END IF;
   BEGIN
     INSERT INTO public.pagamentos(escola_id,aluno_id,mensalidade_id,status,valor_pago)
       VALUES(v_school,v_student,v_id,'pending',100);
     RAISE EXCEPTION 'Held payment accepted';
   EXCEPTION WHEN SQLSTATE 'P1061' THEN NULL; END;
   BEGIN
     INSERT INTO public.financeiro_pagamento_alocacoes VALUES(gen_random_uuid(),v_school,v_id,'aplicacao');
     RAISE EXCEPTION 'Held allocation accepted';
   EXCEPTION WHEN SQLSTATE 'P1061' THEN NULL; END;
   BEGIN
     INSERT INTO public.payment_references(school_id,obligation_id,amount,status) VALUES(v_school,v_id,4000,'pending');
     RAISE EXCEPTION 'Held reference accepted';
   EXCEPTION WHEN SQLSTATE 'P1061' THEN NULL; END;
   BEGIN
     INSERT INTO public.financeiro_cobrancas VALUES(gen_random_uuid(),v_student,v_school,v_id,'enviada');
     RAISE EXCEPTION 'Held collection accepted';
   EXCEPTION WHEN SQLSTATE 'P1061' THEN NULL; END;
 END LOOP;
 SELECT id INTO v_id FROM public.mensalidades
  WHERE matricula_id='aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa' AND status='pendente' AND valor=5000 LIMIT 1;
 INSERT INTO public.payment_references(school_id,obligation_id,amount,status) VALUES(v_school,v_id,5000,'pending');
 BEGIN
   INSERT INTO public.payment_references(school_id,obligation_id,amount,status) VALUES(v_school,v_id,4000,'pending');
   RAISE EXCEPTION 'Stale amount accepted';
 EXCEPTION WHEN SQLSTATE 'P1063' THEN NULL; END;
 BEGIN
   INSERT INTO public.pagamentos(escola_id,aluno_id,mensalidade_id,status,valor_pago)
     VALUES('31313131-3131-3131-3131-313131313131',v_student,v_id,'pending',100);
   RAISE EXCEPTION 'Cross-tenant payment accepted';
 EXCEPTION WHEN SQLSTATE 'P1060' THEN NULL; END;
 PERFORM set_config('klasse.fixture_school','31313131-3131-3131-3131-313131313131',true);
 BEGIN
   PERFORM public.financeiro_estado_cobranca_mensalidade(v_school,v_student,v_id);
   RAISE EXCEPTION 'Cross-tenant hold read accepted';
 EXCEPTION WHEN SQLSTATE '42501' THEN NULL; END;
 PERFORM set_config('klasse.fixture_school',v_school::text,true);
 IF has_table_privilege('authenticated','internal.mensalidade_transfer_holds','UPDATE')
 OR has_table_privilege('authenticated','internal.mensalidade_transfer_holds','DELETE')
 OR has_function_privilege('anon','public.financeiro_estado_cobranca_mensalidade(uuid,uuid,uuid)','EXECUTE')
 THEN RAISE EXCEPTION 'Hold access leaked'; END IF;
END $protected$;

-- Run the scoped API under the actual database role as well as the fixture
-- tenant claim. The private table has no client privileges.
SET LOCAL ROLE authenticated;
DO $role$
BEGIN
 BEGIN
   PERFORM public.financeiro_estado_cobranca_mensalidade('31313131-3131-3131-3131-313131313131','33333333-3333-3333-3333-333333333333','aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa');
   RAISE EXCEPTION 'Authenticated role crossed tenant';
 EXCEPTION WHEN SQLSTATE '42501' THEN NULL; END;
 BEGIN
   DELETE FROM internal.mensalidade_transfer_holds;
   RAISE EXCEPTION 'Authenticated role deleted hold';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $role$;
RESET ROLE;

-- Separate enrollment with 25% scholarship after January and no discount
-- before its effective competence. Exact legacy base 4000 -> 5000.
INSERT INTO public.matriculas(id,escola_id,aluno_id,turma_id,session_id,ano_letivo,ativo,status,data_inicio_financeiro,bolsa_parcial_percentagem,bolsa_parcial_periodos)
VALUES ('45454545-4545-4545-8545-454545454545','11111111-1111-1111-1111-111111111111','46464646-4646-4646-8646-464646464646','55555555-5555-5555-5555-555555555555','44444444-4444-4444-4444-444444444444',2026,true,'ativo','2026-09-01',25,'[{"inicio":"2027-01-01","percentagem":25}]');
INSERT INTO public.mensalidades(escola_id,aluno_id,matricula_id,turma_id,ano_letivo,status,valor,valor_previsto,valor_original,valor_pago_total,desconto_aplicado,tabela_id,data_vencimento)
VALUES
('11111111-1111-1111-1111-111111111111','46464646-4646-4646-8646-464646464646','45454545-4545-4545-8545-454545454545','55555555-5555-5555-5555-555555555555','2026','pendente',4000,4000,4000,0,0,NULL,'2026-12-10'),
('11111111-1111-1111-1111-111111111111','46464646-4646-4646-8646-464646464646','45454545-4545-4545-8545-454545454545','55555555-5555-5555-5555-555555555555','2026','pendente',3000,3000,4000,0,1000,NULL,'2027-01-10');
SELECT public.retificar_classe_matricula('45454545-4545-4545-8545-454545454545','66666666-6666-6666-6666-666666666666','Teste bolsa parcial por competência',true);
DO $scholar$
BEGIN
 IF NOT EXISTS(SELECT 1 FROM public.mensalidades WHERE matricula_id='45454545-4545-4545-8545-454545454545'
   AND data_vencimento='2026-12-10' AND valor=5000 AND valor_original=5000 AND desconto_aplicado=0)
 OR NOT EXISTS(SELECT 1 FROM public.mensalidades WHERE matricula_id='45454545-4545-4545-8545-454545454545'
   AND data_vencimento='2027-01-10' AND valor=3750 AND valor_original=5000 AND desconto_aplicado=1250)
 THEN RAISE EXCEPTION 'Scholarship rate or effective competence changed'; END IF;
 IF (SELECT bolsa_parcial_periodos FROM public.matriculas WHERE id='45454545-4545-4545-8545-454545454545')
   IS DISTINCT FROM '[{"inicio":"2027-01-01","percentagem":25}]'::jsonb
 THEN RAISE EXCEPTION 'Scholarship configuration mutated'; END IF;
END $scholar$;

-- Full scholarship: never turn an existing waiver into a charge. Any open
-- pre-existing title with an integral scholarship is held for canonical review.
INSERT INTO public.matriculas(id,escola_id,aluno_id,turma_id,session_id,ano_letivo,ativo,status,data_inicio_financeiro,bolsa_integral)
VALUES ('47474747-4747-4747-8747-474747474747','11111111-1111-1111-1111-111111111111','48484848-4848-4848-8848-484848484848','55555555-5555-5555-5555-555555555555','44444444-4444-4444-4444-444444444444',2026,true,'ativo','2026-09-01',true);
INSERT INTO public.mensalidades(escola_id,aluno_id,matricula_id,turma_id,ano_letivo,status,valor,valor_previsto,valor_original,valor_pago_total,desconto_aplicado,tabela_id,data_vencimento,bolsa_isencao_integral)
VALUES
('11111111-1111-1111-1111-111111111111','48484848-4848-4848-8848-484848484848','47474747-4747-4747-8747-474747474747','55555555-5555-5555-5555-555555555555','2026','isento',0,0,4000,0,4000,NULL,'2027-01-10',true),
('11111111-1111-1111-1111-111111111111','48484848-4848-4848-8848-484848484848','47474747-4747-4747-8747-474747474747','55555555-5555-5555-5555-555555555555','2026','pendente',4000,4000,4000,0,0,NULL,'2026-12-10',false);
SELECT public.retificar_classe_matricula('47474747-4747-4747-8747-474747474747','66666666-6666-6666-6666-666666666666','Teste preservação bolsa integral',true);
DO $integral$
BEGIN
 IF NOT EXISTS(SELECT 1 FROM public.mensalidades WHERE matricula_id='47474747-4747-4747-8747-474747474747' AND status='isento' AND valor=0 AND bolsa_isencao_integral)
 OR NOT EXISTS(SELECT 1 FROM internal.mensalidade_transfer_holds h JOIN public.mensalidades m ON m.id=h.mensalidade_id
 WHERE h.matricula_id='47474747-4747-4747-8747-474747474747' AND m.status='pendente' AND m.valor=4000)
 THEN RAISE EXCEPTION 'Full scholarship protection failed'; END IF;
END $integral$;

-- Technical holds cannot be released by school roles or an unrelated school
-- selector. A deterministic retry releases only the title with proven price.
DO $review$
DECLARE v_good uuid; v_bad uuid; v_res jsonb;
 v_school constant uuid:='11111111-1111-1111-1111-111111111111';
 v_student constant uuid:='eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee';
 v_enrollment constant uuid:='dddddddd-dddd-dddd-dddd-dddddddddddd';
 v_current constant uuid:='35353535-3535-4535-8535-353535353535';
BEGIN
 INSERT INTO public.mensalidades(escola_id,aluno_id,matricula_id,turma_id,ano_letivo,status,valor,valor_previsto,valor_original,valor_pago_total,desconto_aplicado)
 VALUES(v_school,v_student,v_enrollment,NULL,'2026','pendente',4000,4000,3500,0,0) RETURNING id INTO v_good;
 IF (public.financeiro_estado_cobranca_mensalidade(v_school,v_student,v_good)->>'bloqueada')::boolean
 THEN RAISE EXCEPTION 'Price-proven legacy title falsely blocked'; END IF;
 INSERT INTO public.mensalidades(escola_id,aluno_id,matricula_id,turma_id,ano_letivo,status,valor,valor_previsto,valor_pago_total,desconto_aplicado)
 VALUES(v_school,v_student,v_enrollment,NULL,'2026','pendente',3500,3500,0,0) RETURNING id INTO v_bad;
 IF (public.financeiro_estado_cobranca_mensalidade(v_school,v_student,v_bad)->>'bloqueada')::boolean IS DISTINCT FROM true
 THEN RAISE EXCEPTION 'Unknown legacy price accepted'; END IF;
 -- A protected title with no financial evidence and exact source price.
 INSERT INTO public.mensalidades(escola_id,aluno_id,matricula_id,turma_id,ano_letivo,status,valor,valor_previsto,valor_original,valor_pago_total,desconto_aplicado)
 VALUES(v_school,v_student,v_enrollment,'55555555-5555-5555-5555-555555555555','2026','pendente',4000,4000,4000,0,0) RETURNING id INTO v_good;
 INSERT INTO internal.mensalidade_transfer_holds(mensalidade_id,escola_id,aluno_id,matricula_id,turma_origem_id,turma_destino_id,motivo)
 VALUES(v_good,v_school,v_student,v_enrollment,'55555555-5555-5555-5555-555555555555',v_current,'origem_preco_indeterminada');
 BEGIN
   PERFORM public.super_admin_reconciliar_mensalidade_transferida(v_school,v_good);
   RAISE EXCEPTION 'School role released hold';
 EXCEPTION WHEN SQLSTATE '42501' THEN NULL; END;
 PERFORM set_config('klasse.fixture_super_admin','on',true);
 v_res:=public.super_admin_reconciliar_mensalidade_transferida('31313131-3131-3131-3131-313131313131',v_good);
 IF v_res->>'estado'<>'sem_bloqueio' OR NOT EXISTS(SELECT 1 FROM internal.mensalidade_transfer_holds WHERE mensalidade_id=v_good)
 THEN RAISE EXCEPTION 'Wrong school mutated hold'; END IF;
 IF jsonb_array_length(public.super_admin_mensalidades_transfer_revisao(v_school,v_student))<>1
 THEN RAISE EXCEPTION 'Review queue missing protected title'; END IF;
 v_res:=public.super_admin_reconciliar_mensalidade_transferida(v_school,v_good);
 IF v_res->>'estado'<>'resolvida'
   OR EXISTS(SELECT 1 FROM internal.mensalidade_transfer_holds WHERE mensalidade_id=v_good)
   OR NOT EXISTS(SELECT 1 FROM public.mensalidades WHERE id=v_good AND turma_id=v_current AND valor=4000)
 THEN RAISE EXCEPTION 'Deterministic release failed'; END IF;
 IF (public.financeiro_estado_cobranca_mensalidade(v_school,v_student,v_good)->>'bloqueada')::boolean
 THEN RAISE EXCEPTION 'Reconciled title remains blocked'; END IF;
 -- Protected discounted title cannot be cleared by pressing retry.
 SELECT mensalidade_id INTO v_bad FROM internal.mensalidade_transfer_holds WHERE motivo='condicao_financeira_especial' LIMIT 1;
 v_res:=public.super_admin_reconciliar_mensalidade_transferida(v_school,v_bad);
 IF v_res->>'estado'<>'revisao_financeira_necessaria' OR NOT EXISTS(SELECT 1 FROM internal.mensalidade_transfer_holds WHERE mensalidade_id=v_bad)
 THEN RAISE EXCEPTION 'Unsafe hold released'; END IF;
 PERFORM set_config('klasse.fixture_super_admin','off',true);
END $review$;
-- The fixture's historical protection is intentionally stronger than the real
-- canonical settlement/reversal RPC. Disable only that fixture-only guard
-- inside this rolled-back transaction to exercise legitimate balance writes.
ALTER TABLE public.mensalidades DISABLE TRIGGER fixture_monthly_guard;
DO $settlement_reversal$
DECLARE v_id uuid;
BEGIN
 INSERT INTO public.mensalidades(escola_id,aluno_id,matricula_id,turma_id,ano_letivo,status,valor,valor_previsto,valor_pago_total)
 VALUES('11111111-1111-1111-1111-111111111111','eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee','dddddddd-dddd-dddd-dddd-dddddddddddd','35353535-3535-4535-8535-353535353535','2026','pendente',4000,4000,0)
 RETURNING id INTO v_id;
 UPDATE public.mensalidades SET status='pago',valor_pago_total=4000 WHERE id=v_id;
 UPDATE public.mensalidades SET status='pago_parcial',valor_pago_total=2000 WHERE id=v_id;
 IF NOT EXISTS(SELECT 1 FROM public.mensalidades WHERE id=v_id AND status='pago_parcial' AND valor_pago_total=2000)
 THEN RAISE EXCEPTION 'Legitimate partial reversal was blocked'; END IF;
 -- A hold must continue to reject an increase, even after a partial reversal.
 INSERT INTO internal.mensalidade_transfer_holds(mensalidade_id,escola_id,aluno_id,matricula_id,turma_origem_id,turma_destino_id,motivo)
 VALUES(v_id,'11111111-1111-1111-1111-111111111111','eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee','dddddddd-dddd-dddd-dddd-dddddddddddd','35353535-3535-4535-8535-353535353535','35353535-3535-4535-8535-353535353535','evidencia_financeira');
 BEGIN
   UPDATE public.mensalidades SET status='pago',valor_pago_total=4000 WHERE id=v_id;
   RAISE EXCEPTION 'Held title accepted settlement';
 EXCEPTION WHEN SQLSTATE 'P1061' THEN NULL; END;
END $settlement_reversal$;
ALTER TABLE public.mensalidades ENABLE TRIGGER fixture_monthly_guard;

ROLLBACK;
\echo 'Atomic enrollment tuition synchronization regression passed'
