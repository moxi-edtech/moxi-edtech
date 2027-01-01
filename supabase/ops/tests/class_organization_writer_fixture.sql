\set ON_ERROR_STOP on
-- Runs ONLY after class_organization_assessment_gate_bootstrap in a disposable
-- PG database. Membership, MED, grade window and finance trigger are labeled
-- doubles, not replacements for hosted QA. Exact production candidate
-- authority, preview, apply, grade map, archive and writer are loaded below.
DROP FUNCTION klasse_private.class_organization_assert_scope(uuid,uuid,uuid,uuid,uuid);
DROP FUNCTION internal.class_organization_document_blocked_v1(uuid,uuid[]);
CREATE SCHEMA auth;
CREATE SCHEMA cc_security;
CREATE SCHEMA klasse_presence_private;
CREATE TABLE klasse_presence_private.institutional_staff_rollout(school_id uuid PRIMARY KEY,enabled boolean,pedagogical_students_enabled boolean);
CREATE TABLE public.escola_users(escola_id uuid,user_id uuid,papel text);
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$SELECT nullif(current_setting('qa.actor',true),'')::uuid$$;
CREATE FUNCTION public.current_tenant_escola_id() RETURNS uuid LANGUAGE sql STABLE AS $$SELECT nullif(current_setting('qa.school',true),'')::uuid$$;
CREATE FUNCTION public.klasse_auth_session_live() RETURNS boolean LANGUAGE sql STABLE AS $$SELECT coalesce(current_setting('qa.live',true)='true',false)$$;
CREATE FUNCTION public.user_has_role_in_school(p_school uuid,p_roles text[]) RETURNS boolean LANGUAGE sql STABLE AS $$
 SELECT EXISTS(SELECT 1 FROM public.escola_users u WHERE u.escola_id=p_school AND u.user_id=auth.uid() AND u.papel=ANY(p_roles))
$$;
CREATE FUNCTION public.klasse_institutional_membership_authority(p_school uuid) RETURNS jsonb LANGUAGE sql STABLE AS $$
 SELECT jsonb_build_object('user_id',u.user_id,'school_id',u.escola_id,'membership_role',u.papel,
 'portal',CASE WHEN u.papel='admin_financeiro' THEN coalesce(nullif(current_setting('qa.portal',true),''),'operacoes')
     WHEN u.papel='secretaria' THEN 'secretaria' WHEN u.papel='diretor_pedagogico' THEN 'pedagogico' ELSE 'diretor' END,
 'capabilities',CASE WHEN u.papel IN('diretor','diretor_pedagogico') THEN '["classes.edit","students.read"]'::jsonb ELSE '[]'::jsonb END)
 FROM public.escola_users u WHERE u.escola_id=p_school AND u.user_id=auth.uid()
$$;
CREATE FUNCTION klasse_private.has_academic_capability(uuid,text) RETURNS boolean LANGUAGE sql STABLE AS $$
 SELECT public.klasse_institutional_membership_authority($1)->'capabilities' ? $2
$$;
CREATE FUNCTION cc_security.allowed_turma(uuid,uuid,integer) RETURNS boolean LANGUAGE sql STABLE AS $$
 SELECT $1=public.current_tenant_escola_id() AND $2 IS DISTINCT FROM nullif(current_setting('qa.denied_turma',true),'')::uuid AND EXISTS(SELECT 1 FROM public.turmas t WHERE t.escola_id=$1 AND t.id=$2 AND t.ano_letivo=$3)
$$;
CREATE FUNCTION cc_security.allowed_aluno(uuid,uuid) RETURNS boolean LANGUAGE sql STABLE AS $$
 SELECT $1=public.current_tenant_escola_id() AND EXISTS(SELECT 1 FROM public.matriculas m WHERE m.escola_id=$1 AND m.aluno_id=$2)
$$;
ALTER TABLE public.turmas ADD COLUMN nome text DEFAULT 'Turma QA', ADD COLUMN turma_codigo text DEFAULT 'QA';
ALTER TABLE public.classes ADD COLUMN nome text DEFAULT '11.ª';
ALTER TABLE public.matriculas ADD COLUMN updated_at timestamptz DEFAULT now(), ADD COLUMN updated_by uuid, ADD COLUMN numero_chamada integer;
ALTER TABLE public.avaliacoes ADD CONSTRAINT qa_assessment_identity UNIQUE(escola_id,turma_disciplina_id,ano_letivo,trimestre,tipo);
CREATE TABLE public.pautas_oficiais(escola_id uuid,turma_id uuid,status text,pdf_path text,generated_at timestamptz);
CREATE TABLE public.pautas_lote_jobs(id uuid PRIMARY KEY,escola_id uuid,created_by uuid,tipo text,periodo_letivo_id uuid,status text,cancel_requested_at timestamptz);
CREATE TABLE public.pautas_lote_itens(id uuid PRIMARY KEY,job_id uuid,turma_id uuid,status text,pdf_path text,checksum_sha256 text);
CREATE TABLE public.balcao_academic_operacoes(chave uuid,actor_id uuid,escola_id uuid,acao text,payload jsonb,resultado jsonb);
CREATE TABLE public.balcao_pauta_turma_correction_nonce(escola_id uuid,matricula_id uuid,actor_id uuid,turma_origem_id uuid,turma_destino_id uuid);
CREATE TABLE public.audit_logs(id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,escola_id uuid,actor_id uuid,action text,entity text,entity_id text,portal text,details jsonb,before jsonb,after jsonb);
CREATE FUNCTION public.turma_transfer_has_secondary_evidence_v1(uuid,uuid,uuid,uuid,integer) RETURNS boolean LANGUAGE sql STABLE AS $$SELECT false$$;
-- Stub old operations fail if called: test must exercise scoped audited writer.
CREATE FUNCTION public.transferir_turma_em_lote(uuid,uuid,uuid,text) RETURNS jsonb LANGUAGE plpgsql AS $$BEGIN RAISE EXCEPTION 'Legacy bulk must not be used'; END$$;
CREATE FUNCTION public.retificar_classe_matricula(uuid,uuid,text,boolean) RETURNS uuid LANGUAGE plpgsql AS $$BEGIN RAISE EXCEPTION 'Legacy rectification must not be used'; END$$;
CREATE FUNCTION public.transferir_aluno_turma(uuid,uuid,text) RETURNS uuid LANGUAGE plpgsql AS $$BEGIN RAISE EXCEPTION 'Legacy individual must not be used'; END$$;
CREATE FUNCTION public.concluir_pauta_trimestral(uuid,uuid,uuid) RETURNS jsonb LANGUAGE plpgsql AS $$BEGIN RAISE EXCEPTION 'No conclusions in this fixture'; END$$;
CREATE FUNCTION internal.course_transfer_plan_v1(uuid,uuid,uuid) RETURNS jsonb LANGUAGE plpgsql AS $$BEGIN RAISE EXCEPTION 'Legacy course path must not be used'; END$$;
-- Controlled simulation of the external finance synchronization contract.
-- Exact writer must demand the audit evidence and preserve all title fields.
CREATE FUNCTION internal.qa_finance_after_move() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NEW.turma_id IS NOT DISTINCT FROM OLD.turma_id THEN RETURN NEW; END IF;
 IF nullif(current_setting('qa.fail_enrollment',true),'')=NEW.id::text THEN RAISE EXCEPTION 'QA injected refusal'; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.balcao_pauta_turma_correction_nonce n WHERE n.escola_id=NEW.escola_id AND n.matricula_id=NEW.id
    AND n.actor_id=auth.uid() AND n.turma_origem_id=OLD.turma_id AND n.turma_destino_id=NEW.turma_id)
 THEN RAISE EXCEPTION 'QA missing audited correction nonce'; END IF;
 UPDATE public.mensalidades SET turma_id=NEW.turma_id WHERE escola_id=NEW.escola_id AND matricula_id=NEW.id AND status IN ('pendente','atrasado');
 INSERT INTO public.audit_logs(escola_id,actor_id,action,entity,entity_id,portal,details)
 VALUES(NEW.escola_id,auth.uid(),'MATRICULA_FINANCEIRO_SINCRONIZADO','matriculas',NEW.id::text,'secretaria',
 jsonb_build_object('txid',txid_current()::text,'turma_origem_id',OLD.turma_id,'turma_destino_id',NEW.turma_id,'pendentes_protegidas',0,'ajuste_total',0));
 RETURN NEW;
END$$;
CREATE TRIGGER qa_finance_after_move AFTER UPDATE OF turma_id ON public.matriculas FOR EACH ROW EXECUTE FUNCTION internal.qa_finance_after_move();
