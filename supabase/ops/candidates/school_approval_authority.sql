-- REVIEW CANDIDATE ONLY. Not a migration or production-authorized hash.
-- Institutional decision evidence and canonical plan/free-document writers.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='30s';

CREATE FUNCTION internal.school_approval_roles_v1(p_escola uuid,p_allowed text[])
RETURNS text[] LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE v_actor uuid:=public.safe_auth_uid(); v_roles text[];
BEGIN
 IF v_actor IS NULL OR p_escola IS NULL OR p_escola IS DISTINCT FROM public.current_tenant_escola_id()
 OR public.klasse_auth_session_live() IS DISTINCT FROM true THEN
  RAISE EXCEPTION 'SCHOOL_APPROVAL_FORBIDDEN' USING ERRCODE='42501';
 END IF;
 SELECT array_agg(DISTINCT lower(btrim(coalesce(e.papel::text,e.role::text))) ORDER BY lower(btrim(coalesce(e.papel::text,e.role::text))))
 INTO v_roles FROM public.escola_users e
 WHERE e.escola_id=p_escola AND e.user_id=v_actor AND e.tenant_type='k12'
 AND lower(btrim(coalesce(e.papel::text,e.role::text)))=ANY(p_allowed)
 AND EXISTS(SELECT 1 FROM public.profiles p WHERE p.user_id=v_actor AND p.deleted_at IS NULL);
 IF coalesce(cardinality(v_roles),0)=0 THEN RAISE EXCEPTION 'SCHOOL_APPROVAL_FORBIDDEN' USING ERRCODE='42501'; END IF;
 RETURN v_roles;
END $$;
REVOKE ALL ON FUNCTION internal.school_approval_roles_v1(uuid,text[]) FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION internal.record_school_approval_v1(p_escola uuid,p_entity text,p_id uuid,p_before jsonb,p_after jsonb,p_reason text,p_allowed text[],p_portal text,p_decision text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE v_actor uuid:=public.safe_auth_uid(); v_roles text[]; v_reason text:=btrim(coalesce(p_reason,''));
BEGIN
 v_roles:=internal.school_approval_roles_v1(p_escola,p_allowed);
 IF length(v_reason) NOT BETWEEN 5 AND 2000 OR p_id IS NULL OR p_after IS NULL OR p_decision IS NULL THEN
  RAISE EXCEPTION 'SCHOOL_APPROVAL_REASON_REQUIRED' USING ERRCODE='22023';
 END IF;
 INSERT INTO public.audit_logs(escola_id,actor_id,user_id,actor_role,acao,action,tabela,entity,registro_id,entity_id,portal,details,before,after)
 VALUES(p_escola,v_actor,NULL,CASE WHEN 'diretor'=ANY(v_roles) THEN 'diretor' ELSE v_roles[1] END,
 'SCHOOL_APPROVAL_DECISION_V1','SCHOOL_APPROVAL_DECISION_V1',p_entity,p_entity,p_id::text,p_id::text,p_portal,
 jsonb_build_object('source','institutional_approval_v1','school_id',p_escola,'actor_id',v_actor,'actor_roles',to_jsonb(v_roles),'reason',v_reason,'decision',p_decision),p_before,p_after);
END $$;
REVOKE ALL ON FUNCTION internal.record_school_approval_v1(uuid,text,uuid,jsonb,jsonb,text,text[],text,text) FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION internal.guard_school_approval_audit_v1()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
BEGIN
 IF TG_OP='TRUNCATE' THEN
  IF EXISTS(SELECT 1 FROM public.audit_logs WHERE action='SCHOOL_APPROVAL_DECISION_V1' OR acao='SCHOOL_APPROVAL_DECISION_V1') THEN
   RAISE EXCEPTION 'SCHOOL_APPROVAL_EVIDENCE_IMMUTABLE' USING ERRCODE='42501';
  END IF;
  RETURN NULL;
 END IF;
 IF TG_OP<>'INSERT' AND (OLD.action='SCHOOL_APPROVAL_DECISION_V1' OR OLD.acao='SCHOOL_APPROVAL_DECISION_V1') THEN
  IF TG_OP='UPDATE' AND pg_trigger_depth()>1 AND OLD.escola_id IS NOT NULL AND NEW.escola_id IS NULL
   AND (to_jsonb(OLD)-'escola_id')=(to_jsonb(NEW)-'escola_id')
   AND NOT EXISTS(SELECT 1 FROM public.escolas WHERE id=OLD.escola_id) THEN RETURN NEW; END IF;
  RAISE EXCEPTION 'SCHOOL_APPROVAL_EVIDENCE_IMMUTABLE' USING ERRCODE='42501';
 END IF;
 IF TG_OP<>'DELETE' AND (NEW.action='SCHOOL_APPROVAL_DECISION_V1' OR NEW.acao='SCHOOL_APPROVAL_DECISION_V1') THEN
  IF TG_OP<>'INSERT' OR current_user<>'postgres' THEN RAISE EXCEPTION 'SCHOOL_APPROVAL_EVIDENCE_FORBIDDEN' USING ERRCODE='42501'; END IF;
 END IF;
 IF TG_OP='DELETE' THEN RETURN OLD; END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION internal.guard_school_approval_audit_v1() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER a_00_school_approval_audit_guard BEFORE INSERT OR UPDATE OR DELETE ON public.audit_logs FOR EACH ROW EXECUTE FUNCTION internal.guard_school_approval_audit_v1();
CREATE TRIGGER a_00_school_approval_audit_truncate BEFORE TRUNCATE ON public.audit_logs FOR EACH STATEMENT EXECUTE FUNCTION internal.guard_school_approval_audit_v1();

-- Generic audit RPC must not impersonate the reserved decision event.
DO $patch$
DECLARE v text; n text;
BEGIN
 SELECT pg_get_functiondef(oid) INTO STRICT v FROM pg_proc WHERE oid='public.create_audit_event(uuid,text,text,text,jsonb,jsonb,text,jsonb)'::regprocedure AND md5(prosrc)='8b57ce760b55f805b6323f904e2dbeac';
 n:=replace(v,E'\nBEGIN\n',E'\nBEGIN\n  IF p_action=''SCHOOL_APPROVAL_DECISION_V1'' THEN RAISE EXCEPTION ''SCHOOL_APPROVAL_EVIDENCE_FORBIDDEN'' USING ERRCODE=''42501''; END IF;\n');
 IF n=v THEN RAISE EXCEPTION 'AUDIT_WRITER_SOURCE_DRIFT'; END IF;
 EXECUTE n;
END $patch$;

CREATE FUNCTION internal.audit_reopening_school_decision_v1()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF NEW.status IN ('APROVADO','REJEITADO','EXPIRADO') AND (TG_OP='INSERT' OR NEW.status IS DISTINCT FROM OLD.status) THEN
  PERFORM internal.record_school_approval_v1(NEW.escola_id,'excecoes_pauta',NEW.id,
   CASE WHEN TG_OP='INSERT' THEN NULL ELSE jsonb_build_object('status',OLD.status,'expira_em',OLD.expira_em) END,
   jsonb_build_object('status',NEW.status,'expira_em',NEW.expira_em),NEW.decisao_motivo,
   ARRAY['secretaria','admin_secretaria','admin_escola','staff_admin','admin','admin_financeiro','diretor'],'academico',NEW.status);
 END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION internal.audit_reopening_school_decision_v1() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER zz_school_approval_reopening AFTER INSERT OR UPDATE ON public.excecoes_pauta FOR EACH ROW EXECUTE FUNCTION internal.audit_reopening_school_decision_v1();

ALTER TABLE public.planos_aula ADD COLUMN decision_reason text;
CREATE FUNCTION internal.guard_plan_school_decision_v1()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
BEGIN
 IF current_user='postgres' THEN
  IF TG_OP='DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
 END IF;
 IF public.klasse_auth_session_live() IS DISTINCT FROM true THEN RAISE EXCEPTION 'PLAN_AUTHOR_REQUIRED' USING ERRCODE='42501'; END IF;
 IF TG_OP='DELETE' THEN
  IF OLD.status NOT IN ('rascunho','devolvido') OR NOT EXISTS(SELECT 1 FROM public.professores p WHERE p.id=OLD.professor_id AND p.escola_id=OLD.escola_id AND p.profile_id=public.safe_auth_uid()) THEN
   RAISE EXCEPTION 'PLAN_DECISION_LOCKED' USING ERRCODE='42501'; END IF;
  RETURN OLD;
 END IF;
 IF TG_OP='INSERT' THEN
  IF NEW.status NOT IN ('rascunho','enviado') OR NEW.approved_by IS NOT NULL OR NEW.approved_at IS NOT NULL OR NEW.decision_reason IS NOT NULL OR NEW.returned_reason IS NOT NULL THEN
   RAISE EXCEPTION 'PLAN_USE_DECISION_WRITER' USING ERRCODE='42501';
  END IF;
 ELSE
  IF OLD.status IN ('aprovado','arquivado') OR
   (NEW.status IS DISTINCT FROM OLD.status AND NEW.status IN ('aprovado','devolvido','arquivado')) OR
   (NEW.decision_reason,NEW.approved_by,NEW.approved_at,NEW.returned_reason) IS DISTINCT FROM (OLD.decision_reason,OLD.approved_by,OLD.approved_at,OLD.returned_reason) OR
   (NEW.escola_id,NEW.professor_id,NEW.turma_disciplina_id) IS DISTINCT FROM (OLD.escola_id,OLD.professor_id,OLD.turma_disciplina_id)
  THEN RAISE EXCEPTION 'PLAN_USE_DECISION_WRITER' USING ERRCODE='42501'; END IF;
 END IF;
 IF NEW.escola_id IS DISTINCT FROM public.current_tenant_escola_id() OR NOT EXISTS(SELECT 1 FROM public.professores p WHERE p.id=NEW.professor_id AND p.escola_id=NEW.escola_id AND p.profile_id=public.safe_auth_uid()) THEN
  RAISE EXCEPTION 'PLAN_AUTHOR_REQUIRED' USING ERRCODE='42501';
 END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION internal.guard_plan_school_decision_v1() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER a_00_plan_school_decision BEFORE INSERT OR UPDATE OR DELETE ON public.planos_aula FOR EACH ROW EXECUTE FUNCTION internal.guard_plan_school_decision_v1();
CREATE FUNCTION public.klasse_decidir_plano_aula_v1(p_escola_id uuid,p_id uuid,p_status text,p_reason text,p_expected_updated_at timestamptz)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE r public.planos_aula%ROWTYPE; v_before jsonb; v_reason text:=btrim(coalesce(p_reason,'')); v_actor uuid:=public.safe_auth_uid();
 v_roles text[]:=ARRAY['secretaria','admin_secretaria','admin_escola','admin_financeiro','admin','staff_admin','diretor'];
BEGIN
 PERFORM internal.school_approval_roles_v1(p_escola_id,v_roles);
 IF length(v_reason) NOT BETWEEN 5 AND 2000 OR p_expected_updated_at IS NULL OR p_status IS NULL OR p_status NOT IN ('aprovado','devolvido','arquivado') THEN
  RAISE EXCEPTION 'SCHOOL_APPROVAL_REASON_REQUIRED' USING ERRCODE='22023';
 END IF;
 SELECT * INTO r FROM public.planos_aula WHERE escola_id=p_escola_id AND id=p_id FOR UPDATE;
 IF NOT FOUND OR r.updated_at IS DISTINCT FROM p_expected_updated_at OR NOT (
  (r.status='enviado' AND p_status IN ('aprovado','devolvido','arquivado')) OR
  (r.status IN ('aprovado','devolvido') AND p_status='arquivado')
 ) THEN RAISE EXCEPTION 'SCHOOL_APPROVAL_STALE' USING ERRCODE='PT409'; END IF;
 v_before:=jsonb_build_object('status',r.status,'updated_at',r.updated_at,'approved_by',r.approved_by);
 UPDATE public.planos_aula SET status=p_status,decision_reason=v_reason,
 returned_reason=CASE WHEN p_status='devolvido' THEN v_reason ELSE NULL END,
 approved_by=CASE WHEN p_status='aprovado' THEN v_actor ELSE approved_by END,
 approved_at=CASE WHEN p_status='aprovado' THEN clock_timestamp() ELSE approved_at END,updated_at=clock_timestamp()
 WHERE id=r.id AND escola_id=p_escola_id RETURNING * INTO r;
 PERFORM internal.record_school_approval_v1(p_escola_id,'planos_aula',r.id,v_before,jsonb_build_object('status',r.status,'updated_at',r.updated_at,'approved_by',r.approved_by),v_reason,v_roles,'academico',p_status);
 RETURN jsonb_build_object('id',r.id,'status',r.status,'decision_reason',r.decision_reason,'returned_reason',r.returned_reason,'approved_at',r.approved_at,'updated_at',r.updated_at);
END $$;
REVOKE ALL ON FUNCTION public.klasse_decidir_plano_aula_v1(uuid,uuid,text,text,timestamptz) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.klasse_decidir_plano_aula_v1(uuid,uuid,text,text,timestamptz) TO authenticated;

ALTER TABLE public.servico_pedidos ADD COLUMN approval_decision_reason text;
CREATE FUNCTION internal.guard_free_document_school_decision_v1()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
DECLARE old_free boolean; new_free boolean;
BEGIN
 IF TG_OP<>'INSERT' THEN
  old_free:=coalesce(OLD.valor_cobrado=0 AND OLD.contexto->>'origem' IS DISTINCT FROM 'documentos_emissao_individual'
   AND OLD.servico_codigo=ANY(ARRAY['DOC_DECLARACAO_FREQUENCIA','DOC_DECLARACAO_NOTAS','DOC_COMPROVANTE_MATRICULA','DOC_CARTAO_ESTUDANTE','DOC_FICHA_INSCRICAO','DOC_HISTORICO_ESCOLAR','DOC_CERTIFICADO_HABILITACOES']),false);
 END IF;
 IF TG_OP<>'DELETE' THEN
  new_free:=coalesce(NEW.valor_cobrado=0 AND NEW.contexto->>'origem' IS DISTINCT FROM 'documentos_emissao_individual'
   AND NEW.servico_codigo=ANY(ARRAY['DOC_DECLARACAO_FREQUENCIA','DOC_DECLARACAO_NOTAS','DOC_COMPROVANTE_MATRICULA','DOC_CARTAO_ESTUDANTE','DOC_FICHA_INSCRICAO','DOC_HISTORICO_ESCOLAR','DOC_CERTIFICADO_HABILITACOES']),false);
 END IF;
 IF TG_OP='INSERT' THEN
  IF NEW.approval_decision_reason IS NOT NULL OR (current_user<>'postgres' AND new_free AND NEW.status='granted') THEN RAISE EXCEPTION 'DOCUMENT_USE_DECISION_WRITER' USING ERRCODE='42501'; END IF;
  RETURN NEW;
 ELSIF TG_OP='DELETE' THEN
  IF current_user<>'postgres' AND (old_free OR OLD.approval_decision_reason IS NOT NULL) THEN RAISE EXCEPTION 'DOCUMENT_USE_DECISION_WRITER' USING ERRCODE='42501'; END IF;
  RETURN OLD;
 END IF;
 IF current_user<>'postgres' AND (old_free OR new_free OR OLD.approval_decision_reason IS NOT NULL) AND
 (NEW.escola_id,NEW.aluno_id,NEW.servico_escola_id,NEW.servico_codigo,NEW.valor_cobrado,NEW.contexto->>'origem') IS DISTINCT FROM
 (OLD.escola_id,OLD.aluno_id,OLD.servico_escola_id,OLD.servico_codigo,OLD.valor_cobrado,OLD.contexto->>'origem') THEN
  RAISE EXCEPTION 'DOCUMENT_DECISION_SCOPE_IMMUTABLE' USING ERRCODE='42501';
 END IF;
 IF old_free AND OLD.status='blocked' AND NEW.status IS DISTINCT FROM OLD.status THEN
  IF current_user<>'postgres' OR NEW.status NOT IN ('granted','canceled') THEN RAISE EXCEPTION 'DOCUMENT_USE_DECISION_WRITER' USING ERRCODE='42501'; END IF;
  IF length(btrim(coalesce(NEW.approval_decision_reason,''))) NOT BETWEEN 5 AND 500 THEN RAISE EXCEPTION 'SCHOOL_APPROVAL_REASON_REQUIRED' USING ERRCODE='22023'; END IF;
 ELSIF NEW.approval_decision_reason IS DISTINCT FROM OLD.approval_decision_reason THEN
  RAISE EXCEPTION 'DOCUMENT_DECISION_SCOPE_IMMUTABLE' USING ERRCODE='42501';
 ELSIF current_user<>'postgres' AND old_free AND NEW.status IS DISTINCT FROM OLD.status THEN
  RAISE EXCEPTION 'DOCUMENT_USE_DECISION_WRITER' USING ERRCODE='42501';
 END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION internal.guard_free_document_school_decision_v1() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER a_00_free_document_school_decision BEFORE INSERT OR UPDATE OR DELETE ON public.servico_pedidos FOR EACH ROW EXECUTE FUNCTION internal.guard_free_document_school_decision_v1();

CREATE FUNCTION public.klasse_decidir_documento_gratuito_v1(p_escola_id uuid,p_id uuid,p_decision text,p_reason text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE r public.servico_pedidos%ROWTYPE; v_reason text:=btrim(coalesce(p_reason,''));
 v_roles text[]:=ARRAY['secretaria','secretaria_financeiro','admin_financeiro','admin_secretaria','admin','admin_escola','staff_admin','diretor'];
BEGIN
 PERFORM internal.school_approval_roles_v1(p_escola_id,v_roles);
 IF p_decision IS NULL OR p_decision NOT IN ('approve','reject') OR length(v_reason) NOT BETWEEN 5 AND 500 THEN
  RAISE EXCEPTION 'SCHOOL_APPROVAL_REASON_REQUIRED' USING ERRCODE='22023';
 END IF;
 SELECT * INTO r FROM public.servico_pedidos WHERE escola_id=p_escola_id AND id=p_id FOR UPDATE;
 IF NOT FOUND OR r.status<>'blocked' OR r.valor_cobrado<>0 OR r.contexto->>'origem'='documentos_emissao_individual'
 OR r.servico_codigo NOT IN ('DOC_DECLARACAO_FREQUENCIA','DOC_DECLARACAO_NOTAS','DOC_COMPROVANTE_MATRICULA','DOC_CARTAO_ESTUDANTE','DOC_FICHA_INSCRICAO','DOC_HISTORICO_ESCOLAR','DOC_CERTIFICADO_HABILITACOES') THEN
  RAISE EXCEPTION 'SCHOOL_APPROVAL_STALE' USING ERRCODE='PT409';
 END IF;
 UPDATE public.servico_pedidos SET status=CASE WHEN p_decision='approve' THEN 'granted' ELSE 'canceled' END,approval_decision_reason=v_reason,
 reason_code=CASE WHEN p_decision='reject' THEN 'SECRETARIA_DIGITAL_REJECTED' ELSE NULL END,
 reason_detail=CASE WHEN p_decision='reject' THEN v_reason ELSE NULL END
 WHERE id=r.id AND escola_id=p_escola_id RETURNING * INTO r;
 PERFORM internal.record_school_approval_v1(p_escola_id,'servico_pedidos',r.id,jsonb_build_object('status','blocked'),jsonb_build_object('status',r.status),v_reason,v_roles,'secretaria',p_decision);
 RETURN jsonb_build_object('id',r.id,'aluno_id',r.aluno_id,'servico_codigo',r.servico_codigo,'servico_nome',r.servico_nome,'status',r.status);
END $$;
REVOKE ALL ON FUNCTION public.klasse_decidir_documento_gratuito_v1(uuid,uuid,text,text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.klasse_decidir_documento_gratuito_v1(uuid,uuid,text,text) TO authenticated;
COMMIT;
