\set ON_ERROR_STOP on
SET ROLE authenticated;
SELECT set_config('fixture.actor',fid(11)::text,false),set_config('fixture.tenant',fid(1)::text,false),set_config('fixture.live','yes',false);
DO $$ BEGIN
 IF EXISTS(SELECT 1 FROM public.get_professor_atribuicoes()) OR internal.klasse_grade_teacher(fid(1),fid(80)) OR EXISTS(SELECT 1 FROM internal.klasse_grade_teacher_subjects(fid(1))) THEN RAISE EXCEPTION 'legacy metadata grants access'; END IF;
 BEGIN
  PERFORM public.lancar_notas_batch(fid(1),fid(30),fid(70),fid(80),1,'MAC',jsonb_build_array(jsonb_build_object('aluno_id',fid(100),'valor',12)),false);
  RAISE EXCEPTION 'legacy teacher accepted';
 EXCEPTION WHEN raise_exception THEN IF SQLERRM NOT LIKE 'AUTH: Professor não atribuído%' THEN RAISE; END IF;
 END;
END $$;
SELECT set_config('fixture.actor',fid(12)::text,false);
DO $$ BEGIN
 IF (SELECT count(*) FROM public.get_teacher_assignments_by_profiles(fid(1),ARRAY[fid(10),fid(11)]))<>1 OR EXISTS(SELECT 1 FROM public.get_teacher_assignments_by_profiles(fid(1),ARRAY[fid(11)])) THEN RAISE EXCEPTION 'directory uses stale assignment'; END IF;
END $$;
SELECT set_config('fixture.actor',fid(10)::text,false),set_config('fixture.live','no',false);
DO $$ BEGIN IF EXISTS(SELECT 1 FROM public.get_professor_atribuicoes()) OR internal.klasse_grade_teacher(fid(1),fid(80)) THEN RAISE EXCEPTION 'revoked actor accepted'; END IF; END $$;
RESET ROLE;
