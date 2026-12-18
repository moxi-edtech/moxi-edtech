-- CANDIDATE ONLY. Do not install until public provenance, workflow split,
-- and school/domain rollout are agreed. No historical backfill.
BEGIN;
SET LOCAL lock_timeout='5s';
DO $$ BEGIN
 IF to_regprocedure('klasse_identity.sod_required(uuid,text)') IS NULL OR to_regprocedure('public.admissao_approve(uuid,uuid,text)') IS NULL
 OR to_regprocedure('public.admissao_submit(uuid,uuid,text)') IS NULL
 OR to_regprocedure('public.admissao_finalizar_matricula(uuid,uuid,uuid,jsonb,text,text,boolean,text)') IS NULL
 OR to_regprocedure('public.admissao_convert_to_matricula(uuid,uuid,jsonb)') IS NULL
 OR to_regprocedure('public.klasse_auth_session_live()') IS NULL
 THEN RAISE EXCEPTION 'IDENTITY_SOD_REQUIRES_ADMISSION_FOUNDATION'; END IF;
END $$;

ALTER TABLE public.candidaturas ADD COLUMN approval_maker_ids uuid[];
COMMENT ON COLUMN public.candidaturas.approval_maker_ids IS 'Database-captured admission authors; NULL = unknown historical or unauthenticated origin. Never trust source or JSON as proof of identity.';

-- No new approval writer or new privileged execution. This guard is additional
-- to the existing tenant, session, state, capacity and fiscal controls.
CREATE FUNCTION internal.guard_admission_separation() RETURNS trigger
LANGUAGE plpgsql SET search_path='' AS $$
DECLARE
 v_actor uuid := auth.uid();
 v_decisions constant text[] := ARRAY['aprovada','aguardando_pagamento','aguardando_compensacao','matriculado','convertida','convertido','rejeitada'];
 v_material boolean;
 v_decision boolean;
 -- These are decision annotations written by the existing approve RPC, not
 -- candidate facts. Any other JSON change counts as preparing a revision.
 v_annotations constant text[] := ARRAY['aprovacao_obs','aprovada_at','reserva_expira_at','reserva_expiracao_horas'];
BEGIN
 -- Read the real row scope, never a client-selected tenant or GUC.
 -- Even in legacy mode, do not accept fabricated provenance.
 IF TG_OP='INSERT' THEN
   IF NEW.approval_maker_ids IS NOT NULL THEN
     RAISE EXCEPTION 'AUTH: SOD_PROVENANCE_IMMUTABLE' USING ERRCODE='42501';
   END IF;
   IF NOT klasse_identity.sod_required(NEW.escola_id,'enrollment') THEN RETURN NEW; END IF;
 ELSIF TG_OP='DELETE' THEN
   IF NOT klasse_identity.sod_required(OLD.escola_id,'enrollment') THEN RETURN OLD; END IF;
 ELSE
   IF NEW.approval_maker_ids IS DISTINCT FROM OLD.approval_maker_ids THEN
     RAISE EXCEPTION 'AUTH: SOD_PROVENANCE_IMMUTABLE' USING ERRCODE='42501';
   END IF;
   IF NEW.escola_id IS DISTINCT FROM OLD.escola_id AND
      (klasse_identity.sod_required(OLD.escola_id,'enrollment') OR klasse_identity.sod_required(NEW.escola_id,'enrollment')) THEN
     RAISE EXCEPTION 'AUTH: SOD_OPERATION_IDENTITY_IMMUTABLE' USING ERRCODE='42501';
   END IF;
   IF NOT klasse_identity.sod_required(OLD.escola_id,'enrollment') THEN RETURN NEW; END IF;
 END IF;
 IF TG_OP='DELETE' THEN
   RAISE EXCEPTION 'STATE: SOD_ADMISSION_DELETE_DENIED' USING ERRCODE='23514';
 END IF;
 IF TG_OP='INSERT' THEN
   IF NEW.approval_maker_ids IS NOT NULL THEN
     RAISE EXCEPTION 'AUTH: SOD_PROVENANCE_IMMUTABLE' USING ERRCODE='42501';
   END IF;
   IF NEW.status=ANY(v_decisions) OR NEW.matricula_id IS NOT NULL THEN
     RAISE EXCEPTION 'STATE: SOD_ADMISSION_REVIEW_REQUIRED' USING ERRCODE='23514';
   END IF;
   IF v_actor IS NOT NULL AND public.klasse_auth_session_live() IS TRUE THEN
     NEW.approval_maker_ids:=ARRAY[v_actor];
   ELSIF current_user='service_role' AND v_actor IS NULL
     AND NEW.source='online' AND NEW.status IN ('submetida','lista_espera','pre_candidatura','rascunho') THEN
     -- Verified transport, NOT verified person. Empty array means public
     -- intake awaiting an authenticated institutional maker, never approval.
     NEW.approval_maker_ids:=ARRAY[]::uuid[];
   END IF;
   RETURN NEW;
 END IF;

 IF NEW.approval_maker_ids IS DISTINCT FROM OLD.approval_maker_ids
 OR NEW.id IS DISTINCT FROM OLD.id OR NEW.escola_id IS DISTINCT FROM OLD.escola_id
 THEN RAISE EXCEPTION 'AUTH: SOD_PROVENANCE_IMMUTABLE' USING ERRCODE='42501'; END IF;

 v_material :=
   NEW.curso_id IS DISTINCT FROM OLD.curso_id OR NEW.classe_id IS DISTINCT FROM OLD.classe_id
   OR NEW.ano_letivo IS DISTINCT FROM OLD.ano_letivo OR NEW.turma_preferencial_id IS DISTINCT FROM OLD.turma_preferencial_id
   OR NEW.turno IS DISTINCT FROM OLD.turno OR NEW.nome_candidato IS DISTINCT FROM OLD.nome_candidato
   OR NEW.source IS DISTINCT FROM OLD.source
   OR NEW.percentagem_desconto IS DISTINCT FROM OLD.percentagem_desconto OR NEW.motivo_desconto IS DISTINCT FROM OLD.motivo_desconto
   OR (coalesce(NEW.dados_candidato,'{}'::jsonb)-v_annotations) IS DISTINCT FROM (coalesce(OLD.dados_candidato,'{}'::jsonb)-v_annotations);
 v_decision := coalesce(NEW.status=ANY(v_decisions),false)
   AND (NEW.status IS DISTINCT FROM OLD.status OR v_material
     OR NEW.dados_candidato IS DISTINCT FROM OLD.dados_candidato
     OR NEW.expires_at IS DISTINCT FROM OLD.expires_at
     OR NEW.matricula_id IS DISTINCT FROM OLD.matricula_id
     OR NEW.aluno_id IS DISTINCT FROM OLD.aluno_id);
 -- Never allow changing the resource linkage outside the decision transition.
 IF (NEW.matricula_id IS DISTINCT FROM OLD.matricula_id OR NEW.aluno_id IS DISTINCT FROM OLD.aluno_id)
 AND NOT v_decision THEN
   RAISE EXCEPTION 'STATE: SOD_ADMISSION_REVIEW_REQUIRED' USING ERRCODE='23514';
 END IF;
 IF v_decision THEN
   IF public.current_tenant_escola_id() IS DISTINCT FROM OLD.escola_id
      OR public.user_has_role_in_school(OLD.escola_id,ARRAY['secretaria','diretor','admin','admin_escola','staff_admin']) IS DISTINCT FROM true
   THEN RAISE EXCEPTION 'AUTH: SOD_ADMISSION_DECISION_DENIED' USING ERRCODE='42501'; END IF;
   IF v_actor IS NULL OR public.klasse_auth_session_live() IS DISTINCT FROM true
      OR OLD.approval_maker_ids IS NULL OR cardinality(OLD.approval_maker_ids)=0
      OR array_position(OLD.approval_maker_ids,NULL) IS NOT NULL
   THEN RAISE EXCEPTION 'AUTH: SOD_PROVENANCE_UNVERIFIED' USING ERRCODE='42501'; END IF;
   IF v_actor=ANY(OLD.approval_maker_ids) THEN
     RAISE EXCEPTION 'AUTH: SOD_SELF_APPROVAL' USING ERRCODE='42501';
   END IF;
   IF v_material THEN
     RAISE EXCEPTION 'STATE: SOD_ADMISSION_PREPARE_BEFORE_DECISION' USING ERRCODE='23514';
   END IF;
   RETURN NEW;
 END IF;
 -- All authenticated authors preparing or submitting the operation remain
 -- excluded. A staff edit cannot turn unknown origin into verified origin.
 IF v_material OR (NEW.status IN ('submetida','em_analise') AND OLD.status IS DISTINCT FROM NEW.status) THEN
   IF OLD.approval_maker_ids IS NOT NULL THEN
     IF cardinality(OLD.approval_maker_ids)=0 AND current_user='service_role'
        AND v_actor IS NULL AND NEW.source='online' THEN
       -- Public resubmission prior to institutional intake keeps empty origin.
       RETURN NEW;
     END IF;
     IF v_actor IS NULL OR public.klasse_auth_session_live() IS DISTINCT FROM true
       OR public.current_tenant_escola_id() IS DISTINCT FROM OLD.escola_id
       OR public.user_has_role_in_school(OLD.escola_id,ARRAY['secretaria','diretor','admin','admin_escola','staff_admin','financeiro']) IS DISTINCT FROM true THEN
       RAISE EXCEPTION 'AUTH: SOD_PROVENANCE_UNVERIFIED' USING ERRCODE='42501';
     END IF;
     NEW.approval_maker_ids:=ARRAY(SELECT DISTINCT x FROM unnest(OLD.approval_maker_ids||ARRAY[v_actor]) x ORDER BY x);
   END IF;
 END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION internal.guard_admission_separation() FROM PUBLIC,anon,authenticated;
CREATE TRIGGER zz_identity_admission_separation
 BEFORE INSERT OR UPDATE OR DELETE ON public.candidaturas
 FOR EACH ROW EXECUTE FUNCTION internal.guard_admission_separation();
COMMIT;
