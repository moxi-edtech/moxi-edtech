-- Optional explicit rollback only for the verified installed delta; no historical migration replay.
BEGIN;
SET LOCAL lock_timeout='5s';
DO $rollback$
DECLARE r record; f regprocedure; d text; previous_def text; prior_acl aclitem[]; prior_owner oid;
BEGIN
 FOR r IN SELECT * FROM (VALUES
 ('klasse_private.school_grade_progress_impl_v2(uuid,uuid,uuid,text,text,integer,uuid,boolean,integer)','c122df14fa938d95fadefea0740c5311','cce00f89f4ae6fd42da96dac7930c800','WHERE td.escola_id=p_school AND t.status_validacao IS DISTINCT FROM ''arquivado'' AND (p_teacher IS NULL OR td.professor_id=p_teacher)','WHERE td.escola_id=p_school AND (p_teacher IS NULL OR td.professor_id=p_teacher)'),
 ('public.get_teacher_assignments_by_profiles(uuid,uuid[])','71a178d155bcfa03095fcf0287d6120f','3a3d8ef7b0578eef34bd863e188c9bdc','WHERE t.escola_id = p_escola_id AND t.session_id = v_ano_letivo_id AND t.status_validacao IS DISTINCT FROM ''arquivado''','WHERE t.escola_id = p_escola_id AND t.session_id = v_ano_letivo_id'),
 ('public.get_teacher_assignments_by_profiles(uuid,uuid[])','10b93aabbfd794d60ae6e86479cb7b35','16e012c3096f49fc8fe032f3f3ab600b','WHERE t.escola_id = p_escola_id AND t.session_id = v_ano_letivo_id AND t.status_validacao IS DISTINCT FROM ''arquivado''','WHERE t.escola_id = p_escola_id AND t.session_id = v_ano_letivo_id')
 ) AS v(sig,installed_hash,prior_hash,anchor,replacement)
 LOOP
 f:=to_regprocedure(r.sig);
 IF f IS NULL THEN RAISE EXCEPTION 'ARCHIVED_CLASS_READER_MISSING: %',r.sig; END IF;
 d:=pg_get_functiondef(f);
 IF md5(d)<>r.installed_hash THEN CONTINUE; END IF;
 SELECT proacl,proowner INTO prior_acl,prior_owner FROM pg_proc WHERE oid=f;
 IF (length(d)-length(replace(d,r.anchor,'')))/length(r.anchor)<>1 THEN RAISE EXCEPTION 'ARCHIVED_CLASS_ROLLBACK_ANCHOR_CHANGED'; END IF;
 previous_def:=replace(d,r.anchor,r.replacement);
 IF md5(previous_def)<>r.prior_hash THEN RAISE EXCEPTION 'ARCHIVED_CLASS_ROLLBACK_HASH_CHANGED'; END IF;
 EXECUTE previous_def;
 IF md5(pg_get_functiondef(f))<>r.prior_hash OR EXISTS(SELECT 1 FROM pg_proc WHERE oid=f AND (proacl IS DISTINCT FROM prior_acl OR proowner IS DISTINCT FROM prior_owner)) THEN RAISE EXCEPTION 'ARCHIVED_CLASS_ROLLBACK_CONTRACT_CHANGED'; END IF;
 END LOOP;
 IF md5(pg_get_functiondef('klasse_private.school_grade_progress_impl_v2(uuid,uuid,uuid,text,text,integer,uuid,boolean,integer)'::regprocedure)) IS DISTINCT FROM 'cce00f89f4ae6fd42da96dac7930c800'
 OR md5(pg_get_functiondef('public.get_teacher_assignments_by_profiles(uuid,uuid[])'::regprocedure)) NOT IN ('3a3d8ef7b0578eef34bd863e188c9bdc','16e012c3096f49fc8fe032f3f3ab600b')
 THEN RAISE EXCEPTION 'ARCHIVED_CLASS_ROLLBACK_PREDECESSOR_CHANGED'; END IF;
END $rollback$;
COMMIT;
