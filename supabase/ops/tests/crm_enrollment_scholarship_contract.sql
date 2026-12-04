\set ON_ERROR_STOP on
\ir internal_crm_team.sql
-- Only the schema dependencies and identity/numbering engines are simplified.
-- The actual canonical enrolment and scholarship function bodies are loaded from source.
ALTER TABLE public.anos_letivos ADD COLUMN id uuid DEFAULT gen_random_uuid(), ADD COLUMN ativo boolean DEFAULT true, ADD COLUMN data_inicio date DEFAULT '2026-09-01', ADD COLUMN data_fim date DEFAULT '2027-08-31', ADD COLUMN created_at timestamptz DEFAULT now();
ALTER TABLE public.alunos ADD COLUMN nome_completo text, ADD COLUMN numero_processo text, ADD COLUMN numero_processo_legado text, ADD COLUMN bi_numero text, ADD COLUMN numero_documento text, ADD COLUMN data_nascimento date;
UPDATE public.alunos SET numero_processo='0001',data_nascimento='2012-05-01' WHERE nome='Ana';
CREATE FUNCTION internal.archived_student_doc(text) RETURNS text LANGUAGE sql IMMUTABLE STRICT AS $$ SELECT nullif(regexp_replace(upper($1),'[^A-Z0-9]','','g'),'') $$;
CREATE FUNCTION internal.archived_student_name(text) RETURNS text LANGUAGE sql IMMUTABLE STRICT AS $$ SELECT lower(regexp_replace($1,'[^a-zA-Z0-9]','','g')) $$;
CREATE FUNCTION internal.resolve_student_identity(uuid,text,date,text,text,uuid) RETURNS uuid LANGUAGE sql AS $$ SELECT $6 $$;
CREATE TABLE public.escola_users(escola_id uuid,user_id uuid,papel text);
CREATE FUNCTION public.current_tenant_escola_id() RETURNS uuid LANGUAGE sql STABLE AS $$SELECT null::uuid$$;
CREATE FUNCTION public.user_has_role_in_school(uuid,text[]) RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT EXISTS(SELECT 1 FROM public.escola_users WHERE escola_id=$1 AND user_id=auth.uid() AND papel=ANY($2)) $$;
CREATE FUNCTION auth.jwt() RETURNS jsonb LANGUAGE sql STABLE AS $$ SELECT '{}'::jsonb $$;
CREATE TABLE public.cursos(id uuid PRIMARY KEY,escola_id uuid,nome text,codigo text,course_code text);
CREATE TABLE public.classes(id uuid PRIMARY KEY,escola_id uuid,curso_id uuid,numero int);
CREATE TABLE public.turmas(id uuid PRIMARY KEY,escola_id uuid,curso_id uuid,classe_id uuid,ano_letivo int,session_id uuid,ano_letivo_id uuid,nome text,turma_codigo text,turno text,letra text,status_validacao text,status_fecho text,capacidade_maxima int,updated_at timestamptz DEFAULT now());
CREATE TABLE public.matriculas(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),escola_id uuid,aluno_id uuid,turma_id uuid,session_id uuid,ano_letivo int,status text,ativo boolean,numero_matricula text,created_at timestamptz DEFAULT now(),updated_at timestamptz DEFAULT now(),bolsa_integral boolean DEFAULT false,bolsa_integral_inicio date,bolsa_integral_motivo text,percentagem_desconto numeric DEFAULT 0,motivo_desconto text,bolsa_parcial_percentagem numeric DEFAULT 0,bolsa_parcial_periodos jsonb DEFAULT '[]',UNIQUE(escola_id,aluno_id,ano_letivo));
CREATE TABLE public.mensalidades(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),escola_id uuid,aluno_id uuid,matricula_id uuid,turma_id uuid,ano_letivo text,status text,valor numeric,valor_previsto numeric,valor_original numeric,valor_pago_total numeric DEFAULT 0,desconto_aplicado numeric DEFAULT 0,data_vencimento date,fiscal_documento_id uuid,status_fiscal text DEFAULT 'pending',bolsa_isencao_integral boolean DEFAULT false,observacoes text);
CREATE TABLE public.pagamentos(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),escola_id uuid,mensalidade_id uuid,valor_pago numeric,status text,fiscal_documento_id uuid,status_fiscal text DEFAULT 'pending');
CREATE TABLE public.documentos_emitidos(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),escola_id uuid,mensalidade_id uuid);
CREATE TABLE public.financeiro_pagamento_alocacoes(escola_id uuid,mensalidade_id uuid);
CREATE TABLE public.financeiro_cobrancas(escola_id uuid,mensalidade_id uuid);
CREATE TABLE public.payment_references(school_id uuid,obligation_id uuid,status text);
CREATE TABLE public.finance_payment_intents(escola_id uuid,mensalidade_id uuid,status text);
CREATE TABLE public.pagamento_intents(escola_id uuid,aluno_id uuid,meta jsonb,status text);
ALTER TABLE public.audit_logs ADD COLUMN escola_id uuid,ADD COLUMN actor_id uuid,ADD COLUMN action text,ADD COLUMN portal text;
CREATE FUNCTION public.is_turma_classe_exame(uuid) RETURNS boolean LANGUAGE sql AS $$SELECT false$$;
CREATE FUNCTION public.confirmar_matricula_core(p_student uuid,p_year int,p_turma uuid,p_matricula uuid) RETURNS bigint LANGUAGE plpgsql AS $$ BEGIN
 INSERT INTO public.matriculas(escola_id,aluno_id,turma_id,session_id,ano_letivo,status,ativo,numero_matricula) SELECT t.escola_id,p_student,t.id,t.session_id,p_year,'ativo',true,'123' FROM public.turmas t WHERE t.id=p_turma; RETURN 123;
END$$;
\i :crm_canonical_fixture
CREATE TRIGGER trg_03_autorizar_bolsa_matricula BEFORE INSERT OR UPDATE OF bolsa_integral,bolsa_integral_inicio,bolsa_integral_motivo,percentagem_desconto,motivo_desconto ON public.matriculas FOR EACH ROW EXECUTE FUNCTION public.klasse_autorizar_escrita_bolsa_matricula();
CREATE TRIGGER trg_04_proteger_bolsa_parcial BEFORE INSERT OR UPDATE OF bolsa_parcial_periodos,bolsa_parcial_percentagem,bolsa_integral,bolsa_integral_inicio,percentagem_desconto ON public.matriculas FOR EACH ROW EXECUTE FUNCTION public.klasse_proteger_bolsa_parcial();
CREATE TRIGGER trg_10_bolsa_matricula AFTER INSERT OR UPDATE OF bolsa_integral,bolsa_integral_inicio,percentagem_desconto ON public.matriculas FOR EACH ROW EXECUTE FUNCTION public.klasse_reconciliar_bolsa_matricula();
INSERT INTO public.cursos VALUES('00000000-0000-0000-0000-000000000030','00000000-0000-0000-0000-000000000020','Ensino Geral','ESG','ESG');
INSERT INTO public.classes VALUES('00000000-0000-0000-0000-000000000031','00000000-0000-0000-0000-000000000020','00000000-0000-0000-0000-000000000030',7);
INSERT INTO public.turmas(id,escola_id,curso_id,classe_id,ano_letivo,session_id,ano_letivo_id,nome,turma_codigo,turno,letra,status_validacao,status_fecho,capacidade_maxima) SELECT '00000000-0000-0000-0000-000000000032',escola_id,'00000000-0000-0000-0000-000000000030','00000000-0000-0000-0000-000000000031',ano,id,id,'7 A','ESG-7-M-A','M','A','ativo','aberto',40 FROM public.anos_letivos;
INSERT INTO public.onboarding_uploads(id,onboarding_id,step_code,file_path,created_by,intake_category,status) VALUES('00000000-0000-0000-0000-000000000033','00000000-0000-0000-0000-000000000010','planilhas','bolsa.csv','escola','bolseiros','aprovado'),('00000000-0000-0000-0000-000000000034','00000000-0000-0000-0000-000000000010','planilhas','bolsa2.csv','escola','bolseiros','aprovado');
\ir ../../migrations/20280115000000_crm_enrollment_scholarship_batch.sql
SET SESSION AUTHORIZATION authenticated;
SELECT set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000002',false);
DO $$ BEGIN
 BEGIN PERFORM public.crm_intake_apply_batch('00000000-0000-0000-0000-000000000021','matricula',repeat('a',64),'{}','[]',true); RAISE EXCEPTION 'ordinary user allowed'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 IF has_table_privilege(current_user,'klasse_private.crm_batch_capability','INSERT') THEN RAISE EXCEPTION 'capability forgeable'; END IF;
END$$;
SELECT set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000001',false);
DO $$DECLARE rows jsonb:='[{"line":2,"nome":"Ana","processo":"0001","nascimento":"2012-05-01","turma":"ESG-7-M-A"}]'; v jsonb; BEGIN
 -- Direct canonical calls still require the original tenant/membership context.
 BEGIN PERFORM public.matricula_criar_confirmar_por_turma_v1('00000000-0000-0000-0000-000000000020',gen_random_uuid(),'00000000-0000-0000-0000-000000000032',gen_random_uuid(),NULL,NULL); RAISE EXCEPTION 'direct enrollment allowed'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN PERFORM public.klasse_definir_bolsa_integral('00000000-0000-0000-0000-000000000020',gen_random_uuid(),gen_random_uuid(),true,NULL,NULL,false,NULL); RAISE EXCEPTION 'direct scholarship allowed'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 v:=public.crm_intake_apply_batch('00000000-0000-0000-0000-000000000021','matricula',repeat('a',64),'{"ano_letivo":"2026"}',rows,false);
 IF (v->>'issues')::int<>0 OR (v->>'processed')::int<>0 THEN RAISE EXCEPTION 'preview incorrect: %',v; END IF;
 v:=public.crm_intake_apply_batch('00000000-0000-0000-0000-000000000021','matricula',repeat('a',64),'{"ano_letivo":"2026"}',rows,true);
 IF (v->>'changed')::int<>1 OR (v->>'remaining')::int<>0 THEN RAISE EXCEPTION 'enrollment failed: %',v; END IF;
 v:=public.crm_intake_apply_batch('00000000-0000-0000-0000-000000000021','matricula',repeat('a',64),'{"ano_letivo":"2026"}',rows,true);
 IF (v->>'changed')::int<>1 THEN RAISE EXCEPTION 'retry failed: %',v; END IF;
END$$;
RESET SESSION AUTHORIZATION;
DO $$BEGIN IF (SELECT count(*) FROM public.matriculas)<>1 OR EXISTS(SELECT 1 FROM klasse_private.crm_batch_capability) THEN RAISE EXCEPTION 'duplicate enrollment or leaked capability'; END IF; END$$;
-- Paid receipt remains unchanged; open title is adjusted by canonical partial scholarship RPC.
INSERT INTO public.mensalidades(escola_id,aluno_id,matricula_id,turma_id,ano_letivo,status,valor,valor_previsto,valor_original,valor_pago_total,data_vencimento) SELECT escola_id,aluno_id,id,turma_id,ano_letivo::text,'pago',3000,3000,3000,3000,'2026-10-10' FROM public.matriculas;
INSERT INTO public.pagamentos(escola_id,mensalidade_id,valor_pago,status) SELECT escola_id,id,3000,'settled' FROM public.mensalidades;
INSERT INTO public.documentos_emitidos(escola_id,mensalidade_id) SELECT escola_id,id FROM public.mensalidades;
INSERT INTO public.mensalidades(escola_id,aluno_id,matricula_id,turma_id,ano_letivo,status,valor,valor_previsto,valor_original,data_vencimento) SELECT escola_id,aluno_id,id,turma_id,ano_letivo::text,'pendente',3000,3000,3000,'2026-12-10' FROM public.matriculas;
-- First fail closed on an external active payment reference.
INSERT INTO public.payment_references SELECT escola_id,id,'active' FROM public.mensalidades WHERE status='pendente';
SET SESSION AUTHORIZATION authenticated;
SELECT set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000001',false);
DO $$DECLARE rows jsonb:='[{"line":2,"nome":"Ana","processo":"0001","percentagem":50,"vigencia":"2026-09-01"}]'; v jsonb; BEGIN
 v:=public.crm_intake_apply_batch('00000000-0000-0000-0000-000000000033','bolsa',repeat('b',64),'{"ano_letivo":"2026"}',rows,true,'Confirmado pela escola');
 IF (v->>'issues')::int<>1 OR (v->>'processed')::int<>0 THEN RAISE EXCEPTION 'active payment reference not blocked: %',v; END IF;
END$$;
RESET SESSION AUTHORIZATION;
UPDATE public.payment_references SET status='expired';
SET SESSION AUTHORIZATION authenticated;
SELECT set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000001',false);
DO $$DECLARE rows jsonb:='[{"line":2,"nome":"Ana","processo":"0001","percentagem":50,"vigencia":"2026-09-01"}]'; v jsonb; BEGIN
 v:=public.crm_intake_apply_batch('00000000-0000-0000-0000-000000000033','bolsa',repeat('b',64),'{"ano_letivo":"2026"}',rows,true,'Confirmado pela escola');
 IF (v->>'changed')::int<>1 OR (v->>'remaining')::int<>0 THEN RAISE EXCEPTION 'partial grant failed: %',v; END IF;
 v:=public.crm_intake_apply_batch('00000000-0000-0000-0000-000000000034','bolsa',repeat('c',64),'{"ano_letivo":"2026"}',jsonb_set(rows,'{0,percentagem}','100'),true,'Confirmado pela escola');
 IF (v->>'issues')::int<>1 OR (v->>'processed')::int<>0 THEN RAISE EXCEPTION 'existing scholarship overwritten: %',v; END IF;
END$$;
RESET SESSION AUTHORIZATION;
DO $$BEGIN
 IF (SELECT bolsa_parcial_percentagem FROM public.matriculas)<>50 OR (SELECT valor FROM public.mensalidades WHERE status='pendente')<>1500 OR (SELECT valor FROM public.mensalidades WHERE status='pago')<>3000 OR (SELECT sum(valor_pago) FROM public.pagamentos)<>3000 OR (SELECT count(*) FROM public.documentos_emitidos)<>1 OR EXISTS(SELECT 1 FROM klasse_private.crm_batch_capability) THEN RAISE EXCEPTION 'financial preservation failed'; END IF;
END$$;
SELECT 'CRM enrollment and scholarship contract passed' AS result;
-- Exercise a real multi-chunk scholarship grant with the canonical integral RPC.
INSERT INTO public.onboarding_uploads(id,onboarding_id,step_code,file_path,created_by,intake_category,status) VALUES('00000000-0000-0000-0000-000000000035','00000000-0000-0000-0000-000000000010','planilhas','bolsa-integral.csv','escola','bolseiros','aprovado');
INSERT INTO public.alunos(escola_id,nome,numero_processo,data_nascimento) SELECT '00000000-0000-0000-0000-000000000020','Aluno '||g,'B'||g,'2012-05-01' FROM generate_series(1,101) g;
INSERT INTO public.matriculas(escola_id,aluno_id,turma_id,session_id,ano_letivo,status,ativo,numero_matricula) SELECT a.escola_id,a.id,t.id,t.session_id,t.ano_letivo,'ativo',true,a.numero_processo FROM public.alunos a JOIN public.turmas t ON t.escola_id=a.escola_id WHERE a.numero_processo LIKE 'B%';
INSERT INTO public.mensalidades(escola_id,aluno_id,matricula_id,turma_id,ano_letivo,status,valor,valor_previsto,valor_original,data_vencimento) SELECT escola_id,aluno_id,id,turma_id,ano_letivo::text,'pendente',3000,3000,3000,'2026-12-10' FROM public.matriculas WHERE numero_matricula='B1';
SET SESSION AUTHORIZATION authenticated;
SELECT set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000001',false);
DO $$DECLARE rows jsonb; v jsonb; BEGIN
 SELECT jsonb_agg(jsonb_build_object('line',g+1,'nome','Aluno '||g,'processo','B'||g,'percentagem',100,'vigencia','2026-09-01') ORDER BY g) INTO rows FROM generate_series(1,101) g;
 v:=public.crm_intake_apply_batch('00000000-0000-0000-0000-000000000035','bolsa',repeat('d',64),'{"ano_letivo":"2026"}',rows,true,'Confirmado pela escola');
 IF (v->>'processed')::int<>100 OR (v->>'remaining')::int<>1 THEN RAISE EXCEPTION 'first chunk incorrect: %',v; END IF;
 BEGIN PERFORM public.crm_intake_apply_batch('00000000-0000-0000-0000-000000000035','bolsa',repeat('d',64),'{"ano_letivo":"2026"}',jsonb_set(rows,'{100,percentagem}','50'),true,'Confirmado pela escola'); RAISE EXCEPTION 'changed batch accepted'; EXCEPTION WHEN serialization_failure THEN NULL; END;
 v:=public.crm_intake_apply_batch('00000000-0000-0000-0000-000000000035','bolsa',repeat('d',64),'{"ano_letivo":"2026"}',rows,true,'Confirmado pela escola');
 IF (v->>'processed')::int<>101 OR (v->>'remaining')::int<>0 THEN RAISE EXCEPTION 'resume failed: %',v; END IF;
 v:=public.crm_intake_apply_batch('00000000-0000-0000-0000-000000000035','bolsa',repeat('d',64),'{"ano_letivo":"2026"}',rows,true,'Confirmado pela escola');
 IF (v->>'changed')::int<>101 THEN RAISE EXCEPTION 'retry not idempotent: %',v; END IF;
END$$;
RESET SESSION AUTHORIZATION;
DO $$BEGIN
 IF (SELECT count(*) FROM public.matriculas WHERE bolsa_integral)<>101 OR (SELECT count(*) FROM public.mensalidades WHERE status='isento' AND valor=0)<>1 OR EXISTS(SELECT 1 FROM klasse_private.crm_batch_capability) THEN RAISE EXCEPTION 'integral scholarship not reconciled'; END IF;
END$$;
SELECT 'CRM integral scholarship and checkpoint contract passed' AS result;
