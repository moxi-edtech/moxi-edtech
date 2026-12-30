\set ON_ERROR_STOP on
\ir professor_attendance_atomic_fixture.sql
ALTER TABLE public.aulas ADD COLUMN slot_id uuid;
ALTER TABLE public.turmas ADD COLUMN nome text NOT NULL DEFAULT 'Turma de teste';
CREATE TABLE public.cursos(id uuid,escola_id uuid,nome text);
INSERT INTO public.cursos VALUES(fid(6),fid(1),'Curso de teste');
CREATE TABLE public.alunos(id uuid,escola_id uuid,nome text);
INSERT INTO public.alunos SELECT fid(i),fid(1),'Aluno '||i FROM unnest(ARRAY[40,41,42,81,82]) i;
CREATE UNIQUE INDEX aulas_fixture_slot ON public.aulas(escola_id,turma_disciplina_id,data,slot_id) WHERE slot_id IS NOT NULL;
-- Exercise #776 in the actual grouped writer path, not a fixture-only
-- default. The original fixture table is empty and has no dependencies.
DROP TABLE public.frequencias;
CREATE TABLE public.frequencias(
 id uuid NOT NULL,escola_id uuid,matricula_id uuid,data date,aula_id uuid,status text,periodo_letivo_id uuid,
 UNIQUE(escola_id,matricula_id,data,aula_id)
) PARTITION BY RANGE(data);
CREATE TABLE public.frequencias_dec_fixture PARTITION OF public.frequencias
 FOR VALUES FROM ('2026-12-01') TO ('2027-01-01');
CREATE TABLE public.frequencias_default_fixture PARTITION OF public.frequencias DEFAULT;
\ir ../patches/frequencias_uuid_default_contract.sql
CREATE TABLE internal.shared_lesson_groups(id uuid PRIMARY KEY);
\ir shared_attendance_canonical_predecessor_fixture.sql
REVOKE ALL ON FUNCTION public.upsert_frequencias_batch(uuid,uuid,uuid,date,jsonb) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.upsert_frequencias_batch(uuid,uuid,uuid,date,jsonb) TO authenticated;
\ir ../candidates/shared_attendance_occurrence_identity_v1.sql
\ir ../candidates/shared_attendance_group_write_v1.sql
INSERT INTO internal.shared_lesson_groups VALUES(fid(99));
INSERT INTO public.turmas SELECT fid(n),escola_id,session_id,ano_letivo_id,curso_id,classe_id,status_fecho,status_validacao,ano_letivo FROM public.turmas,generate_series(51,52) n WHERE id=fid(5);
INSERT INTO public.turma_disciplinas SELECT fid(n+10),fid(1),fid(n),fid(3),fid(9),now() FROM generate_series(51,52) n;
INSERT INTO public.matriculas SELECT fid(n+20),fid(1),fid(n),fid(4),fid(n+30),true,'ativo' FROM generate_series(51,52) n;
INSERT INTO internal.shared_attendance_occurrences
 SELECT fid(100+n),fid(99),fid(1),fid(4),fid(10),fid(3),'2026-12-17',n,now()-interval '2 days',now()-interval '1 day' FROM generate_series(1,2) n;
INSERT INTO internal.shared_attendance_occurrence_members
 SELECT o.id,fid(1),o.attendance_day,fid(t),fid(td),fid(200+t+o.occurrence_no*100),fid(700+t) FROM internal.shared_attendance_occurrences o,(VALUES (5,11),(51,61),(52,62)) m(t,td);
CREATE FUNCTION public.shared_fixture_payload(mode text) RETURNS jsonb LANGUAGE sql AS $fixture$
 SELECT jsonb_object_agg(fid(t)::text,test_batch('unused')||jsonb_build_object('mode',mode,'turma_disciplina_id',fid(td),'presencas',
 CASE WHEN t=5 THEN test_batch('unused')->'presencas' ELSE jsonb_build_array(jsonb_build_object('aluno_id',fid(t+30),'status','presente')) END))
 FROM (VALUES(5,11),(51,61),(52,62)) m(t,td)
$fixture$;
SET ROLE authenticated;
SET test.uid='10000000-0000-4000-8000-000000000002';
SET test.school='10000000-0000-4000-8000-000000000001';
SET test.role='professor';
SET test.live='yes';
SET test.polo='yes';
DO $verify$
DECLARE snap jsonb; pay jsonb; failed boolean:=false; i int;
BEGIN
 FOR i IN 101..102 LOOP
  snap:=public.shared_attendance_batch_v1(fid(i),NULL,public.shared_fixture_payload('snapshot'))->'members';
  SELECT jsonb_object_agg(k,v||jsonb_build_object('base_version',snap->k->>'base_version')) INTO pay
  FROM jsonb_each(public.shared_fixture_payload('write')) d(k,v);
  IF i=101 THEN
   BEGIN
    PERFORM public.shared_attendance_batch_v1(fid(i),'test',jsonb_set(pay,ARRAY[fid(52)::text,'base_version'],to_jsonb(repeat('0',64))));
   EXCEPTION WHEN SQLSTATE 'PT409' THEN failed:=true; END;
   IF NOT failed THEN RAISE EXCEPTION 'bad member did not fail'; END IF;
   IF public.shared_attendance_batch_v1(fid(i),NULL,public.shared_fixture_payload('snapshot'))->'members' IS DISTINCT FROM snap
   THEN RAISE EXCEPTION 'earlier member partially committed'; END IF;
  END IF;
  PERFORM public.shared_attendance_batch_v1(fid(i),'test',pay);
  PERFORM public.shared_attendance_batch_v1(fid(i),'test',pay);
 END LOOP;
 PERFORM public.upsert_frequencias_batch(fid(1),fid(5),fid(10),'2026-12-17',test_batch('legacy')->'presencas');
END
$verify$;
RESET ROLE;
SELECT assert_true((SELECT count(*)=7 FROM public.aulas),'same-date two grouped slots plus legacy');
SELECT assert_true((SELECT count(*)=13 AND count(DISTINCT id)=13 FROM public.frequencias),'10 grouped and 3 original legacy rows; canonical parent UUIDs');
SELECT assert_true((SELECT count(*)=0 FROM public.frequencias f JOIN public.aulas a ON a.id=f.aula_id JOIN public.turma_disciplinas d ON d.id=a.turma_disciplina_id JOIN public.matriculas m ON m.id=f.matricula_id WHERE m.turma_id<>d.turma_id),'original enrolment preserved');

-- Mixed existing + newly eligible pupil: ordinary partition-parent RETURNING
-- reports an exact 1 insert / 3 updates without replacing original UUIDs.
BEGIN;
CREATE TEMP TABLE original_group_ids AS SELECT f.id,f.matricula_id FROM public.frequencias f
 JOIN public.aulas a ON a.id=f.aula_id WHERE a.shared_attendance_occurrence_id=fid(101) AND a.turma_disciplina_id=fid(11);
INSERT INTO public.alunos VALUES(fid(83),fid(1),'Novo aluno sintético');
INSERT INTO public.matriculas VALUES(fid(73),fid(1),fid(5),fid(4),fid(83),true,'ativo');
SET LOCAL ROLE authenticated;
DO $mixed$
DECLARE snap jsonb; pay jsonb; receipt jsonb; replay jsonb;
BEGIN
 snap:=public.shared_attendance_batch_v1(fid(101),NULL,public.shared_fixture_payload('snapshot'))->'members';
 SELECT jsonb_object_agg(k,v||jsonb_build_object('base_version',snap->k->>'base_version')) INTO pay
 FROM jsonb_each(public.shared_fixture_payload('write')) d(k,v);
 pay:=jsonb_set(pay,ARRAY[fid(5)::text,'presencas'],(pay->fid(5)::text->'presencas')||jsonb_build_array(jsonb_build_object('aluno_id',fid(83),'status','presente')));
 receipt:=public.shared_attendance_batch_v1(fid(101),'mixed',pay)->'members'->fid(5)::text;
 PERFORM assert_true((receipt->>'inserted')::int=1 AND (receipt->>'updated')::int=3,'mixed exact counts');
 replay:=public.shared_attendance_batch_v1(fid(101),'mixed',pay)->'members'->fid(5)::text;
 PERFORM assert_true((replay->>'replayed')::boolean AND (replay->>'inserted')::int=1 AND (replay->>'updated')::int=3,'mixed receipt idempotent');
END
$mixed$;
RESET ROLE;
SELECT assert_true((SELECT count(*)=3 FROM original_group_ids x JOIN public.frequencias f ON (f.id,f.matricula_id)=(x.id,x.matricula_id)), 'original partition UUIDs preserved');
SELECT assert_true((SELECT count(*)=4 FROM public.frequencias f JOIN public.aulas a ON a.id=f.aula_id WHERE a.shared_attendance_occurrence_id=fid(101) AND a.turma_disciplina_id=fid(11)), 'new pupil inserted once');
ROLLBACK;

-- A corrupt/null prior period must fail closed, not rewrite or report success.
BEGIN;
UPDATE public.frequencias f SET periodo_letivo_id=NULL FROM public.aulas a
 WHERE a.id=f.aula_id AND a.shared_attendance_occurrence_id=fid(101) AND f.matricula_id=fid(32);
CREATE TEMP TABLE original_conflict_marks AS SELECT id,matricula_id,aula_id,status,periodo_letivo_id FROM public.frequencias;
SET LOCAL ROLE authenticated;
DO $bad_period$
DECLARE snap jsonb; pay jsonb; rejected boolean:=false;
BEGIN
 snap:=public.shared_attendance_batch_v1(fid(101),NULL,public.shared_fixture_payload('snapshot'))->'members';
 SELECT jsonb_object_agg(k,v||jsonb_build_object('base_version',snap->k->>'base_version')) INTO pay
 FROM jsonb_each(public.shared_fixture_payload('write')) d(k,v);
 BEGIN
  PERFORM public.shared_attendance_batch_v1(fid(101),'wrong-prior-period',pay);
 EXCEPTION WHEN SQLSTATE 'PT409' THEN
  IF SQLERRM<>'ATTENDANCE_WRITE_INCOMPLETE' THEN RAISE; END IF;
  rejected:=true;
 END;
 PERFORM assert_true(rejected,'invalid existing period must require explicit review, not retry');
END
$bad_period$;
RESET ROLE;
SELECT assert_true(NOT EXISTS(SELECT id,matricula_id,aula_id,status,periodo_letivo_id FROM original_conflict_marks
 EXCEPT ALL SELECT id,matricula_id,aula_id,status,periodo_letivo_id FROM public.frequencias), 'failed group write left original marks and ids intact');
ROLLBACK;

-- A genuinely empty origin class may be included, but a non-empty class
-- cannot be saved as empty. The original individual writer remains strict.
BEGIN;
UPDATE public.matriculas SET ativo=false WHERE id=fid(72);
INSERT INTO internal.shared_attendance_occurrences
 SELECT fid(103),fid(99),fid(1),fid(4),fid(10),fid(3),'2026-12-17',3,now()-interval '2 days',now()-interval '1 day';
INSERT INTO internal.shared_attendance_occurrence_members
 SELECT fid(103),fid(1),'2026-12-17',fid(t),fid(td),fid(500+t),fid(700+t) FROM (VALUES (5,11),(51,61),(52,62)) m(t,td);
SET ROLE authenticated;
DO $empty$
DECLARE snap jsonb; pay jsonb;
BEGIN
 snap:=public.shared_attendance_batch_v1(fid(103),NULL,public.shared_fixture_payload('snapshot'))->'members';
 IF snap->(fid(52)::text)->'students' IS DISTINCT FROM '[]'::jsonb THEN RAISE EXCEPTION 'expected empty original roster'; END IF;
 SELECT jsonb_object_agg(k,v||jsonb_build_object('base_version',snap->k->>'base_version')) INTO pay
 FROM jsonb_each(public.shared_fixture_payload('write')) d(k,v);
 pay:=jsonb_set(pay,ARRAY[fid(52)::text,'presencas'],'[]'::jsonb);
 PERFORM public.shared_attendance_batch_v1(fid(103),'empty-member',pay);
 PERFORM public.shared_attendance_batch_v1(fid(103),'empty-member',pay);
END
$empty$;
RESET ROLE;
SELECT assert_true((SELECT count(*)=4 FROM public.frequencias f JOIN public.aulas a ON a.id=f.aula_id WHERE a.shared_attendance_occurrence_id=fid(103)),'empty member adds no presence and repeated save does not duplicate');
ROLLBACK;

INSERT INTO internal.shared_attendance_occurrences
 SELECT fid(103),group_id,school_id,year_id,subject_id,professor_id,attendance_day,3,begins_at,ends_at
 FROM internal.shared_attendance_occurrences WHERE id=fid(101);
INSERT INTO internal.shared_attendance_occurrence_members
 SELECT fid(103),school_id,attendance_day,turma_id,turma_disciplina_id,
        CASE turma_id WHEN fid(5) THEN fid(900) WHEN fid(51) THEN fid(901) ELSE fid(902) END,official_version_id
 FROM internal.shared_attendance_occurrence_members WHERE occurrence_id=fid(101);
INSERT INTO public.frequencia_status_periodo VALUES(fid(1),fid(51),fid(20)),(fid(1),fid(52),fid(20));
SET ROLE authenticated;
DO $partial$
DECLARE snap jsonb; pay jsonb; fail boolean;
BEGIN
 snap:=public.shared_attendance_batch_v1(fid(103),NULL,public.shared_fixture_payload('snapshot'))->'members';
 PERFORM assert_true((snap->fid(51)::text->>'closed')::boolean AND (snap->fid(52)::text->>'closed')::boolean,
   'closed members present and read only');
 PERFORM assert_true(snap->fid(5)::text->>'cursoNome'='Curso de teste','course label scoped to native class');
 SELECT jsonb_object_agg(k,v||jsonb_build_object('base_version',snap->k->>'base_version')) INTO pay
 FROM jsonb_each(public.shared_fixture_payload('write')) d(k,v);
 fail:=false;
 BEGIN
  PERFORM public.shared_attendance_batch_v1(fid(103),'normal',pay);
 EXCEPTION WHEN SQLSTATE 'PT409' THEN fail:=true; END;
 PERFORM assert_true(fail,'unconfirmed full batch still fails closed');
 fail:=false;
 BEGIN
  PERFORM public.shared_attendance_batch_v1(fid(103),'wrong-open',pay-fid(51)::text,true);
 EXCEPTION WHEN SQLSTATE 'PT409' THEN fail:=true; END;
 PERFORM assert_true(fail,'partial request including closed member rejected');
 pay:=pay-fid(51)::text-fid(52)::text;
 PERFORM public.shared_attendance_batch_v1(fid(103),'open',pay,true);
 PERFORM public.shared_attendance_batch_v1(fid(103),'open',pay,true);
END
$partial$;
RESET ROLE;
SELECT assert_true((SELECT count(*)=3 FROM public.frequencias f JOIN public.aulas a ON a.id=f.aula_id
 WHERE a.shared_attendance_occurrence_id=fid(103) AND a.turma_disciplina_id=fid(11)),'only live open turma persisted');
SELECT assert_true((SELECT count(*)=1 FROM public.aulas a WHERE a.shared_attendance_occurrence_id=fid(103)),
 'closed aulas not created');
INSERT INTO public.frequencia_status_periodo VALUES(fid(1),fid(5),fid(20));
SET ROLE authenticated;
SELECT public.reject($q$SELECT public.shared_attendance_batch_v1(fid(103),'all-closed',
 jsonb_build_object(fid(5)::text,jsonb_build_object('mode','write')),true)$q$,'PT409');
RESET ROLE;
