\set ON_ERROR_STOP on
BEGIN;
SELECT set_config('request.jwt.claims',jsonb_build_object('sub',fid(9),'escola_id',fid(1))::text,true),
 set_config('fixture.live','yes',true),set_config('fixture.cap','yes',true),set_config('fixture.eligible','yes',true);
INSERT INTO public.alunos(id,escola_id,nome) VALUES(fid(107),fid(1),'Segundo aluno sintético');
INSERT INTO public.matriculas(id,escola_id,aluno_id,turma_id,session_id,ano_letivo,status,ativo,numero_chamada)
VALUES(fid(108),fid(1),fid(107),fid(3),fid(2),2026,'ativo',true,2);
-- Test-only wider class visibility proves the projection is narrowed by matrícula.
CREATE OR REPLACE FUNCTION cc_security.allowed_aluno(uuid,uuid) RETURNS boolean LANGUAGE sql STABLE
AS $$SELECT $1=public.current_tenant_escola_id() AND $2=ANY(ARRAY[public.fid(7),public.fid(107)])$$;
CREATE OR REPLACE FUNCTION internal.matricula_curricular_eligible_v1(uuid,uuid,uuid) RETURNS boolean LANGUAGE sql STABLE
AS $fixture$SELECT $1=public.current_tenant_escola_id() AND $2=ANY(ARRAY[public.fid(8),public.fid(108)]) AND $3=public.fid(6) AND current_setting('fixture.eligible',true)='yes'$fixture$;
DO $test$
DECLARE row jsonb; scope jsonb:=jsonb_build_object('year',fid(2),'turma',fid(3),'subject',fid(5),'offering',fid(6),'term',3,'offset',0);
 notes jsonb:=jsonb_build_array(jsonb_build_object('aluno_id',fid(107),'matricula_id',fid(108),'valor',14,'expected',NULL));
BEGIN
 row:=klasse_private.pedagogical_grade_entry_read(fid(1),'entry_roster',scope);
 IF jsonb_array_length(row->'items')<>2 THEN RAISE EXCEPTION 'CLASS_ROSTER_CHANGED'; END IF;
 row:=klasse_private.pedagogical_grade_entry_read(fid(1),'entry_roster',scope||jsonb_build_object('matricula',fid(108)));
 IF jsonb_array_length(row->'items')<>1 OR row#>>'{items,0,aluno_id}' IS DISTINCT FROM fid(107)::text
 OR row#>>'{items,0,matricula_id}' IS DISTINCT FROM fid(108)::text OR row->>'has_more'<>'false'
 THEN RAISE EXCEPTION 'INDIVIDUAL_ROSTER_NOT_SCOPED'; END IF;
 PERFORM public.klasse_professor_grade_save_v1(fid(1),fid(2),fid(3),fid(5),fid(6),3,'MAC',notes,'fixture-individual');
 row:=klasse_private.pedagogical_grade_entry_read(fid(1),'entry_roster',scope||jsonb_build_object('matricula',fid(108)));
 IF row#>>'{items,0,mac}' IS DISTINCT FROM '14' OR (SELECT count(*) FROM public.notas WHERE matricula_id=fid(8))<>0
 THEN RAISE EXCEPTION 'INDIVIDUAL_CANONICAL_WRITE_FAILED'; END IF;
 row:=klasse_private.pedagogical_grade_entry_read(fid(1),'entry_roster',scope||jsonb_build_object('matricula',fid(300)));
 IF jsonb_array_length(row->'items')<>0 THEN RAISE EXCEPTION 'OUTSIDE_MATRICULA_VISIBLE'; END IF;
 BEGIN PERFORM klasse_private.pedagogical_grade_entry_read(fid(1),'entry_roster',scope||jsonb_build_object('matricula',fid(108),'offset',50));
 RAISE EXCEPTION 'INDIVIDUAL_PAGINATION_ACCEPTED'; EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
 PERFORM set_config('fixture.cap','no',true);
 BEGIN PERFORM klasse_private.pedagogical_grade_entry_read(fid(1),'entry_roster',scope||jsonb_build_object('matricula',fid(108)));
 RAISE EXCEPTION 'INDIVIDUAL_WITHOUT_WRITE_CAP'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $test$;
ROLLBACK;
SELECT 'PEDAGOGICAL_INDIVIDUAL_READ_WRITE_FIXTURE_PASSED';
