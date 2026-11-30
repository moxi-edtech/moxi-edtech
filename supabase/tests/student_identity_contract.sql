\set ON_ERROR_STOP on
-- Run after fixture and guard/review candidates on a disposable database.
DO $$ BEGIN
  IF has_function_privilege('anon','public.student_identity_archive(uuid,uuid,uuid,uuid,text)','EXECUTE') THEN RAISE EXCEPTION 'anon can archive'; END IF;
  IF has_table_privilege('authenticated','internal.student_identity_archive_events','INSERT') THEN RAISE EXCEPTION 'audit writable'; END IF;
  IF (SELECT count(*) FROM public.alunos)<>5 THEN RAISE EXCEPTION 'migration modified legacy students'; END IF;
END $$;
SET ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','20000000-0000-0000-0000-000000000001',false);
DO $$
DECLARE v jsonb;
BEGIN
  v:=public.student_identity_review_list('10000000-0000-0000-0000-000000000001');
  IF jsonb_array_length(v)<>2 THEN RAISE EXCEPTION 'wrong conflict list: %',v; END IF;
  BEGIN
    PERFORM public.student_identity_review_list('10000000-0000-0000-0000-000000000002');
    RAISE EXCEPTION 'unexpected tenant access' USING ERRCODE='XX000';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN
    INSERT INTO public.alunos(id,escola_id,nome,data_nascimento,bi_numero) VALUES('30000000-0000-0000-0000-000000000006','10000000-0000-0000-0000-000000000001','Other Person','2014-01-01','AB 123');
    RAISE EXCEPTION 'duplicate document accepted' USING ERRCODE='XX000';
  EXCEPTION WHEN SQLSTATE 'P0001' THEN IF SQLERRM<>'IDENTITY_REVIEW_REQUIRED' THEN RAISE; END IF; END;
  BEGIN
    INSERT INTO public.alunos(id,escola_id,nome,data_nascimento,bi_numero) VALUES('30000000-0000-0000-0000-000000000007','10000000-0000-0000-0000-000000000001','Ána  Teste','2012-01-01','UNIQUE');
    RAISE EXCEPTION 'duplicate name/date accepted' USING ERRCODE='XX000';
  EXCEPTION WHEN SQLSTATE 'P0001' THEN IF SQLERRM<>'IDENTITY_REVIEW_REQUIRED' THEN RAISE; END IF; END;
  UPDATE public.alunos SET telefone='123' WHERE id='30000000-0000-0000-0000-000000000001';
  BEGIN
    UPDATE public.alunos SET deleted_at=clock_timestamp() WHERE id='30000000-0000-0000-0000-000000000001';
    RAISE EXCEPTION 'generic archive bypass accepted' USING ERRCODE='XX000';
  EXCEPTION WHEN SQLSTATE 'P0001' THEN IF SQLERRM<>'IDENTITY_REVIEW_REQUIRED' THEN RAISE; END IF; END;
  v:=public.student_identity_review_preview('10000000-0000-0000-0000-000000000001','30000000-0000-0000-0000-000000000003','30000000-0000-0000-0000-000000000004');
  IF (v->>'archive_allowed')::boolean OR (v->>'source_notas')::int<>1 THEN RAISE EXCEPTION 'historical dependencies not detected'; END IF;
  BEGIN
    PERFORM public.student_identity_archive('10000000-0000-0000-0000-000000000001','30000000-0000-0000-0000-000000000003','30000000-0000-0000-0000-000000000004','60000000-0000-0000-0000-000000000001','Synthetic history review');
    RAISE EXCEPTION 'archived historical student' USING ERRCODE='XX000';
  EXCEPTION WHEN SQLSTATE 'P0001' THEN IF SQLERRM<>'IDENTITY_MANUAL_RECONCILIATION_REQUIRED' THEN RAISE; END IF; END;
  v:=public.student_identity_archive('10000000-0000-0000-0000-000000000001','30000000-0000-0000-0000-000000000001','30000000-0000-0000-0000-000000000002','60000000-0000-0000-0000-000000000002','Synthetic identity confirmed');
  IF NOT (v->>'ok')::boolean THEN RAISE EXCEPTION 'archive failed'; END IF;
  v:=public.student_identity_archive('10000000-0000-0000-0000-000000000001','30000000-0000-0000-0000-000000000001','30000000-0000-0000-0000-000000000002','60000000-0000-0000-0000-000000000002','Synthetic identity confirmed');
  IF NOT (v->>'idempotent')::boolean THEN RAISE EXCEPTION 'archive replay failed'; END IF;
  IF NOT EXISTS(SELECT 1 FROM public.alunos WHERE id='30000000-0000-0000-0000-000000000001' AND deleted_at IS NOT NULL) THEN RAISE EXCEPTION 'archive did not preserve row'; END IF;
  v:=public.student_identity_archive_list('10000000-0000-0000-0000-000000000001');
  IF jsonb_array_length(v)<>1 THEN RAISE EXCEPTION 'archive list incorrect'; END IF;
  BEGIN
    INSERT INTO public.pagamentos VALUES('70000000-0000-0000-0000-000000000001','10000000-0000-0000-0000-000000000001','30000000-0000-0000-0000-000000000001');
    RAISE EXCEPTION 'new non-FK reference accepted' USING ERRCODE='XX000';
  EXCEPTION WHEN SQLSTATE 'P0001' THEN IF SQLERRM<>'IDENTITY_ARCHIVE_LINK_ACTIVE' THEN RAISE; END IF; END;
  BEGIN
    UPDATE public.alunos SET deleted_at=NULL WHERE id='30000000-0000-0000-0000-000000000001';
    RAISE EXCEPTION 'generic restore bypass accepted' USING ERRCODE='XX000';
  EXCEPTION WHEN SQLSTATE 'P0001' THEN IF SQLERRM NOT IN('IDENTITY_ARCHIVE_LINK_ACTIVE','IDENTITY_REVIEW_REQUIRED') THEN RAISE; END IF; END;
  v:=public.student_identity_restore('10000000-0000-0000-0000-000000000001','60000000-0000-0000-0000-000000000002','60000000-0000-0000-0000-000000000003','Synthetic archive reversal');
  IF NOT (v->>'ok')::boolean THEN RAISE EXCEPTION 'restore failed'; END IF;
  IF NOT EXISTS(SELECT 1 FROM public.alunos WHERE id='30000000-0000-0000-0000-000000000001' AND deleted_at IS NULL AND status='ativo') THEN RAISE EXCEPTION 'restore did not recover original status'; END IF;
END $$;
RESET ROLE;
DO $$ BEGIN
  IF (SELECT count(*) FROM internal.student_identity_archive_events)<>2 THEN RAISE EXCEPTION 'audit event count mismatch'; END IF;
  IF (SELECT count(*) FROM public.notas)<>1 OR (SELECT count(*) FROM public.alunos)<>5 THEN RAISE EXCEPTION 'historical records changed'; END IF;
  IF internal.student_identity_resolve('10000000-0000-0000-0000-000000000002','Ana Teste','2012-01-01','AB 123',NULL,NULL) IS DISTINCT FROM '30000000-0000-0000-0000-000000000005'::uuid THEN RAISE EXCEPTION 'normalised resolution or tenant isolation failed'; END IF;
END $$;
