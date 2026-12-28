-- Standalone exact #948 finance proof, independent of historical membership:
-- parallel-class moves. Existing checkout fence, hold writer, plan and
-- transfer blocker remain authoritative; no repricing or financial remap.
BEGIN;
SET LOCAL lock_timeout='3s';
DO $pre$
DECLARE x record;
BEGIN
 IF to_regclass('klasse_presence_private.institutional_staff_rollout') IS NULL
 OR NOT EXISTS(SELECT 1 FROM information_schema.columns WHERE table_schema='klasse_presence_private'
 AND table_name='institutional_staff_rollout' AND column_name='pedagogical_class_organization_enabled')
 THEN RAISE EXCEPTION 'TEMPORAL_FINANCE_PHASE_REQUIRED_INACTIVE'; END IF;
 FOR x IN SELECT * FROM (VALUES
 ('internal.sync_matricula_financeiro_turma_v1()','6506c023c42924f63db441ef2e1de7e0','{postgres=X/postgres}'),
 ('internal.mensalidade_em_revisao_v1(public.mensalidades,public.matriculas)','8a5f03ec2739f383f95b08b38084d5f4','{postgres=X/postgres}'),
 ('public.reconcile_course_transfer_v1(uuid,uuid,uuid,text,text)','37e0a3d6ed1404cc2e485e475abe77ed','{postgres=X/postgres,authenticated=X/postgres}'),
 ('internal.course_transfer_plan_v1(uuid,uuid,uuid,boolean)','455f395b32973dfe4b99698ef43ed7c6','{postgres=X/postgres}'),
 ('public.klasse_class_organization_apply_v1(uuid,uuid,uuid,uuid,uuid,text,text,text,boolean)','5010bd2faeff21b00d339d8124c33ec8','{postgres=X/postgres,authenticated=X/postgres}'),
 ('public.klasse_class_organization_ready_v1(uuid)','75ae033c8501b36b776f97803fe48db8','{postgres=X/postgres,authenticated=X/postgres}'),
 ('klasse_private.class_organization_preview_plan_v1(uuid,uuid,uuid,uuid,uuid,text)','5b6de67aa4035d97e6ac305fa0d7bee2','{postgres=X/postgres}')
 ) v(signature,fingerprint,acl) LOOP
 IF NOT EXISTS(SELECT 1 FROM pg_proc p WHERE p.oid=to_regprocedure(x.signature) AND p.proowner='postgres'::regrole
 AND md5(pg_get_functiondef(p.oid))=x.fingerprint AND p.proacl::text=x.acl)
 THEN RAISE EXCEPTION 'TEMPORAL_FINANCE_BASELINE_CHANGED: %',x.signature; END IF;
 END LOOP;
 IF NOT EXISTS(SELECT 1 FROM pg_trigger t WHERE t.tgrelid='public.matriculas'::regclass AND t.tgname='trg_sync_matricula_financeiro_turma_v1'
 AND t.tgenabled='O' AND NOT t.tgisinternal AND md5(pg_get_triggerdef(t.oid))='c95644f87ad307634ac92866c3436d8d')
 THEN RAISE EXCEPTION 'TEMPORAL_FINANCE_TRIGGER_CHANGED'; END IF;
END $pre$;

ALTER TABLE klasse_presence_private.institutional_staff_rollout ADD COLUMN academic_protected_title_transfer_enabled boolean NOT NULL DEFAULT false;
CREATE TABLE internal.academic_protected_finance_transfer_proofs_v1(
 id uuid DEFAULT gen_random_uuid() PRIMARY KEY,school_id uuid NOT NULL,enrollment_id uuid NOT NULL,student_id uuid NOT NULL,
 source_class_id uuid NOT NULL,target_class_id uuid NOT NULL,actor_id uuid,tx bigint NOT NULL DEFAULT txid_current(),
 observed_at timestamptz NOT NULL DEFAULT clock_timestamp(),title_count integer NOT NULL,protected_titles jsonb NOT NULL,
 artifact_fingerprint text NOT NULL, canonical_holds jsonb NOT NULL);
ALTER TABLE internal.academic_protected_finance_transfer_proofs_v1 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON internal.academic_protected_finance_transfer_proofs_v1 FROM PUBLIC,anon,authenticated,service_role;
CREATE FUNCTION internal.academic_protected_finance_proof_immutable_v1()
RETURNS trigger LANGUAGE plpgsql SET search_path='' AS $immutable$
BEGIN RAISE EXCEPTION 'TEMPORAL_FINANCE_PROOF_APPEND_ONLY' USING ERRCODE='23514'; END $immutable$;
REVOKE ALL ON FUNCTION internal.academic_protected_finance_proof_immutable_v1() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER temporal_finance_proof_immutable_rows BEFORE UPDATE OR DELETE ON internal.academic_protected_finance_transfer_proofs_v1
 FOR EACH ROW EXECUTE FUNCTION internal.academic_protected_finance_proof_immutable_v1();
CREATE TRIGGER temporal_finance_proof_immutable_truncate BEFORE TRUNCATE ON internal.academic_protected_finance_transfer_proofs_v1
 FOR EACH STATEMENT EXECUTE FUNCTION internal.academic_protected_finance_proof_immutable_v1();

-- This is private and volatile: fresh pre/post reads inside the existing
-- checkout advisory + title lock transaction. Only hashes of financial
-- artifacts leave this helper; fiscal rows require exact school-company
-- binding, and foreign/missing links are explicitly unavailable.
CREATE FUNCTION internal.academic_protected_finance_snapshot_v1(p_school uuid,p_enrollment uuid,p_student uuid,p_source uuid,p_target uuid)
RETURNS jsonb LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path='' AS $snapshot$
WITH bills AS MATERIALIZED (
 SELECT mn.* FROM public.mensalidades mn WHERE mn.escola_id=p_school AND mn.matricula_id=p_enrollment
), linked_payments AS MATERIALIZED (
 SELECT p.* FROM public.pagamentos p WHERE p.escola_id=p_school AND
 (p.mensalidade_id IN(SELECT id FROM bills) OR EXISTS(SELECT 1 FROM public.financeiro_pagamento_alocacoes a
 WHERE a.escola_id=p_school AND a.pagamento_id=p.id AND a.mensalidade_id IN(SELECT id FROM bills)))
), allocations AS MATERIALIZED (
 SELECT a.* FROM public.financeiro_pagamento_alocacoes a WHERE a.escola_id=p_school AND
 (a.mensalidade_id IN(SELECT id FROM bills) OR a.pagamento_id IN(SELECT id FROM linked_payments))
), receipts AS MATERIALIZED (
 SELECT r.* FROM public.financeiro_recibo_alocacoes r WHERE r.escola_id=p_school AND
 (r.alocacao_id IN(SELECT id FROM allocations) OR r.pagamento_id IN(SELECT id FROM linked_payments))
), docs AS MATERIALIZED (
 SELECT d.* FROM public.documentos_emitidos d WHERE d.escola_id=p_school AND d.mensalidade_id IN(SELECT id FROM bills)
), charges AS MATERIALIZED (
 SELECT c.* FROM public.financeiro_cobrancas c WHERE c.escola_id=p_school AND c.mensalidade_id IN(SELECT id FROM bills)
), refs AS MATERIALIZED (
 SELECT r.* FROM public.payment_references r WHERE r.school_id=p_school AND r.obligation_id IN(SELECT id FROM bills)
), finance_intents AS MATERIALIZED (
 SELECT i.* FROM public.finance_payment_intents i WHERE i.escola_id=p_school AND i.mensalidade_id IN(SELECT id FROM bills)
), intents AS MATERIALIZED (
 SELECT i.* FROM public.pagamento_intents i WHERE i.escola_id=p_school AND
 (i.id IN(SELECT pagamento_intent_id FROM linked_payments) OR
 (i.aluno_id=p_student AND (i.meta->>'mensalidade_id' IN(SELECT id::text FROM bills)
 OR coalesce(i.status,'') NOT IN ('settled','canceled','cancelado','cancelled','failed','expired'))))
), fiscal_ids AS MATERIALIZED (
 SELECT fiscal_documento_id id FROM bills WHERE fiscal_documento_id IS NOT NULL
 UNION SELECT fiscal_documento_id FROM linked_payments WHERE fiscal_documento_id IS NOT NULL
 UNION SELECT fiscal_documento_origem_id FROM allocations WHERE fiscal_documento_origem_id IS NOT NULL
 UNION SELECT fiscal_documento_origem_id FROM receipts WHERE fiscal_documento_origem_id IS NOT NULL
 UNION SELECT recibo_documento_id FROM receipts WHERE recibo_documento_id IS NOT NULL
), fiscal AS MATERIALIZED (
 SELECT d.* FROM public.fiscal_documentos d WHERE d.id IN(SELECT id FROM fiscal_ids) AND EXISTS(
 SELECT 1 FROM public.fiscal_escola_bindings b WHERE b.escola_id=p_school AND b.empresa_id=d.empresa_id)
), fiscal_lines AS MATERIALIZED (
 SELECT l.* FROM public.fiscal_documento_itens l JOIN fiscal d ON d.id=l.documento_id AND d.empresa_id=l.empresa_id
), fiscal_events AS MATERIALIZED (
 SELECT e.* FROM public.fiscal_documentos_eventos e JOIN fiscal d ON d.id=e.documento_id AND d.empresa_id=e.empresa_id
), fiscal_submissions AS MATERIALIZED (
 SELECT f.* FROM public.fiscal_agt_submission_documentos f JOIN fiscal d ON d.id=f.documento_id AND d.empresa_id=f.empresa_id
), holds AS MATERIALIZED (
 SELECT h.* FROM internal.mensalidade_transfer_holds h WHERE h.escola_id=p_school AND h.matricula_id=p_enrollment
), title_state AS (
 SELECT b.*,to_jsonb(h) hold,
 (b.status NOT IN('pendente','atrasado') OR b.valor_pago_total IS DISTINCT FROM 0 OR b.fiscal_documento_id IS NOT NULL
  OR coalesce(b.status_fiscal,'pending')<>'pending' OR (b.turma_id IS DISTINCT FROM p_source AND b.turma_id IS NOT NULL)
  OR h.mensalidade_id IS NOT NULL OR EXISTS(SELECT 1 FROM linked_payments p WHERE p.mensalidade_id=b.id)
  OR EXISTS(SELECT 1 FROM allocations a WHERE a.mensalidade_id=b.id)
  OR EXISTS(SELECT 1 FROM docs d WHERE d.mensalidade_id=b.id)
  OR EXISTS(SELECT 1 FROM charges c WHERE c.mensalidade_id=b.id)
  OR EXISTS(SELECT 1 FROM intents i WHERE i.aluno_id=p_student AND (i.meta->>'mensalidade_id'=b.id::text
    OR coalesce(i.status,'') NOT IN ('settled','canceled','cancelado','cancelled','failed','expired')))) AS protected
 FROM bills b LEFT JOIN holds h ON h.mensalidade_id=b.id
), artifact_rows AS (
 SELECT 'pagamento' kind,id::text id,to_jsonb(p) row_data FROM linked_payments p
 UNION ALL SELECT 'alocacao',id::text,to_jsonb(a) FROM allocations a
 UNION ALL SELECT 'recibo_alocacao',id::text,to_jsonb(r) FROM receipts r
 UNION ALL SELECT 'documento_emitido',id::text,to_jsonb(d) FROM docs d
 UNION ALL SELECT 'cobranca',id::text,to_jsonb(c) FROM charges c
 UNION ALL SELECT 'referencia',id::text,to_jsonb(r) FROM refs r
 UNION ALL SELECT 'finance_intent',id::text,to_jsonb(i) FROM finance_intents i
 UNION ALL SELECT 'payment_intent',id::text,to_jsonb(i) FROM intents i
 UNION ALL SELECT 'fiscal_documento',id::text,to_jsonb(d) FROM fiscal d
 UNION ALL SELECT 'fiscal_item',id::text,to_jsonb(l) FROM fiscal_lines l
 UNION ALL SELECT 'fiscal_evento',id::text,to_jsonb(e) FROM fiscal_events e
 UNION ALL SELECT 'fiscal_submission',id::text,to_jsonb(f) FROM fiscal_submissions f
)
SELECT jsonb_build_object(
 'unresolved',EXISTS(SELECT 1 FROM bills WHERE aluno_id IS DISTINCT FROM p_student OR ano_letivo IS DISTINCT FROM (SELECT m.ano_letivo::text FROM public.matriculas m WHERE m.id=p_enrollment AND m.escola_id=p_school) OR status IS NULL
 OR status NOT IN ('pendente','atrasado','parcial','pago_parcial','pago','isento','cancelado'))
 OR EXISTS(SELECT 1 FROM allocations a WHERE NOT EXISTS(SELECT 1 FROM linked_payments p WHERE p.id=a.pagamento_id))
 OR EXISTS(SELECT 1 FROM public.pagamentos p WHERE p.mensalidade_id IN(SELECT id FROM bills) AND p.escola_id IS DISTINCT FROM p_school)
 OR EXISTS(SELECT 1 FROM public.financeiro_pagamento_alocacoes a WHERE a.mensalidade_id IN(SELECT id FROM bills) AND a.escola_id IS DISTINCT FROM p_school)
 OR EXISTS(SELECT 1 FROM public.financeiro_recibo_alocacoes r WHERE r.alocacao_id IN(SELECT id FROM allocations) AND r.escola_id IS DISTINCT FROM p_school)
 OR EXISTS(SELECT 1 FROM fiscal_ids f WHERE NOT EXISTS(SELECT 1 FROM fiscal d WHERE d.id=f.id))
 OR EXISTS(SELECT 1 FROM holds h WHERE h.aluno_id IS DISTINCT FROM p_student OR NOT EXISTS(SELECT 1 FROM bills b WHERE b.id=h.mensalidade_id)),
 'active_commitment',EXISTS(SELECT 1 FROM linked_payments WHERE status::text='pending')
 OR EXISTS(SELECT 1 FROM refs WHERE status::text IN ('pending','active'))
 OR EXISTS(SELECT 1 FROM finance_intents WHERE status::text='pending')
 OR EXISTS(SELECT 1 FROM intents WHERE coalesce(status,'') NOT IN ('settled','canceled','cancelado','cancelled','failed','expired')),
 'title_ids',coalesce((SELECT jsonb_agg(id ORDER BY id) FROM bills),'[]'::jsonb),
 'titles',coalesce((SELECT jsonb_agg(jsonb_build_object('id',t.id,'status',t.status,'class_id',t.turma_id,'protected',t.protected,
 'fingerprint',encode(sha256(convert_to((to_jsonb(t)-ARRAY['hold','protected'])::text,'UTF8')),'hex'),'hold',t.hold)
 ORDER BY t.id) FROM title_state t),'[]'::jsonb),
 'artifacts',encode(sha256(convert_to(coalesce((SELECT jsonb_agg(jsonb_build_array(kind,id,encode(sha256(convert_to(row_data::text,'UTF8')),'hex')) ORDER BY kind,id) FROM artifact_rows),'[]'::jsonb)::text,'UTF8')),'hex')
)
$snapshot$;
REVOKE ALL ON FUNCTION internal.academic_protected_finance_snapshot_v1(uuid,uuid,uuid,uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION internal.academic_protected_finance_assert_v1(p_school uuid,p_enrollment uuid,p_student uuid,p_source uuid,p_target uuid,p_before jsonb,p_after jsonb)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $assert$
DECLARE b jsonb; a jsonb; h jsonb; protected_list jsonb:='[]'::jsonb; canonical_holds jsonb:='[]'::jsonb;
BEGIN
 IF p_before->>'active_commitment'='true' OR p_after->>'active_commitment'='true'
 THEN RAISE EXCEPTION 'TEMPORAL_FINANCE_PAYMENT_IN_PROCESS' USING ERRCODE='P1064'; END IF;
 IF p_before->>'unresolved'='true' OR p_after->>'unresolved'='true'
 OR p_before->'title_ids' IS DISTINCT FROM p_after->'title_ids' OR p_before->>'artifacts' IS DISTINCT FROM p_after->>'artifacts'
 THEN RAISE EXCEPTION 'TEMPORAL_FINANCE_ARTIFACT_RECONCILIATION_REQUIRED' USING ERRCODE='PT409'; END IF;
 FOR b IN SELECT value FROM jsonb_array_elements(p_before->'titles') WHERE value->>'protected'='true' LOOP
 SELECT value INTO a FROM jsonb_array_elements(p_after->'titles') WHERE value->>'id'=b->>'id';
 IF NOT FOUND OR a->>'fingerprint' IS DISTINCT FROM b->>'fingerprint'
 THEN RAISE EXCEPTION 'TEMPORAL_FINANCE_PROTECTED_TITLE_CHANGED' USING ERRCODE='PT409'; END IF;
 protected_list:=protected_list||jsonb_build_array(jsonb_build_object('id',b->>'id','fingerprint',b->>'fingerprint','status',b->>'status'));
 h:=a->'hold';
 IF b->>'status' IN('pendente','atrasado','parcial','pago_parcial') AND b->>'class_id' IS DISTINCT FROM p_target::text THEN
  IF h IS NULL OR h='null'::jsonb OR h->>'mensalidade_id' IS DISTINCT FROM b->>'id' OR h->>'escola_id' IS DISTINCT FROM p_school::text
  OR h->>'matricula_id' IS DISTINCT FROM p_enrollment::text OR h->>'aluno_id' IS DISTINCT FROM p_student::text
  OR h->>'turma_destino_id' IS DISTINCT FROM p_target::text
  THEN RAISE EXCEPTION 'TEMPORAL_FINANCE_CANONICAL_HOLD_MISSING' USING ERRCODE='PT409'; END IF;
  IF b->'hold' IS NOT NULL AND b->'hold'<>'null'::jsonb THEN
   IF h-ARRAY['turma_destino_id','updated_at'] IS DISTINCT FROM (b->'hold')-ARRAY['turma_destino_id','updated_at']
   THEN RAISE EXCEPTION 'TEMPORAL_FINANCE_EXISTING_HOLD_CHANGED' USING ERRCODE='PT409'; END IF;
  ELSIF h->>'turma_origem_id' IS DISTINCT FROM b->>'class_id' OR h->>'motivo' NOT IN ('evidencia_financeira','origem_divergente')
  THEN RAISE EXCEPTION 'TEMPORAL_FINANCE_HOLD_SCOPE_CHANGED' USING ERRCODE='PT409'; END IF;
  canonical_holds:=canonical_holds||jsonb_build_array(jsonb_build_object('id',b->>'id','origin',h->>'turma_origem_id','destination',h->>'turma_destino_id','reason',h->>'motivo'));
 ELSIF h IS DISTINCT FROM b->'hold' THEN RAISE EXCEPTION 'TEMPORAL_FINANCE_UNEXPECTED_HOLD' USING ERRCODE='PT409';
 END IF;
 END LOOP;
 IF protected_list<>'[]'::jsonb THEN
 INSERT INTO internal.academic_protected_finance_transfer_proofs_v1(school_id,enrollment_id,student_id,source_class_id,target_class_id,actor_id,title_count,protected_titles,artifact_fingerprint,canonical_holds)
 VALUES(p_school,p_enrollment,p_student,p_source,p_target,auth.uid(),jsonb_array_length(p_before->'title_ids'),protected_list,p_before->>'artifacts',canonical_holds);
 END IF;
END $assert$;
REVOKE ALL ON FUNCTION internal.academic_protected_finance_assert_v1(uuid,uuid,uuid,uuid,uuid,jsonb,jsonb) FROM PUBLIC,anon,authenticated,service_role;

-- Exact installed trigger retains its original checkout fence, active
-- payment rejection, canonical hold, reprice/special conditions and audit.
-- Only explicitly feature-gated same-course/class moves acquire the additional pre/post
-- proof. This does NOT relax the existing class-organization plan/writer.
DO $patch$
DECLARE old_def text; new_def text;
 decl text:=' v_expected_origin numeric;';
 before_needle text:=' IF NOT v_same_class AND EXISTS ('||chr(10)||'   SELECT 1 FROM public.mensalidades mn';
 after_needle text:=' INSERT INTO public.audit_logs(escola_id,actor_id,action,entity,entity_id,portal,created_at,details)';
 before_patch text; after_patch text;
BEGIN
 old_def:=pg_get_functiondef('internal.sync_matricula_financeiro_turma_v1()'::regprocedure);
 IF (length(old_def)-length(replace(old_def,decl,'')))<>length(decl)
 OR (length(old_def)-length(replace(old_def,before_needle,'')))<>length(before_needle)
 OR (length(old_def)-length(replace(old_def,after_needle,'')))<>length(after_needle)
 THEN RAISE EXCEPTION 'TEMPORAL_FINANCE_PATCH_TARGET_CHANGED'; END IF;
 before_patch:=' IF v_same_class AND EXISTS(SELECT 1 FROM klasse_presence_private.institutional_staff_rollout f WHERE f.school_id=NEW.escola_id AND f.academic_protected_title_transfer_enabled)'||chr(10)
 ||' THEN v_protected_before:=internal.academic_protected_finance_snapshot_v1(NEW.escola_id,NEW.id,NEW.aluno_id,OLD.turma_id,NEW.turma_id); END IF;'||chr(10)||before_needle;
 after_patch:=' IF v_protected_before IS NOT NULL THEN'||chr(10)
 ||'  PERFORM internal.academic_protected_finance_assert_v1(NEW.escola_id,NEW.id,NEW.aluno_id,OLD.turma_id,NEW.turma_id,v_protected_before,'||chr(10)
 ||'    internal.academic_protected_finance_snapshot_v1(NEW.escola_id,NEW.id,NEW.aluno_id,OLD.turma_id,NEW.turma_id));'||chr(10)||' END IF;'||chr(10)||after_needle;
 new_def:=replace(replace(replace(old_def,decl,decl||chr(10)||' v_protected_before jsonb;'),before_needle,before_patch),after_needle,after_patch);
 EXECUTE new_def;
 IF replace(replace(replace(pg_get_functiondef('internal.sync_matricula_financeiro_turma_v1()'::regprocedure),decl||chr(10)||' v_protected_before jsonb;',decl),before_patch,before_needle),after_patch,after_needle)
 IS DISTINCT FROM old_def THEN RAISE EXCEPTION 'TEMPORAL_FINANCE_ORIGINAL_TRIGGER_CHANGED'; END IF;
END $patch$;
DO $post$ BEGIN
 IF EXISTS(SELECT 1 FROM klasse_presence_private.institutional_staff_rollout WHERE academic_protected_title_transfer_enabled)
 THEN RAISE EXCEPTION 'TEMPORAL_FINANCE_FLAG_ACTIVE'; END IF;
END $post$;
COMMIT;
