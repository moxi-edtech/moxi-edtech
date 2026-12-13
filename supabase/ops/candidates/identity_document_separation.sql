-- CANDIDATE ONLY. Scope: existing manual free-document approval queue.
-- Automatic free issuance and paid document settlement are not this workflow.
BEGIN;
SET LOCAL lock_timeout='5s';
DO $$ BEGIN
 IF to_regprocedure('klasse_identity.sod_required(uuid,text)') IS NULL OR to_regprocedure('public.documentos_aprovacoes_pagina(uuid,integer,text)') IS NULL
 OR to_regprocedure('public.klasse_auth_session_live()') IS NULL
 OR to_regprocedure('public.create_audit_event(uuid,text,text,text,jsonb,jsonb,text,jsonb)') IS NULL
 THEN RAISE EXCEPTION 'IDENTITY_SOD_REQUIRES_DOCUMENT_QUEUE'; END IF;
END $$;
ALTER TABLE public.servico_pedidos ADD COLUMN approval_maker_ids uuid[];
COMMENT ON COLUMN public.servico_pedidos.approval_maker_ids IS 'Server-captured authors of manual free-document approval requests; NULL is not verified provenance';

CREATE FUNCTION internal.guard_free_document_separation() RETURNS trigger
LANGUAGE plpgsql SET search_path='' AS $$
DECLARE
 v_actor uuid:=auth.uid();
 v_codes constant text[]:=ARRAY['DOC_DECLARACAO_FREQUENCIA','DOC_DECLARACAO_NOTAS','DOC_COMPROVANTE_MATRICULA','DOC_CARTAO_ESTUDANTE','DOC_FICHA_INSCRICAO','DOC_HISTORICO_ESCOLAR','DOC_CERTIFICADO_HABILITACOES'];
 v_old_queue boolean:=false;
 v_new_queue boolean:=false;
BEGIN
 -- Read the real row scope, never a client-selected tenant or GUC.
 -- Even in legacy mode, do not accept fabricated provenance.
 IF TG_OP='INSERT' THEN
   IF NEW.approval_maker_ids IS NOT NULL THEN
     RAISE EXCEPTION 'AUTH: SOD_PROVENANCE_IMMUTABLE' USING ERRCODE='42501';
   END IF;
   IF NOT klasse_identity.sod_required(NEW.escola_id,'documents') THEN RETURN NEW; END IF;
 ELSIF TG_OP='DELETE' THEN
   IF NOT klasse_identity.sod_required(OLD.escola_id,'documents') THEN RETURN OLD; END IF;
 ELSE
   IF NEW.approval_maker_ids IS DISTINCT FROM OLD.approval_maker_ids THEN
     RAISE EXCEPTION 'AUTH: SOD_PROVENANCE_IMMUTABLE' USING ERRCODE='42501';
   END IF;
   IF NEW.escola_id IS DISTINCT FROM OLD.escola_id AND
      (klasse_identity.sod_required(OLD.escola_id,'documents') OR klasse_identity.sod_required(NEW.escola_id,'documents')) THEN
     RAISE EXCEPTION 'AUTH: SOD_OPERATION_IDENTITY_IMMUTABLE' USING ERRCODE='42501';
   END IF;
   IF NOT klasse_identity.sod_required(OLD.escola_id,'documents') THEN RETURN NEW; END IF;
 END IF;
 IF TG_OP<>'INSERT' THEN
   v_old_queue:=coalesce(OLD.status='blocked' AND OLD.valor_cobrado=0
    AND OLD.contexto->>'origem' IS DISTINCT FROM 'documentos_emissao_individual'
    AND OLD.servico_codigo=ANY(v_codes),false);
 END IF;
 IF TG_OP='DELETE' THEN
   IF v_old_queue OR OLD.approval_maker_ids IS NOT NULL THEN
     RAISE EXCEPTION 'STATE: SOD_DOCUMENT_DELETE_DENIED' USING ERRCODE='23514';
   END IF;
   RETURN OLD;
 END IF;
 v_new_queue:=coalesce(NEW.status='blocked' AND NEW.valor_cobrado=0
    AND NEW.contexto->>'origem' IS DISTINCT FROM 'documentos_emissao_individual'
    AND NEW.servico_codigo=ANY(v_codes),false);
 IF TG_OP='INSERT' THEN
   IF NEW.approval_maker_ids IS NOT NULL THEN
     RAISE EXCEPTION 'AUTH: SOD_PROVENANCE_IMMUTABLE' USING ERRCODE='42501';
   END IF;
   IF v_new_queue AND v_actor IS NOT NULL AND public.klasse_auth_session_live() IS TRUE THEN
     NEW.approval_maker_ids:=ARRAY(SELECT DISTINCT x FROM unnest(ARRAY[v_actor,NEW.created_by]) x WHERE x IS NOT NULL ORDER BY x);
   END IF;
   RETURN NEW;
 END IF;
 IF NEW.approval_maker_ids IS DISTINCT FROM OLD.approval_maker_ids THEN
   RAISE EXCEPTION 'AUTH: SOD_PROVENANCE_IMMUTABLE' USING ERRCODE='42501';
 END IF;
 IF v_old_queue OR OLD.approval_maker_ids IS NOT NULL THEN
   IF NEW.id IS DISTINCT FROM OLD.id OR NEW.escola_id IS DISTINCT FROM OLD.escola_id
   OR NEW.aluno_id IS DISTINCT FROM OLD.aluno_id OR NEW.matricula_id IS DISTINCT FROM OLD.matricula_id
   OR NEW.servico_escola_id IS DISTINCT FROM OLD.servico_escola_id OR NEW.servico_codigo IS DISTINCT FROM OLD.servico_codigo
   OR NEW.valor_cobrado IS DISTINCT FROM OLD.valor_cobrado OR NEW.contexto IS DISTINCT FROM OLD.contexto
   OR NEW.created_by IS DISTINCT FROM OLD.created_by
   THEN RAISE EXCEPTION 'AUTH: SOD_DOCUMENT_IDENTITY_IMMUTABLE' USING ERRCODE='42501'; END IF;
 END IF;
 IF NOT v_old_queue AND v_new_queue AND OLD.approval_maker_ids IS NOT NULL THEN
   RAISE EXCEPTION 'STATE: SOD_DOCUMENT_REOPEN_REQUIRES_NEW_REQUEST' USING ERRCODE='23514';
 END IF;
 IF v_old_queue AND NEW.status IS DISTINCT FROM OLD.status THEN
   IF NEW.status NOT IN ('granted','canceled') OR NEW.status IS NULL THEN
     RAISE EXCEPTION 'STATE: SOD_DOCUMENT_DECISION_REQUIRED' USING ERRCODE='23514';
   END IF;
   IF NEW.status='canceled' AND nullif(btrim(NEW.reason_detail),'') IS NULL THEN
     RAISE EXCEPTION 'STATE: SOD_DOCUMENT_REJECTION_REASON_REQUIRED' USING ERRCODE='23514';
   END IF;
   IF v_actor IS NULL OR public.klasse_auth_session_live() IS DISTINCT FROM true
     OR public.current_tenant_escola_id() IS DISTINCT FROM OLD.escola_id
     OR public.user_has_role_in_school(OLD.escola_id,ARRAY['secretaria','secretaria_financeiro','admin_financeiro','admin_secretaria','admin','admin_escola','staff_admin','diretor']) IS DISTINCT FROM true
   THEN RAISE EXCEPTION 'AUTH: SOD_DOCUMENT_DECISION_DENIED' USING ERRCODE='42501'; END IF;
   IF OLD.approval_maker_ids IS NULL OR cardinality(OLD.approval_maker_ids)=0
      OR array_position(OLD.approval_maker_ids,NULL) IS NOT NULL
   THEN RAISE EXCEPTION 'AUTH: SOD_PROVENANCE_UNVERIFIED' USING ERRCODE='42501'; END IF;
   IF v_actor=ANY(OLD.approval_maker_ids) THEN
     RAISE EXCEPTION 'AUTH: SOD_SELF_APPROVAL' USING ERRCODE='42501';
   END IF;
 END IF;
 -- A transition into the queue from an untracked existing row has unknown
 -- provenance. Do not manufacture an original author from the latest editor.
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION internal.guard_free_document_separation() FROM PUBLIC,anon,authenticated;
CREATE TRIGGER zz_identity_free_document_separation
 BEFORE INSERT OR UPDATE OR DELETE ON public.servico_pedidos
 FOR EACH ROW EXECUTE FUNCTION internal.guard_free_document_separation();
-- Use the existing audit writer in the same database transaction, including
-- direct RLS-authorized updates. Audit failure aborts the decision.
CREATE FUNCTION internal.audit_free_document_decision() RETURNS trigger
LANGUAGE plpgsql SET search_path='' AS $$
BEGIN
 IF OLD.status='blocked' AND OLD.valor_cobrado=0
 AND OLD.contexto->>'origem' IS DISTINCT FROM 'documentos_emissao_individual'
 AND OLD.servico_codigo IN ('DOC_DECLARACAO_FREQUENCIA','DOC_DECLARACAO_NOTAS','DOC_COMPROVANTE_MATRICULA','DOC_CARTAO_ESTUDANTE','DOC_FICHA_INSCRICAO','DOC_HISTORICO_ESCOLAR','DOC_CERTIFICADO_HABILITACOES')
 AND NEW.status IN ('granted','canceled') AND NEW.status IS DISTINCT FROM OLD.status THEN
   PERFORM public.create_audit_event(OLD.escola_id,
     CASE WHEN NEW.status='granted' THEN 'DOCUMENTO_GRATUITO_APROVADO' ELSE 'DOCUMENTO_GRATUITO_REJEITADO' END,
     'servico_pedidos',OLD.id::text,jsonb_build_object('status',OLD.status),
     jsonb_build_object('status',NEW.status),'secretaria',
     jsonb_build_object('aluno_id',OLD.aluno_id,'servico_codigo',OLD.servico_codigo,'motivo',NEW.reason_detail));
 END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION internal.audit_free_document_decision() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER zz_identity_free_document_audit AFTER UPDATE ON public.servico_pedidos
 FOR EACH ROW EXECUTE FUNCTION internal.audit_free_document_decision();
COMMIT;
