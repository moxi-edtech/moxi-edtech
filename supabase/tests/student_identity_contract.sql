\set ON_ERROR_STOP on
-- Disposable fixture only.
DO $$ BEGIN
 IF has_function_privilege('authenticated','internal.student_identity_archive(uuid,uuid,uuid,uuid,text)','EXECUTE') THEN RAISE EXCEPTION 'tenant can archive'; END IF;
 IF has_function_privilege('service_role','internal.process_student_integrity(integer)','EXECUTE') THEN RAISE EXCEPTION 'worker exposed to API'; END IF;
 IF has_table_privilege('authenticated','internal.student_identity_archive_events','INSERT') THEN RAISE EXCEPTION 'audit writable'; END IF;
 IF has_table_privilege('authenticated','internal.student_integrity_cases','SELECT') THEN RAISE EXCEPTION 'queue directly readable'; END IF;
 IF (SELECT count(*) FROM public.alunos)<>5 THEN RAISE EXCEPTION 'migration changed legacy records'; END IF;
END $$;
SET ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','20000000-0000-0000-0000-000000000001',false);
DO $$
DECLARE v_id uuid; v_id2 uuid;
BEGIN
 BEGIN
   PERFORM public.student_integrity_super_admin_list();
   RAISE EXCEPTION 'school can access global queue' USING ERRCODE='XX000';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN
   PERFORM public.student_identity_review_list('10000000-0000-0000-0000-000000000001');
   RAISE EXCEPTION 'school can access reconciliation surface' USING ERRCODE='XX000';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN
   PERFORM public.student_integrity_report_block('10000000-0000-0000-0000-000000000002','registration',NULL);
   RAISE EXCEPTION 'cross-tenant report accepted' USING ERRCODE='XX000';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 v_id:=public.student_integrity_report_block('10000000-0000-0000-0000-000000000001','registration',NULL);
 v_id2:=public.student_integrity_report_block('10000000-0000-0000-0000-000000000001','registration',NULL);
 IF v_id IS NULL OR v_id IS DISTINCT FROM v_id2 THEN RAISE EXCEPTION 'report not deduplicated'; END IF;
 BEGIN
   INSERT INTO public.alunos(id,escola_id,nome,data_nascimento,bi_numero) VALUES('30000000-0000-0000-0000-000000000006','10000000-0000-0000-0000-000000000001','Other Person','2014-01-01','AB 123');
   RAISE EXCEPTION 'duplicate document accepted' USING ERRCODE='XX000';
 EXCEPTION WHEN SQLSTATE 'P0001' THEN IF SQLERRM<>'IDENTITY_REVIEW_REQUIRED' THEN RAISE; END IF; END;
 BEGIN
   UPDATE public.alunos SET deleted_at=clock_timestamp() WHERE id='30000000-0000-0000-0000-000000000001';
   RAISE EXCEPTION 'generic archive bypass' USING ERRCODE='XX000';
 EXCEPTION WHEN SQLSTATE 'P0001' THEN IF SQLERRM<>'IDENTITY_REVIEW_REQUIRED' THEN RAISE; END IF; END;
END $$;
RESET ROLE;
SELECT set_config('request.jwt.claim.sub','',false);
DO $$
DECLARE v jsonb;
BEGIN
 v:=internal.process_student_integrity(50);
 IF (v->>'archived')::int<>1 OR (v->>'failures')::int<>0 THEN RAISE EXCEPTION 'automatic worker failed: %',v; END IF;
 IF NOT EXISTS(SELECT 1 FROM internal.student_integrity_cases WHERE reason='academic_evidence' AND status='open') THEN RAISE EXCEPTION 'contradictory notes not routed'; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.alunos WHERE id='30000000-0000-0000-0000-000000000002' AND deleted_at IS NOT NULL) THEN RAISE EXCEPTION 'archive did not preserve source'; END IF;
 IF NOT EXISTS(SELECT 1 FROM internal.student_identity_archive_events WHERE actor_kind='system' AND actor_id IS NULL) THEN RAISE EXCEPTION 'system audit missing'; END IF;
 IF (SELECT count(*) FROM public.notas)<>2 OR (SELECT count(*) FROM public.alunos)<>5 THEN RAISE EXCEPTION 'historical records changed'; END IF;
 IF (SELECT count(*) FROM public.alunos WHERE escola_id='10000000-0000-0000-0000-000000000002' AND deleted_at IS NULL)<>1 THEN RAISE EXCEPTION 'cross-school modification'; END IF;
 v:=internal.process_student_integrity(50);
 IF (SELECT count(*) FROM internal.student_identity_archive_events)<>1 THEN RAISE EXCEPTION 'duplicate archive event'; END IF;
END $$;
SET ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','20000000-0000-0000-0000-000000000001',false);
DO $$
DECLARE v jsonb;
BEGIN
 v:=public.student_identity_check_new('10000000-0000-0000-0000-000000000001','Ana Teste','2012-01-01','AB123');
 IF v->>'aluno_id'<>'30000000-0000-0000-0000-000000000001' OR NOT (v->>'reused')::boolean THEN RAISE EXCEPTION 'canonical reuse failed'; END IF;
 BEGIN
   INSERT INTO public.pagamentos VALUES('70000000-0000-0000-0000-000000000001','10000000-0000-0000-0000-000000000001','30000000-0000-0000-0000-000000000002');
   RAISE EXCEPTION 'new reference accepted' USING ERRCODE='XX000';
 EXCEPTION WHEN SQLSTATE 'P0001' THEN IF SQLERRM<>'IDENTITY_ARCHIVE_LINK_ACTIVE' THEN RAISE; END IF; END;
END $$;
SELECT set_config('request.jwt.claim.sub','20000000-0000-0000-0000-000000000002',false);
DO $$
DECLARE v jsonb; a uuid;
BEGIN
 v:=public.student_integrity_super_admin_list();
 IF jsonb_array_length(v)<>2 THEN RAISE EXCEPTION 'expected evidence and reported symptom: %',v; END IF;
 v:=public.student_identity_archive_list('10000000-0000-0000-0000-000000000001');
 a:=(v->0->>'archive_id')::uuid;
 IF a IS NULL THEN RAISE EXCEPTION 'archive missing'; END IF;
 v:=public.student_identity_restore('10000000-0000-0000-0000-000000000001',a,'60000000-0000-0000-0000-000000000003','Synthetic reversal by platform administrator');
 IF NOT (v->>'ok')::boolean THEN RAISE EXCEPTION 'restore failed'; END IF;
END $$;
RESET ROLE;
SELECT set_config('request.jwt.claim.sub','',false);
DO $$ BEGIN
 IF internal.student_integrity_process_pair('10000000-0000-0000-0000-000000000001','30000000-0000-0000-0000-000000000001','30000000-0000-0000-0000-000000000002')<>'exception' THEN RAISE EXCEPTION 'restored pair was automatically archived again'; END IF;
 IF (SELECT count(*) FROM internal.student_identity_archive_events)<>2 THEN RAISE EXCEPTION 'audit event count mismatch'; END IF;
 IF (SELECT count(*) FROM public.notas)<>2 OR (SELECT count(*) FROM public.alunos WHERE deleted_at IS NULL)<>5 THEN RAISE EXCEPTION 'restore lost history'; END IF;
END $$;
