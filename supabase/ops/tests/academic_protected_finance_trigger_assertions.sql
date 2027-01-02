DO $assert$
DECLARE s uuid:='00000000-0000-4000-8000-000000000001'; src uuid:='00000000-0000-4000-8000-000000000250'; dst uuid:='00000000-0000-4000-8000-000000000251';
 m1 uuid:='00000000-0000-4000-8000-000000000252'; a1 uuid:='00000000-0000-4000-8000-000000000253';
 m2 uuid:='00000000-0000-4000-8000-000000000254'; m3 uuid:='00000000-0000-4000-8000-000000000256';
 paid uuid:='00000000-0000-4000-8000-000000000260'; partial uuid:='00000000-0000-4000-8000-000000000261'; clean uuid:='00000000-0000-4000-8000-000000000262';
 external uuid:='00000000-0000-4000-8000-000000000263'; legacy uuid:='00000000-0000-4000-8000-000000000264';
 payment uuid:='00000000-0000-4000-8000-000000000267'; before_snapshot jsonb; after_snapshot jsonb; exact_paid jsonb; exact_partial jsonb; denied boolean;
BEGIN
 IF EXISTS(SELECT 1 FROM klasse_presence_private.institutional_staff_rollout WHERE academic_protected_title_transfer_enabled)
 OR EXISTS(SELECT 1 FROM internal.academic_protected_finance_transfer_proofs_v1) THEN RAISE EXCEPTION 'Financial proof installed active/history backfill'; END IF;
 -- Flag off: exact existing canonical hold remains unchanged and no
 -- additional proof is persisted. Only the disposable fixture moves.
 UPDATE public.matriculas SET turma_id=dst WHERE id=m3;
 IF NOT EXISTS(SELECT 1 FROM internal.mensalidade_transfer_holds WHERE mensalidade_id=legacy AND turma_origem_id=src AND turma_destino_id=dst)
 OR EXISTS(SELECT 1 FROM internal.academic_protected_finance_transfer_proofs_v1)
 THEN RAISE EXCEPTION 'Flag-off canonical behavior changed'; END IF;
 -- Deliberately enable ONLY the disposable fixture to prove prospective path.
 UPDATE klasse_presence_private.institutional_staff_rollout SET academic_protected_title_transfer_enabled=true WHERE school_id=s;
 SELECT to_jsonb(m) INTO exact_paid FROM public.mensalidades m WHERE m.id=paid;
 SELECT to_jsonb(m) INTO exact_partial FROM public.mensalidades m WHERE m.id=partial;
 before_snapshot:=internal.academic_protected_finance_snapshot_v1(s,m1,a1,src,dst);
 IF before_snapshot->>'unresolved'<>'false' OR before_snapshot->>'active_commitment'<>'false' THEN RAISE EXCEPTION 'Fixture financial evidence not proved'; END IF;
 UPDATE public.matriculas SET turma_id=dst WHERE id=m1;
 after_snapshot:=internal.academic_protected_finance_snapshot_v1(s,m1,a1,src,dst);
 IF (SELECT to_jsonb(m) FROM public.mensalidades m WHERE m.id=paid) IS DISTINCT FROM exact_paid
 OR (SELECT to_jsonb(m) FROM public.mensalidades m WHERE m.id=partial) IS DISTINCT FROM exact_partial
 OR before_snapshot->>'artifacts' IS DISTINCT FROM after_snapshot->>'artifacts'
 OR NOT EXISTS(SELECT 1 FROM public.mensalidades WHERE id=clean AND turma_id=dst AND valor=80 AND valor_previsto=80 AND valor_pago_total=0)
 OR NOT EXISTS(SELECT 1 FROM internal.mensalidade_transfer_holds WHERE mensalidade_id=partial AND turma_origem_id=src AND turma_destino_id=dst AND motivo='evidencia_financeira')
 OR EXISTS(SELECT 1 FROM internal.mensalidade_transfer_holds WHERE mensalidade_id IN(paid,clean))
 OR NOT EXISTS(SELECT 1 FROM internal.academic_protected_finance_transfer_proofs_v1 WHERE enrollment_id=m1
  AND title_count=3 AND jsonb_array_length(protected_titles)=2 AND jsonb_array_length(canonical_holds)=1 AND artifact_fingerprint=before_snapshot->>'artifacts')
 THEN RAISE EXCEPTION 'Actual protected paid/partial title identity or canonical hold proof changed'; END IF;
 -- Active external reference refuses entire academic pointer/hold write.
 denied:=false;
 BEGIN UPDATE public.matriculas SET turma_id=dst WHERE id=m2;
 EXCEPTION WHEN SQLSTATE 'P1064' THEN denied:=true; END;
 IF NOT denied OR NOT EXISTS(SELECT 1 FROM public.matriculas WHERE id=m2 AND turma_id=src)
 OR NOT EXISTS(SELECT 1 FROM public.mensalidades WHERE id=external AND turma_id=src)
 OR EXISTS(SELECT 1 FROM internal.mensalidade_transfer_holds WHERE mensalidade_id=external)
 OR EXISTS(SELECT 1 FROM internal.academic_protected_finance_transfer_proofs_v1 WHERE enrollment_id=m2)
 THEN RAISE EXCEPTION 'Active external reference did not abort class move'; END IF;
 -- Negative independent proof: actual payment artifact change, then assert
 -- must fail and roll back the synthetic tamper subtransaction.
 denied:=false;
 BEGIN
 UPDATE public.pagamentos SET valor_pago=31 WHERE id=payment;
 PERFORM internal.academic_protected_finance_assert_v1(s,m1,a1,src,dst,after_snapshot,internal.academic_protected_finance_snapshot_v1(s,m1,a1,src,dst));
 EXCEPTION WHEN SQLSTATE 'PT409' THEN IF SQLERRM<>'TEMPORAL_FINANCE_ARTIFACT_RECONCILIATION_REQUIRED' THEN RAISE; END IF; denied:=true; END;
 IF NOT denied OR NOT EXISTS(SELECT 1 FROM public.pagamentos WHERE id=payment AND valor_pago=30)
 THEN RAISE EXCEPTION 'Artifact tampering was not detected/rolled back'; END IF;
 denied:=false;
 BEGIN DELETE FROM internal.academic_protected_finance_transfer_proofs_v1; EXCEPTION WHEN check_violation THEN denied:=true; END;
 IF NOT denied OR EXISTS(SELECT 1 FROM unnest(ARRAY['anon','authenticated','service_role']) n(r)
 WHERE has_table_privilege(n.r,'internal.academic_protected_finance_transfer_proofs_v1','SELECT')
 OR has_function_privilege(n.r,'internal.academic_protected_finance_snapshot_v1(uuid,uuid,uuid,uuid,uuid)','EXECUTE'))
 THEN RAISE EXCEPTION 'Protected finance proof leaked or was mutable'; END IF;
END $assert$;
SELECT 'PASS actual parallel-class finance trigger paid and partial rows immutable, receipt/payment/allocation/fiscal digests unchanged, canonical hold, flag-off parity, external P1064 and tamper rollback';
