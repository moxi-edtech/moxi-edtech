\set ON_ERROR_STOP on
-- Disposable database only, after class_organization_writer_fixture.sql and the
-- extracted authority/evidence/document/archive helpers. Tables are reduced;
-- retificar, conclusion, history and the whole correction are the real SQL.
ALTER TABLE public.matriculas ADD COLUMN data_inicio_financeiro date;
ALTER TABLE public.notas ADD COLUMN is_isento boolean DEFAULT false;
ALTER TABLE public.pauta_conclusoes ALTER COLUMN id SET DEFAULT gen_random_uuid(), ADD COLUMN total_alunos int, ADD COLUMN total_componentes int, ADD COLUMN concluido_por uuid,
 ADD UNIQUE(escola_id,turma_disciplina_id,periodo_letivo_id);
ALTER TABLE public.pautas_oficiais ADD COLUMN periodo_letivo_id uuid;
ALTER TABLE public.mensalidades ADD COLUMN aluno_id uuid, ADD COLUMN valor numeric;
ALTER TABLE internal.mensalidade_transfer_holds ADD COLUMN mensalidade_id uuid;
ALTER TABLE public.curso_matriz ADD COLUMN avaliacao_mode text, ADD COLUMN avaliacao_modelo_id uuid, ADD COLUMN avaliacao_disciplina_id uuid;
CREATE TABLE public.cursos(id uuid,escola_id uuid,nome text);
CREATE TABLE public.documentos_emitidos(escola_id uuid,aluno_id uuid,tipo text,dados_snapshot jsonb,revoked_at timestamptz);
CREATE TABLE public.fechamento_academico_jobs(escola_id uuid,ano_letivo_id uuid,estado text,matricula_ids uuid[],turma_ids uuid[]);
CREATE TABLE public.financeiro_tabelas(id uuid DEFAULT gen_random_uuid(),escola_id uuid,ano_letivo int,curso_id uuid,classe_id uuid,valor_mensalidade numeric);
CREATE TABLE public.notas_avaliacoes(matricula_id uuid);
CREATE TABLE public.lancamentos(escola_id uuid,matricula_id uuid);
CREATE TABLE public.historico_snapshot_locks(escola_id uuid,matricula_id uuid);
CREATE TABLE public.historico_anos(escola_id uuid,matricula_id uuid,aluno_id uuid,turma_id uuid,ano_letivo int);
CREATE TABLE public.reapreciacao_pedidos(escola_id uuid,matricula_id uuid);
CREATE TABLE public.raa_indisciplina_eventos(escola_id uuid,matricula_id uuid);
CREATE TABLE public.aluno_falta_justificacoes(escola_id uuid,matricula_id uuid);
CREATE TABLE public.melhoria_nota_pedidos(escola_id uuid,matricula_id uuid);
CREATE TABLE public.dependencias_academicas_transicao(escola_id uuid,matricula_origem_id uuid,matricula_destino_id uuid);
CREATE TABLE public.promocoes_com_pendencias(escola_id uuid,matricula_origem_id uuid,matricula_destino_id uuid);
CREATE TABLE public.excecoes_pauta(escola_id uuid,turma_id uuid);
CREATE TABLE public.presencas_deprecated(escola_id uuid,aluno_id uuid,turma_id uuid);
CREATE TABLE public.pagamentos(escola_id uuid,aluno_id uuid,mensalidade_id uuid,status text);
CREATE TABLE public.financeiro_cobrancas(escola_id uuid,aluno_id uuid);
CREATE TABLE public.financeiro_contratos(matricula_id uuid);
CREATE TABLE public.financeiro_lancamentos(matricula_id uuid);
CREATE TABLE public.payment_references(school_id uuid,obligation_id uuid,status text);
CREATE TABLE public.finance_payment_intents(escola_id uuid,mensalidade_id uuid,status text);
CREATE TABLE public.pagamento_intents(escola_id uuid,aluno_id uuid,meta jsonb,status text);
CREATE TABLE public.professores(id uuid,escola_id uuid,profile_id uuid);
CREATE TABLE public.turma_disciplinas_professores(professor_id uuid,escola_id uuid,turma_id uuid,disciplina_id uuid);
ALTER TABLE public.turma_disciplinas ADD COLUMN professor_id uuid;
CREATE FUNCTION public.canonicalize_matricula_status_text(text) RETURNS text LANGUAGE sql IMMUTABLE AS $$SELECT CASE WHEN $1='ativa' THEN 'ativo' ELSE $1 END$$;
CREATE FUNCTION public.financeiro_resolver_preco_v1(uuid,integer,uuid,uuid) RETURNS SETOF public.financeiro_tabelas LANGUAGE sql STABLE AS $$
 SELECT * FROM public.financeiro_tabelas WHERE escola_id=$1 AND ano_letivo=$2 AND curso_id=$3 AND classe_id=$4$$;
CREATE FUNCTION klasse_private.pauta_components_v2(uuid,uuid,jsonb,integer) RETURNS text[] LANGUAGE sql STABLE AS $$SELECT ARRAY['MAC','NPT']$$;
CREATE FUNCTION internal.matricula_curricular_enabled_v1() RETURNS boolean LANGUAGE sql STABLE AS $$SELECT true$$;
CREATE FUNCTION internal.matricula_curricular_eligible_v1(uuid,uuid,uuid) RETURNS boolean LANGUAGE sql STABLE AS $$SELECT true$$;
-- Double of the enrollment trigger's contract: reprices untouched pending fees
-- and leaves the evidence the canonical writer demands.
CREATE OR REPLACE FUNCTION internal.qa_finance_after_move() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE n int; price numeric; tab uuid;
BEGIN
 IF NEW.turma_id IS NOT DISTINCT FROM OLD.turma_id THEN RETURN NEW; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.balcao_pauta_turma_correction_nonce x WHERE x.matricula_id=NEW.id AND x.actor_id=auth.uid() AND x.turma_origem_id=OLD.turma_id AND x.turma_destino_id=NEW.turma_id)
 THEN RAISE EXCEPTION 'QA missing audited correction nonce'; END IF;
 IF nullif(current_setting('qa.fail_enrollment',true),'')=NEW.id::text THEN RAISE EXCEPTION 'QA injected refusal'; END IF;
 SELECT f.id,f.valor_mensalidade INTO tab,price FROM public.turmas t JOIN public.financeiro_tabelas f ON f.escola_id=t.escola_id AND f.classe_id=t.classe_id AND f.curso_id=t.curso_id WHERE t.id=NEW.turma_id;
 UPDATE public.mensalidades SET turma_id=NEW.turma_id,valor=price WHERE matricula_id=NEW.id AND status='pendente';
 GET DIAGNOSTICS n=ROW_COUNT;
 INSERT INTO public.audit_logs(escola_id,actor_id,action,entity,entity_id,portal,details,created_at) VALUES(NEW.escola_id,auth.uid(),'MATRICULA_FINANCEIRO_SINCRONIZADO','matriculas',NEW.id::text,'secretaria',
  jsonb_build_object('txid',txid_current()::text,'turma_origem_id',OLD.turma_id,'turma_destino_id',NEW.turma_id,'sincronizadas',n,'pendentes_protegidas',0,'tabela_destino_id',tab,'propina_destino',price),clock_timestamp());
 RETURN NEW;
END$$;
ALTER TABLE public.audit_logs ADD COLUMN created_at timestamptz DEFAULT now();
