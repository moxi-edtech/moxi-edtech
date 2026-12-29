-- Hosted homologation only. Uses a permanent synthetic QA831 class; all changes roll back.
-- Never execute against production. Includes exact before/after assertions and cleanup proof.
BEGIN;
SET LOCAL lock_timeout='3s';
SET LOCAL statement_timeout='15s';
DO $fixture$
DECLARE s constant uuid:='4089c237-b2f8-4317-b2d5-8a9db07284af'; y constant uuid:='610d003e-3a7e-444e-a7b5-245fc8a8edad'; p constant uuid:='a0f42ccc-d22a-47c6-b2ef-d639ddea1867'; t constant uuid:='08310000-0000-4000-8000-000000000113'; n int; m int;
BEGIN
 IF NOT EXISTS(SELECT 1 FROM public.escolas WHERE id=s AND nome='KLASSE Homologação Alfa') OR NOT EXISTS(SELECT 1 FROM public.turmas WHERE id=t AND escola_id=s AND status_validacao='ativo') OR EXISTS(SELECT 1 FROM public.matriculas WHERE turma_id=t) THEN RAISE EXCEPTION 'QA_FIXTURE_CHANGED'; END IF;
 SELECT count(*) INTO n FROM jsonb_array_elements(klasse_private.school_grade_progress_impl_v2(s,y,p,'QA831','todos',0,NULL,true,50)->'items') i WHERE i->>'turma_id'=t::text;
 IF n<>1 THEN RAISE EXCEPTION 'QA_ACTIVE_BASELINE: %',n; END IF;
 SELECT count(*) INTO m FROM public.turma_disciplinas WHERE turma_id=t AND escola_id=s;
 IF m<>1 THEN RAISE EXCEPTION 'QA_OFFER_BASELINE'; END IF;
 UPDATE public.turmas SET status_validacao='arquivado' WHERE id=t AND escola_id=s;
 SELECT count(*) INTO n FROM jsonb_array_elements(klasse_private.school_grade_progress_impl_v2(s,y,p,'QA831','todos',0,NULL,true,50)->'items') i WHERE i->>'turma_id'=t::text;
 IF n<>1 THEN RAISE EXCEPTION 'QA_BUG_NOT_REPRODUCED: %',n; END IF;
END $fixture$;
DO $patch$
DECLARE r record; f regprocedure; d text; after_def text; prior_acl aclitem[]; prior_owner oid;
BEGIN
 FOR r IN SELECT * FROM (VALUES
  ('klasse_private.school_grade_progress_impl_v2(uuid,uuid,uuid,text,text,integer,uuid,boolean,integer)',
   'cce00f89f4ae6fd42da96dac7930c800','c122df14fa938d95fadefea0740c5311',
   'WHERE td.escola_id=p_school AND (p_teacher IS NULL OR td.professor_id=p_teacher)',
   'WHERE td.escola_id=p_school AND t.status_validacao IS DISTINCT FROM ''arquivado'' AND (p_teacher IS NULL OR td.professor_id=p_teacher)'),
  ('public.get_teacher_assignments_by_profiles(uuid,uuid[])',
   '3a3d8ef7b0578eef34bd863e188c9bdc','71a178d155bcfa03095fcf0287d6120f',
   'WHERE t.escola_id = p_escola_id AND t.session_id = v_ano_letivo_id',
   'WHERE t.escola_id = p_escola_id AND t.session_id = v_ano_letivo_id AND t.status_validacao IS DISTINCT FROM ''arquivado'''),
  ('public.get_teacher_assignments_by_profiles(uuid,uuid[])',
   '16e012c3096f49fc8fe032f3f3ab600b','10b93aabbfd794d60ae6e86479cb7b35',
   'WHERE t.escola_id = p_escola_id AND t.session_id = v_ano_letivo_id',
   'WHERE t.escola_id = p_escola_id AND t.session_id = v_ano_letivo_id AND t.status_validacao IS DISTINCT FROM ''arquivado''')
 ) AS v(sig,before_hash,after_hash,anchor,replacement)
 LOOP
  f:=to_regprocedure(r.sig);
  IF f IS NULL THEN RAISE EXCEPTION 'ARCHIVED_CLASS_READER_MISSING: %',r.sig; END IF;
  d:=pg_get_functiondef(f);
  IF md5(d)<>r.before_hash THEN CONTINUE; END IF;
  SELECT proacl,proowner INTO prior_acl,prior_owner FROM pg_proc WHERE oid=f;
  IF (length(d)-length(replace(d,r.anchor,'')))/length(r.anchor)<>1 THEN
    RAISE EXCEPTION 'ARCHIVED_CLASS_READER_ANCHOR_CHANGED: %',r.sig;
  END IF;
  after_def:=replace(d,r.anchor,r.replacement);
  IF md5(after_def)<>r.after_hash THEN RAISE EXCEPTION 'ARCHIVED_CLASS_READER_PATCH_MISMATCH: %',r.sig; END IF;
  EXECUTE after_def;
  IF md5(pg_get_functiondef(f))<>r.after_hash OR EXISTS(
   SELECT 1 FROM pg_proc WHERE oid=f AND (proacl IS DISTINCT FROM prior_acl OR proowner IS DISTINCT FROM prior_owner)
  ) THEN RAISE EXCEPTION 'ARCHIVED_CLASS_READER_CONTRACT_CHANGED: %',r.sig; END IF;
 END LOOP;
 IF md5(pg_get_functiondef('klasse_private.school_grade_progress_impl_v2(uuid,uuid,uuid,text,text,integer,uuid,boolean,integer)'::regprocedure)) IS DISTINCT FROM 'c122df14fa938d95fadefea0740c5311'
 OR md5(pg_get_functiondef('public.get_teacher_assignments_by_profiles(uuid,uuid[])'::regprocedure)) NOT IN ('71a178d155bcfa03095fcf0287d6120f','10b93aabbfd794d60ae6e86479cb7b35')
 THEN RAISE EXCEPTION 'ARCHIVED_CLASS_READER_PREDECESSOR_CHANGED'; END IF;
END $patch$;

DO $proof$
DECLARE s constant uuid:='4089c237-b2f8-4317-b2d5-8a9db07284af'; y constant uuid:='610d003e-3a7e-444e-a7b5-245fc8a8edad'; p constant uuid:='a0f42ccc-d22a-47c6-b2ef-d639ddea1867'; t constant uuid:='08310000-0000-4000-8000-000000000113'; other_t constant uuid:='08310000-0000-4000-8000-000000000123'; j jsonb;
BEGIN
 j:=klasse_private.school_grade_progress_impl_v2(s,y,p,'QA831','todos',0,NULL,true,50);
 IF EXISTS(SELECT 1 FROM jsonb_array_elements(j->'items') i WHERE i->>'turma_id'=t::text) OR NOT EXISTS(SELECT 1 FROM jsonb_array_elements(j->'items') i WHERE i->>'turma_id'=other_t::text)
 THEN RAISE EXCEPTION 'QA_ARCHIVE_SCOPE_FAILED'; END IF;
 IF (SELECT count(*) FROM public.turma_disciplinas WHERE turma_id=t AND escola_id=s)<>1 OR NOT EXISTS(SELECT 1 FROM public.turmas WHERE id=t AND escola_id=s AND status_validacao='arquivado')
 THEN RAISE EXCEPTION 'QA_HISTORY_CHANGED'; END IF;
END $proof$;
ROLLBACK;
SELECT status_validacao, (SELECT count(*) FROM public.turma_disciplinas WHERE turma_id='08310000-0000-4000-8000-000000000113') as links, md5(pg_get_functiondef('klasse_private.school_grade_progress_impl_v2(uuid,uuid,uuid,text,text,integer,uuid,boolean,integer)'::regprocedure)) as original_hash FROM public.turmas WHERE id='08310000-0000-4000-8000-000000000113';
