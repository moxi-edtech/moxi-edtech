-- Candidate: financial reconciliation diagnosis, deliberately non-mutating.
-- Ledger and issued receipts retain their original legal identities.
BEGIN;
CREATE FUNCTION public.student_integrity_financial_diagnosis(p_case_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER STABLE SET search_path='' AS $$
DECLARE c internal.student_integrity_cases%ROWTYPE; v_result jsonb;
BEGIN
 IF auth.uid() IS NULL OR NOT EXISTS(SELECT 1 FROM public.profiles p WHERE p.user_id=auth.uid() AND p.deleted_at IS NULL AND p.role::text='super_admin') THEN
 RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE='42501'; END IF;
 SELECT * INTO c FROM internal.student_integrity_cases WHERE id=p_case_id;
 IF NOT FOUND THEN RAISE EXCEPTION 'CASE_NOT_FOUND' USING ERRCODE='P0002'; END IF;
 WITH pupils AS (SELECT unnest(ARRAY[c.left_id,c.right_id]) id),
 totals AS (
 SELECT p.id,
 (SELECT count(*) FROM public.mensalidades m WHERE m.escola_id=c.escola_id AND m.aluno_id=p.id) monthly_count,
 (SELECT count(*) FROM public.pagamentos x WHERE x.escola_id=c.escola_id AND x.aluno_id=p.id) payment_count,
 (SELECT coalesce(sum(x.valor_pago),0) FROM public.pagamentos x WHERE x.escola_id=c.escola_id AND x.aluno_id=p.id AND x.status IN ('settled','concluido','pago')) settled_amount,
 (SELECT count(*) FROM public.financeiro_ledger l WHERE l.escola_id=c.escola_id AND l.aluno_id=p.id) ledger_count,
 (SELECT count(*) FROM public.documentos_emitidos d WHERE d.escola_id=c.escola_id AND d.aluno_id=p.id AND d.tipo::text='recibo' AND d.revoked_at IS NULL) receipt_count
 FROM pupils p
 )
 SELECT jsonb_build_object('accounts',jsonb_agg(to_jsonb(t) ORDER BY t.id),
 'overlapping_competences',(SELECT count(*) FROM public.mensalidades a JOIN public.mensalidades b ON b.escola_id=a.escola_id AND b.ano_referencia=a.ano_referencia AND b.mes_referencia=a.mes_referencia WHERE a.escola_id=c.escola_id AND a.aluno_id=c.left_id AND b.aluno_id=c.right_id),
 'shared_external_payment_references',(SELECT count(*) FROM public.pagamentos a JOIN public.pagamentos b ON b.escola_id=a.escola_id AND a.transacao_id_externo=b.transacao_id_externo WHERE a.escola_id=c.escola_id AND a.aluno_id=c.left_id AND b.aluno_id=c.right_id AND nullif(btrim(a.transacao_id_externo),'') IS NOT NULL),
 'mode','diagnostic_only') INTO v_result FROM totals t;
 RETURN v_result;
END $$;
REVOKE ALL ON FUNCTION public.student_integrity_financial_diagnosis(uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.student_integrity_financial_diagnosis(uuid) TO authenticated;
COMMIT;
