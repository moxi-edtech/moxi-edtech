\set ON_ERROR_STOP on
-- Force stale legacy metadata ONLY in this disposable fixture (never production).
UPDATE public.turma_disciplinas_professores SET professor_id=fid(21);
SET ROLE authenticated;
SELECT set_config('fixture.actor',fid(10)::text,false),set_config('fixture.tenant',fid(1)::text,false),set_config('fixture.live','yes',false);
DO $$ BEGIN
 IF (SELECT count(*) FROM public.get_professor_atribuicoes())<>1 OR NOT internal.klasse_grade_teacher(fid(1),fid(80)) OR NOT EXISTS(SELECT 1 FROM internal.klasse_grade_teacher_subjects(fid(1)) WHERE turma_id=fid(30) AND disciplina_id=fid(70)) THEN RAISE EXCEPTION 'canonical owner not recognized'; END IF;
 IF internal.klasse_grade_teacher(fid(2),fid(81)) OR EXISTS(SELECT 1 FROM internal.klasse_grade_teacher_subjects(fid(2))) THEN RAISE EXCEPTION 'cross-tenant grant'; END IF;
 BEGIN
  PERFORM public.lancar_notas_batch(fid(1),fid(30),fid(70),fid(80),1,'MAC',jsonb_build_array(jsonb_build_object('aluno_id',fid(100),'valor',12)),false);
  RAISE EXCEPTION 'revision guard bypassed';
 EXCEPTION WHEN serialization_failure THEN IF SQLERRM NOT LIKE 'GRADE_REVISION_REQUIRED:%' THEN RAISE; END IF;
 END;
END $$;
RESET ROLE;
-- Different actor and fresh connection are exercised by CI for the stale owner.
