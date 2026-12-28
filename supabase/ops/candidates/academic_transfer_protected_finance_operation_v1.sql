-- Phase 4b: real individually-reviewed same-course/class transfer with
-- precisely proved canonical partial titles. Batch, cross-course/class
-- and feature-off paths retain the exact previous contracts.
BEGIN;
SET LOCAL lock_timeout='3s';
DO $pre$
DECLARE x record;
BEGIN
 IF to_regclass('internal.academic_protected_finance_transfer_proofs_v1') IS NULL
 OR EXISTS(SELECT 1 FROM klasse_presence_private.institutional_staff_rollout WHERE academic_protected_title_transfer_enabled)
 THEN RAISE EXCEPTION 'PROTECTED_FINANCE_OPERATION_PHASE_REQUIRED_INACTIVE'; END IF;
 FOR x IN SELECT * FROM (VALUES
 ('klasse_private.class_organization_preview_plan_v1(uuid,uuid,uuid,uuid,uuid,text)','5b6de67aa4035d97e6ac305fa0d7bee2','{postgres=X/postgres}'),
 ('public.reconcile_course_transfer_v1(uuid,uuid,uuid,text,text)','37e0a3d6ed1404cc2e485e475abe77ed','{postgres=X/postgres,authenticated=X/postgres}'),
 ('internal.course_transfer_plan_v1(uuid,uuid,uuid,boolean)','455f395b32973dfe4b99698ef43ed7c6','{postgres=X/postgres}')
 ) v(signature,fingerprint,acl) LOOP
 IF NOT EXISTS(SELECT 1 FROM pg_proc p WHERE p.oid=to_regprocedure(x.signature)
 AND p.proowner='postgres'::regrole AND md5(pg_get_functiondef(p.oid))=x.fingerprint AND p.proacl::text=x.acl)
 THEN RAISE EXCEPTION 'PROTECTED_FINANCE_OPERATION_BASELINE_CHANGED: %',x.signature; END IF;
 END LOOP;
END $pre$;
-- Begin exact protected finance operation core
CREATE FUNCTION internal.academic_protected_finance_review_plan_v1(p_school uuid,p_enrollment uuid,p_source uuid,p_target uuid)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path='' AS $plan$
DECLARE m public.matriculas%ROWTYPE; s public.turmas%ROWTYPE; d public.turmas%ROWTYPE; snap jsonb; partial_ids jsonb; protected_titles jsonb;
BEGIN
 IF NOT EXISTS(SELECT 1 FROM klasse_presence_private.institutional_staff_rollout f
 WHERE f.school_id=p_school AND f.academic_protected_title_transfer_enabled) THEN RETURN jsonb_build_object('ready',false); END IF;
 SELECT * INTO m FROM public.matriculas WHERE id=p_enrollment AND escola_id=p_school AND turma_id=p_source AND ativo AND status='ativo';
 SELECT * INTO s FROM public.turmas WHERE id=p_source AND escola_id=p_school;
 SELECT * INTO d FROM public.turmas WHERE id=p_target AND escola_id=p_school;
 IF m.id IS NULL OR s.id IS NULL OR d.id IS NULL OR s.id=d.id OR s.curso_id IS NULL OR s.classe_id IS NULL
 OR s.curso_id IS DISTINCT FROM d.curso_id OR s.classe_id IS DISTINCT FROM d.classe_id
 OR s.session_id IS DISTINCT FROM m.session_id OR d.session_id IS DISTINCT FROM m.session_id
 OR EXISTS(SELECT 1 FROM internal.mensalidade_transfer_holds h WHERE h.escola_id=p_school AND h.matricula_id=m.id)
 THEN RETURN jsonb_build_object('ready',false); END IF;
 SELECT coalesce(jsonb_agg(b.id ORDER BY b.id),'[]'::jsonb) INTO partial_ids FROM public.mensalidades b
 WHERE b.escola_id=p_school AND b.matricula_id=m.id AND b.status='pago_parcial';
 IF partial_ids='[]'::jsonb THEN RETURN jsonb_build_object('ready',false); END IF;
 -- Narrow canonical partial only: exact origin, positive unsettled balance,
 -- actual settled allocation applications equal recorded paid amount;
 -- no reversal, missing settlement or ambiguous earlier hold.
 IF EXISTS(SELECT 1 FROM public.mensalidades b WHERE b.escola_id=p_school AND b.matricula_id=m.id AND b.status='pago_parcial'
 AND (b.aluno_id IS DISTINCT FROM m.aluno_id OR b.turma_id IS DISTINCT FROM p_source
  OR b.ano_letivo IS DISTINCT FROM m.ano_letivo::text OR b.valor_pago_total IS NULL OR b.valor_pago_total<=0
  OR b.valor_previsto IS NULL OR b.valor_pago_total>=b.valor_previsto
  OR NOT EXISTS(SELECT 1 FROM public.financeiro_pagamento_alocacoes a WHERE a.escola_id=p_school AND a.mensalidade_id=b.id)
  OR EXISTS(SELECT 1 FROM public.financeiro_pagamento_alocacoes a LEFT JOIN public.pagamentos p
    ON p.id=a.pagamento_id AND p.escola_id=a.escola_id
    WHERE a.escola_id=p_school AND a.mensalidade_id=b.id AND (a.natureza IS DISTINCT FROM 'aplicacao' OR a.alocacao_origem_id IS NOT NULL
     OR a.valor_bruto_aoa<=0 OR p.id IS NULL OR p.aluno_id IS DISTINCT FROM m.aluno_id OR p.status IS DISTINCT FROM 'settled' OR p.settled_at IS NULL))
  OR b.valor_pago_total IS DISTINCT FROM (SELECT sum(a.valor_bruto_aoa) FROM public.financeiro_pagamento_alocacoes a
    WHERE a.escola_id=p_school AND a.mensalidade_id=b.id AND a.natureza='aplicacao')))
 THEN RETURN jsonb_build_object('ready',false); END IF;
 snap:=internal.academic_protected_finance_snapshot_v1(p_school,m.id,m.aluno_id,p_source,p_target);
 IF snap->>'unresolved' IS DISTINCT FROM 'false' OR snap->>'active_commitment' IS DISTINCT FROM 'false'
 OR EXISTS(SELECT 1 FROM jsonb_array_elements(snap->'titles') b WHERE b->>'protected'='true'
 AND b->>'status' NOT IN('pago','isento','cancelado','pago_parcial'))
 THEN RETURN jsonb_build_object('ready',false); END IF;
 SELECT coalesce(jsonb_agg(jsonb_build_object('id',b->>'id','fingerprint',b->>'fingerprint','status',b->>'status') ORDER BY b->>'id'),'[]'::jsonb)
 INTO protected_titles FROM jsonb_array_elements(snap->'titles') b WHERE b->>'protected'='true';
 RETURN jsonb_build_object('ready',true,'partial_ids',partial_ids,'title_ids',snap->'title_ids',
 'protected_titles',protected_titles,'artifact_fingerprint',snap->>'artifacts');
END $plan$;
REVOKE ALL ON FUNCTION internal.academic_protected_finance_review_plan_v1(uuid,uuid,uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;

-- Original same-class plan remains exact for every other caller. Only
-- individual operation uses this wrapper; any nonfinance blocker survives.
CREATE FUNCTION internal.academic_course_transfer_protected_plan_v1(p_school uuid,p_enrollment uuid,p_target uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $wrapper$
DECLARE base jsonb; proof_plan jsonb; source_id uuid; blockers jsonb; rev text;
BEGIN
 base:=internal.course_transfer_plan_v1(p_school,p_enrollment,p_target,true);
 IF NOT EXISTS(SELECT 1 FROM klasse_presence_private.institutional_staff_rollout f WHERE f.school_id=p_school AND f.academic_protected_title_transfer_enabled)
 OR NOT (base->'blockers' ? 'revisao_financeira_necessaria') THEN RETURN base; END IF;
 source_id:=(base->>'turma_origem_id')::uuid;
 proof_plan:=internal.academic_protected_finance_review_plan_v1(p_school,p_enrollment,source_id,p_target);
 IF proof_plan->>'ready' IS DISTINCT FROM 'true' THEN RETURN base; END IF;
 SELECT coalesce(jsonb_agg(x),'[]'::jsonb) INTO blockers FROM jsonb_array_elements_text(base->'blockers') x
 WHERE x<>'revisao_financeira_necessaria';
 rev:=md5((base->>'revision')||':'||proof_plan::text);
 RETURN base||jsonb_build_object('blockers',blockers,'revision',rev,'protected_finance',proof_plan);
END $wrapper$;
REVOKE ALL ON FUNCTION internal.academic_course_transfer_protected_plan_v1(uuid,uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION internal.academic_protected_finance_proof_matches_plan_v1(p_school uuid,p_enrollment uuid,p_source uuid,p_target uuid,p_plan jsonb)
RETURNS boolean LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path='' AS $match$
 SELECT coalesce(p_plan->>'ready'='true' AND EXISTS(
 SELECT 1 FROM internal.academic_protected_finance_transfer_proofs_v1 p
 WHERE p.school_id=p_school AND p.enrollment_id=p_enrollment AND p.source_class_id=p_source AND p.target_class_id=p_target
 AND p.tx=txid_current() AND p.actor_id=auth.uid() AND p.title_count=jsonb_array_length(p_plan->'title_ids')
 AND p.artifact_fingerprint=p_plan->>'artifact_fingerprint' AND p.protected_titles=p_plan->'protected_titles'
 AND (SELECT coalesce(jsonb_agg(h->>'id' ORDER BY h->>'id'),'[]'::jsonb) FROM jsonb_array_elements(p.canonical_holds) h)=p_plan->'partial_ids'
 ),false);
$match$;
REVOKE ALL ON FUNCTION internal.academic_protected_finance_proof_matches_plan_v1(uuid,uuid,uuid,uuid,jsonb) FROM PUBLIC,anon,authenticated,service_role;

-- Surgical anchors in exact existing preview and grade reconciliation
-- writer. Check each inverse replacement immediately; ACL unchanged.
DO $patch$
DECLARE x record; old_def text; new_def text; old_acl text;
BEGIN
 FOR x IN SELECT * FROM (VALUES
 (0,'klasse_private.class_organization_preview_plan_v1(uuid,uuid,uuid,uuid,uuid,text)',$needle$   academic_plan:=internal.course_transfer_plan_v1(p_school,m.id,dst.id,true);$needle$,$replace$   academic_plan:=internal.academic_course_transfer_protected_plan_v1(p_school,m.id,dst.id);$replace$),
 (1,'klasse_private.class_organization_preview_plan_v1(uuid,uuid,uuid,uuid,uuid,text)',$needle$   'requer_confirmacao_historico',p_kind='class' OR (academic_plan IS NOT NULL AND NOT v_evidence),'avisos',CASE WHEN academic_plan IS NOT NULL AND NOT v_evidence THEN jsonb_build_array('As notas equivalentes serão mantidas, com revalidação das mini-pautas e preservação do histórico.')$needle$,$replace$   'requer_confirmacao_historico',p_kind='class' OR (academic_plan IS NOT NULL AND NOT v_evidence),'avisos',CASE WHEN academic_plan IS NOT NULL AND NOT v_evidence THEN jsonb_build_array('As notas equivalentes serão mantidas, com revalidação das mini-pautas e preservação do histórico.') || CASE WHEN coalesce((academic_plan->'protected_finance'->>'ready')::boolean,false) THEN jsonb_build_array('As mensalidades parcialmente pagas e os pagamentos ficam intactos; a ligação à turma de destino é registada para revisão financeira.') ELSE '[]'::jsonb END$replace$),
 (2,'public.reconcile_course_transfer_v1(uuid,uuid,uuid,text,text)',$needle$  organization_move boolean:=false; organization_batch boolean:=false; legacy_actor boolean:=false; organization_context boolean:=false;$needle$,$replace$  organization_move boolean:=false; organization_batch boolean:=false; legacy_actor boolean:=false; organization_context boolean:=false;
  protected_move boolean:=false;$replace$),
 (3,'public.reconcile_course_transfer_v1(uuid,uuid,uuid,text,text)',$needle$  IF organization_move THEN
    plan:=internal.course_transfer_plan_v1(p_escola_id,m.id,p_turma_destino_id,true);
  ELSE
    plan:=internal.course_transfer_plan_v1(p_escola_id,m.id,p_turma_destino_id);
  END IF;$needle$,$replace$  IF organization_move THEN
    IF organization_batch THEN plan:=internal.course_transfer_plan_v1(p_escola_id,m.id,p_turma_destino_id,true);
    ELSE plan:=internal.academic_course_transfer_protected_plan_v1(p_escola_id,m.id,p_turma_destino_id); END IF;
    protected_move:=coalesce((plan->'protected_finance'->>'ready')::boolean,false);
  ELSE
    plan:=internal.course_transfer_plan_v1(p_escola_id,m.id,p_turma_destino_id);
  END IF;$replace$),
 (4,'public.reconcile_course_transfer_v1(uuid,uuid,uuid,text,text)',$needle$  IF EXISTS(SELECT 1 FROM internal.mensalidade_transfer_holds WHERE escola_id=p_escola_id AND matricula_id=m.id)
    OR EXISTS(SELECT 1 FROM public.mensalidades WHERE escola_id=p_escola_id AND matricula_id=m.id
       AND (CASE WHEN organization_move THEN
          status IS NULL OR status NOT IN('pendente','atrasado','pago','isento','cancelado')
          OR (status IN('pendente','atrasado') AND (valor_pago_total IS DISTINCT FROM 0
            OR fiscal_documento_id IS NOT NULL OR turma_id IS DISTINCT FROM s_id))
        ELSE status NOT IN('pendente','atrasado') OR valor_pago_total IS DISTINCT FROM 0
          OR fiscal_documento_id IS NOT NULL OR turma_id IS DISTINCT FROM s_id END))
  THEN RAISE EXCEPTION 'Existem títulos protegidos; concilie o financeiro primeiro' USING ERRCODE='23514'; END IF;$needle$,$replace$  IF NOT protected_move AND (EXISTS(SELECT 1 FROM internal.mensalidade_transfer_holds WHERE escola_id=p_escola_id AND matricula_id=m.id)
    OR EXISTS(SELECT 1 FROM public.mensalidades WHERE escola_id=p_escola_id AND matricula_id=m.id
       AND (CASE WHEN organization_move THEN
          status IS NULL OR status NOT IN('pendente','atrasado','pago','isento','cancelado')
          OR (status IN('pendente','atrasado') AND (valor_pago_total IS DISTINCT FROM 0
            OR fiscal_documento_id IS NOT NULL OR turma_id IS DISTINCT FROM s_id))
        ELSE status NOT IN('pendente','atrasado') OR valor_pago_total IS DISTINCT FROM 0
          OR fiscal_documento_id IS NOT NULL OR turma_id IS DISTINCT FROM s_id END))
  ) THEN RAISE EXCEPTION 'Existem títulos protegidos; concilie o financeiro primeiro' USING ERRCODE='23514'; END IF;$replace$),
 (5,'public.reconcile_course_transfer_v1(uuid,uuid,uuid,text,text)',$needle$  IF old_fees IS DISTINCT FROM new_fees OR finance_evidence IS NULL
    OR coalesce((finance_evidence->>'pendentes_protegidas')::int,-1)<>0
    OR coalesce((finance_evidence->>'ajuste_total')::numeric,1)<>0
    OR EXISTS(SELECT 1 FROM public.mensalidades WHERE escola_id=p_escola_id AND matricula_id=m.id AND turma_id IS DISTINCT FROM p_turma_destino_id AND (NOT organization_move OR status NOT IN('pago','isento','cancelado')))
  THEN RAISE EXCEPTION 'Financeiro não preservado; operação revertida' USING ERRCODE='23514'; END IF;$needle$,$replace$  IF old_fees IS DISTINCT FROM new_fees OR finance_evidence IS NULL
    OR coalesce((finance_evidence->>'pendentes_protegidas')::int,-1)<>(CASE WHEN protected_move THEN jsonb_array_length(plan->'protected_finance'->'partial_ids') ELSE 0 END)
    OR coalesce((finance_evidence->>'ajuste_total')::numeric,1)<>0
    OR EXISTS(SELECT 1 FROM public.mensalidades WHERE escola_id=p_escola_id AND matricula_id=m.id AND turma_id IS DISTINCT FROM p_turma_destino_id AND (NOT organization_move OR status NOT IN('pago','isento','cancelado'))
    AND NOT (protected_move AND id::text IN(SELECT jsonb_array_elements_text(plan->'protected_finance'->'partial_ids'))))
    OR (protected_move AND NOT internal.academic_protected_finance_proof_matches_plan_v1(p_escola_id,m.id,s_id,p_turma_destino_id,plan->'protected_finance'))
  THEN RAISE EXCEPTION 'Financeiro não preservado; operação revertida' USING ERRCODE='23514'; END IF;$replace$)
 ) v(step,signature,needle,replacement) ORDER BY step LOOP
 SELECT pg_get_functiondef(p.oid),p.proacl::text INTO old_def,old_acl FROM pg_proc p WHERE p.oid=to_regprocedure(x.signature);
 IF (length(old_def)-length(replace(old_def,x.needle,'')))<>length(x.needle)
 THEN RAISE EXCEPTION 'PROTECTED_FINANCE_OPERATION_PATCH_CHANGED: % %',x.signature,x.step; END IF;
 EXECUTE replace(old_def,x.needle,x.replacement);
 IF replace(pg_get_functiondef(to_regprocedure(x.signature)),x.replacement,x.needle) IS DISTINCT FROM old_def
 OR (SELECT p.proacl::text FROM pg_proc p WHERE p.oid=to_regprocedure(x.signature)) IS DISTINCT FROM old_acl
 THEN RAISE EXCEPTION 'PROTECTED_FINANCE_OPERATION_CONTRACT_CHANGED: %',x.signature; END IF;
 END LOOP;
END $patch$;
-- End exact protected finance operation core
COMMIT;
