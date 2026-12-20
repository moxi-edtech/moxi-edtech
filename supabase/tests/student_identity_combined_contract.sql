\set ON_ERROR_STOP on
-- Runs after the unmodified #525 financial/academic contract on the combined schema.
DO $$
DECLARE s uuid:='20000000-0000-4000-8000-000000000001';
 target uuid:='10000000-0000-4000-8000-000000000021';
 source uuid:='10000000-0000-4000-8000-000000000022';
 result jsonb; v_payment_count bigint; v_grade_count bigint; v_receipt_count bigint;
BEGIN
 SELECT count(*) INTO v_payment_count FROM public.pagamentos;
 SELECT count(*) INTO v_grade_count FROM public.notas;
 SELECT count(*) INTO v_receipt_count FROM public.documentos_emitidos;
 result:=internal.student_identity_archive(s,source,target,gen_random_uuid(),'Synthetic verified alias without references');
 IF NOT (result->>'ok')::boolean THEN RAISE EXCEPTION 'archive failed'; END IF;
 IF internal.resolve_student_identity(s,'Alias Teste','2013-03-03','AL123',NULL,NULL) IS DISTINCT FROM target THEN
  RAISE EXCEPTION 'canonical reuse after archive failed';
 END IF;
 IF internal.student_identity_resolve(s,'Alias Teste','2013-03-03','AL123',NULL,NULL) IS DISTINCT FROM target THEN
  RAISE EXCEPTION 'registration did not share resolver';
 END IF;
 BEGIN
  PERFORM internal.assert_archived_student_write(s,source);
  RAISE EXCEPTION 'raw #525 guard ignored alias' USING ERRCODE='XX000';
 EXCEPTION WHEN SQLSTATE 'P0001' THEN IF SQLERRM<>'ARCHIVED_STUDENT_IDENTITY_CONFLICT' THEN RAISE; END IF; END;
 BEGIN
  INSERT INTO public.pagamentos(escola_id,aluno_id,valor_pago,status) VALUES(s,source,100,'settled');
  RAISE EXCEPTION 'alias accepted new payment' USING ERRCODE='XX000';
 EXCEPTION WHEN SQLSTATE 'P0001' THEN IF SQLERRM NOT IN ('ARCHIVED_STUDENT_IDENTITY_CONFLICT','IDENTITY_ARCHIVE_LINK_ACTIVE') THEN RAISE; END IF; END;
 BEGIN
  INSERT INTO public.matriculas(escola_id,aluno_id,ano_letivo,ativo,status) VALUES(s,source,2026,true,'ativo');
  RAISE EXCEPTION 'alias accepted new enrollment' USING ERRCODE='XX000';
 EXCEPTION WHEN SQLSTATE 'P0001' THEN IF SQLERRM NOT IN ('ARCHIVED_STUDENT_IDENTITY_CONFLICT','IDENTITY_ARCHIVE_LINK_ACTIVE') THEN RAISE; END IF; END;
 BEGIN
  UPDATE public.alunos SET deleted_at=NULL WHERE id=source;
  RAISE EXCEPTION 'alias reactivated' USING ERRCODE='XX000';
 EXCEPTION WHEN SQLSTATE 'P0001' THEN IF SQLERRM NOT IN ('STUDENT_IDENTITY_CONFLICT','IDENTITY_ARCHIVE_LINK_ACTIVE') THEN RAISE; END IF; END;
 IF (SELECT count(*) FROM public.pagamentos)<>v_payment_count OR
    (SELECT count(*) FROM public.notas)<>v_grade_count OR
    (SELECT count(*) FROM public.documentos_emitidos)<>v_receipt_count THEN
  RAISE EXCEPTION 'reconciliation modified historical records';
 END IF;
 IF to_regclass('internal.student_identity_write_fence') IS NOT NULL THEN RAISE EXCEPTION 'second identity lock domain'; END IF;
END $$;
