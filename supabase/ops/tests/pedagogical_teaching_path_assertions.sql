-- Canonical teaching path: assign teacher -> save timetable -> publish -> teacher portal read.
-- Grade persistence and canonical grade ownership are additionally exercised by the
-- signed-JWT professor write-guards and canonical assignment-authority CI jobs.
BEGIN;
SELECT set_config('fixture.actor','a7000000-0000-4000-8000-000000000020',true),set_config('fixture.tenant','a7000000-0000-4000-8000-000000000001',true),set_config('fixture.live','true',true),set_config('fixture.role','diretor_pedagogico',true),set_config('request.jwt.claim.sub','a7000000-0000-4000-8000-000000000020',true);
UPDATE klasse_presence_private.institutional_staff_rollout SET enabled=true,pedagogical_assignments_enabled=true,pedagogical_assignment_changes_enabled=true,pedagogical_timetables_enabled=true,pedagogical_timetable_sync_enabled=true,pedagogical_timetable_editor_enabled=true WHERE school_id='a7000000-0000-4000-8000-000000000001';
UPDATE public.escola_users SET papel='diretor_pedagogico' WHERE escola_id='a7000000-0000-4000-8000-000000000001' AND user_id='a7000000-0000-4000-8000-000000000020';
INSERT INTO public.escola_turma_polos(escola_id,turma_id,ano_letivo,polo_id)
SELECT 'a7000000-0000-4000-8000-000000000001','a7000000-0000-4000-8000-000000000005',2026,polo_id
FROM public.escola_turma_polos WHERE escola_id='a7000000-0000-4000-8000-000000000001' AND turma_id='a7000000-0000-4000-8000-000000000006' ON CONFLICT DO NOTHING;
INSERT INTO public.escola_user_polos(escola_id,user_id,polo_id)
SELECT 'a7000000-0000-4000-8000-000000000001','a7000000-0000-4000-8000-000000000021',polo_id
FROM public.escola_turma_polos WHERE escola_id='a7000000-0000-4000-8000-000000000001' AND turma_id='a7000000-0000-4000-8000-000000000005' ON CONFLICT DO NOTHING;
SET LOCAL ROLE authenticated;
DO $$
DECLARE
 s uuid:='a7000000-0000-4000-8000-000000000001';
 y uuid:='a7000000-0000-4000-8000-000000000003';
 t uuid:='a7000000-0000-4000-8000-000000000005';
 m uuid:='a7000000-0000-4000-8000-000000000014';
 d uuid:='a7000000-0000-4000-8000-000000000013';
 p uuid:='a7000000-0000-4000-8000-000000000024';
 slot uuid:='a7000000-0000-4000-8000-000000000030';
 assigned record; snap jsonb; saved jsonb; pub jsonb;
BEGIN
 -- 1) Director Pedagógico assigns the teacher to the canonical offering.
 SELECT * INTO assigned FROM public.assign_professor_turma_disciplina_atomic(s,t,m,p,NULL,NULL);
 IF assigned.disciplina_id IS DISTINCT FROM d OR NOT EXISTS(
   SELECT 1 FROM public.turma_disciplinas td WHERE td.escola_id=s AND td.turma_id=t AND td.curso_matriz_id=m AND td.professor_id=p
 ) OR NOT EXISTS(
   SELECT 1 FROM public.turma_disciplinas_professores x WHERE x.escola_id=s AND x.turma_id=t AND x.disciplina_id=d AND x.professor_id=p
 ) THEN RAISE EXCEPTION 'TEACHING_PATH_ASSIGNMENT_FAILED %',assigned; END IF;
 -- 2) Save the timetable draft with the assigned teacher, then publish it.
 snap:=public.pedagogical_timetable_editor_v1(s,t,y);
 saved:=public.upsert_quadro_horarios_versao_atomic(s,t,y,snap->>'revision',jsonb_build_array(jsonb_build_object('slot_id',slot,'disciplina_id',d,'professor_id',p,'sala_id',NULL)),false);
 IF saved->>'draft_id' IS NULL OR saved->>'official_id' IS NOT NULL THEN RAISE EXCEPTION 'TEACHING_PATH_DRAFT_FAILED %',saved; END IF;
 pub:=public.upsert_quadro_horarios_versao_atomic(s,t,y,saved->>'revision',jsonb_build_array(jsonb_build_object('slot_id',slot,'disciplina_id',d,'professor_id',p,'sala_id',NULL)),true);
 IF pub->>'official_id' IS NULL OR NOT EXISTS(
   SELECT 1 FROM public.quadro_horarios q JOIN public.horario_versoes hv ON hv.id=q.versao_id AND hv.escola_id=q.escola_id
   WHERE q.escola_id=s AND q.turma_id=t AND hv.status='publicada' AND q.slot_id=slot AND q.disciplina_id=d AND q.professor_id=p
 ) THEN RAISE EXCEPTION 'TEACHING_PATH_PUBLISH_FAILED %',pub; END IF;
END $$;
RESET ROLE;
SELECT set_config('fixture.actor','a7000000-0000-4000-8000-000000000021',true),set_config('fixture.role','professor',true),set_config('request.jwt.claim.sub','a7000000-0000-4000-8000-000000000021',true);
SET LOCAL ROLE authenticated;
DO $$
DECLARE
 s uuid:='a7000000-0000-4000-8000-000000000001';
 y uuid:='a7000000-0000-4000-8000-000000000003';
 t uuid:='a7000000-0000-4000-8000-000000000005';
 m uuid:='a7000000-0000-4000-8000-000000000014';
 d uuid:='a7000000-0000-4000-8000-000000000013';
 p uuid:='a7000000-0000-4000-8000-000000000024';
 slot uuid:='a7000000-0000-4000-8000-000000000030';
 portal_rows int; scheduled int;
BEGIN
 -- 3) Teacher portal identity reads the same canonical assignment and published class.
 SELECT count(*) INTO portal_rows FROM public.turma_disciplinas td
 JOIN public.turmas tu ON tu.id=td.turma_id AND tu.escola_id=td.escola_id AND tu.ano_letivo_id=y AND tu.session_id=y
 JOIN public.curso_matriz cm ON cm.id=td.curso_matriz_id AND cm.escola_id=td.escola_id AND cm.ativo AND cm.curso_id=tu.curso_id AND cm.classe_id=tu.classe_id
 JOIN public.curso_curriculos cc ON cc.id=cm.curso_curriculo_id AND cc.escola_id=td.escola_id AND cc.ano_letivo_id=y AND cc.status='published'
 WHERE td.escola_id=s AND td.professor_id=p AND cm.disciplina_id=d AND tu.id=t;
 IF portal_rows<>1 THEN RAISE EXCEPTION 'TEACHING_PATH_PORTAL_ASSIGNMENT %',portal_rows; END IF;
 SELECT count(*) INTO scheduled FROM public.horario_versoes hv
 JOIN public.quadro_horarios q ON q.versao_id=hv.id AND q.escola_id=hv.escola_id AND q.turma_id=hv.turma_id
 WHERE hv.escola_id=s AND hv.turma_id=t AND hv.status='publicada' AND q.slot_id=slot AND q.professor_id=p AND q.disciplina_id=d;
 IF scheduled<>1 THEN RAISE EXCEPTION 'TEACHING_PATH_PORTAL_SCHEDULE %',scheduled; END IF;
 -- An identity without a professor row cannot see the canonical assignment.
 PERFORM set_config('fixture.actor','a7000000-0000-4000-8000-000000000022',true);
 IF EXISTS(SELECT 1 FROM public.professores pr WHERE pr.escola_id=s AND pr.profile_id=auth.uid()) THEN
   RAISE EXCEPTION 'TEACHING_PATH_WRONG_PROFESSOR';
 END IF;
END $$;
RESET ROLE;
ROLLBACK;
SELECT 'PASS teaching path: canonical assignment -> timetable draft -> publication -> teacher portal assignment and published schedule';
