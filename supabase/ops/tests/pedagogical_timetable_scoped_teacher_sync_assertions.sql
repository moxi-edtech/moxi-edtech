-- Synthetic reproduction of a legacy published timetable with an unrelated
-- lesson missing the displayed teacher despite its confirmed assignment.
-- Run before and after the candidate. Never run this fixture outside CI.
\if :{?expect_legacy_failure}
\else
\set expect_legacy_failure false
\endif
BEGIN;
UPDATE klasse_presence_private.institutional_staff_rollout
SET enabled=true,pedagogical_assignments_enabled=true,pedagogical_assignment_changes_enabled=true,
    pedagogical_timetables_enabled=true,pedagogical_timetable_sync_enabled=true,pedagogical_timetable_editor_enabled=true
WHERE school_id='a7000000-0000-4000-8000-000000000001';
UPDATE public.escola_users SET papel='diretor_pedagogico'
WHERE escola_id='a7000000-0000-4000-8000-000000000001' AND user_id='a7000000-0000-4000-8000-000000000020';
INSERT INTO public.disciplinas_catalogo(id,escola_id,nome)
VALUES('a7000000-0000-4000-8000-000000000131','a7000000-0000-4000-8000-000000000001','História de teste');
INSERT INTO public.curso_matriz(id,escola_id,disciplina_id,curso_curriculo_id,curso_id,classe_id,ativo,entra_no_horario,carga_horaria_semanal)
SELECT 'a7000000-0000-4000-8000-000000000132',escola_id,'a7000000-0000-4000-8000-000000000131',curso_curriculo_id,curso_id,classe_id,ativo,entra_no_horario,carga_horaria_semanal
FROM public.curso_matriz WHERE id='a7000000-0000-4000-8000-000000000014';
INSERT INTO public.turma_disciplinas(escola_id,turma_id,curso_matriz_id,entra_no_horario,carga_horaria_semanal)
VALUES('a7000000-0000-4000-8000-000000000001','a7000000-0000-4000-8000-000000000006','a7000000-0000-4000-8000-000000000132',true,3);
INSERT INTO public.profiles(user_id,role) VALUES('a7000000-0000-4000-8000-000000000080','professor');
INSERT INTO public.escola_users(escola_id,user_id,papel) VALUES('a7000000-0000-4000-8000-000000000001','a7000000-0000-4000-8000-000000000080','professor');
INSERT INTO public.teachers(id,escola_id,profile_id,nome_completo,carga_horaria_maxima,turnos_disponiveis)
VALUES('a7000000-0000-4000-8000-000000000090','a7000000-0000-4000-8000-000000000001','a7000000-0000-4000-8000-000000000080','Docente de teste',20,ARRAY['Manhã']);
INSERT INTO public.professores(id,escola_id,profile_id)
VALUES('a7000000-0000-4000-8000-000000000100','a7000000-0000-4000-8000-000000000001','a7000000-0000-4000-8000-000000000080');
INSERT INTO public.profiles(user_id,role) VALUES('a7000000-0000-4000-8000-000000000081','professor');
INSERT INTO public.escola_users(escola_id,user_id,papel) VALUES('a7000000-0000-4000-8000-000000000001','a7000000-0000-4000-8000-000000000081','professor');
INSERT INTO public.teachers(id,escola_id,profile_id,nome_completo,carga_horaria_maxima,turnos_disponiveis)
VALUES('a7000000-0000-4000-8000-000000000091','a7000000-0000-4000-8000-000000000001','a7000000-0000-4000-8000-000000000081','Outro docente de teste',20,ARRAY['Manhã']);
INSERT INTO public.professores(id,escola_id,profile_id)
VALUES('a7000000-0000-4000-8000-000000000101','a7000000-0000-4000-8000-000000000001','a7000000-0000-4000-8000-000000000081');
INSERT INTO public.horario_slots(id,escola_id,turno_id,dia_semana,inicio,fim,is_intervalo,ordem) VALUES
 ('a7000000-0000-4000-8000-000000000133','a7000000-0000-4000-8000-000000000001','matinal',3,'10:00','10:45',false,5),
 ('a7000000-0000-4000-8000-000000000134','a7000000-0000-4000-8000-000000000001','matinal',3,'11:00','11:45',false,6);
SELECT set_config('fixture.expect_legacy_failure', :'expect_legacy_failure',true),
       set_config('fixture.tenant','a7000000-0000-4000-8000-000000000001',true),
       set_config('fixture.live','true',true),
       set_config('fixture.role','diretor_pedagogico',true),
       set_config('fixture.actor','a7000000-0000-4000-8000-000000000020',true),
       set_config('request.jwt.claim.sub','a7000000-0000-4000-8000-000000000020',true);
SET LOCAL ROLE authenticated;
DO $prepare$
DECLARE s CONSTANT uuid:='a7000000-0000-4000-8000-000000000001';
 y CONSTANT uuid:='a7000000-0000-4000-8000-000000000003';
 t CONSTANT uuid:='a7000000-0000-4000-8000-000000000006';
 m CONSTANT uuid:='a7000000-0000-4000-8000-000000000014';
 d CONSTANT uuid:='a7000000-0000-4000-8000-000000000013';
 other_m CONSTANT uuid:='a7000000-0000-4000-8000-000000000132';
 other_d CONSTANT uuid:='a7000000-0000-4000-8000-000000000131';
 legacy_owner CONSTANT uuid:='a7000000-0000-4000-8000-000000000101';
 old uuid; snap jsonb; res jsonb;
BEGIN
 SELECT professor_id INTO old FROM public.turma_disciplinas WHERE escola_id=s AND turma_id=t AND curso_matriz_id=m;
 IF old IS NOT NULL THEN
  PERFORM public.remove_teacher_assignment_atomic(s,t,d,old);
  SET CONSTRAINTS ALL IMMEDIATE; SET CONSTRAINTS ALL DEFERRED;
 END IF;
 PERFORM public.assign_professor_turma_disciplina_atomic(s,t,other_m,legacy_owner);
 SET CONSTRAINTS ALL IMMEDIATE; SET CONSTRAINTS ALL DEFERRED;
 snap:=public.pedagogical_timetable_editor_v1(s,t,y);
 res:=public.upsert_quadro_horarios_versao_atomic(s,t,y,snap->>'revision',jsonb_build_array(
   jsonb_build_object('slot_id','a7000000-0000-4000-8000-000000000133','disciplina_id',d,'professor_id',NULL,'sala_id',NULL,'aula_conjunta_turma_id',NULL),
   jsonb_build_object('slot_id','a7000000-0000-4000-8000-000000000134','disciplina_id',other_d,'professor_id',legacy_owner,'sala_id',NULL,'aula_conjunta_turma_id',NULL)),true);
 IF res->>'official_id' IS NULL THEN RAISE EXCEPTION 'FIXTURE_PUBLICATION_FAILED'; END IF;
 PERFORM set_config('fixture.legacy_official',res->>'official_id',true);
END
$prepare$;
RESET ROLE;
-- Recreate only the pre-existing slot projection, not a second teacher assignment.
SET CONSTRAINTS ALL IMMEDIATE;
ALTER TABLE public.quadro_horarios DISABLE TRIGGER USER;
UPDATE public.quadro_horarios SET professor_id=NULL
WHERE versao_id=current_setting('fixture.legacy_official')::uuid
 AND disciplina_id='a7000000-0000-4000-8000-000000000131';
ALTER TABLE public.quadro_horarios ENABLE TRIGGER USER;
SET CONSTRAINTS ALL DEFERRED;
SET LOCAL ROLE authenticated;
DO $assign$
DECLARE s CONSTANT uuid:='a7000000-0000-4000-8000-000000000001';
 y CONSTANT uuid:='a7000000-0000-4000-8000-000000000003';
 t CONSTANT uuid:='a7000000-0000-4000-8000-000000000006';
 m CONSTANT uuid:='a7000000-0000-4000-8000-000000000014';
 d CONSTANT uuid:='a7000000-0000-4000-8000-000000000013';
 p CONSTANT uuid:='a7000000-0000-4000-8000-000000000100';
 other_m CONSTANT uuid:='a7000000-0000-4000-8000-000000000132';
 other_d CONSTANT uuid:='a7000000-0000-4000-8000-000000000131';
 legacy_owner CONSTANT uuid:='a7000000-0000-4000-8000-000000000101';
 old_v CONSTANT uuid:=current_setting('fixture.legacy_official')::uuid;
 expect_stale CONSTANT boolean:=current_setting('fixture.expect_legacy_failure')::boolean;
 new_v uuid; orig jsonb; next jsonb;
BEGIN
 SELECT to_jsonb(q)-'id'-'versao_id'-'created_at'-'updated_at' INTO STRICT orig
 FROM public.quadro_horarios q WHERE versao_id=old_v AND disciplina_id=other_d AND professor_id IS NULL;
 BEGIN
  PERFORM public.assign_professor_turma_disciplina_atomic(s,t,m,p);
  SET CONSTRAINTS ALL IMMEDIATE;
  IF expect_stale THEN RAISE EXCEPTION 'EXPECTED_ORIGINAL_409'; END IF;
 EXCEPTION WHEN SQLSTATE 'PT409' THEN
  IF NOT expect_stale OR SQLERRM <> 'HORARIO_SYNC_STALE' THEN RAISE; END IF;
  IF EXISTS(SELECT 1 FROM public.turma_disciplinas WHERE escola_id=s AND turma_id=t AND curso_matriz_id=m AND professor_id IS NOT NULL)
    OR NOT EXISTS(SELECT 1 FROM public.horario_versoes WHERE id=old_v AND status='publicada')
  THEN RAISE EXCEPTION 'FAILED_ASSIGNMENT_MUTATED'; END IF;
  RETURN;
 END;
 SELECT id INTO STRICT new_v FROM public.horario_versoes WHERE escola_id=s AND turma_id=t AND status='publicada';
 IF new_v=old_v OR NOT EXISTS(SELECT 1 FROM public.horario_versoes WHERE id=old_v AND status='arquivada')
   OR NOT EXISTS(SELECT 1 FROM public.turma_disciplinas WHERE escola_id=s AND turma_id=t AND curso_matriz_id=m AND professor_id=p)
   OR NOT EXISTS(SELECT 1 FROM public.quadro_horarios WHERE versao_id=new_v AND disciplina_id=d AND professor_id=p)
   OR NOT EXISTS(SELECT 1 FROM public.quadro_horarios WHERE versao_id=old_v AND disciplina_id=d AND professor_id IS NULL)
   OR NOT EXISTS(SELECT 1 FROM public.turma_disciplinas WHERE escola_id=s AND turma_id=t AND curso_matriz_id=other_m AND professor_id=legacy_owner)
 THEN RAISE EXCEPTION 'SCOPED_ASSIGNMENT_READBACK_FAILED'; END IF;
 SELECT to_jsonb(q)-'id'-'versao_id'-'created_at'-'updated_at' INTO STRICT next
 FROM public.quadro_horarios q WHERE versao_id=new_v AND disciplina_id=other_d;
 IF next IS DISTINCT FROM orig THEN RAISE EXCEPTION 'UNRELATED_LESSON_CHANGED'; END IF;
END
$assign$;
RESET ROLE;
ROLLBACK;
SELECT 'PASS scoped sync with legacy unrelated lesson (original failure expected: '||:'expect_legacy_failure'||')';
